import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import { z } from 'zod';
import { AsignacionServicio, MOTIVOS_VALIDOS } from '../asignacion/asignacion.servicio';
import { ConfiguracionServicio } from '../configuracion/configuracion.servicio';
import { PG_POOL } from '../db/tokens';
import type { Identidad } from '../identidad/tokens';
import { NotificacionesServicio, fechaCorta } from '../notificaciones/notificaciones.servicio';
import type { Actor } from '../solicitudes/maquina';
import { SolicitudesServicio } from '../solicitudes/solicitudes.servicio';

const HORA = 3_600_000;

export type CausaSustitucion = 'sin_confirmacion' | 'no_presentado' | 'cancelacion_prestador';

export const cancelacionPrestador = z.object({
  motivo: z.enum(['enfermedad', 'emergencia', 'conflicto', 'personal', 'otro']),
  detalle: z.string().trim().max(300).optional(),
});
export const marcaNoPresentado = z.object({ motivo: z.string().trim().min(5).max(500) });

/** Faltas justificadas: quedan registradas, pero no penalizan (especificación § Sustituciones). */
export function esJustificada(causa: CausaSustitucion, motivo: string | null): boolean {
  return causa === 'cancelacion_prestador' && (MOTIVOS_VALIDOS as readonly string[]).includes(motivo ?? '');
}

/** Compensación al cliente en centavos: fracción del precio de ESE turno (el precio de la solicitud entre sus turnos). */
export function compensacionCentavos(precioSolicitud: number, turnos: number, fraccion: number): number {
  if (turnos <= 0 || fraccion <= 0) return 0;
  return Math.round((precioSolicitud / turnos) * fraccion);
}

interface Recordatorio {
  /** Horas antes del inicio. */
  horas: number;
  /** true = pide confirmar (va a turnos `asignado`); false = recuerda un turno ya confirmado. */
  pideConfirmar: boolean;
}

/**
 * Qué recordatorios tocan: los de antes del límite de confirmación piden confirmar; los del propio
 * límite o después solo recuerdan a quien ya confirmó (a quien no confirmó le llega la sustitución).
 */
export function planRecordatorios(recordatoriosHoras: number[], confirmacionPreviaHoras: number): Recordatorio[] {
  return [...new Set(recordatoriosHoras)]
    .sort((a, b) => b - a)
    .map((horas) => ({ horas, pideConfirmar: horas > confirmacionPreviaHoras }));
}

/**
 * Confirmación previa y sustitución (F1-24, D-45).
 * - Recordatorios al prestador (por defecto 24 h y 3 h antes). El de 24 h pide confirmar.
 * - Confirmación obligatoria antes del límite (por defecto 3 h antes). Aceptar dentro del límite ya es confirmar.
 * - Sin confirmación, no presentado o cancelación del prestador: sustitución. El turno vuelve al motor en
 *   modo urgente sin quien falló; el cliente recibe aviso, la compensación de la causa como saldo a favor
 *   y, al cubrirse, el nombre de la nueva persona. La falta sin causa justificada penaliza.
 */
@Injectable()
export class SustitucionServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly configuracion: ConfiguracionServicio,
    private readonly asignacion: AsignacionServicio,
    private readonly solicitudes: SolicitudesServicio,
    private readonly notificaciones: NotificacionesServicio,
  ) {}

  /** Lo que corre el worker cada minuto: autoconfirmaciones, recordatorios y sustituciones por falta de confirmación. */
  async procesar(ahora = Date.now()): Promise<{ recordatorios: number; autoconfirmados: number; sustituidos: number }> {
    const op = await this.configuracion.obtener('operacion');
    const sus = await this.configuracion.obtener('sustitucion');
    const limite = op.confirmacionPreviaHoras * HORA;

    // 1. Quien aceptó ya dentro del límite de confirmación no tiene tiempo de confirmar: aceptar es confirmar.
    const auto = await this.pool.query<{ id: string; prestador_id: string; solicitud_id: string }>(
      `SELECT id, prestador_id, solicitud_id FROM turno
        WHERE estado = 'asignado' AND prestador_id IS NOT NULL AND asignado_en >= inicio - $1 * interval '1 millisecond'`,
      [limite],
    );
    for (const t of auto.rows)
      await this.confirmarTurno(t.id, t.prestador_id, ahora, 'aceptó dentro del plazo de confirmación');

    // 2. Recordatorios: uno por turno y por hora configurada, solo si aún no ha empezado.
    let recordatorios = 0;
    for (const r of planRecordatorios(op.recordatoriosHoras, op.confirmacionPreviaHoras)) {
      const { rows } = await this.pool.query<{
        id: string;
        prestador_id: string;
        solicitud_id: string;
        inicio: Date;
        municipio: string;
      }>(
        `UPDATE turno t SET recordatorios_enviados = array_append(t.recordatorios_enviados, $3)
          FROM solicitud s
         WHERE s.id = t.solicitud_id AND t.estado = $1 AND t.prestador_id IS NOT NULL
           AND t.inicio > $2 AND t.inicio <= $2::timestamptz + $3 * interval '1 hour'
           AND NOT ($3 = ANY (t.recordatorios_enviados))
        RETURNING t.id, t.prestador_id, t.solicitud_id, t.inicio, s.municipio`,
        [r.pideConfirmar ? 'asignado' : 'confirmado', new Date(ahora), r.horas],
      );
      for (const t of rows) {
        await this.notificaciones.encolar(this.pool, {
          clave: `recordatorio:${t.id}:${t.prestador_id}:${r.horas}`,
          evento: r.pideConfirmar ? 'recordatorio' : 'aviso',
          usuarioId: t.prestador_id,
          plantilla: r.pideConfirmar ? 'recordatorioConfirmar' : 'recordatorioTurno',
          datos: {
            fecha: fechaCorta(t.inicio),
            municipio: t.municipio,
            limite: fechaCorta(t.inicio.getTime() - limite),
          },
          referencia: t.solicitud_id,
        });
        recordatorios++;
      }
    }

    // 3. Sin confirmación al llegar el límite (y con al menos `margen` desde el recordatorio que la pidió): sustitución.
    const vencidos = await this.pool.query<{ id: string }>(
      `SELECT t.id FROM turno t
        WHERE t.estado = 'asignado' AND t.prestador_id IS NOT NULL AND t.fin > $1
          AND t.inicio - $2 * interval '1 millisecond' <= $1
          AND cardinality(t.recordatorios_enviados) > 0
          AND NOT EXISTS (
            SELECT 1 FROM notificacion n
             WHERE n.clave LIKE 'recordatorio:' || t.id || ':' || t.prestador_id || ':%'
               AND n.creado_en > $1::timestamptz - $3 * interval '1 minute')`,
      [new Date(ahora), limite, sus.margenConfirmacionMin],
    );
    let sustituidos = 0;
    for (const t of vencidos.rows) {
      const r = await this.sustituir(t.id, 'sin_confirmacion', { tipo: 'sistema', id: null }, null, ahora).catch(
        () => null,
      );
      if (r) sustituidos++;
    }
    return { recordatorios, autoconfirmados: auto.rows.length, sustituidos };
  }

  /** El prestador confirma su turno (`asignado` → `confirmado`). Repetir no hace nada. */
  async confirmar(yo: Identidad, turnoId: string, ahora = Date.now()) {
    const t = await this.turnoPropio(yo, turnoId);
    if (t.estado === 'confirmado') return { estado: 'confirmado' };
    if (t.estado !== 'asignado' || t.fin.getTime() <= ahora)
      throw new ConflictException({ error: 'turno_no_confirmable' });
    await this.confirmarTurno(turnoId, yo.usuarioId, ahora, 'confirmación del prestador');
    return { estado: 'confirmado' };
  }

  /** El prestador deja un turno suyo que aún no empezó: sustitución; enfermedad y emergencia no penalizan. */
  async cancelarPorPrestador(
    yo: Identidad,
    turnoId: string,
    c: z.infer<typeof cancelacionPrestador>,
    ahora = Date.now(),
  ) {
    const t = await this.turnoPropio(yo, turnoId);
    if (!['asignado', 'confirmado'].includes(t.estado) || t.inicio.getTime() <= ahora)
      throw new ConflictException({ error: 'turno_no_cancelable' });
    const motivo = c.detalle ? `${c.motivo}: ${c.detalle}` : c.motivo;
    return this.sustituir(
      turnoId,
      'cancelacion_prestador',
      { tipo: 'prestador', id: yo.usuarioId },
      motivo,
      ahora,
      c.motivo,
    );
  }

  /** La coordinación marca un no presentado (el turno ya empezó y nadie llegó): sustitución urgente. */
  async noPresentado(yo: Identidad, turnoId: string, motivo: string, ahora = Date.now()) {
    const r = await this.pool.query<{ estado: string; inicio: Date; fin: Date }>(
      'SELECT estado, inicio, fin FROM turno WHERE id = $1',
      [turnoId],
    );
    const t = r.rows[0];
    if (!t) throw new NotFoundException({ error: 'turno_no_encontrado' });
    if (!['asignado', 'confirmado'].includes(t.estado) || t.inicio.getTime() > ahora || t.fin.getTime() <= ahora)
      throw new ConflictException({ error: 'turno_no_marcable' });
    return this.sustituir(turnoId, 'no_presentado', { tipo: 'coordinador', id: yo.usuarioId }, motivo, ahora);
  }

  /** Sustituciones para la coordinación: abiertas primero, con causa, plazo y quién cubrió. */
  async lista(soloAbiertas: boolean) {
    const { rows } = await this.pool.query(
      `SELECT su.id, su.turno_id AS "turnoId", su.solicitud_id AS "solicitudId", su.causa, su.motivo, su.justificada,
              su.iniciada_en AS "iniciadaEn", su.plazo_hasta AS "plazoHasta", su.cubierta_en AS "cubiertaEn",
              su.compensacion_centavos AS "compensacionCentavos", ps.nombre AS saliente, pe.nombre AS entrante,
              t.inicio, t.fin, t.escalado_en AS "escaladoEn"
         FROM sustitucion su JOIN turno t ON t.id = su.turno_id
         JOIN prestador ps ON ps.usuario_id = su.prestador_saliente
         LEFT JOIN prestador pe ON pe.usuario_id = su.prestador_entrante
        WHERE NOT $1 OR su.cubierta_en IS NULL
        ORDER BY su.cubierta_en IS NULL DESC, su.iniciada_en DESC LIMIT 200`,
      [soloAbiertas],
    );
    return rows;
  }

  private async turnoPropio(yo: Identidad, turnoId: string) {
    if (!z.uuid().safeParse(turnoId).success) throw new NotFoundException({ error: 'turno_no_encontrado' });
    const r = await this.pool.query<{ estado: string; prestador_id: string | null; inicio: Date; fin: Date }>(
      'SELECT estado, prestador_id, inicio, fin FROM turno WHERE id = $1',
      [turnoId],
    );
    const t = r.rows[0];
    if (!t) throw new NotFoundException({ error: 'turno_no_encontrado' });
    if (t.prestador_id !== yo.usuarioId) throw new ForbiddenException({ error: 'turno_ajeno' });
    return t;
  }

  private async confirmarTurno(turnoId: string, prestadorId: string, ahora: number, motivo: string) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await c.query<{ solicitud_id: string }>(
        `UPDATE turno SET estado = 'confirmado', confirmado_en = $3
          WHERE id = $1 AND prestador_id = $2 AND estado = 'asignado' RETURNING solicitud_id`,
        [turnoId, prestadorId, new Date(ahora)],
      );
      const sid = r.rows[0]?.solicitud_id;
      if (sid) {
        // La solicitud pasa a «confirmada» cuando ninguno de sus turnos espera persona ni confirmación.
        const s = await c.query<{ estado: string; faltan: number }>(
          `SELECT s.estado, (SELECT count(*)::int FROM turno t WHERE t.solicitud_id = s.id AND t.estado IN ('pendiente', 'asignado')) AS faltan
             FROM solicitud s WHERE s.id = $1 FOR UPDATE`,
          [sid],
        );
        if (s.rows[0]!.estado === 'asignada' && s.rows[0]!.faltan === 0)
          await this.solicitudes.transitar(c, sid, 'confirmada', 'prestador', prestadorId, motivo);
      }
      await c.query('COMMIT');
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  }

  /**
   * Núcleo de la sustitución, en una transacción: registro, penalización si no está justificada,
   * compensación al cliente, turno de vuelta al motor en modo urgente, transiciones de la solicitud,
   * avisos y auditoría. Después, el motor ofrece el turno a la siguiente persona.
   */
  private async sustituir(
    turnoId: string,
    causa: CausaSustitucion,
    actor: { tipo: 'prestador' | 'coordinador' | 'sistema'; id: string | null },
    motivo: string | null,
    ahora: number,
    motivoCodigo: string | null = motivo,
  ) {
    const op = await this.configuracion.obtener('operacion');
    const sus = await this.configuracion.obtener('sustitucion');
    const c = await this.pool.connect();
    let resultado: { sustitucionId: string; compensacionCentavos: number; justificada: boolean };
    try {
      await c.query('BEGIN');
      const r = await c.query<{
        id: string;
        solicitud_id: string;
        prestador_id: string | null;
        estado: string;
        inicio: Date;
      }>('SELECT id, solicitud_id, prestador_id, estado, inicio FROM turno WHERE id = $1 FOR UPDATE', [turnoId]);
      const t = r.rows[0];
      if (!t || !t.prestador_id || !['asignado', 'confirmado'].includes(t.estado))
        throw new ConflictException({ error: 'turno_no_sustituible' });
      const s = (
        await c.query<{ cliente_id: string; estado: string; precio_centavos: number; turnos: number }>(
          `SELECT s.cliente_id, s.estado, s.precio_centavos, (SELECT count(*)::int FROM turno x WHERE x.solicitud_id = s.id) AS turnos
             FROM solicitud s WHERE s.id = $1 FOR UPDATE`,
          [t.solicitud_id],
        )
      ).rows[0]!;
      const justificada = esJustificada(causa, motivoCodigo);
      const compensacion = compensacionCentavos(s.precio_centavos, s.turnos, sus.compensacionCliente[causa]);
      const ins = await c.query<{ id: string }>(
        `INSERT INTO sustitucion (turno_id, solicitud_id, prestador_saliente, causa, motivo, justificada, actor_tipo, actor_id,
                                  iniciada_en, plazo_hasta, compensacion_centavos)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [
          turnoId,
          t.solicitud_id,
          t.prestador_id,
          causa,
          motivo,
          justificada,
          actor.tipo,
          actor.id,
          new Date(ahora),
          new Date(ahora + op.sustitucionGarantizadaHoras * HORA),
          compensacion,
        ],
      );
      const sustitucionId = ins.rows[0]!.id;
      if (!justificada)
        await c.query(
          'INSERT INTO penalizacion_prestador (prestador_id, sustitucion_id, causa, puntos) VALUES ($1, $2, $3, $4)',
          [t.prestador_id, sustitucionId, causa, sus.puntosPenalizacion[causa]],
        );
      if (compensacion > 0)
        await c.query(
          `INSERT INTO credito_cliente (cliente_id, importe_centavos, motivo, referencia, clave)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            s.cliente_id,
            compensacion,
            `compensación por sustitución (${causa})`,
            sustitucionId,
            `sustitucion:${sustitucionId}`,
          ],
        );
      await c.query(
        `UPDATE turno SET prestador_id = NULL, estado = 'pendiente', asignado_en = NULL, confirmado_en = NULL,
                asignacion_manual = false, escalado_en = NULL, motivo_escalado = NULL, recordatorios_enviados = '{}',
                sustitucion_desde = $2
          WHERE id = $1`,
        [turnoId, new Date(ahora)],
      );
      // La solicitud vuelve a «buscando» (el no presentado queda registrado como estado intermedio).
      const actorSolicitud: Actor = actor.tipo === 'coordinador' ? 'coordinador' : 'sistema';
      if (['asignada', 'confirmada'].includes(s.estado)) {
        if (causa === 'no_presentado')
          await this.solicitudes.transitar(
            c,
            t.solicitud_id,
            'no_presentado',
            actorSolicitud,
            actor.id,
            motivo ?? causa,
          );
        await this.solicitudes.transitar(
          c,
          t.solicitud_id,
          'buscando',
          actorSolicitud,
          actor.id,
          `sustitución: ${causa}${motivo ? ` (${motivo})` : ''}`,
        );
      }
      const fecha = fechaCorta(t.inicio);
      await this.notificaciones.encolar(c, {
        clave: `sustitucion:${sustitucionId}:cliente`,
        evento: 'cambio',
        usuarioId: s.cliente_id,
        plantilla: 'sustitucionCliente',
        datos: { fecha },
        referencia: t.solicitud_id,
      });
      if (actor.tipo !== 'prestador')
        await this.notificaciones.encolar(c, {
          clave: `sustitucion:${sustitucionId}:saliente`,
          evento: 'cancelacion',
          usuarioId: t.prestador_id,
          plantilla: 'sustitucionPrestador',
          datos: { fecha },
          referencia: t.solicitud_id,
        });
      await c.query(
        `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, valor_nuevo)
         VALUES ($1, $2, 'sustitucion', 'turno', $3, $4::jsonb)`,
        [
          actor.id,
          actor.tipo,
          turnoId,
          JSON.stringify({ causa, motivo, justificada, saliente: t.prestador_id, compensacionCentavos: compensacion }),
        ],
      );
      await c.query('COMMIT');
      resultado = { sustitucionId, compensacionCentavos: compensacion, justificada };
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
    const oferta = await this.asignacion.ofrecerSiguiente(turnoId, ahora).catch(() => ({ resultado: 'nada' as const }));
    return { ...resultado, estado: 'buscando_sustituto', oferta: oferta.resultado };
  }
}
