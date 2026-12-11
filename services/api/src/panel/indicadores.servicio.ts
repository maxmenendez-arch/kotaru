import { informeEquidad } from '@e24/asignacion';
import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../db/tokens';
import { DisponibilidadServicio } from '../prestadores/disponibilidad.servicio';
import { MINUTOS_CHECKIN_TARDIO } from './panel.servicio';
import { fraccion, indicador, mediana, type Indicador } from './indicadores';

const DIA = 86_400_000;
/** Ventana de la recompra y de la fuga: 60 días, como el indicador de la especificación. */
export const DIAS_RECOMPRA = 60;

/** Primer paso de cada solicitud a «buscando»: el momento en que quedó pagada (o confirmada en efectivo). */
const PAGADAS = `SELECT solicitud_id, min(creado_en) AS pagada_en FROM transicion_solicitud WHERE a = 'buscando' GROUP BY solicitud_id`;

/**
 * Indicadores clave del panel (F1-34). Todo se calcula al vuelo con consultas de solo lectura
 * sobre las tablas de operación; con 1.000 turnos al día sigue siendo barato. Definiciones: D-58.
 */
@Injectable()
export class IndicadoresServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly disponibilidad: DisponibilidadServicio,
  ) {}

  async calcular(desde: number, hasta: number, ahora = Date.now()) {
    const d = new Date(desde);
    const h = new Date(hasta);
    const corte = new Date(Math.min(hasta, ahora));
    const duracion = hasta - desde;
    const [recompra, cobertura, equidad, tiempo, puntualidad, noPresentados, sustitucion, calificacion] =
      await Promise.all([
        this.recompra(desde, hasta),
        this.cobertura(d, h),
        this.equidad(desde, hasta),
        this.tiempoAsignacion(d, h),
        this.puntualidad(d, h),
        this.noPresentados(d, corte),
        this.sustitucionATiempo(d, h, new Date(ahora)),
        this.calificacion(d, h),
      ]);
    const [tarjeta, tarjetaAnterior, fuga, fugaAnterior] = await Promise.all([
      this.pagoTarjeta(d, h),
      this.pagoTarjeta(new Date(desde - duracion), d),
      this.fuga(desde, hasta),
      this.fuga(desde - duracion, desde),
    ]);
    const indicadores: Indicador[] = [
      indicador('recompra60', fraccion(recompra.vuelven, recompra.cohorte), {
        numerador: recompra.vuelven,
        denominador: recompra.cohorte,
      }),
      indicador('cobertura', fraccion(cobertura.asignadas, cobertura.pagadas), {
        numerador: cobertura.asignadas,
        denominador: cobertura.pagadas,
      }),
      indicador('equidad', equidad.prestadores >= 2 && equidad.maximo > 0 ? equidad.diferencia : null, {
        denominador: equidad.prestadores,
      }),
      indicador('tiempoAsignacion', tiempo.mediana, { denominador: tiempo.turnos }),
      indicador('puntualidad', fraccion(puntualidad.aTiempo, puntualidad.total), {
        numerador: puntualidad.aTiempo,
        denominador: puntualidad.total,
      }),
      indicador('noPresentados', fraccion(noPresentados.faltas, noPresentados.turnos), {
        numerador: noPresentados.faltas,
        denominador: noPresentados.turnos,
      }),
      indicador('sustitucionATiempo', fraccion(sustitucion.aTiempo, sustitucion.total), {
        numerador: sustitucion.aTiempo,
        denominador: sustitucion.total,
      }),
      indicador('calificacionMedia', calificacion.media, { denominador: calificacion.total }),
      indicador('pagoTarjeta', fraccion(tarjeta.tarjeta, tarjeta.total), {
        numerador: tarjeta.tarjeta,
        denominador: tarjeta.total,
        anterior: fraccion(tarjetaAnterior.tarjeta, tarjetaAnterior.total),
      }),
      indicador('fugaEstimada', fuga.pares, { denominador: fuga.candidatos, anterior: fugaAnterior.pares }),
    ];
    return { desde: d.toISOString(), hasta: h.toISOString(), calculadoEn: new Date(ahora).toISOString(), indicadores };
  }

  /**
   * Recompra a 60 días: de los clientes cuya primera solicitud pagada cae 60 días antes del
   * periodo, cuántos pagaron otra dentro de esos 60 días.
   */
  private async recompra(desde: number, hasta: number) {
    const { rows } = await this.pool.query<{ cohorte: number; vuelven: number }>(
      `WITH pagadas AS (SELECT s.cliente_id, p.pagada_en FROM solicitud s JOIN (${PAGADAS}) p ON p.solicitud_id = s.id),
            primera AS (SELECT cliente_id, min(pagada_en) AS t0 FROM pagadas GROUP BY cliente_id)
       SELECT count(*)::int AS cohorte,
              count(*) FILTER (WHERE EXISTS (
                SELECT 1 FROM pagadas o WHERE o.cliente_id = pr.cliente_id
                   AND o.pagada_en > pr.t0 AND o.pagada_en <= pr.t0 + make_interval(days => $3)))::int AS vuelven
         FROM primera pr WHERE pr.t0 >= $1 AND pr.t0 < $2`,
      [new Date(desde - DIAS_RECOMPRA * DIA), new Date(hasta - DIAS_RECOMPRA * DIA), DIAS_RECOMPRA],
    );
    return rows[0]!;
  }

  /** Cobertura: de las solicitudes pagadas en el periodo, cuántas llegaron a «asignada». Las que el cliente canceló antes de asignarse no cuentan. */
  private async cobertura(desde: Date, hasta: Date) {
    const { rows } = await this.pool.query<{ pagadas: number; asignadas: number }>(
      `WITH base AS (
         SELECT s.id, s.estado, EXISTS (SELECT 1 FROM transicion_solicitud x WHERE x.solicitud_id = s.id AND x.a = 'asignada') AS asignada
           FROM solicitud s JOIN (${PAGADAS}) p ON p.solicitud_id = s.id
          WHERE p.pagada_en >= $1 AND p.pagada_en < $2)
       SELECT count(*) FILTER (WHERE asignada OR estado <> 'cancelada_cliente')::int AS pagadas,
              count(*) FILTER (WHERE asignada)::int AS asignadas
         FROM base`,
      [desde, hasta],
    );
    return rows[0]!;
  }

  /**
   * Equidad: entre prestadores aprobados con disponibilidad declarada en el periodo, horas de
   * turnos asignados frente a horas declaradas (modo proporcional), (máximo − mínimo) / máximo.
   */
  private async equidad(desde: number, hasta: number) {
    const { rows } = await this.pool.query<{ id: string; horas: number }>(
      `SELECT pr.usuario_id AS id,
              coalesce(sum(extract(epoch FROM (t.fin - t.inicio)) / 3600) FILTER (WHERE t.id IS NOT NULL), 0)::float8 AS horas
         FROM prestador pr
         LEFT JOIN turno t ON t.prestador_id = pr.usuario_id AND t.inicio >= $1 AND t.inicio < $2
               AND t.estado IN ('asignado', 'confirmado', 'en_curso', 'completado')
        WHERE pr.estado = 'aprobado'
        GROUP BY pr.usuario_id`,
      [new Date(desde), new Date(hasta)],
    );
    const entradas = [];
    for (const fila of rows) {
      const horasDisponibles = await this.disponibilidad.horasDeclaradas(fila.id, desde, hasta);
      if (horasDisponibles > 0) entradas.push({ prestadorId: fila.id, horas: fila.horas, horasDisponibles });
    }
    return informeEquidad(entradas, { proporcional: true });
  }

  /** Tiempo de asignación: mediana, en minutos, entre el pago y la asignación de cada turno programado (no urgente). */
  private async tiempoAsignacion(desde: Date, hasta: Date) {
    const { rows } = await this.pool.query<{ minutos: number }>(
      `SELECT greatest(extract(epoch FROM (t.asignado_en - p.pagada_en)) / 60, 0)::float8 AS minutos
         FROM turno t JOIN solicitud s ON s.id = t.solicitud_id JOIN (${PAGADAS}) p ON p.solicitud_id = s.id
        WHERE NOT s.urgente AND t.asignado_en IS NOT NULL AND t.asignado_en >= $1 AND t.asignado_en < $2`,
      [desde, hasta],
    );
    const valor = mediana(rows.map((r) => r.minutos));
    return { mediana: valor === null ? null : Math.round(valor * 10) / 10, turnos: rows.length };
  }

  /** Puntualidad: check-ins hechos hasta 15 minutos después del inicio (el mismo margen del monitor). */
  private async puntualidad(desde: Date, hasta: Date) {
    const { rows } = await this.pool.query<{ total: number; aTiempo: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE checkin_en <= inicio + make_interval(mins => $3))::int AS "aTiempo"
         FROM turno WHERE checkin_en IS NOT NULL AND inicio >= $1 AND inicio < $2`,
      [desde, hasta, MINUTOS_CHECKIN_TARDIO],
    );
    return rows[0]!;
  }

  /** No presentados: turnos ya empezados con prestador en los que este faltó sin aviso (sustitución por «no_presentado»). */
  private async noPresentados(desde: Date, corte: Date) {
    const { rows } = await this.pool.query<{ turnos: number; faltas: number }>(
      `SELECT count(*)::int AS turnos,
              count(*) FILTER (WHERE EXISTS (SELECT 1 FROM sustitucion x WHERE x.turno_id = t.id AND x.causa = 'no_presentado'))::int AS faltas
         FROM turno t
        WHERE t.inicio >= $1 AND t.inicio < $2
          AND (t.prestador_id IS NOT NULL OR EXISTS (SELECT 1 FROM sustitucion x WHERE x.turno_id = t.id))`,
      [desde, corte],
    );
    return rows[0]!;
  }

  /** Sustitución a tiempo: cubiertas dentro del plazo garantizado. Las que aún están dentro de plazo no cuentan todavía. */
  private async sustitucionATiempo(desde: Date, hasta: Date, ahora: Date) {
    const { rows } = await this.pool.query<{ total: number; aTiempo: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE cubierta_en IS NOT NULL AND cubierta_en <= plazo_hasta)::int AS "aTiempo"
         FROM sustitucion
        WHERE iniciada_en >= $1 AND iniciada_en < $2 AND (cubierta_en IS NOT NULL OR plazo_hasta <= $3)`,
      [desde, hasta, ahora],
    );
    return rows[0]!;
  }

  /** Calificación media: notas de clientes a prestadores dadas en el periodo (publicadas o no: es una cifra interna). */
  private async calificacion(desde: Date, hasta: Date) {
    const { rows } = await this.pool.query<{ total: number; media: number | null }>(
      `SELECT count(*)::int AS total, avg(nota)::float8 AS media
         FROM calificacion WHERE autor_rol = 'cliente' AND creada_en >= $1 AND creada_en < $2`,
      [desde, hasta],
    );
    const { total, media } = rows[0]!;
    return { total, media: media === null ? null : Math.round(media * 100) / 100 };
  }

  /** Pago con tarjeta: ingresos de servicio cobrados con tarjeta frente al total (tarjeta + efectivo confirmado), en centavos USD. */
  private async pagoTarjeta(desde: Date, hasta: Date) {
    const { rows } = await this.pool.query<{ tarjeta: number; efectivo: number }>(
      `SELECT (SELECT coalesce(sum(importe_centavos), 0) FROM pago
                WHERE tipo = 'servicio' AND estado IN ('cobrado', 'reembolsado') AND cobrado_en >= $1 AND cobrado_en < $2)::int AS tarjeta,
              (SELECT coalesce(sum(importe_centavos), 0) FROM cobro_efectivo
                WHERE estado = 'confirmado' AND respondido_en >= $1 AND respondido_en < $2)::int AS efectivo`,
      [desde, hasta],
    );
    const { tarjeta, efectivo } = rows[0]!;
    return { tarjeta, total: tarjeta + efectivo };
  }

  /**
   * Fuga estimada: pares cliente-prestador con 2 o más turnos completados cuyo último turno juntos
   * cumplió 60 días sin que el cliente volviera a pagar ninguna solicitud. Se cuentan en el periodo
   * en que se cumplen los 60 días.
   */
  private async fuga(desde: number, hasta: number) {
    const { rows } = await this.pool.query<{ candidatos: number; pares: number }>(
      `WITH pares AS (
         SELECT s.cliente_id, t.prestador_id, count(*) AS servicios, max(t.inicio) AS ultimo
           FROM turno t JOIN solicitud s ON s.id = t.solicitud_id
          WHERE t.estado = 'completado' AND t.prestador_id IS NOT NULL AND t.inicio < $2
          GROUP BY s.cliente_id, t.prestador_id HAVING count(*) >= 2)
       SELECT count(*) FILTER (WHERE ultimo < $2)::int AS candidatos,
              count(*) FILTER (WHERE ultimo + make_interval(days => $3) >= $1 AND ultimo + make_interval(days => $3) < $2
                AND NOT EXISTS (
                  SELECT 1 FROM solicitud o JOIN (${PAGADAS}) p ON p.solicitud_id = o.id
                   WHERE o.cliente_id = pares.cliente_id AND p.pagada_en > pares.ultimo))::int AS pares
         FROM pares`,
      [new Date(desde), new Date(hasta), DIAS_RECOMPRA],
    );
    return rows[0]!;
  }
}
