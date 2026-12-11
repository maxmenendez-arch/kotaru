import { Inject, Injectable } from '@nestjs/common';
import { instanteHabana, localHabana, sumarDias } from '@e24/config';
import type { Pool } from 'pg';
import { PG_POOL } from '../db/tokens';
import { PROVEEDOR_PAGO, type EstadoExterno, type ProveedorPago } from '../pagos/proveedor';

export type TipoDiferencia = 'estado' | 'importe' | 'sin_asiento' | 'asiento_importe' | 'consulta_fallida';

export interface Diferencia {
  tipo: TipoDiferencia;
  detalle: Record<string, unknown>;
}

export interface PagoAConciliar {
  estado: string;
  importe: number;
  /** Importe del asiento de cobro en el libro; `null` si no hay asiento. */
  importeAsiento: number | null;
  /** Lo que dice la pasarela; `null` si la consulta falló. */
  externo: { estado: EstadoExterno; importeCentavos: number } | null;
}

/** Estados en los que el dinero entró: la pasarela debe decir «pagado» y el libro tener el cobro. */
const CON_DINERO = new Set(['cobrado', 'reembolsado']);

/**
 * Compara un pago con la pasarela y con el libro. Función pura: el servicio la usa con cada
 * pago del día y las pruebas, con los casos sueltos.
 */
export function compararPago(p: PagoAConciliar): Diferencia[] {
  const dif: Diferencia[] = [];
  if (!p.externo) return [{ tipo: 'consulta_fallida', detalle: { estado: p.estado } }];
  const conDinero = CON_DINERO.has(p.estado);
  const pagadoFuera = p.externo.estado === 'pagado';
  // «duplicado» es un segundo cobro real (a reembolsar): la pasarela sí dice pagado.
  if (p.estado !== 'duplicado' && conDinero !== pagadoFuera)
    dif.push({ tipo: 'estado', detalle: { nuestro: p.estado, pasarela: p.externo.estado } });
  if (pagadoFuera && p.externo.importeCentavos !== p.importe)
    dif.push({ tipo: 'importe', detalle: { nuestro: p.importe, pasarela: p.externo.importeCentavos } });
  if (conDinero) {
    if (p.importeAsiento === null) dif.push({ tipo: 'sin_asiento', detalle: { importe: p.importe } });
    else if (p.importeAsiento !== p.importe)
      dif.push({ tipo: 'asiento_importe', detalle: { nuestro: p.importe, libro: p.importeAsiento } });
  }
  return dif;
}

/** Día de La Habana anterior al instante dado (AAAA-MM-DD): lo que concilia el worker cada mañana. */
export function ayerHabana(ahora: number): string {
  return sumarDias(localHabana(ahora).fecha, -1);
}

export interface ResultadoConciliacion {
  id: string;
  fecha: string;
  proveedor: string;
  revisados: number;
  diferencias: number;
  estado: 'cuadra' | 'con_diferencias';
}

/**
 * Conciliación diaria (F1-22). Revisa los pagos con operación en la pasarela creados o cobrados
 * ese día de La Habana, consulta cada uno de servidor a servidor y lo compara con nuestro
 * registro y con el asiento de cobro. Repetir el mismo día sustituye el resultado anterior.
 * Con diferencias deja una alerta para finanzas.
 */
@Injectable()
export class ConciliacionServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(PROVEEDOR_PAGO) private readonly proveedor: ProveedorPago,
  ) {}

  async conciliar(fecha: string): Promise<ResultadoConciliacion> {
    const desde = new Date(instanteHabana(fecha, 0));
    const hasta = new Date(instanteHabana(sumarDias(fecha, 1), 0));
    const { rows: pagos } = await this.pool.query<{
      id: string;
      id_externo: string;
      estado: string;
      importe_centavos: number;
      importe_asiento: string | null;
    }>(
      `SELECT p.id, p.id_externo, p.estado, p.importe_centavos,
              (SELECT sum(m.importe_centavos) FROM asiento a JOIN movimiento_contable m ON m.asiento_id = a.id
                WHERE a.clave_idempotencia IN ('cobro:' || p.id, 'propina:' || p.id) AND m.cuenta_id = 'pasarela') AS importe_asiento
         FROM pago p
        WHERE p.proveedor = $1 AND p.id_externo IS NOT NULL
          AND ((p.creado_en >= $2 AND p.creado_en < $3) OR (p.cobrado_en >= $2 AND p.cobrado_en < $3))
        ORDER BY p.creado_en`,
      [this.proveedor.nombre, desde, hasta],
    );

    const encontradas: { pagoId: string; d: Diferencia }[] = [];
    for (const p of pagos) {
      let externo: PagoAConciliar['externo'];
      try {
        externo = await this.proveedor.consultarEstado(p.id_externo);
      } catch {
        externo = null;
      }
      const difs = compararPago({
        estado: p.estado,
        importe: p.importe_centavos,
        importeAsiento: p.importe_asiento === null ? null : Number(p.importe_asiento),
        externo,
      });
      for (const d of difs) encontradas.push({ pagoId: p.id, d });
    }

    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('DELETE FROM conciliacion WHERE fecha = $1 AND proveedor = $2', [fecha, this.proveedor.nombre]);
      const estado = encontradas.length ? 'con_diferencias' : 'cuadra';
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO conciliacion (fecha, proveedor, revisados, diferencias, estado)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [fecha, this.proveedor.nombre, pagos.length, encontradas.length, estado],
      );
      const id = rows[0]!.id;
      for (const { pagoId, d } of encontradas)
        await c.query(
          'INSERT INTO conciliacion_diferencia (conciliacion_id, pago_id, tipo, detalle) VALUES ($1, $2, $3, $4)',
          [id, pagoId, d.tipo, JSON.stringify(d.detalle)],
        );
      const referencia = `${this.proveedor.nombre}:${fecha}`;
      if (encontradas.length)
        await c.query(
          `INSERT INTO alerta_operaciones (tipo, referencia, mensaje) VALUES ('conciliacion', $1, $2)
           ON CONFLICT (tipo, referencia) DO UPDATE SET mensaje = EXCLUDED.mensaje, creada_en = now(), vista_en = NULL`,
          [referencia, `Conciliación del ${fecha}: ${encontradas.length} diferencia(s) en ${pagos.length} pago(s)`],
        );
      else
        await c.query(`DELETE FROM alerta_operaciones WHERE tipo = 'conciliacion' AND referencia = $1`, [referencia]);
      await c.query('COMMIT');
      return {
        id,
        fecha,
        proveedor: this.proveedor.nombre,
        revisados: pagos.length,
        diferencias: encontradas.length,
        estado,
      };
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }

  /** Últimas conciliaciones con sus diferencias (para finanzas). */
  async listar(limite = 30) {
    const { rows } = await this.pool.query(
      `SELECT c.id, to_char(c.fecha, 'YYYY-MM-DD') AS fecha, c.proveedor, c.revisados, c.diferencias, c.estado,
              c.creado_en AS "creadoEn",
              coalesce((SELECT json_agg(json_build_object('pagoId', d.pago_id, 'tipo', d.tipo, 'detalle', d.detalle)
                                        ORDER BY d.id)
                          FROM conciliacion_diferencia d WHERE d.conciliacion_id = c.id), '[]') AS detalle
         FROM conciliacion c ORDER BY c.fecha DESC, c.proveedor LIMIT $1`,
      [limite],
    );
    return rows;
  }

  /** Alertas sin ver (el panel las mostrará en el monitor). */
  async alertas() {
    const { rows } = await this.pool.query(
      `SELECT id, tipo, referencia, mensaje, creada_en AS "creadaEn" FROM alerta_operaciones
        WHERE vista_en IS NULL ORDER BY creada_en DESC`,
    );
    return rows;
  }
}
