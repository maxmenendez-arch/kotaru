import { createHash, randomBytes } from 'node:crypto';
import { ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { marca } from '@e24/config';
import type { Pool, PoolClient } from 'pg';
import { Cifrador, contextoCampo } from '../cripto/cifrado';
import { CIFRADOR, PG_POOL } from '../db/tokens';
import { type Credenciales, SesionesServicio } from './sesiones.servicio';
import type { Identidad, Rol } from './tokens';
import { base32, nuevoSecretoTotp, uriOtpauth, verificarTotp } from './totp';

export const REGLAS_2FA = { codigosRecuperacion: 10, maxFallos: 5, minutosBloqueo: 15 } as const;

const huella = (codigo: string) => createHash('sha256').update(codigo.replace(/[\s-]/g, '').toUpperCase()).digest();

/**
 * Doble factor (TOTP) para el personal del panel: sin él, los roles del personal no sirven
 * (la guardia responde `requiere_2fa`). Incluye 10 códigos de recuperación de un solo uso y
 * bloqueo de 15 minutos tras 5 fallos.
 */
@Injectable()
export class DobleFactorServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CIFRADOR) private readonly cifrador: Cifrador,
    private readonly sesiones: SesionesServicio,
  ) {}

  /** Genera el secreto (sin confirmar) y la dirección otpauth:// para el código QR. */
  async iniciar(yo: Identidad): Promise<{ secreto: string; uri: string }> {
    const previo = await this.pool.query('SELECT confirmado_en FROM usuario_totp WHERE usuario_id = $1', [
      yo.usuarioId,
    ]);
    if (previo.rows[0]?.confirmado_en) throw new ConflictException({ error: '2fa_ya_configurado' });
    const secreto = nuevoSecretoTotp();
    await this.pool.query(
      `INSERT INTO usuario_totp (usuario_id, secreto_cifrado) VALUES ($1, $2)
       ON CONFLICT (usuario_id) DO UPDATE SET secreto_cifrado = $2, ultimo_paso = 0, intentos_fallidos = 0, bloqueado_hasta = NULL`,
      [yo.usuarioId, this.cifrador.cifrar(secreto, contextoCampo('usuario', yo.usuarioId, 'totp'))],
    );
    const { rows } = await this.pool.query<{ cuenta: string }>(
      'SELECT coalesce(email, telefono) AS cuenta FROM usuario WHERE id = $1',
      [yo.usuarioId],
    );
    return { secreto, uri: uriOtpauth(secreto, rows[0]?.cuenta ?? yo.usuarioId, marca.nombre) };
  }

  /** Confirma con el primer código: activa el doble factor, entrega los códigos de recuperación y una sesión con 2FA. */
  async confirmar(yo: Identidad, codigo: string): Promise<Credenciales & { codigosRecuperacion: string[] }> {
    return this.enTransaccion(async (c) => {
      await this.comprobarTotp(c, yo.usuarioId, codigo, false);
      await c.query('UPDATE usuario_totp SET confirmado_en = now() WHERE usuario_id = $1', [yo.usuarioId]);
      await c.query('DELETE FROM codigo_recuperacion WHERE usuario_id = $1', [yo.usuarioId]);
      const codigos = Array.from({ length: REGLAS_2FA.codigosRecuperacion }, () => {
        const crudo = base32(randomBytes(7)).slice(0, 10);
        return `${crudo.slice(0, 5)}-${crudo.slice(5)}`;
      });
      for (const cr of codigos) {
        await c.query('INSERT INTO codigo_recuperacion (usuario_id, hash) VALUES ($1, $2)', [yo.usuarioId, huella(cr)]);
      }
      const credenciales = await this.sesionConMfa(c, yo.usuarioId);
      return { ...credenciales, codigosRecuperacion: codigos };
    });
  }

  /** Segundo paso del acceso: con el código TOTP (o uno de recuperación) se abre una sesión con 2FA. */
  async verificar(yo: Identidad, codigo: string): Promise<Credenciales> {
    return this.enTransaccion(async (c) => {
      if (/^\d{6}$/.test(codigo)) await this.comprobarTotp(c, yo.usuarioId, codigo, true);
      else await this.gastarRecuperacion(c, yo.usuarioId, codigo);
      return this.sesionConMfa(c, yo.usuarioId);
    });
  }

  async configurado(usuarioId: string): Promise<boolean> {
    const { rows } = await this.pool.query(
      'SELECT 1 FROM usuario_totp WHERE usuario_id = $1 AND confirmado_en IS NOT NULL',
      [usuarioId],
    );
    return rows.length > 0;
  }

  private async comprobarTotp(
    c: PoolClient,
    usuarioId: string,
    codigo: string,
    exigirConfirmado: boolean,
  ): Promise<void> {
    const { rows } = await c.query<{
      secreto_cifrado: string;
      confirmado_en: Date | null;
      ultimo_paso: string;
      intentos_fallidos: number;
      bloqueado: boolean;
    }>(
      `SELECT secreto_cifrado, confirmado_en, ultimo_paso, intentos_fallidos,
              coalesce(bloqueado_hasta > now(), false) AS bloqueado
         FROM usuario_totp WHERE usuario_id = $1 FOR UPDATE`,
      [usuarioId],
    );
    const t = rows[0];
    if (!t || (exigirConfirmado && !t.confirmado_en)) throw new ForbiddenException({ error: '2fa_no_configurado' });
    if (!exigirConfirmado && t.confirmado_en) throw new ConflictException({ error: '2fa_ya_configurado' });
    if (t.bloqueado) throw new HttpException({ error: 'demasiados_intentos' }, HttpStatus.TOO_MANY_REQUESTS);
    const secreto = this.cifrador.descifrar(t.secreto_cifrado, contextoCampo('usuario', usuarioId, 'totp'));
    const paso = verificarTotp(secreto, codigo, Number(t.ultimo_paso));
    if (paso === null) {
      const fallos = t.intentos_fallidos + 1;
      const bloquear = fallos >= REGLAS_2FA.maxFallos;
      // El fallo se guarda aunque la respuesta sea un error: se confirma aquí mismo.
      await c.query(
        `UPDATE usuario_totp SET intentos_fallidos = $2::int,
            bloqueado_hasta = CASE WHEN $3::boolean THEN now() + make_interval(mins => $4::int) END WHERE usuario_id = $1`,
        [usuarioId, bloquear ? 0 : fallos, bloquear, REGLAS_2FA.minutosBloqueo],
      );
      await c.query('COMMIT');
      await c.query('BEGIN');
      throw new ForbiddenException({ error: 'codigo_2fa_invalido' });
    }
    await c.query(
      'UPDATE usuario_totp SET ultimo_paso = $2, intentos_fallidos = 0, bloqueado_hasta = NULL WHERE usuario_id = $1',
      [usuarioId, paso],
    );
  }

  private async gastarRecuperacion(c: PoolClient, usuarioId: string, codigo: string): Promise<void> {
    const { rowCount } = await c.query(
      `UPDATE codigo_recuperacion SET usado_en = now() WHERE usuario_id = $1 AND hash = $2 AND usado_en IS NULL`,
      [usuarioId, huella(codigo)],
    );
    if (!rowCount) throw new ForbiddenException({ error: 'codigo_2fa_invalido' });
  }

  private async sesionConMfa(c: PoolClient, usuarioId: string): Promise<Credenciales> {
    const { rows } = await c.query<{ roles: Rol[] }>('SELECT roles FROM usuario WHERE id = $1', [usuarioId]);
    return this.sesiones.abrir(usuarioId, rows[0]!.roles, { mfa: true, cliente: c });
  }

  private async enTransaccion<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } catch (error) {
      await c.query('ROLLBACK');
      throw error;
    } finally {
      c.release();
    }
  }
}
