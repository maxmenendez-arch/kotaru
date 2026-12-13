import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { BadRequestException, ConflictException, GoneException, Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { PG_POOL } from '../db/tokens';
import { DobleFactorServicio } from './doble-factor.servicio';
import { SesionesServicio } from './sesiones.servicio';
import type { Identidad, Rol } from './tokens';
import { base32 } from './totp';

/** Reglas del código de alta del primer administrador (D-96). */
export const REGLAS_ALTA_ADMIN = { horasValidez: 24, intentos: 5 } as const;

/** Código en grupos de 4 (80 bits, base32): «ABCD-EFGH-JKLM-NPQR». Sin espacios ni distinción de mayúsculas. */
export const codigoAltaAdmin = z
  .object({ codigo: z.string().trim().min(16).max(40) })
  .transform(({ codigo }) => normalizarCodigoAlta(codigo));

export function normalizarCodigoAlta(codigo: string): string {
  return codigo.toUpperCase().replace(/[^A-Z2-7]/g, '');
}

export function nuevoCodigoAlta(): string {
  const crudo = base32(randomBytes(10)).slice(0, 16);
  return crudo.match(/.{4}/g)!.join('-');
}

const huella = (codigo: string) => createHash('sha256').update(normalizarCodigoAlta(codigo)).digest();

/** Candado de la base para que dos canjes no den dos administradores. */
const CANDADO = 0x0e24ad01;

/**
 * Alta de la primera cuenta de administración (D-96). Sin ninguna cuenta `administrador` no hay forma de
 * entrar a «Catálogo», «Auditoría» ni la configuración. Al arrancar, la API genera un código de un solo uso
 * (24 h, 5 intentos), guarda su huella y lo escribe en su registro (como la contraseña de la vista
 * previa): solo lo lee quien entra a hPanel. Canjearlo con una sesión abierta da el rol a esa cuenta, que
 * después configura el doble factor como todo el personal. En cuanto hay un administrador, no se genera más.
 */
@Injectable()
export class AdministradorInicialServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly sesiones: SesionesServicio,
    private readonly dobleFactor: DobleFactorServicio,
  ) {}

  private async hayAdministrador(c: Pool | PoolClient): Promise<boolean> {
    const r = await c.query(`SELECT 1 FROM usuario WHERE 'administrador' = ANY (roles) AND baja_en IS NULL LIMIT 1`);
    return (r.rowCount ?? 0) > 0;
  }

  /** Al arrancar: si no hay administrador, un código nuevo (anula el anterior). Devuelve el código o null. */
  async preparar(ahora = Date.now()): Promise<string | null> {
    if (await this.hayAdministrador(this.pool)) return null;
    const codigo = nuevoCodigoAlta();
    await this.pool.query(
      `INSERT INTO alta_administrador (id, codigo_hash, creado_en, expira_en) VALUES (1, $1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET codigo_hash = $1, creado_en = $2, expira_en = $3, intentos_fallidos = 0,
                                      usado_en = NULL, usado_por = NULL`,
      [huella(codigo), new Date(ahora), new Date(ahora + REGLAS_ALTA_ADMIN.horasValidez * 3_600_000)],
    );
    return codigo;
  }

  /**
   * Canjea el código: la cuenta de la sesión pasa a `administrador` (auditado `alta_administrador_inicial`)
   * y recibe una sesión nueva con ese rol, todavía sin doble factor, para configurarlo en el panel.
   */
  async canjear(yo: Identidad, codigo: string, ip?: string, ahora = Date.now()) {
    const c = await this.pool.connect();
    let fallo = false;
    try {
      await c.query('BEGIN');
      await c.query('SELECT pg_advisory_xact_lock($1)', [CANDADO]);
      if (await this.hayAdministrador(c)) throw new ConflictException({ error: 'ya_hay_administrador' });
      const { rows } = await c.query<{
        codigo_hash: Buffer;
        expira_en: Date;
        intentos_fallidos: number;
        usado_en: Date | null;
      }>(`SELECT codigo_hash, expira_en, intentos_fallidos, usado_en FROM alta_administrador WHERE id = 1 FOR UPDATE`);
      const fila = rows[0];
      if (!fila || fila.usado_en || fila.expira_en.getTime() <= ahora)
        throw new GoneException({ error: 'codigo_alta_no_vigente' });
      if (fila.intentos_fallidos >= REGLAS_ALTA_ADMIN.intentos)
        throw new GoneException({ error: 'codigo_alta_bloqueado' });
      const dado = huella(codigo);
      if (dado.length !== fila.codigo_hash.length || !timingSafeEqual(dado, fila.codigo_hash)) {
        fallo = true;
        throw new BadRequestException({ error: 'codigo_alta_incorrecto' });
      }
      const u = await c.query<{ roles: Rol[] }>(
        `UPDATE usuario SET roles = array_append(roles, 'administrador'), actualizado_en = now()
          WHERE id = $1 AND baja_en IS NULL AND NOT ('administrador' = ANY (roles)) RETURNING roles`,
        [yo.usuarioId],
      );
      const roles = u.rows[0]?.roles;
      if (!roles) throw new ConflictException({ error: 'cuenta_no_valida' });
      await c.query(`UPDATE alta_administrador SET usado_en = $2, usado_por = $1 WHERE id = 1`, [
        yo.usuarioId,
        new Date(ahora),
      ]);
      await c.query(
        `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, valor_anterior, valor_nuevo, ip)
         VALUES ($1::uuid, 'administrador', 'alta_administrador_inicial', 'usuario', $1::text, $2::jsonb, $3::jsonb, $4)`,
        [
          yo.usuarioId,
          JSON.stringify({ roles: roles.filter((r) => r !== 'administrador') }),
          JSON.stringify({ roles }),
          ip ?? null,
        ],
      );
      const credenciales = await this.sesiones.abrir(yo.usuarioId, roles, { cliente: c });
      await c.query('COMMIT');
      return {
        roles,
        requiere2fa: true,
        tiene2fa: await this.dobleFactor.configurado(yo.usuarioId),
        ...credenciales,
      };
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      // El fallo cuenta después de deshacer (la fila estaba bloqueada en la transacción).
      if (fallo)
        await this.pool.query('UPDATE alta_administrador SET intentos_fallidos = intentos_fallidos + 1 WHERE id = 1');
      throw error;
    } finally {
      c.release();
    }
  }
}
