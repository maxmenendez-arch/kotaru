import { type Excepcion, type ReglaSemanal, expandirDisponibilidad } from '@e24/asignacion';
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
  /** Caída de disponibilidad: prestador aprobado con turnos completados en esta ventana… */
  diasActividad: 60,
  /** …cuyas horas trabajadas por semana se miden en estos días… */
  diasTrabajadas: 28,
  /** …y su disponibilidad declarada en los próximos días… */
  diasDisponibles: 14,
  /** …cae por debajo de esta fracción de lo trabajado por semana. */
  fraccionCaida: 0.5,
  /** Tope de señales por tipo en una respuesta. */
  maximo: 100,
} as const;

export type TipoSenal = 'par_sin_volver' | 'cancelaciones_repetidas' | 'intentos_contacto' | 'caida_disponibilidad';

/**
 * Una señal de fuga: solo identificadores y recuentos, nada de salud ni datos de contacto.
 * En `caida_disponibilidad` no hay cliente (`clienteId` null), `cuenta` son los turnos completados
 * en la ventana de actividad y `horasSemana` compara lo disponible con lo trabajado.
 */
export interface SenalFuga {
  tipo: TipoSenal;
  clienteId: string | null;
  prestadorId: string;
  cuenta: number;
  ultimo: string;
  horasSemana?: { disponibles: number; trabajadas: number };
}

/** Pasos del embudo de solicitudes (D-86) y el estado de `transicion_solicitud` que marca cada uno. */
export const PASOS_EMBUDO = [
  { paso: 'creada', estados: null },
  { paso: 'pagada', estados: ['buscando'] },
  { paso: 'asignada', estados: ['asignada'] },
  { paso: 'completada', estados: ['completada'] },
] as const;
/** Salidas del embudo: solicitudes que terminaron sin servicio. */
export const SALIDAS_EMBUDO = [
  { paso: 'cancelada', estados: ['cancelada_cliente', 'cancelada_plataforma'] },
  { paso: 'sin_cobertura', estados: ['sin_cobertura'] },
] as const;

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
    const [dosOMas, senales, caidas, embudo] = await Promise.all([
      this.dosOMas(corte),
      this.senales(corte),
      this.caidasDisponibilidad(corte),
      this.embudo(desde, hasta),
    ]);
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
      senales: [...senales, ...caidas],
      embudo,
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
   * reciente a la más antigua y con un tope por tipo. La caída de disponibilidad del prestador va en
   * `caidasDisponibilidad`.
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

  /**
   * Caída de disponibilidad (D-86): prestadores aprobados con turnos completados en los últimos 60
   * días cuya disponibilidad declarada en los próximos 14 días (semana tipo más bloqueos y extras),
   * por semana, es menor que la mitad de las horas que trabajaron por semana en los últimos 28. La
   * semana tipo no guarda historia, por eso la referencia es lo trabajado y no lo declarado antes.
   */
  async caidasDisponibilidad(corte: number): Promise<SenalFuga[]> {
    const u = UMBRALES_FUGA;
    const ahora = new Date(corte);
    const { rows } = await this.pool.query<{ prestador_id: string; cuenta: number; ultimo: Date; horas: number }>(
      `SELECT t.prestador_id, count(*)::int AS cuenta, max(t.inicio) AS ultimo,
              coalesce(sum(extract(epoch FROM t.fin - t.inicio) / 3600)
                FILTER (WHERE t.inicio >= $1::timestamptz - make_interval(days => $3)), 0)::float8 AS horas
         FROM turno t JOIN prestador p ON p.usuario_id = t.prestador_id
        WHERE p.estado = 'aprobado' AND t.estado = 'completado'
          AND t.inicio >= $1::timestamptz - make_interval(days => $2) AND t.inicio < $1::timestamptz
        GROUP BY t.prestador_id`,
      [ahora, u.diasActividad, u.diasTrabajadas],
    );
    const candidatos = rows.filter((r) => r.horas > 0);
    if (candidatos.length === 0) return [];
    const ids = candidatos.map((r) => r.prestador_id);
    const fin = corte + u.diasDisponibles * DIA;
    const [reglas, excepciones] = await Promise.all([
      this.pool.query<ReglaSemanal & { prestador_id: string }>(
        'SELECT prestador_id, dia, desde, hasta FROM disponibilidad_regla WHERE prestador_id = ANY($1) ORDER BY dia, desde',
        [ids],
      ),
      this.pool.query<{ prestador_id: string; tipo: Excepcion['tipo']; inicio: Date; fin: Date }>(
        `SELECT prestador_id, tipo, inicio, fin FROM disponibilidad_excepcion
          WHERE prestador_id = ANY($1) AND fin > $2 AND inicio < $3 ORDER BY inicio`,
        [ids, ahora, new Date(fin)],
      ),
    ]);
    const redondear = (n: number) => Math.round(n * 10) / 10;
    const senales: SenalFuga[] = [];
    for (const c of candidatos) {
      const suyas = reglas.rows.filter((r) => r.prestador_id === c.prestador_id);
      const bloqueos = excepciones.rows
        .filter((e) => e.prestador_id === c.prestador_id)
        .map((e) => ({ tipo: e.tipo, inicio: e.inicio.getTime(), fin: e.fin.getTime() }));
      const horas =
        expandirDisponibilidad(suyas, bloqueos, corte, fin).reduce((s, v) => s + (v.fin - v.inicio), 0) / 3_600_000;
      const disponibles = horas / (u.diasDisponibles / 7);
      const trabajadas = c.horas / (u.diasTrabajadas / 7);
      if (disponibles < trabajadas * u.fraccionCaida) {
        senales.push({
          tipo: 'caida_disponibilidad',
          clienteId: null,
          prestadorId: c.prestador_id,
          cuenta: c.cuenta,
          ultimo: new Date(c.ultimo).toISOString(),
          horasSemana: { disponibles: redondear(disponibles), trabajadas: redondear(trabajadas) },
        });
      }
    }
    return senales.sort((a, b) => b.ultimo.localeCompare(a.ultimo)).slice(0, u.maximo);
  }

  /**
   * Embudo de solicitudes del periodo (D-86), derivado de `transicion_solicitud`: de las solicitudes
   * creadas en el periodo, cuántas llegaron a pagarse, asignarse y completarse, y cuántas salieron
   * canceladas o sin cobertura. Solo recuentos: ningún identificador sale de aquí.
   */
  async embudo(desde: number, hasta: number) {
    const todos = [...PASOS_EMBUDO.slice(1), ...SALIDAS_EMBUDO];
    const columnas = todos
      .map(
        (p, i) =>
          `count(*) FILTER (WHERE EXISTS (SELECT 1 FROM transicion_solicitud t
             WHERE t.solicitud_id = s.id AND t.a = ANY($${i + 3}::text[])))::int AS "${p.paso}"`,
      )
      .join(',\n');
    const { rows } = await this.pool.query<Record<string, number>>(
      `SELECT count(*)::int AS creada, ${columnas}
         FROM solicitud s WHERE s.creado_en >= $1 AND s.creado_en < $2`,
      [new Date(desde), new Date(hasta), ...todos.map((p) => [...(p.estados ?? [])])],
    );
    const fila = rows[0]!;
    return {
      pasos: PASOS_EMBUDO.map((p, i) => ({
        paso: p.paso,
        cuenta: fila[p.paso] ?? 0,
        conversion: i === 0 ? null : fraccion(fila[p.paso] ?? 0, fila[PASOS_EMBUDO[i - 1]!.paso] ?? 0),
      })),
      salidas: SALIDAS_EMBUDO.map((p) => ({ paso: p.paso, cuenta: fila[p.paso] ?? 0 })),
    };
  }
}

interface Fila {
  cliente_id: string;
  prestador_id: string;
  cuenta: number;
  ultimo: Date;
}
