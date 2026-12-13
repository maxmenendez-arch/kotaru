import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../db/tokens';
import type { Identidad } from '../identidad/tokens';

/** Alertas que atiende la coordinación (SOS, incidencia crítica y retraso de check-in). */
export const TIPOS_ALERTA_OPERACION = ['sos', 'incidencia_critica', 'retraso_checkin'] as const;
/** Alertas de finanzas (diferencias de la conciliación diaria). */
export const TIPOS_ALERTA_FINANZAS = ['conciliacion'] as const;

const ROLES_OPERACION = ['coordinador', 'soporte', 'administrador'];
const ROLES_FINANZAS = ['finanzas', 'administrador'];

/** Tipos de alerta que ve cada rol del personal: coordinación y soporte las de operaciones, finanzas las suyas. */
export function tiposAlertaVisibles(roles: readonly string[]): string[] {
  const tipos: string[] = [];
  if (roles.some((r) => ROLES_OPERACION.includes(r))) tipos.push(...TIPOS_ALERTA_OPERACION);
  if (roles.some((r) => ROLES_FINANZAS.includes(r))) tipos.push(...TIPOS_ALERTA_FINANZAS);
  return tipos;
}

/** Rol que firma la auditoría: el primero del personal que puede ver ese tipo de alerta. */
export function rolParaAlerta(roles: readonly string[], tipo: string): string | null {
  const candidatos = (TIPOS_ALERTA_FINANZAS as readonly string[]).includes(tipo) ? ROLES_FINANZAS : ROLES_OPERACION;
  return roles.find((r) => candidatos.includes(r)) ?? null;
}

export interface Alerta {
  id: string;
  tipo: string;
  referencia: string;
  mensaje: string;
  creadaEn: string;
}

/** Orden: SOS primero, después incidencias críticas, retrasos y conciliación; dentro de cada tipo, lo más nuevo arriba. */
const ORDEN_TIPO = `CASE tipo WHEN 'sos' THEN 0 WHEN 'incidencia_critica' THEN 1 WHEN 'retraso_checkin' THEN 2 ELSE 3 END`;

@Injectable()
export class AlertasServicio {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Alertas sin ver de los tipos indicados (como mucho 100). */
  async sinVer(tipos: readonly string[]): Promise<Alerta[]> {
    if (tipos.length === 0) return [];
    const { rows } = await this.pool.query<Alerta>(
      `SELECT id::text, tipo, referencia, mensaje, creada_en AS "creadaEn" FROM alerta_operaciones
        WHERE vista_en IS NULL AND tipo = ANY ($1::text[])
        ORDER BY ${ORDEN_TIPO}, creada_en DESC LIMIT 100`,
      [tipos],
    );
    return rows;
  }

  /** Las alertas sin ver que le tocan a quien pregunta, según sus roles. */
  listar(yo: Identidad) {
    return this.sinVer(tiposAlertaVisibles(yo.roles));
  }

  /**
   * Marca una alerta como vista (una sola vez; la segunda devuelve la primera marca) y lo audita como
   * `alerta_vista`. Solo la ve y la marca quien puede ver su tipo.
   */
  async marcarVista(yo: Identidad, id: string, ip?: string) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const { rows } = await c.query<{ tipo: string; vista_en: Date | null; vista_por: string | null }>(
        `SELECT tipo, vista_en, vista_por FROM alerta_operaciones WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const a = rows[0];
      if (!a) throw new NotFoundException({ error: 'alerta_no_encontrada' });
      const rol = rolParaAlerta(yo.roles, a.tipo);
      if (!rol) throw new ForbiddenException({ error: 'alerta_ajena' });
      if (a.vista_en) {
        await c.query('COMMIT');
        return { id, tipo: a.tipo, vistaEn: a.vista_en.toISOString(), vistaPor: a.vista_por, yaVista: true };
      }
      const r = await c.query<{ vista_en: Date }>(
        `UPDATE alerta_operaciones SET vista_en = now(), vista_por = $2 WHERE id = $1 RETURNING vista_en`,
        [id, yo.usuarioId],
      );
      await c.query(
        `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, valor_nuevo, ip)
         VALUES ($1, $2, 'alerta_vista', 'alerta_operaciones', $3, $4::jsonb, $5)`,
        [yo.usuarioId, rol, id, JSON.stringify({ tipo: a.tipo }), ip ?? null],
      );
      await c.query('COMMIT');
      return { id, tipo: a.tipo, vistaEn: r.rows[0]!.vista_en.toISOString(), vistaPor: yo.usuarioId, yaVista: false };
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  }
}
