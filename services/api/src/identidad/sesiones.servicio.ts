import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { FIRMA_TOKENS, PG_POOL } from '../db/tokens';
import { type FirmaTokens, ROLES_PERSONAL, type Rol, SEGUNDOS_TOKEN_ACCESO } from './tokens';

export const DIAS_RENOVACION = 30;
/** Las sesiones del personal (con doble factor) duran menos. */
export const HORAS_RENOVACION_PERSONAL = 12;

export interface Credenciales {
  acceso: string;
  renovacion: string;
  expiraEnSegundos: number;
}

const huella = (token: string) => createHash('sha256').update(token).digest();

/**
 * Sesiones con token de renovación rotativo:
 * - Cada renovación entrega un token nuevo y gasta el anterior.
 * - Si alguien presenta un token ya gastado, se revoca toda la familia de la sesión
 *   (señal de que el token se copió) y hay que volver a entrar con código.
 * - Solo se guarda el hash del token.
 * El token de acceso dura 15 min y no se consulta en la base en cada petición (D-20).
 */
@Injectable()
export class SesionesServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(FIRMA_TOKENS) private readonly firma: FirmaTokens,
  ) {}

  async abrir(
    usuarioId: string,
    roles: Rol[],
    opciones: { mfa?: boolean; cliente?: PoolClient } = {},
  ): Promise<Credenciales> {
    return this.emitir(opciones.cliente ?? this.pool, usuarioId, roles, randomUUID(), opciones.mfa ?? false);
  }

  async renovar(token: string): Promise<Credenciales> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const { rows } = await cliente.query<{
        id: string;
        familia: string;
        usuario_id: string;
        usado_en: Date | null;
        revocado_en: Date | null;
        mfa: boolean;
        vencido: boolean;
        roles: Rol[];
        estado: string;
      }>(
        `SELECT s.id, s.familia, s.usuario_id, s.usado_en, s.revocado_en, s.mfa, s.expira_en <= now() AS vencido, u.roles, u.estado
           FROM sesion_renovacion s JOIN usuario u ON u.id = s.usuario_id
          WHERE s.hash = $1 FOR UPDATE OF s`,
        [huella(token)],
      );
      const s = rows[0];
      let error: string | null = null;
      if (!s || s.revocado_en || s.vencido) error = 'renovacion_invalida';
      else if (s.usado_en) {
        await this.revocarFamilia(cliente, s.familia, 'reutilizacion');
        error = 'reutilizacion_detectada';
      } else if (s.estado !== 'activo') {
        await this.revocarFamilia(cliente, s.familia, 'cuenta_no_activa');
        error = 'cuenta_no_activa';
      }
      if (error) {
        await cliente.query('COMMIT');
        throw new UnauthorizedException({ error });
      }
      await cliente.query('UPDATE sesion_renovacion SET usado_en = now() WHERE id = $1', [s!.id]);
      const nuevas = await this.emitir(cliente, s!.usuario_id, s!.roles, s!.familia, s!.mfa);
      await cliente.query('COMMIT');
      return nuevas;
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      cliente.release();
    }
  }

  /** Cerrar sesión: revoca la familia del token presentado (si existe). */
  async cerrar(token: string): Promise<void> {
    const { rows } = await this.pool.query<{ familia: string }>(
      'SELECT familia FROM sesion_renovacion WHERE hash = $1',
      [huella(token)],
    );
    if (rows[0]) await this.revocarFamilia(this.pool, rows[0].familia, 'cierre');
  }

  /** Revoca todas las sesiones de un usuario (suspensión, cambio de rol, petición del propio usuario). */
  async revocarTodas(usuarioId: string, motivo: string): Promise<number> {
    const r = await this.pool.query(
      `UPDATE sesion_renovacion SET revocado_en = now(), motivo_revocacion = $2
        WHERE usuario_id = $1 AND revocado_en IS NULL`,
      [usuarioId, motivo],
    );
    return r.rowCount ?? 0;
  }

  private async revocarFamilia(db: Pool | PoolClient, familia: string, motivo: string): Promise<void> {
    await db.query(
      `UPDATE sesion_renovacion SET revocado_en = now(), motivo_revocacion = $2 WHERE familia = $1 AND revocado_en IS NULL`,
      [familia, motivo],
    );
  }

  private async emitir(
    db: Pool | PoolClient,
    usuarioId: string,
    roles: Rol[],
    familia: string,
    mfa: boolean,
  ): Promise<Credenciales> {
    const renovacion = randomBytes(32).toString('base64url');
    const personal = roles.some((r) => ROLES_PERSONAL.includes(r));
    const horas = personal ? HORAS_RENOVACION_PERSONAL : DIAS_RENOVACION * 24;
    await db.query(
      `INSERT INTO sesion_renovacion (familia, usuario_id, hash, expira_en, mfa)
       VALUES ($1, $2, $3, now() + make_interval(hours => $4), $5)`,
      [familia, usuarioId, huella(renovacion), horas, mfa],
    );
    return {
      acceso: this.firma.emitir({ usuarioId, roles, sesion: familia, mfa }),
      renovacion,
      expiraEnSegundos: SEGUNDOS_TOKEN_ACCESO,
    };
  }
}
