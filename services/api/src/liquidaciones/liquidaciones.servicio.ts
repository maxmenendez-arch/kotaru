import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { diaSemanaIso, instanteHabana, localHabana, sumarDias } from '@e24/config';
import type { Pool } from 'pg';
import { CUENTAS, ContabilidadServicio } from '../contabilidad/contabilidad.servicio';
import { PG_POOL } from '../db/tokens';
import { certificadoIngresosPdf, comprobanteLiquidacionPdf } from '../documentos/comprobante';
import type { Identidad } from '../identidad/tokens';

export const ROLES_LIQUIDAN = ['finanzas', 'administrador'] as const;

/** Lunes (AAAA-MM-DD, La Habana) de la semana del instante: la clave de la liquidación semanal. */
export function semanaHabana(ahora: number): string {
  const fecha = localHabana(ahora).fecha;
  return sumarDias(fecha, 1 - diaSemanaIso(fecha));
}

/**
 * Liquidación semanal asistida (F1-22): finanzas ve qué se pagaría a cada prestador esta
 * semana (lo disponible menos la deuda de efectivo) y ejecuta una a una; cada liquidación
 * tiene clave semana + prestador, así que repetirla no paga dos veces. El comprobante en PDF
 * lo descargan finanzas, administración y el propio prestador.
 */
@Injectable()
export class LiquidacionesServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly contabilidad: ContabilidadServicio,
  ) {}

  async propuesta(ahora = Date.now()) {
    const { rows } = await this.pool.query<{ id: string; nombre: string | null }>(
      `SELECT DISTINCT c.titular_id AS id, p.nombre FROM cuenta c LEFT JOIN prestador p ON p.usuario_id = c.titular_id
        WHERE c.titular_tipo = 'prestador' ORDER BY p.nombre NULLS LAST, c.titular_id`,
    );
    const semana = semanaHabana(ahora);
    const filas = [];
    for (const r of rows) {
      const s = await this.contabilidad.saldoPrestador(r.id, ahora);
      const hecha = await this.pool.query<{ id: string }>('SELECT id FROM asiento WHERE clave_idempotencia = $1', [
        `liquidacion:${semana}:${r.id}`,
      ]);
      const asientoId = hecha.rows[0]?.id ?? null;
      // Fuera quien no tiene nada pendiente, salvo que ya se le liquidó esta semana (para verlo hecho).
      if (s.porPagar === 0 && s.deuda === 0 && !asientoId) continue;
      // `asientoId`: la liquidación de esta semana, para descargar su comprobante desde el panel (D-62).
      filas.push({ prestadorId: r.id, nombre: r.nombre, ...s, liquidadaEstaSemana: !!asientoId, asientoId });
    }
    return { semana, prestadores: filas };
  }

  async ejecutar(yo: Identidad, prestadorId: string, ahora = Date.now()) {
    const semana = semanaHabana(ahora);
    const clave = `${semana}:${prestadorId}`;
    const r = await this.contabilidad.liquidar({ prestadorId, clave, creadoPor: yo.usuarioId, ahora });
    const { rows } = await this.pool.query<{ id: string }>('SELECT id FROM asiento WHERE clave_idempotencia = $1', [
      `liquidacion:${clave}`,
    ]);
    const asientoId = rows[0]?.id ?? null;
    if (asientoId && !r.repetida)
      await this.pool.query(
        `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, valor_nuevo)
         VALUES ($1, $2, 'liquidar', 'liquidacion', $3, $4::jsonb)`,
        [yo.usuarioId, yo.roles.join(','), asientoId, JSON.stringify({ prestadorId, semana, ...r })],
      );
    return { semana, asientoId, ...r };
  }

  /** Comprobante PDF de una liquidación (asiento de tipo «liquidacion»). */
  async comprobante(yo: Identidad, asientoId: string, idioma: 'es' | 'en') {
    const { rows } = await this.pool.query<{ referencia: string; creado_en: Date }>(
      `SELECT referencia, creado_en FROM asiento WHERE id::text = $1 AND tipo = 'liquidacion'`,
      [asientoId],
    );
    const a = rows[0];
    if (!a) throw new NotFoundException({ error: 'liquidacion_no_encontrada' });
    const esPersonal = yo.roles.some((r) => (ROLES_LIQUIDAN as readonly string[]).includes(r));
    if (!esPersonal && yo.usuarioId !== a.referencia) throw new ForbiddenException({ error: 'sin_permiso' });
    const prestadorId = a.referencia;
    const mov = await this.pool.query<{ cuenta_id: string; s: string }>(
      `SELECT cuenta_id, sum(importe_centavos) AS s FROM movimiento_contable WHERE asiento_id = $1 GROUP BY cuenta_id`,
      [asientoId],
    );
    const suma = (cuenta: string) => Number(mov.rows.find((m) => m.cuenta_id === cuenta)?.s ?? 0);
    const anterior = await this.pool.query<{ creado_en: Date }>(
      `SELECT creado_en FROM asiento WHERE tipo = 'liquidacion' AND referencia = $1 AND creado_en < $2
        ORDER BY creado_en DESC LIMIT 1`,
      [prestadorId, a.creado_en],
    );
    const primero = await this.pool.query<{ creado_en: Date | null }>(
      `SELECT min(s.creado_en) AS creado_en FROM movimiento_contable m JOIN asiento s ON s.id = m.asiento_id
        WHERE m.cuenta_id = $1`,
      [ContabilidadServicio.porPagar(prestadorId)],
    );
    const desdeInstante = anterior.rows[0]?.creado_en ?? primero.rows[0]?.creado_en ?? a.creado_en;
    const nombre = (
      await this.pool.query<{ nombre: string }>('SELECT nombre FROM prestador WHERE usuario_id = $1', [prestadorId])
    ).rows[0]?.nombre;
    return comprobanteLiquidacionPdf({
      numero: asientoId,
      prestadorNombre: nombre ?? prestadorId,
      desde: localHabana(desdeInstante.getTime()).fecha,
      hasta: localHabana(a.creado_en.getTime()).fecha,
      fecha: a.creado_en.toISOString(),
      disponible: suma(ContabilidadServicio.porPagar(prestadorId)),
      compensado: -suma(ContabilidadServicio.deuda(prestadorId)),
      pagado: -suma(CUENTAS.pasarela),
      idioma,
    });
  }

  /**
   * Certificado de ingresos de un año (de La Habana): lo acreditado al prestador (ganancias
   * netas, propinas y compensaciones) y lo pagado en liquidaciones. Lo descarga el propio
   * prestador; finanzas y administración, el de cualquiera.
   */
  async certificado(
    yo: Identidad,
    prestadorId: string | undefined,
    anio: number,
    idioma: 'es' | 'en',
    ahora = Date.now(),
  ) {
    const esPersonal = yo.roles.some((r) => (ROLES_LIQUIDAN as readonly string[]).includes(r));
    const quien = prestadorId ?? yo.usuarioId;
    if (!esPersonal && quien !== yo.usuarioId) throw new ForbiddenException({ error: 'sin_permiso' });
    const nombre = (
      await this.pool.query<{ nombre: string }>('SELECT nombre FROM prestador WHERE usuario_id = $1', [quien])
    ).rows[0]?.nombre;
    if (!nombre) throw new NotFoundException({ error: 'prestador_no_encontrado' });
    const { rows } = await this.pool.query<{ ingresos: string; liquidado: string }>(
      `SELECT coalesce(-sum(m.importe_centavos) FILTER (WHERE m.importe_centavos < 0 AND a.tipo IN ('ganancia', 'propina', 'cancelacion')), 0) AS ingresos,
              coalesce(sum(m.importe_centavos) FILTER (WHERE m.importe_centavos > 0 AND a.tipo = 'liquidacion'), 0) AS liquidado
         FROM movimiento_contable m JOIN asiento a ON a.id = m.asiento_id
        WHERE m.cuenta_id = $1 AND a.creado_en >= $2 AND a.creado_en < $3`,
      [
        ContabilidadServicio.porPagar(quien),
        new Date(instanteHabana(`${anio}-01-01`, 0)),
        new Date(instanteHabana(`${anio + 1}-01-01`, 0)),
      ],
    );
    return certificadoIngresosPdf({
      prestadorNombre: nombre,
      anio,
      ingresos: Number(rows[0]!.ingresos),
      liquidado: Number(rows[0]!.liquidado),
      fecha: localHabana(ahora).fecha,
      idioma,
    });
  }
}
