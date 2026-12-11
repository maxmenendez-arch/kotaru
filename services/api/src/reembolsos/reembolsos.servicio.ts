import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Cancelacion } from '@e24/precios';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { ConfiguracionServicio } from '../configuracion/configuracion.servicio';
import { ContabilidadServicio } from '../contabilidad/contabilidad.servicio';
import { PG_POOL } from '../db/tokens';
import type { Identidad } from '../identidad/tokens';

export const pedirReembolso = z.object({
  solicitudId: z.uuid(),
  importeCentavos: z.number().int().positive(),
  motivo: z.string().trim().min(5).max(500),
});
export const resolverReembolso = z.object({ nota: z.string().trim().min(5).max(500) });
export const filtroReembolsos = z.object({
  estado: z.enum(['pendiente_aprobacion', 'ejecutado', 'rechazado']).optional(),
});

/** Quién pide un reembolso manual y quién puede dar la segunda aprobación. */
export const ROLES_PIDEN_REEMBOLSO = ['soporte', 'coordinador', 'finanzas', 'administrador'] as const;
export const ROLES_APRUEBAN_REEMBOLSO = ['finanzas', 'administrador'] as const;

/** ¿Hace falta una segunda persona? Solo por encima del umbral (igual al umbral, no). */
export function requiereDobleAprobacion(importeCentavos: number, umbralUsd: number): boolean {
  return importeCentavos > Math.round(umbralUsd * 100);
}

interface FilaReembolso {
  id: string;
  solicitud_id: string;
  pago_id: string;
  importe_centavos: number;
  estado: string;
  solicitado_por: string | null;
}

/**
 * Reembolsos de cobros con tarjeta (F1-21). Los de una cancelación salen de la política y se
 * asientan en la misma transacción que la cancelación; los manuales los pide el personal desde
 * el panel y, por encima del umbral de la configuración, esperan la aprobación de otra persona
 * de finanzas o administración. Todo queda en el libro y en la auditoría.
 */
@Injectable()
export class ReembolsosServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly contabilidad: ContabilidadServicio,
    private readonly configuracion: ConfiguracionServicio,
  ) {}

  /** Cobro con tarjeta confirmado de la solicitud (o el ya reembolsado del todo). */
  private async pago(c: PoolClient, solicitudId: string) {
    const { rows } = await c.query<{ id: string; importe_centavos: number }>(
      `SELECT id, importe_centavos FROM pago WHERE solicitud_id = $1 AND tipo = 'servicio' AND estado IN ('cobrado', 'reembolsado')
        ORDER BY cobrado_en LIMIT 1 FOR UPDATE`,
      [solicitudId],
    );
    return rows[0] ?? null;
  }

  /** Lo que aún se puede devolver: lo cobrado menos lo devuelto o pendiente de aprobar y lo retenido por cancelación. */
  private async disponible(c: PoolClient, solicitudId: string, importePago: number, excepto?: string) {
    const r = await c.query<{ comprometido: number }>(
      `SELECT coalesce(sum(importe_centavos), 0)::int AS comprometido FROM reembolso
        WHERE solicitud_id = $1 AND estado IN ('pendiente_aprobacion', 'ejecutado') AND id IS DISTINCT FROM $2`,
      [solicitudId, excepto ?? null],
    );
    const ret = await c.query<{ retenido: number }>(
      `SELECT coalesce(sum(m.importe_centavos), 0)::int AS retenido FROM asiento a
         JOIN movimiento_contable m ON m.asiento_id = a.id AND m.cuenta_id = 'anticipos_clientes'
        WHERE a.tipo = 'cancelacion' AND a.referencia = $1`,
      [solicitudId],
    );
    return importePago - r.rows[0]!.comprometido - ret.rows[0]!.retenido;
  }

  /**
   * Aplica en el libro la cancelación de una solicitud pagada con tarjeta, dentro de la
   * transacción de la cancelación: devuelve al cliente lo que diga la política y reparte lo
   * retenido entre el prestador del primer turno (si había alguien asignado) y la plataforma.
   */
  async deCancelacion(c: PoolClient, solicitudId: string, cancelacion: Cancelacion, actorId: string | null) {
    const pago = await this.pago(c, solicitudId);
    if (!pago) return { reembolsoId: null, reembolsoCentavos: 0, compensacionPrestadorCentavos: 0 };
    const devolver = Math.min(cancelacion.reembolsoCentavos, pago.importe_centavos);
    const retenido = pago.importe_centavos - devolver;
    let reembolsoId: string | null = null;
    if (devolver > 0) {
      reembolsoId = (
        await c.query<{ id: string }>(
          `INSERT INTO reembolso (solicitud_id, pago_id, origen, importe_centavos, motivo, estado, solicitado_por, resuelto_en)
           VALUES ($1, $2, 'cancelacion', $3, $4, 'ejecutado', $5, now()) RETURNING id`,
          [
            solicitudId,
            pago.id,
            devolver,
            `cancelación con ${Math.round(cancelacion.tramo.cargo * 100)} % de cargo`,
            actorId,
          ],
        )
      ).rows[0]!.id;
      await this.contabilidad.reembolso({ clave: `cancelacion:${solicitudId}`, pagoId: pago.id, importe: devolver }, c);
    }
    let compensacion = 0;
    if (retenido > 0) {
      const prestador =
        (
          await c.query<{ prestador_id: string | null }>(
            `SELECT prestador_id FROM turno WHERE solicitud_id = $1 ORDER BY inicio LIMIT 1`,
            [solicitudId],
          )
        ).rows[0]?.prestador_id ?? null;
      compensacion = prestador ? Math.min(cancelacion.compensacionPrestadorCentavos, retenido) : 0;
      await this.contabilidad.cancelacion({ solicitudId, retenido, prestadorId: prestador, compensacion }, c);
    }
    if (devolver === pago.importe_centavos)
      await c.query(`UPDATE pago SET estado = 'reembolsado', actualizado_en = now() WHERE id = $1`, [pago.id]);
    return { reembolsoId, reembolsoCentavos: devolver, compensacionPrestadorCentavos: compensacion };
  }

  /** Reembolso manual total o parcial desde el panel. Por encima del umbral queda esperando otra aprobación. */
  async pedir(yo: Identidad, d: z.infer<typeof pedirReembolso>) {
    const { umbralDobleAprobacionUsd } = await this.configuracion.obtener('reembolsos');
    return this.enTransaccion(async (c) => {
      const s = await c.query('SELECT 1 FROM solicitud WHERE id = $1 FOR UPDATE', [d.solicitudId]);
      if (!s.rowCount) throw new NotFoundException({ error: 'solicitud_no_encontrada' });
      const pago = await this.pago(c, d.solicitudId);
      if (!pago) throw new ConflictException({ error: 'sin_cobro_con_tarjeta' });
      const disponible = await this.disponible(c, d.solicitudId, pago.importe_centavos);
      if (d.importeCentavos > disponible)
        throw new ConflictException({
          error: 'importe_excede_lo_cobrado',
          disponibleCentavos: Math.max(disponible, 0),
        });
      const doble = requiereDobleAprobacion(d.importeCentavos, umbralDobleAprobacionUsd);
      const fila = (
        await c.query<FilaReembolso>(
          `INSERT INTO reembolso (solicitud_id, pago_id, origen, importe_centavos, motivo, estado, doble_aprobacion,
                                  solicitado_por, resuelto_en)
           VALUES ($1, $2, 'manual', $3, $4, $5, $6, $7, CASE WHEN $6 THEN NULL ELSE now() END) RETURNING *`,
          [
            d.solicitudId,
            pago.id,
            d.importeCentavos,
            d.motivo,
            doble ? 'pendiente_aprobacion' : 'ejecutado',
            doble,
            yo.usuarioId,
          ],
        )
      ).rows[0]!;
      if (!doble) await this.ejecutar(c, fila);
      await this.auditar(c, yo, doble ? 'pedir_reembolso' : 'reembolsar', fila.id, {
        solicitudId: d.solicitudId,
        importeCentavos: d.importeCentavos,
        motivo: d.motivo,
      });
      return {
        id: fila.id,
        estado: fila.estado,
        requiereDobleAprobacion: doble,
        umbralCentavos: Math.round(umbralDobleAprobacionUsd * 100),
      };
    });
  }

  /** Segunda aprobación: otra persona de finanzas o administración; nunca quien lo pidió. */
  async aprobar(yo: Identidad, id: string, nota: string) {
    return this.enTransaccion(async (c) => {
      const r = await this.pendiente(c, id);
      if (r.solicitado_por === yo.usuarioId) throw new ForbiddenException({ error: 'aprobacion_de_otra_persona' });
      const pago = await this.pago(c, r.solicitud_id);
      if (!pago) throw new ConflictException({ error: 'sin_cobro_con_tarjeta' });
      const disponible = await this.disponible(c, r.solicitud_id, pago.importe_centavos, r.id);
      if (r.importe_centavos > disponible)
        throw new ConflictException({
          error: 'importe_excede_lo_cobrado',
          disponibleCentavos: Math.max(disponible, 0),
        });
      await c.query(
        `UPDATE reembolso SET estado = 'ejecutado', aprobado_por = $2, nota_resolucion = $3, resuelto_en = now() WHERE id = $1`,
        [id, yo.usuarioId, nota],
      );
      await this.ejecutar(c, r);
      await this.auditar(c, yo, 'aprobar_reembolso', id, { importeCentavos: r.importe_centavos, nota });
      return { id, estado: 'ejecutado' };
    });
  }

  async rechazar(yo: Identidad, id: string, nota: string) {
    return this.enTransaccion(async (c) => {
      await this.pendiente(c, id);
      await c.query(
        `UPDATE reembolso SET estado = 'rechazado', aprobado_por = NULL, nota_resolucion = $2, resuelto_en = now() WHERE id = $1`,
        [id, nota],
      );
      await this.auditar(c, yo, 'rechazar_reembolso', id, { nota });
      return { id, estado: 'rechazado' };
    });
  }

  async listar(estado?: string, solicitudId?: string) {
    const { rows } = await this.pool.query(
      `SELECT r.id, r.solicitud_id AS "solicitudId", r.origen, r.importe_centavos AS "importeCentavos", r.motivo,
              r.estado, r.doble_aprobacion AS "dobleAprobacion", r.solicitado_por AS "solicitadoPor",
              r.aprobado_por AS "aprobadoPor", r.nota_resolucion AS "notaResolucion", r.creado_en AS "creadoEn",
              r.resuelto_en AS "resueltoEn"
         FROM reembolso r
        WHERE ($1::text IS NULL OR r.estado = $1) AND ($2::uuid IS NULL OR r.solicitud_id = $2)
        ORDER BY r.creado_en DESC LIMIT 200`,
      [estado ?? null, solicitudId ?? null],
    );
    return rows;
  }

  private async pendiente(c: PoolClient, id: string) {
    const { rows } = await c.query<FilaReembolso>('SELECT * FROM reembolso WHERE id = $1 FOR UPDATE', [id]);
    const r = rows[0];
    if (!r) throw new NotFoundException({ error: 'reembolso_no_encontrado' });
    if (r.estado !== 'pendiente_aprobacion')
      throw new ConflictException({ error: 'reembolso_ya_resuelto', estado: r.estado });
    return r;
  }

  /** Asiento del reembolso; si el servicio ya se pagó al prestador, lo asume la plataforma. */
  private async ejecutar(c: PoolClient, r: FilaReembolso) {
    const ganado = await c.query(
      `SELECT 1 FROM asiento a JOIN turno t ON a.referencia = t.id::text
        WHERE a.tipo = 'ganancia' AND t.solicitud_id = $1 LIMIT 1`,
      [r.solicitud_id],
    );
    await this.contabilidad.reembolso(
      {
        clave: `manual:${r.id}`,
        pagoId: r.pago_id,
        importe: r.importe_centavos,
        desde: ganado.rowCount ? 'ajustes' : 'anticipos',
      },
      c,
    );
    const pago = (
      await c.query<{ importe_centavos: number }>('SELECT importe_centavos FROM pago WHERE id = $1', [r.pago_id])
    ).rows[0]!;
    const devuelto = (
      await c.query<{ s: number }>(
        `SELECT coalesce(sum(importe_centavos), 0)::int AS s FROM reembolso WHERE pago_id = $1 AND estado = 'ejecutado'`,
        [r.pago_id],
      )
    ).rows[0]!.s;
    if (devuelto >= pago.importe_centavos)
      await c.query(`UPDATE pago SET estado = 'reembolsado', actualizado_en = now() WHERE id = $1`, [r.pago_id]);
  }

  private async auditar(c: PoolClient, yo: Identidad, accion: string, id: string, valor: object) {
    await c.query(
      `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, valor_nuevo)
       VALUES ($1, $2, $3, 'reembolso', $4, $5::jsonb)`,
      [yo.usuarioId, yo.roles.join(','), accion, id, JSON.stringify(valor)],
    );
  }

  private async enTransaccion<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  }
}
