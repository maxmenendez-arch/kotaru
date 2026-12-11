import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { type Excepcion, type Intervalo, type ReglaSemanal, expandirDisponibilidad } from '@e24/asignacion';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { PG_POOL } from '../db/tokens';
import type { Identidad } from '../identidad/tokens';

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const reglasSemanales = z.object({
  reglas: z.array(z.object({ dia: z.number().int().min(1).max(7), desde: HHMM, hasta: HHMM })).max(28),
});
export const nuevaExcepcion = z
  .object({
    tipo: z.enum(['bloqueo', 'extra']),
    inicio: z.iso.datetime({ offset: true }),
    fin: z.iso.datetime({ offset: true }),
    motivo: z.string().max(200).optional(),
  })
  .refine((e) => Date.parse(e.fin) > Date.parse(e.inicio), { message: 'fin debe ser posterior a inicio' });

const DIA = 86_400_000;

/**
 * Disponibilidad de cada prestador: su semana tipo (hora local de La Habana) más bloqueos
 * (enfermedad, viaje, otro trabajo) y extras puntuales. El motor de asignación la recibe ya
 * expandida en ventanas reales; el descanso y el máximo semanal los comprueba el motor.
 */
@Injectable()
export class DisponibilidadServicio {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async fijarSemana(yo: Identidad, reglas: ReglaSemanal[]) {
    await this.exigirPrestador(yo.usuarioId);
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('DELETE FROM disponibilidad_regla WHERE prestador_id = $1', [yo.usuarioId]);
      for (const r of reglas) {
        await c.query('INSERT INTO disponibilidad_regla (prestador_id, dia, desde, hasta) VALUES ($1, $2, $3, $4)', [
          yo.usuarioId,
          r.dia,
          r.desde,
          r.hasta,
        ]);
      }
      await c.query('COMMIT');
    } catch (error) {
      await c.query('ROLLBACK');
      throw error;
    } finally {
      c.release();
    }
    return { reglas: reglas.length };
  }

  async agregarExcepcion(yo: Identidad, e: z.infer<typeof nuevaExcepcion>) {
    await this.exigirPrestador(yo.usuarioId);
    const { rows } = await this.pool.query<{ id: string }>(
      `INSERT INTO disponibilidad_excepcion (prestador_id, tipo, inicio, fin, motivo) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [yo.usuarioId, e.tipo, e.inicio, e.fin, e.motivo ?? null],
    );
    return { id: rows[0]!.id };
  }

  async quitarExcepcion(yo: Identidad, id: string) {
    if (!z.uuid().safeParse(id).success) throw new NotFoundException({ error: 'excepcion_no_encontrada' });
    const r = await this.pool.query('DELETE FROM disponibilidad_excepcion WHERE id = $1 AND prestador_id = $2', [
      id,
      yo.usuarioId,
    ]);
    if (!r.rowCount) throw new NotFoundException({ error: 'excepcion_no_encontrada' });
  }

  /** Semana tipo, excepciones y ventanas reales de los próximos `dias` días. */
  async resumen(prestadorId: string, ahora = Date.now(), dias = 14) {
    const [reglas, excepciones] = await Promise.all([
      this.reglas(prestadorId),
      this.excepciones(prestadorId, ahora, ahora + dias * DIA),
    ]);
    return {
      reglas,
      excepciones: excepciones.map((e) => ({
        ...e,
        inicio: new Date(e.inicio).toISOString(),
        fin: new Date(e.fin).toISOString(),
      })),
      ventanas: expandirDisponibilidad(reglas, excepciones, ahora, ahora + dias * DIA).map((v) => ({
        inicio: new Date(v.inicio).toISOString(),
        fin: new Date(v.fin).toISOString(),
      })),
    };
  }

  /** Lo que usa el motor de asignación. */
  /** `db`: la conexión de la transacción en curso, para no pedir otra al pool (evita bloqueos bajo carga). */
  async ventanas(
    prestadorId: string,
    desde: number,
    hasta: number,
    db: Pool | PoolClient = this.pool,
  ): Promise<Intervalo[]> {
    if (hasta <= desde || hasta - desde > 62 * DIA) throw new BadRequestException({ error: 'rango_invalido' });
    const reglas = await this.reglas(prestadorId, db);
    const excepciones = await this.excepciones(prestadorId, desde, hasta, db);
    return expandirDisponibilidad(reglas, excepciones, desde, hasta);
  }

  /** Horas declaradas en un periodo (para el modo de equidad proporcional). */
  async horasDeclaradas(
    prestadorId: string,
    desde: number,
    hasta: number,
    db: Pool | PoolClient = this.pool,
  ): Promise<number> {
    return (await this.ventanas(prestadorId, desde, hasta, db)).reduce((s, v) => s + (v.fin - v.inicio) / 3_600_000, 0);
  }

  private async reglas(prestadorId: string, db: Pool | PoolClient = this.pool): Promise<ReglaSemanal[]> {
    const { rows } = await db.query<ReglaSemanal>(
      'SELECT dia, desde, hasta FROM disponibilidad_regla WHERE prestador_id = $1 ORDER BY dia, desde',
      [prestadorId],
    );
    return rows;
  }

  private async excepciones(
    prestadorId: string,
    desde: number,
    hasta: number,
    db: Pool | PoolClient = this.pool,
  ): Promise<Array<Excepcion & { id: string; motivo: string | null }>> {
    const { rows } = await db.query<{
      id: string;
      tipo: 'bloqueo' | 'extra';
      inicio: Date;
      fin: Date;
      motivo: string | null;
    }>(
      `SELECT id, tipo, inicio, fin, motivo FROM disponibilidad_excepcion
        WHERE prestador_id = $1 AND fin > $2 AND inicio < $3 ORDER BY inicio`,
      [prestadorId, new Date(desde), new Date(hasta)],
    );
    return rows.map((r) => ({
      id: r.id,
      tipo: r.tipo,
      inicio: r.inicio.getTime(),
      fin: r.fin.getTime(),
      motivo: r.motivo,
    }));
  }

  private async exigirPrestador(usuarioId: string) {
    const { rows } = await this.pool.query('SELECT estado FROM prestador WHERE usuario_id = $1', [usuarioId]);
    if (!rows[0]) throw new NotFoundException({ error: 'sin_solicitud_de_prestador' });
  }
}
