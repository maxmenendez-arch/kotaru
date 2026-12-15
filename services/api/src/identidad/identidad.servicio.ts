import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { normalizarTelefono } from '@e24/esquemas';
import type { Pool, PoolClient } from 'pg';
import type { Entorno } from '../config/entorno';
import { ENTORNO, NOTIFICADOR, PG_POOL } from '../db/tokens';
import type { Notificador } from '../notificaciones/notificador';
import type { Rol } from './tokens';

export const REGLAS_CODIGO = {
  digitos: 6,
  minutosValidez: 10,
  maxIntentos: 5,
  maxCodigosPorVentana: 3,
  minutosVentana: 15,
} as const;

export interface Destino {
  destino: string;
  canal: 'sms' | 'email';
}

export interface UsuarioPublico {
  id: string;
  roles: Rol[];
  idioma: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Teléfono (+53 o extranjero) o email; devuelve el destino normalizado y su canal. */
export function normalizarDestino(entrada: string): Destino | null {
  const limpio = entrada.trim();
  if (limpio.includes('@')) {
    const email = limpio.toLowerCase();
    return EMAIL.test(email) && email.length <= 254 ? { destino: email, canal: 'email' } : null;
  }
  const telefono = normalizarTelefono(limpio);
  return telefono ? { destino: telefono, canal: 'sms' } : null;
}

/**
 * Acceso con código de un solo uso por SMS o email.
 * - El código (6 dígitos) solo se guarda como HMAC; nunca en claro ni en los logs.
 * - Caduca a los 10 minutos; 5 intentos fallidos lo anulan; pedir uno nuevo anula el anterior.
 * - Máximo 3 códigos por destino cada 15 minutos.
 * - La respuesta a «pedir código» es la misma exista o no la cuenta (no revela quién está registrado).
 */
/**
 * Direcciones de demostración (D-32): cualquier email de `demo.enfermera24.com`, un dominio
 * propio sin buzones. Solo con ellas, y nunca en producción, la vista previa muestra el código
 * en pantalla mientras no haya SMS ni email reales. Ningún teléfono ni email de verdad entra aquí.
 */
export const DOMINIO_DEMO = 'demo.enfermera24.com';
export function esDestinoDemo(destino: string): boolean {
  return destino.toLowerCase().endsWith(`@${DOMINIO_DEMO}`);
}

@Injectable()
export class IdentidadServicio {
  private readonly claveHmac: Buffer;
  /** D-32: fuera de producción y con el notificador simulado, el código de una dirección de demostración se devuelve. */
  private readonly codigoVisibleDemo: boolean;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(NOTIFICADOR) private readonly notificador: Notificador,
    @Inject(ENTORNO) entorno: Entorno,
  ) {
    this.codigoVisibleDemo = entorno.E24_ENTORNO !== 'produccion' && notificador.nombre === 'simulado';
    this.claveHmac = createHmac('sha256', 'e24-codigo-acceso')
      .update(entorno.E24_SECRETO_JWT ?? 'solo-desarrollo')
      .digest();
  }

  private huella(destino: string, codigo: string): Buffer {
    return createHmac('sha256', this.claveHmac).update(`${destino}|${codigo}`).digest();
  }

  async solicitarCodigo(
    entrada: string,
    idioma: 'es-CU' | 'en' = 'es-CU',
  ): Promise<Destino & { expiraEnSegundos: number; codigoDemo?: string; vistaPrevia: boolean }> {
    const d = normalizarDestino(entrada);
    if (!d) throw new BadRequestException({ error: 'destino_invalido' });
    const codigo = String(randomInt(0, 10 ** REGLAS_CODIGO.digitos)).padStart(REGLAS_CODIGO.digitos, '0');

    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      // Serializa las peticiones del mismo destino para que el límite no se salte en paralelo.
      await cliente.query('SELECT pg_advisory_xact_lock(hashtext($1))', [d.destino]);
      const { rows } = await cliente.query<{ n: string }>(
        `SELECT count(*) AS n FROM codigo_acceso WHERE destino = $1 AND creado_en > now() - make_interval(mins => $2)`,
        [d.destino, REGLAS_CODIGO.minutosVentana],
      );
      if (Number(rows[0]!.n) >= REGLAS_CODIGO.maxCodigosPorVentana) {
        throw new HttpException({ error: 'demasiados_codigos' }, HttpStatus.TOO_MANY_REQUESTS);
      }
      await cliente.query(
        `UPDATE codigo_acceso SET anulado_en = now() WHERE destino = $1 AND usado_en IS NULL AND anulado_en IS NULL`,
        [d.destino],
      );
      await cliente.query(
        `INSERT INTO codigo_acceso (destino, canal, hash, expira_en) VALUES ($1, $2, $3, now() + make_interval(mins => $4))`,
        [d.destino, d.canal, this.huella(d.destino, codigo), REGLAS_CODIGO.minutosValidez],
      );
      await cliente.query('COMMIT');
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }

    await this.notificador.enviar({
      canal: d.canal,
      destino: d.destino,
      plantilla: 'codigo_acceso',
      datos: { codigo },
      idioma,
    });
    const demo = this.codigoVisibleDemo && esDestinoDemo(d.destino);
    return {
      ...d,
      expiraEnSegundos: REGLAS_CODIGO.minutosValidez * 60,
      // Vista previa (D-114): ningún código sale de verdad; la app avisa si el destino no es de prueba.
      vistaPrevia: this.codigoVisibleDemo,
      ...(demo ? { codigoDemo: codigo } : {}),
    };
  }

  async verificarCodigo(entrada: string, codigo: string): Promise<{ usuario: UsuarioPublico; nuevo: boolean }> {
    const d = normalizarDestino(entrada);
    if (!d || !/^\d{6}$/.test(codigo)) throw new UnauthorizedException({ error: 'codigo_invalido' });

    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const { rows } = await cliente.query<{ id: string; hash: Buffer; intentos: number }>(
        `SELECT id, hash, intentos FROM codigo_acceso
          WHERE destino = $1 AND usado_en IS NULL AND anulado_en IS NULL AND expira_en > now()
          ORDER BY creado_en DESC LIMIT 1 FOR UPDATE`,
        [d.destino],
      );
      const fila = rows[0];
      if (!fila) {
        await cliente.query('COMMIT');
        throw new UnauthorizedException({ error: 'codigo_invalido' });
      }
      const correcto = timingSafeEqual(fila.hash, this.huella(d.destino, codigo));
      if (!correcto) {
        const intentos = fila.intentos + 1;
        await cliente.query(
          `UPDATE codigo_acceso SET intentos = $2::int, anulado_en = CASE WHEN $2::int >= $3::int THEN now() END WHERE id = $1`,
          [fila.id, intentos, REGLAS_CODIGO.maxIntentos],
        );
        await cliente.query('COMMIT');
        if (intentos >= REGLAS_CODIGO.maxIntentos) {
          throw new HttpException({ error: 'demasiados_intentos' }, HttpStatus.TOO_MANY_REQUESTS);
        }
        throw new UnauthorizedException({ error: 'codigo_invalido' });
      }
      await cliente.query('UPDATE codigo_acceso SET usado_en = now() WHERE id = $1', [fila.id]);
      const resultado = await this.buscarOCrearUsuario(cliente, d);
      await cliente.query('COMMIT');
      return resultado;
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      cliente.release();
    }
  }

  private async buscarOCrearUsuario(
    cliente: PoolClient,
    d: Destino,
  ): Promise<{ usuario: UsuarioPublico; nuevo: boolean }> {
    const columna = d.canal === 'sms' ? 'telefono' : 'email';
    const existente = await cliente.query<UsuarioPublico & { estado: string }>(
      `SELECT id, roles, idioma, estado FROM usuario WHERE ${columna} = $1`,
      [d.destino],
    );
    const u = existente.rows[0];
    if (u) {
      if (u.estado !== 'activo') throw new UnauthorizedException({ error: 'cuenta_no_activa' });
      return { usuario: { id: u.id, roles: u.roles, idioma: u.idioma }, nuevo: false };
    }
    const pais = d.canal === 'sms' && d.destino.startsWith('+53') ? 'CU' : null;
    const creado = await cliente.query<UsuarioPublico>(
      `INSERT INTO usuario (roles, ${columna}, pais) VALUES ('{cliente}', $1, $2) RETURNING id, roles, idioma`,
      [d.destino, pais],
    );
    return { usuario: creado.rows[0]!, nuevo: true };
  }
}
