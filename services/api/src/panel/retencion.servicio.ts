import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../db/tokens';
import { fraccion } from './indicadores';

const DIA = 86_400_000;

/** Ventanas de la recompra de la especificación («Capa 4»): 30, 60 y 90 días. */
export const VENTANAS_RECOMPRA = [30, 60, 90] as const;
export type VentanaRecompra = (typeof VENTANAS_RECOMPRA)[number];

/** Umbrales de las señales de fuga (D-85). */
export const UMBRALES_FUGA = {
  /** Un par con 2 o más turnos completados cuyo último turno tiene al menos estos días sin que el cliente vuelva a pagar. */
  diasSinVolver: 30,
  /** Turnos cancelados del mismo par en esta ventana… */
  diasCancelaciones: 60,
  /** …a partir de esta cantidad. */
  cancelaciones: 2,
  /** Intentos de contacto externo en el chat de los turnos del par en esta ventana (con uno ya cuenta). */
  diasIntentos: 30,
  /** Tope de señales por tipo en una respuesta. */
  maximo: 100,
} as const;

export type TipoSenal = 'par_sin_volver' | 'cancelaciones_repetidas' | 'intentos_contacto';

/** Una señal de fuga: solo identificadores y recuentos, nada de salud ni datos de contacto. */
export interface SenalFuga {
  tipo: TipoSenal;
  clienteId: string;
  prestadorId: string;
  cuenta: number;
  ultimo: string;
}

/** Primer paso de cada solicitud a «buscando»: el momento en que quedó pagada (o confirmada en efectivo), como en los indicadores. */
const PAGADAS = `SELECT s.cliente_id, min(t.creado_en) AS pagada_en
                   FROM transicion_solicitud t JOIN solicitud s ON s.id = t.solicitud_id
                  WHERE t.a = 'buscando' GROUP BY t.solicitud_id, s.cliente_id`;

/**
 * Retención y detección de fuga (F1-42, D-85). Consultas de solo lectura al vuelo, como los
 * indicadores: recompra a 30, 60 y 90 días por cohortes, clientes con 2 o más servicios y señales de
 * fuga por par cliente-prestador. Ningún dato de salud ni de contacto sale de aquí.
 */
@Injectable()
export class RetencionServicio {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async calcular(desde: number, hasta: number, ahora = Date.now()) {
    const corte = Math.min(hasta, ahora);
    const recompra = await Promise.all(VENTANAS_RECOMPRA.map((dias) => this.recompra(dias, desde, hasta)));
    const [dosOMas, senales] = await Promise.all([this.dosOMas(corte), this.senales(corte)]);
    return {
      desde: new Date(desde).toISOString(),
      hasta: new Date(hasta).toISOString(),
      recompra: recompra.map((r, i) => ({
        dias: VENTANAS_RECOMPRA[i]!,
        cohorte: r.cohorte,
        vuelven: r.vuelven,
        valor: fraccion(r.vuelven, r.cohorte),
      })),
      dosOMas: {
        clientes: dosOMas.clientes,
        conDosOMas: dosOMas.con_dos,
        valor: fraccion(dosOMas.con_dos, dosOMas.clientes),
      },
      senales,
      umbrales: UMBRALES_FUGA,
    };
  }

  /**
   * Recompra a `dias` días por cohorte: clientes cuya primera solicitud pagada cae en el periodo
   * desplazado `dias` hacia atrás (así su ventana ya terminó), y cuántos pagaron otra dentro de ella.
   * Con `dias` = 60 coincide con el indicador `recompra60` del panel.
   */
  async recompra(dias: number, desde: number, hasta: number) {
    const { rows } = await this.pool.query<{ cohorte: number; vuelven: number }>(
      `WITH pagadas AS (${PAGADAS}),
            primera AS (SELECT cliente_id, min(pagada_en) AS t0 FROM pagadas GROUP BY cliente_id)
       SELECT count(*)::int AS cohorte,
              count(*) FILTER (WHERE EXISTS (
                SELECT 1 FROM pagadas o WHERE o.cliente_id = pr.cliente_id
                   AND o.pagada_en > pr.t0 AND o.pagada_en <= pr.t0 + make_interval(days => $3)))::int AS vuelven
         FROM primera pr WHERE pr.t0 >= $1 AND pr.t0 < $2`,
      [new Date(desde - dias * DIA), new Date(hasta - dias * DIA), dias],
    );
    return rows[0]!;
  }

  /** De los clientes con alguna solicitud pagada antes del corte, cuántos tienen 2 o más. */
  async dosOMas(corte: number) {
    const { rows } = await this.pool.query<{ clientes: number; con_dos: number }>(
      `WITH por_cliente AS (SELECT cliente_id, count(*) AS n FROM (${PAGADAS}) p WHERE pagada_en < $1 GROUP BY cliente_id)
       SELECT count(*)::int AS clientes, count(*) FILTER (WHERE n >= 2)::int AS con_dos FROM por_cliente`,
      [new Date(corte)],
    );
    return rows[0]!;
  }

  /**
   * Señales de fuga por par cliente-prestador (especificación, «Capa 4»), ordenadas de la más
   * reciente a la más antigua y con un tope por tipo. La caída de disponibilidad del prestador va aparte.
   */
  async senales(corte: number): Promise<SenalFuga[]> {
    const u = UMBRALES_FUGA;
    const ahora = new Date(corte);
    const [sinVolver, cancelaciones, intentos] = await Promise.all([
      this.pool.query<Fila>(
        `WITH pares AS (
           SELECT s.cliente_id, t.prestador_id, count(*)::int AS cuenta, max(t.inicio) AS ultimo
             FROM turno t JOIN solicitud s ON s.id = t.solicitud_id
            WHERE t.estado = 'completado' AND t.prestador_id IS NOT NULL AND t.inicio < $1::timestamptz
            GROUP BY s.cliente_id, t.prestador_id HAVING count(*) >= 2)
         SELECT cliente_id, prestador_id, cuenta, ultimo FROM pares
          WHERE ultimo <= $1::timestamptz - make_interval(days => $2)
            AND NOT EXISTS (SELECT 1 FROM (${PAGADAS}) p WHERE p.cliente_id = pares.cliente_id AND p.pagada_en > pares.ultimo)
          ORDER BY ultimo DESC LIMIT $3`,
        [ahora, u.diasSinVolver, u.maximo],
      ),
      this.pool.query<Fila>(
        `SELECT s.cliente_id, t.prestador_id, count(*)::int AS cuenta, max(t.inicio) AS ultimo
           FROM turno t JOIN solicitud s ON s.id = t.solicitud_id
          WHERE t.estado = 'cancelado' AND t.prestador_id IS NOT NULL
            AND t.inicio >= $1::timestamptz - make_interval(days => $2) AND t.inicio < $1::timestamptz
          GROUP BY s.cliente_id, t.prestador_id HAVING count(*) >= $3
          ORDER BY max(t.inicio) DESC LIMIT $4`,
        [ahora, u.diasCancelaciones, u.cancelaciones, u.maximo],
      ),
      this.pool.query<Fila>(
        `SELECT s.cliente_id, t.prestador_id, count(*)::int AS cuenta, max(i.creado_en) AS ultimo
           FROM chat_intento_contacto i JOIN turno t ON t.id = i.turno_id JOIN solicitud s ON s.id = t.solicitud_id
          WHERE t.prestador_id IS NOT NULL
            AND i.creado_en >= $1::timestamptz - make_interval(days => $2) AND i.creado_en < $1::timestamptz
          GROUP BY s.cliente_id, t.prestador_id
          ORDER BY max(i.creado_en) DESC LIMIT $3`,
        [ahora, u.diasIntentos, u.maximo],
      ),
    ]);
    const a = (tipo: TipoSenal, filas: Fila[]): SenalFuga[] =>
      filas.map((f) => ({
        tipo,
        clienteId: f.cliente_id,
        prestadorId: f.prestador_id,
        cuenta: f.cuenta,
        ultimo: new Date(f.ultimo).toISOString(),
      }));
    return [
      ...a('par_sin_volver', sinVolver.rows),
      ...a('cancelaciones_repetidas', cancelaciones.rows),
      ...a('intentos_contacto', intentos.rows),
    ];
  }
}

interface Fila {
  cliente_id: string;
  prestador_id: string;
  cuenta: number;
  ultimo: Date;
}
