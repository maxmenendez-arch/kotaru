import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import {
  type MotivoComision,
  comisionCentavos,
  importesEfectivo,
  repartirEntreTurnos,
  tasaComision,
} from '@e24/precios';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { ValorConfiguracion } from '../configuracion/claves';
import { ConfiguracionServicio } from '../configuracion/configuracion.servicio';
import { ContabilidadServicio } from '../contabilidad/contabilidad.servicio';
import { PG_POOL } from '../db/tokens';
import type { Identidad } from '../identidad/tokens';
import { puedeTransitar } from '../solicitudes/maquina';
import { SolicitudesServicio } from '../solicitudes/solicitudes.servicio';

export const marcarEfectivo = z.object({ moneda: z.enum(['USD', 'CUP']) });
export const responderEfectivo = z
  .object({ conforme: z.boolean(), motivo: z.string().trim().min(3).max(500).optional() })
  .refine((r) => r.conforme || r.motivo !== undefined, { message: 'Una discrepancia necesita motivo' });

export interface ComisionTurno {
  brutoCentavos: number;
  tasa: number;
  motivo: MotivoComision;
  comisionCentavos: number;
  serviciosPreviosMismoCliente: number;
}

interface FilaTurno {
  id: string;
  solicitud_id: string;
  prestador_id: string | null;
  estado: string;
  inicio: Date;
  cliente_id: string;
  modalidad: string;
  forma_pago: string;
  precio_centavos: number;
  estado_solicitud: string;
  orden: number;
  turnos: number;
}

/**
 * Comisiones y cobro en efectivo (F1-20).
 * - La comisión de cada turno baja con la fidelidad (20/15/12 %, configurable): D-34.
 * - En efectivo, el prestador marca «cobrado en efectivo» y el cliente (o la coordinación por
 *   teléfono) lo confirma. Solo entonces nace la deuda de comisión en el libro, que la
 *   liquidación descuenta de sus cobros con tarjeta. Una discrepancia abre una disputa.
 * - Con la deuda por encima del límite, el motor deja de ofrecerle servicios en efectivo (D-14).
 */
@Injectable()
export class EfectivoServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly configuracion: ConfiguracionServicio,
    private readonly contabilidad: ContabilidadServicio,
    private readonly solicitudes: SolicitudesServicio,
  ) {}

  private async turno(db: Pool | PoolClient, turnoId: string, bloquear = false): Promise<FilaTurno> {
    if (!z.uuid().safeParse(turnoId).success) throw new NotFoundException({ error: 'turno_no_encontrado' });
    const { rows } = await db.query<FilaTurno>(
      `SELECT t.id, t.solicitud_id, t.prestador_id, t.estado, t.inicio, s.cliente_id, s.modalidad, s.forma_pago,
              s.precio_centavos, s.estado AS estado_solicitud,
              (SELECT count(*) FROM turno t2 WHERE t2.solicitud_id = t.solicitud_id AND (t2.inicio, t2.id) < (t.inicio, t.id))::int AS orden,
              (SELECT count(*) FROM turno t2 WHERE t2.solicitud_id = t.solicitud_id)::int AS turnos
         FROM turno t JOIN solicitud s ON s.id = t.solicitud_id WHERE t.id = $1 ${bloquear ? 'FOR UPDATE OF t' : ''}`,
      [turnoId],
    );
    if (!rows[0]) throw new NotFoundException({ error: 'turno_no_encontrado' });
    return rows[0];
  }

  /** Parte del precio cerrado de la solicitud que corresponde a este turno. */
  private bruto(t: FilaTurno): number {
    return repartirEntreTurnos(t.precio_centavos, t.turnos)[t.orden]!;
  }

  /**
   * Comisión de un turno: cuenta los turnos que el prestador ya completó con ese cliente antes de
   * este. La usan el cobro en efectivo y el check-out con tarjeta (ganancia del libro).
   */
  async comisionDeTurno(
    turnoId: string,
    reglas?: ValorConfiguracion<'comision'>,
    db: Pool | PoolClient = this.pool,
  ): Promise<ComisionTurno> {
    const r = reglas ?? (await this.configuracion.obtener('comision'));
    const t = await this.turno(db, turnoId);
    if (!t.prestador_id) throw new ConflictException({ error: 'turno_sin_prestador' });
    const previos = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM turno t JOIN solicitud s ON s.id = t.solicitud_id
        WHERE s.cliente_id = $1 AND t.prestador_id = $2 AND t.estado = 'completado' AND t.id <> $3 AND t.inicio < $4`,
      [t.cliente_id, t.prestador_id, t.id, t.inicio],
    );
    const n = previos.rows[0]!.n;
    const { tasa, motivo } = tasaComision(r, {
      esPlan: t.modalidad.startsWith('plan_'),
      serviciosPreviosMismoCliente: n,
    });
    const brutoCentavos = this.bruto(t);
    return {
      brutoCentavos,
      tasa,
      motivo,
      comisionCentavos: comisionCentavos(brutoCentavos, tasa),
      serviciosPreviosMismoCliente: n,
    };
  }

  /** El prestador marca «cobrado en efectivo» en el check-out (o con el turno en curso). */
  async marcar(yo: Identidad, turnoId: string, moneda: 'USD' | 'CUP') {
    const [reglas, tasa] = await Promise.all([
      this.configuracion.obtener('efectivo'),
      this.configuracion.obtener('moneda.tasa_cup'),
    ]);
    const t = await this.turno(this.pool, turnoId);
    if (t.prestador_id !== yo.usuarioId) throw new NotFoundException({ error: 'turno_no_encontrado' });
    if (t.forma_pago !== 'efectivo') throw new UnprocessableEntityException({ error: 'turno_no_es_efectivo' });
    if (!['en_curso', 'completado'].includes(t.estado))
      throw new ConflictException({ error: 'turno_no_iniciado', estado: t.estado });
    const bruto = this.bruto(t);
    const importe = importesEfectivo(bruto, reglas.monedas, tasa.cupPorUsd).find((i) => i.moneda === moneda);
    if (!importe) throw new UnprocessableEntityException({ error: 'moneda_no_admitida', moneda });
    const nuevo = await this.pool.query(
      `INSERT INTO cobro_efectivo (turno_id, solicitud_id, prestador_id, importe_centavos, moneda, importe_moneda, tasa_cup)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (turno_id) DO NOTHING RETURNING turno_id`,
      [t.id, t.solicitud_id, yo.usuarioId, bruto, moneda, importe.importe, moneda === 'CUP' ? tasa.cupPorUsd : null],
    );
    if (!nuevo.rows[0]) {
      const previo = await this.estado(t.id);
      if (previo.moneda !== moneda) throw new ConflictException({ error: 'cobro_ya_marcado', moneda: previo.moneda });
      return previo;
    }
    return this.estado(t.id);
  }

  async estado(turnoId: string) {
    const { rows } = await this.pool.query(
      `SELECT turno_id AS "turnoId", solicitud_id AS "solicitudId", estado, moneda, importe_centavos AS "importeCentavos",
              importe_moneda::float AS "importeMoneda", tasa_cup::float AS "tasaCup", marcado_en AS "marcadoEn",
              respondido_como AS "respondidoComo", respondido_en AS "respondidoEn",
              tasa_comision::float AS "tasaComision", motivo_comision AS "motivoComision", comision_centavos AS "comisionCentavos"
         FROM cobro_efectivo WHERE turno_id = $1`,
      [turnoId],
    );
    if (!rows[0]) throw new NotFoundException({ error: 'cobro_no_marcado' });
    return rows[0];
  }

  /** Lo que ve el cliente o la coordinación antes de confirmar (sin datos de la comisión). */
  async verComoCliente(yo: Identidad, turnoId: string) {
    const t = await this.turno(this.pool, turnoId);
    this.como(yo, t);
    const e = await this.estado(turnoId);
    return {
      turnoId: e.turnoId,
      estado: e.estado,
      moneda: e.moneda,
      importeMoneda: e.importeMoneda,
      marcadoEn: e.marcadoEn,
    };
  }

  private como(yo: Identidad, t: FilaTurno): 'cliente' | 'coordinador' {
    if (t.cliente_id === yo.usuarioId) return 'cliente';
    if (yo.mfa && yo.roles.some((r) => r === 'coordinador' || r === 'administrador')) return 'coordinador';
    throw new NotFoundException({ error: 'turno_no_encontrado' });
  }

  /**
   * El cliente en su app (o la coordinación tras llamarle) confirma que pagó en efectivo, o dice
   * que no: conforme → deuda de comisión en el libro (misma transacción); no conforme → disputa.
   */
  async responder(yo: Identidad, turnoId: string, conforme: boolean, motivo?: string) {
    const reglas = await this.configuracion.obtener('comision');
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const t = await this.turno(c, turnoId, true);
      const como = this.como(yo, t);
      const cobro = await c.query<{ estado: string; prestador_id: string }>(
        'SELECT estado, prestador_id FROM cobro_efectivo WHERE turno_id = $1 FOR UPDATE',
        [turnoId],
      );
      const fila = cobro.rows[0];
      if (!fila) throw new NotFoundException({ error: 'cobro_no_marcado' });
      if (fila.estado !== 'marcado') {
        await c.query('ROLLBACK');
        if ((fila.estado === 'confirmado') === conforme) return this.estado(turnoId);
        throw new ConflictException({ error: 'cobro_ya_respondido', estado: fila.estado });
      }
      if (conforme) {
        const com = await this.comisionDeTurno(turnoId, reglas, c);
        await this.contabilidad.deudaEfectivo(
          { turnoId, prestadorId: fila.prestador_id, comision: com.comisionCentavos },
          c,
        );
        await c.query(
          `UPDATE cobro_efectivo SET estado = 'confirmado', respondido_por = $2, respondido_como = $3, respondido_en = now(),
                  tasa_comision = $4, motivo_comision = $5, comision_centavos = $6 WHERE turno_id = $1`,
          [turnoId, yo.usuarioId, como, com.tasa, com.motivo, com.comisionCentavos],
        );
      } else {
        await c.query(
          `UPDATE cobro_efectivo SET estado = 'disputado', respondido_por = $2, respondido_como = $3, respondido_en = now(),
                  motivo_disputa = $4 WHERE turno_id = $1`,
          [turnoId, yo.usuarioId, como, motivo ?? null],
        );
        const estado = t.estado_solicitud as Parameters<typeof puedeTransitar>[0];
        if (puedeTransitar(estado, 'en_disputa', como))
          await this.solicitudes.transitar(
            c,
            t.solicitud_id,
            'en_disputa',
            como,
            yo.usuarioId,
            `efectivo no reconocido: ${motivo ?? ''}`.trim(),
          );
      }
      if (como === 'coordinador') {
        await c.query(
          `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, valor_nuevo)
           VALUES ($1, 'coordinador', $2, 'cobro_efectivo', $3, $4::jsonb)`,
          [
            yo.usuarioId,
            conforme ? 'confirmar_efectivo' : 'disputar_efectivo',
            turnoId,
            JSON.stringify({ conforme, motivo }),
          ],
        );
      }
      await c.query('COMMIT');
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
    return this.estado(turnoId);
  }

  /** Cobros marcados que el cliente aún no confirmó: la coordinación llama (más antiguos primero). */
  async pendientes() {
    const { rows } = await this.pool.query(
      `SELECT ce.turno_id AS "turnoId", ce.solicitud_id AS "solicitudId", ce.moneda, ce.importe_moneda::float AS "importeMoneda",
              ce.marcado_en AS "marcadoEn", p.nombre AS prestador
         FROM cobro_efectivo ce JOIN prestador p ON p.usuario_id = ce.prestador_id
        WHERE ce.estado = 'marcado' ORDER BY ce.marcado_en LIMIT 200`,
    );
    return rows;
  }

  /** Saldo del propio prestador: disponible, retenido, deuda de efectivo y si puede recibir efectivo. */
  async saldoPrestador(yo: Identidad) {
    const [saldo, reglas] = await Promise.all([
      this.contabilidad.saldoPrestador(yo.usuarioId),
      this.configuracion.obtener('efectivo'),
    ]);
    const limite = Math.round(reglas.limiteDeudaPrestadorUsd * 100);
    return { ...saldo, limiteDeudaCentavos: limite, efectivoBloqueado: saldo.deuda >= limite };
  }
}
