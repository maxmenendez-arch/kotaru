import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  type Prestador,
  type ReglasAsignacion,
  asignar,
  conflictosDeHorario,
  reglasAsignacionPorDefecto,
} from '@e24/asignacion';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { hoyEnLaHabana } from '../catalogo/catalogo.servicio';
import type { ValorConfiguracion } from '../configuracion/claves';
import { ConfiguracionServicio } from '../configuracion/configuracion.servicio';
import { PG_POOL } from '../db/tokens';
import type { Identidad } from '../identidad/tokens';
import { NotificacionesServicio, fechaCorta } from '../notificaciones/notificaciones.servicio';
import { DisponibilidadServicio } from '../prestadores/disponibilidad.servicio';
import { SolicitudesServicio } from '../solicitudes/solicitudes.servicio';

const HORA = 3_600_000;
const DIA = 24 * HORA;
/** Motivos de rechazo que no cuentan para la revisión de cuenta. */
export const MOTIVOS_VALIDOS = ['enfermedad', 'emergencia'] as const;

export const respuestaRechazo = z.object({
  motivo: z.enum(['enfermedad', 'emergencia', 'otro_trabajo', 'distancia', 'horario', 'personal']),
  detalle: z.string().trim().max(300).optional(),
});
export const asignacionManual = z.object({ prestadorId: z.uuid(), motivo: z.string().trim().min(5).max(500) });

interface Turno {
  id: string;
  solicitud_id: string;
  inicio: Date;
  fin: Date;
  prestador_id: string | null;
  escalado_en: Date | null;
  /** Con sustitución abierta (F1-24) el motor corre en modo urgente, también si el turno ya empezó. */
  sustitucion_desde: Date | null;
}

/**
 * Paso 3 de la asignación justa: ofrecer el turno a UNA persona cada vez, con tiempo límite.
 * El orden lo decide el motor puro (@e24/asignacion) y se guarda la explicación completa.
 * - Si acepta: queda asignado (con bloqueo del turno y del prestador: nunca doble asignación).
 * - Si rechaza o deja vencer: su turno en el ciclo se consume y se ofrece al siguiente.
 * - Tras `maxOfertas` sin éxito, o si faltan menos de `escalarSiFaltanHoras`, escala a la coordinación.
 * - Planes: quien tiene turnos del mismo plan va primero (continuidad), como un favorito.
 */
@Injectable()
export class AsignacionServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly configuracion: ConfiguracionServicio,
    private readonly disponibilidad: DisponibilidadServicio,
    private readonly solicitudes: SolicitudesServicio,
    private readonly notificaciones: NotificacionesServicio,
  ) {}

  /**
   * Aviso crítico de asignación (push y SMS, F1-23) en la misma transacción: al cliente, uno por
   * solicitud y prestador (un plan aceptado entero no manda un SMS por turno); al prestador solo
   * si no fue él quien aceptó (asignación manual).
   */
  private async avisarAsignacion(c: PoolClient, turnoId: string, prestadorId: string, avisarPrestador: boolean) {
    const r = await c.query<{
      cliente_id: string;
      solicitud_id: string;
      inicio: Date;
      municipio: string;
      nombre: string;
    }>(
      `SELECT s.cliente_id, s.id AS solicitud_id, t.inicio, s.municipio, p.nombre
       FROM turno t JOIN solicitud s ON s.id = t.solicitud_id JOIN prestador p ON p.usuario_id = $2
       WHERE t.id = $1`,
      [turnoId, prestadorId],
    );
    const f = r.rows[0];
    if (!f) return;
    const fecha = fechaCorta(f.inicio);
    await this.notificaciones.encolar(c, {
      clave: `asignacion:${f.solicitud_id}:${prestadorId}`,
      evento: 'asignacion',
      usuarioId: f.cliente_id,
      plantilla: 'asignacionCliente',
      datos: { prestador: f.nombre.trim().split(/\s+/)[0]!, fecha },
      referencia: f.solicitud_id,
    });
    if (avisarPrestador)
      await this.notificaciones.encolar(c, {
        clave: `asignacion:${turnoId}`,
        evento: 'asignacion',
        usuarioId: prestadorId,
        plantilla: 'asignacionPrestador',
        datos: { fecha, municipio: f.municipio },
        referencia: f.solicitud_id,
      });
  }

  /** Cierra la sustitución abierta del turno, si la hay, con quien lo cubre (F1-24). */
  private async cubrirSustitucion(c: PoolClient, turnoId: string, prestadorId: string, ahora: number) {
    await c.query(
      `UPDATE sustitucion SET prestador_entrante = $2, cubierta_en = $3 WHERE turno_id = $1 AND cubierta_en IS NULL`,
      [turnoId, prestadorId, new Date(ahora)],
    );
  }

  /** Lo que corre el worker cada minuto: vence ofertas y ofrece los turnos que esperan. */
  async procesar(ahora = Date.now()): Promise<{ vencidas: number; ofrecidas: number; escaladas: number }> {
    const vencidas = await this.vencerOfertas(ahora);
    return { vencidas, ...(await this.ofrecerPendientes(ahora)) };
  }

  /**
   * Ofrece los turnos sin persona ni oferta pendiente. En un plan, mientras nadie tenga el PRIMER
   * turno no se ofrece el resto: así quien acepta el primero recibe primero los siguientes
   * (continuidad). Con `solicitudId` se limita a una solicitud (p. ej. justo tras aceptar).
   */
  async ofrecerPendientes(ahora = Date.now(), solicitudId?: string): Promise<{ ofrecidas: number; escaladas: number }> {
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT t.id FROM turno t JOIN solicitud s ON s.id = t.solicitud_id
        WHERE s.estado IN ('buscando', 'ofertada', 'asignada', 'confirmada') AND t.estado = 'pendiente'
          AND t.prestador_id IS NULL AND t.escalado_en IS NULL
          AND (t.inicio > $1 OR (t.sustitucion_desde IS NOT NULL AND t.fin > $1))
          AND ($2::uuid IS NULL OR s.id = $2)
          AND NOT EXISTS (SELECT 1 FROM oferta o WHERE o.turno_id = t.id AND o.respuesta IS NULL)
          AND (s.modalidad NOT LIKE 'plan\\_%' OR NOT EXISTS (
                SELECT 1 FROM (SELECT t0.id, t0.prestador_id, t0.escalado_en, t0.estado, t0.inicio FROM turno t0
                                WHERE t0.solicitud_id = s.id ORDER BY t0.inicio LIMIT 1) primero
                 WHERE primero.id <> t.id AND primero.prestador_id IS NULL AND primero.escalado_en IS NULL
                   AND primero.estado = 'pendiente' AND primero.inicio > $1))
        ORDER BY t.inicio LIMIT 100`,
      [new Date(ahora), solicitudId ?? null],
    );
    let ofrecidas = 0;
    let escaladas = 0;
    for (const t of rows) {
      const r = await this.ofrecerSiguiente(t.id, ahora);
      if (r.resultado === 'ofertada') ofrecidas++;
      if (r.resultado === 'escalada') escaladas++;
    }
    return { ofrecidas, escaladas };
  }

  /** Ofrece el turno al siguiente candidato (o escala). Seguro ante llamadas simultáneas. */
  async ofrecerSiguiente(
    turnoId: string,
    ahora = Date.now(),
  ): Promise<{ resultado: 'ofertada' | 'escalada' | 'nada'; ofertaId?: string }> {
    // La configuración se lee ANTES de tomar la conexión de la transacción: dentro de ella nunca se
    // pide otra conexión al pool (con mucha concurrencia eso agotaría el pool y se bloquearía).
    const reglas = await this.configuracion.obtener('asignacion');
    const efectivo = await this.configuracion.obtener('efectivo');
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const turno = await this.turno(c, turnoId, true);
      const pendiente = await c.query('SELECT 1 FROM oferta WHERE turno_id = $1 AND respuesta IS NULL', [turnoId]);
      if (turno.prestador_id || turno.escalado_en || pendiente.rows[0]) {
        await c.query('COMMIT');
        return { resultado: 'nada' };
      }
      const previas = await c.query<{ prestador_id: string; enviada_en: Date }>(
        'SELECT prestador_id, enviada_en FROM oferta WHERE turno_id = $1',
        [turnoId],
      );
      // Quien ya tuvo este turno y falló (sustitución) no vuelve a recibirlo, aunque no tuviera oferta.
      const salientes = await c.query<{ prestador_saliente: string }>(
        'SELECT prestador_saliente FROM sustitucion WHERE turno_id = $1',
        [turnoId],
      );
      const yaOfrecidos = new Set([
        ...previas.rows.map((r) => r.prestador_id),
        ...salientes.rows.map((r) => r.prestador_saliente),
      ]);
      // En una sustitución cuentan solo las ofertas desde que empezó y no aplica «faltan menos de 2 h»:
      // el motor corre en modo urgente hasta que alguien acepta o se agotan las ofertas (D-45).
      const sustitucion = turno.sustitucion_desde;
      const ofertasCiclo = sustitucion
        ? previas.rows.filter((r) => r.enviada_en.getTime() >= sustitucion.getTime()).length
        : previas.rows.length;
      const faltanHoras = (turno.inicio.getTime() - ahora) / HORA;
      if (ofertasCiclo >= reglas.maxOfertas || (!sustitucion && faltanHoras < reglas.escalarSiFaltanHoras)) {
        const motivo =
          ofertasCiclo >= reglas.maxOfertas
            ? `${ofertasCiclo} ofertas sin éxito${sustitucion ? ' (sustitución)' : ''}`
            : 'faltan menos de 2 h';
        await c.query('UPDATE turno SET escalado_en = now(), motivo_escalado = $2 WHERE id = $1', [turnoId, motivo]);
        await c.query('COMMIT');
        return { resultado: 'escalada' };
      }

      const { solicitud, prestadores, reglasMotor } = await this.datosMotor(
        c,
        turno,
        ahora,
        reglas,
        efectivo.limiteDeudaPrestadorUsd,
      );
      const resultado = asignar(prestadores, solicitud, { ahora, reglas: reglasMotor });
      const registro = await c.query<{ id: string }>(
        `INSERT INTO registro_asignacion (turno_id, evaluado_en, modo, semilla, mediana_horas, orden, descartes)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          turnoId,
          new Date(ahora),
          resultado.modo,
          resultado.semilla,
          resultado.medianaHorasGrupo,
          JSON.stringify(resultado.orden),
          JSON.stringify(resultado.descartes),
        ],
      );
      const siguiente = resultado.orden.find((cand) => !yaOfrecidos.has(cand.prestadorId));
      if (!siguiente) {
        await c.query('UPDATE turno SET escalado_en = now(), motivo_escalado = $2 WHERE id = $1', [
          turnoId,
          'sin candidatos disponibles',
        ]);
        await c.query('COMMIT');
        return { resultado: 'escalada' };
      }
      const minutos = solicitud.urgente
        ? reglas.tiempoLimiteUrgenteMin
        : faltanHoras >= 24
          ? reglas.tiempoLimiteProgramadoMin
          : Math.round((reglas.tiempoLimiteUrgenteMin + reglas.tiempoLimiteProgramadoMin) / 2); // D-26
      const oferta = await c.query<{ id: string }>(
        `INSERT INTO oferta (turno_id, prestador_id, registro_id, orden, enviada_en, vence_en)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [
          turnoId,
          siguiente.prestadorId,
          registro.rows[0]!.id,
          previas.rows.length + 1,
          new Date(ahora),
          new Date(ahora + minutos * 60_000),
        ],
      );
      const estado = await c.query<{ estado: string }>('SELECT estado FROM solicitud WHERE id = $1', [
        turno.solicitud_id,
      ]);
      if (estado.rows[0]!.estado === 'buscando') {
        await this.solicitudes.transitar(
          c,
          turno.solicitud_id,
          'ofertada',
          'sistema',
          null,
          `oferta ${previas.rows.length + 1}`,
        );
      }
      await c.query('COMMIT');
      return { resultado: 'ofertada', ofertaId: oferta.rows[0]!.id };
    } catch (error) {
      await c.query('ROLLBACK');
      // Otra llamada simultánea ya creó la oferta pendiente de este turno: no es un error.
      if ((error as { code?: string }).code === '23505') return { resultado: 'nada' };
      throw error;
    } finally {
      c.release();
    }
  }

  async misOfertas(yo: Identidad) {
    const { rows } = await this.pool.query(
      `SELECT o.id, s.id AS "solicitudId", o.vence_en AS "venceEn", t.inicio, t.fin, s.servicio, s.modalidad, s.municipio, s.urgente,
              s.requisitos, p.sexo AS "sexoPaciente", extract(year FROM now())::int - p.anio_nacimiento AS "edadPaciente"
         FROM oferta o JOIN turno t ON t.id = o.turno_id JOIN solicitud s ON s.id = t.solicitud_id JOIN paciente p ON p.id = s.paciente_id
        WHERE o.prestador_id = $1 AND o.respuesta IS NULL AND o.vence_en > now() ORDER BY o.vence_en`,
      [yo.usuarioId],
    );
    return rows; // sin dirección: el prestador la ve solo después de aceptar
  }

  /**
   * Aceptar: bloquea la oferta, el turno y al prestador (en ese orden) y vuelve a comprobar que
   * no tenga otro turno que se solape. Así, aunque lleguen 100 aceptaciones a la vez, cada turno
   * queda con un solo prestador y cada prestador sin solapes.
   */
  async aceptar(yo: Identidad, ofertaId: string, ahora = Date.now(), { ofrecerResto = true } = {}) {
    const reglas = { ...reglasAsignacionPorDefecto, ...(await this.configuracion.obtener('asignacion')) };
    const c = await this.pool.connect();
    let siguienteTurno: string | null = null;
    let restoDelPlan: string | null = null;
    try {
      await c.query('BEGIN');
      const o = await this.ofertaPendiente(c, yo, ofertaId, ahora);
      const turno = await this.turno(c, o.turno_id, true);
      await c.query('SELECT 1 FROM prestador WHERE usuario_id = $1 FOR UPDATE', [yo.usuarioId]);
      // Se vuelve a comprobar con sus turnos de ahora: solape, descanso y máximo semanal (otras
      // ofertas aceptadas desde que se le ofreció este turno pueden haberlo vuelto imposible).
      const propios = await c.query<{ inicio: Date; fin: Date }>(
        `SELECT inicio, fin FROM turno WHERE prestador_id = $1 AND estado IN ('asignado', 'confirmado', 'en_curso')
            AND inicio < $3 AND fin > $2`,
        [yo.usuarioId, new Date(turno.inicio.getTime() - 8 * DIA), new Date(turno.fin.getTime() + 8 * DIA)],
      );
      const conflictos = conflictosDeHorario(
        propios.rows.map((t) => ({ inicio: t.inicio.getTime(), fin: t.fin.getTime() })),
        { inicio: turno.inicio.getTime(), fin: turno.fin.getTime() },
        reglas,
      );
      if (turno.prestador_id || conflictos.length) {
        await c.query(
          `UPDATE oferta SET respuesta = 'anulada', respondida_en = $2, motivo = 'conflicto_de_horario' WHERE id = $1`,
          [ofertaId, new Date(ahora)],
        );
        await c.query('COMMIT');
        siguienteTurno = turno.prestador_id ? null : turno.id;
        throw new ConflictException({ error: 'conflicto_de_horario', motivos: conflictos });
      }
      await c.query(`UPDATE oferta SET respuesta = 'aceptada', respondida_en = $2 WHERE id = $1`, [
        ofertaId,
        new Date(ahora),
      ]);
      await c.query(
        `UPDATE turno SET prestador_id = $2, estado = 'asignado', asignado_en = $3, sustitucion_desde = NULL WHERE id = $1`,
        [turno.id, yo.usuarioId, new Date(ahora)],
      );
      await this.cubrirSustitucion(c, turno.id, yo.usuarioId, ahora);
      await this.avisarAsignacion(c, turno.id, yo.usuarioId, false);
      const s = await c.query<{ estado: string; modalidad: string }>(
        'SELECT estado, modalidad FROM solicitud WHERE id = $1',
        [turno.solicitud_id],
      );
      if (s.rows[0]!.modalidad.startsWith('plan_') && ofrecerResto) restoDelPlan = turno.solicitud_id;
      if (s.rows[0]!.estado === 'ofertada') {
        await this.solicitudes.transitar(
          c,
          turno.solicitud_id,
          'asignada',
          'prestador',
          yo.usuarioId,
          'oferta aceptada',
        );
      }
      await c.query('COMMIT');
      return { estado: 'asignado', turnoId: turno.id };
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
      if (siguienteTurno) await this.ofrecerSiguiente(siguienteTurno, ahora).catch(() => undefined);
      if (restoDelPlan) await this.ofrecerPendientes(ahora, restoDelPlan).catch(() => undefined);
    }
  }

  /**
   * Acepta de una vez todas las ofertas pendientes de un plan, en orden de fecha. Las que ya no
   * caben (máximo semanal, descanso) se anulan y pasan a otra persona: el plan se cubre en rotación.
   */
  async aceptarPlan(yo: Identidad, solicitudId: string, ahora = Date.now()) {
    if (!z.uuid().safeParse(solicitudId).success) throw new NotFoundException({ error: 'sin_ofertas' });
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT o.id FROM oferta o JOIN turno t ON t.id = o.turno_id
        WHERE o.prestador_id = $1 AND t.solicitud_id = $2 AND o.respuesta IS NULL AND o.vence_en > $3
        ORDER BY t.inicio`,
      [yo.usuarioId, solicitudId, new Date(ahora)],
    );
    if (!rows.length) throw new NotFoundException({ error: 'sin_ofertas' });
    let aceptados = 0;
    let noCaben = 0;
    for (const o of rows) {
      try {
        await this.aceptar(yo, o.id, ahora, { ofrecerResto: false });
        aceptados++;
      } catch (error) {
        if (!(error instanceof ConflictException)) throw error;
        noCaben++;
      }
    }
    await this.ofrecerPendientes(ahora, solicitudId);
    return { aceptados, noCaben };
  }

  async rechazar(yo: Identidad, ofertaId: string, r: z.infer<typeof respuestaRechazo>, ahora = Date.now()) {
    const c = await this.pool.connect();
    let turnoId: string;
    try {
      await c.query('BEGIN');
      const o = await this.ofertaPendiente(c, yo, ofertaId, ahora);
      turnoId = o.turno_id;
      await c.query(
        `UPDATE oferta SET respuesta = 'rechazada', respondida_en = $2, motivo = $3, motivo_valido = $4 WHERE id = $1`,
        [
          ofertaId,
          new Date(ahora),
          r.detalle ? `${r.motivo}: ${r.detalle}` : r.motivo,
          (MOTIVOS_VALIDOS as readonly string[]).includes(r.motivo),
        ],
      );
      await c.query('COMMIT');
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
    await this.ofrecerSiguiente(turnoId, ahora);
    const revision = await this.rechazosSinMotivo(yo.usuarioId, ahora);
    return { estado: 'rechazada', rechazosSinMotivoValido30d: revision };
  }

  /** Asignación directa de la coordinación: motivo obligatorio, auditada y marcada para el informe de equidad. */
  async asignarManual(yo: Identidad, turnoId: string, prestadorId: string, motivo: string, ahora = Date.now()) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const turno = await this.turno(c, turnoId, true);
      if (turno.prestador_id) throw new ConflictException({ error: 'turno_ya_asignado' });
      await c
        .query('SELECT 1 FROM prestador WHERE usuario_id = $1 AND estado = $2 FOR UPDATE', [prestadorId, 'aprobado'])
        .then((r) => {
          if (!r.rows[0]) throw new NotFoundException({ error: 'prestador_no_disponible' });
        });
      const solape = await c.query(
        `SELECT 1 FROM turno WHERE prestador_id = $1 AND estado IN ('asignado', 'confirmado', 'en_curso') AND inicio < $3 AND fin > $2`,
        [prestadorId, turno.inicio, turno.fin],
      );
      if (solape.rows[0]) throw new ConflictException({ error: 'conflicto_de_horario' });
      await c.query(
        `UPDATE oferta SET respuesta = 'anulada', respondida_en = $2, motivo = 'asignacion_manual' WHERE turno_id = $1 AND respuesta IS NULL`,
        [turnoId, new Date(ahora)],
      );
      await c.query(
        `UPDATE turno SET prestador_id = $2, estado = 'asignado', asignado_en = $3, asignacion_manual = true, escalado_en = NULL,
                sustitucion_desde = NULL WHERE id = $1`,
        [turnoId, prestadorId, new Date(ahora)],
      );
      await this.cubrirSustitucion(c, turnoId, prestadorId, ahora);
      await this.avisarAsignacion(c, turnoId, prestadorId, true);
      const s = await c.query<{ estado: string }>('SELECT estado FROM solicitud WHERE id = $1', [turno.solicitud_id]);
      if (['buscando', 'ofertada'].includes(s.rows[0]!.estado)) {
        await this.solicitudes.transitar(
          c,
          turno.solicitud_id,
          'asignada',
          'coordinador',
          yo.usuarioId,
          `asignación manual: ${motivo}`,
        );
      }
      await c.query(
        `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, valor_nuevo)
         VALUES ($1, 'coordinador', 'asignacion_manual', 'turno', $2, $3::jsonb)`,
        [yo.usuarioId, turnoId, JSON.stringify({ prestadorId, motivo })],
      );
      await c.query('COMMIT');
      return { estado: 'asignado' };
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  }

  /** «Explicación de la asignación» para el panel: cada evaluación con candidatos, descartes y ofertas. */
  async explicacion(solicitudId: string) {
    const { rows } = await this.pool.query(
      `SELECT t.id AS "turnoId", t.inicio, t.fin, t.prestador_id AS "prestadorId", t.asignacion_manual AS manual,
              t.escalado_en AS "escaladoEn", t.motivo_escalado AS "motivoEscalado",
              coalesce((SELECT json_agg(json_build_object('evaluadoEn', r.evaluado_en, 'modo', r.modo, 'semilla', r.semilla,
                         'mediana', r.mediana_horas, 'orden', r.orden, 'descartes', r.descartes) ORDER BY r.id)
                        FROM registro_asignacion r WHERE r.turno_id = t.id), '[]') AS evaluaciones,
              coalesce((SELECT json_agg(json_build_object('prestadorId', o.prestador_id, 'orden', o.orden, 'enviadaEn', o.enviada_en,
                         'venceEn', o.vence_en, 'respuesta', o.respuesta, 'motivo', o.motivo) ORDER BY o.orden)
                        FROM oferta o WHERE o.turno_id = t.id), '[]') AS ofertas
         FROM turno t WHERE t.solicitud_id = $1 ORDER BY t.inicio`,
      [solicitudId],
    );
    if (!rows.length) throw new NotFoundException({ error: 'solicitud_no_encontrada' });
    // Nombres de todas las personas que aparecen (orden, descartes, ofertas, asignada) para que el panel no muestre ids.
    const ids = new Set<string>();
    for (const t of rows as Array<{
      prestadorId: string | null;
      evaluaciones: Array<{ orden: Array<{ prestadorId: string }>; descartes: Array<{ prestadorId: string }> }>;
      ofertas: Array<{ prestadorId: string }>;
    }>) {
      if (t.prestadorId) ids.add(t.prestadorId);
      for (const e of t.evaluaciones) for (const x of [...e.orden, ...e.descartes]) ids.add(x.prestadorId);
      for (const o of t.ofertas) ids.add(o.prestadorId);
    }
    const nombres: Record<string, string> = {};
    if (ids.size) {
      const r = await this.pool.query<{ id: string; nombre: string }>(
        'SELECT usuario_id AS id, nombre FROM prestador WHERE usuario_id = ANY($1::uuid[])',
        [[...ids]],
      );
      for (const p of r.rows) nombres[p.id] = p.nombre;
    }
    return rows.map((t) => ({ ...t, nombres }));
  }

  async vencerOfertas(ahora = Date.now()): Promise<number> {
    const { rows } = await this.pool.query<{ turno_id: string }>(
      `UPDATE oferta SET respuesta = 'vencida', respondida_en = $1 WHERE respuesta IS NULL AND vence_en <= $1 RETURNING turno_id`,
      [new Date(ahora)],
    );
    for (const r of rows) await this.ofrecerSiguiente(r.turno_id, ahora);
    return rows.length;
  }

  private async rechazosSinMotivo(prestadorId: string, ahora: number): Promise<number> {
    const { rows } = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM oferta WHERE prestador_id = $1 AND respondida_en > $2
          AND ((respuesta = 'rechazada' AND NOT coalesce(motivo_valido, false)) OR respuesta = 'vencida')`,
      [prestadorId, new Date(ahora - 30 * DIA)],
    );
    return rows[0]!.n;
  }

  private async ofertaPendiente(c: PoolClient, yo: Identidad, ofertaId: string, ahora: number) {
    if (!z.uuid().safeParse(ofertaId).success) throw new NotFoundException({ error: 'oferta_no_encontrada' });
    const { rows } = await c.query<{
      turno_id: string;
      prestador_id: string;
      respuesta: string | null;
      vence_en: Date;
    }>('SELECT turno_id, prestador_id, respuesta, vence_en FROM oferta WHERE id = $1 FOR UPDATE', [ofertaId]);
    const o = rows[0];
    if (!o || o.prestador_id !== yo.usuarioId) throw new NotFoundException({ error: 'oferta_no_encontrada' });
    if (o.respuesta) throw new ConflictException({ error: 'oferta_ya_respondida' });
    if (o.vence_en.getTime() <= ahora) throw new ForbiddenException({ error: 'oferta_vencida' });
    return o;
  }

  private async turno(c: PoolClient, id: string, bloquear: boolean): Promise<Turno> {
    if (!z.uuid().safeParse(id).success) throw new NotFoundException({ error: 'turno_no_encontrado' });
    const { rows } = await c.query<Turno>(
      `SELECT id, solicitud_id, inicio, fin, prestador_id, escalado_en, sustitucion_desde FROM turno WHERE id = $1 ${bloquear ? 'FOR UPDATE' : ''}`,
      [id],
    );
    if (!rows[0]) throw new NotFoundException({ error: 'turno_no_encontrado' });
    return rows[0];
  }

  /** Construye la entrada del motor puro con datos frescos de la base. */
  private async datosMotor(
    c: PoolClient,
    turno: Turno,
    ahora: number,
    asig: ValorConfiguracion<'asignacion'>,
    limiteDeuda: number,
  ) {
    const s = (
      await c.query(
        `SELECT s.*, sc.certificaciones_aceptadas, cl.prestadores_bloqueados,
                -- Continuidad: quien tiene en el plan el bloque de la misma hora del día más cercano.
                (SELECT t2.prestador_id FROM turno t2
                  WHERE t2.solicitud_id = s.id AND t2.prestador_id IS NOT NULL AND t2.id <> $2
                    AND mod(round(extract(epoch FROM t2.inicio - $3::timestamptz))::bigint, 86400) = 0
                  ORDER BY abs(extract(epoch FROM t2.inicio - $3::timestamptz)) LIMIT 1) AS continuidad
           FROM solicitud s JOIN servicio_catalogo sc ON sc.codigo = s.servicio JOIN cliente cl ON cl.usuario_id = s.cliente_id
          WHERE s.id = $1`,
        [turno.solicitud_id, turno.id, turno.inicio],
      )
    ).rows[0];
    const reglasMotor: Partial<ReglasAsignacion> = { ...asig, limiteDeudaEfectivoUsd: limiteDeuda };
    const desde = ahora - asig.ventanaDias * DIA;
    // incidenciaGraveAbierta: llega con las incidencias (F1-28); hasta entonces nadie tiene una abierta.
    const filas = (
      await c.query(
        `SELECT p.*, u.creado_en AS alta,
                (SELECT min(d.vencimiento) FROM documento_verificacion d WHERE d.prestador_id = p.usuario_id AND d.estado = 'aprobado'
                    AND d.vencimiento IS NOT NULL) AS docs_vencen,
                (SELECT max(t.asignado_en) FROM turno t WHERE t.prestador_id = p.usuario_id) AS ultima_asignacion,
                (SELECT max(o.respondida_en) FROM oferta o WHERE o.prestador_id = p.usuario_id AND o.respuesta IN ('rechazada', 'vencida')) AS ultimo_rechazo,
                false AS incidencia,
                -- Deuda de efectivo: solo la del libro contable (F1-20), nunca una columna aparte.
                (SELECT coalesce(sum(m.importe_centavos), 0) FROM movimiento_contable m
                  WHERE m.cuenta_id = 'prestador:' || p.usuario_id || ':deuda_efectivo') AS deuda_centavos,
                -- D-121: plazo de antecedentes terminado (el último día aún vale) sin verificarlos ni uno en revisión.
                (p.antecedentes_verificados IS NOT TRUE
                  AND (p.antecedentes_limite IS NULL OR p.antecedentes_limite < $1::date)
                  AND NOT EXISTS (SELECT 1 FROM documento_verificacion d WHERE d.prestador_id = p.usuario_id
                                     AND d.tipo = 'antecedentes_penales' AND d.estado = 'pendiente' AND d.borrado_en IS NULL)
                ) AS antecedentes_sin_presentar
           FROM prestador p JOIN usuario u ON u.id = p.usuario_id
          WHERE p.estado = 'aprobado' AND u.estado = 'activo'`,
        [hoyEnLaHabana(new Date(ahora))],
      )
    ).rows;
    const prestadores: Prestador[] = [];
    for (const p of filas) {
      const turnos = await c.query<{ inicio: Date; fin: Date }>(
        `SELECT inicio, fin FROM turno WHERE prestador_id = $1 AND estado IN ('asignado', 'confirmado', 'en_curso', 'completado')
            AND fin > $2 AND inicio < $3`,
        [p.usuario_id, new Date(desde - 8 * DIA), new Date(turno.fin.getTime() + 8 * DIA)],
      );
      prestadores.push({
        id: p.usuario_id,
        activo: true,
        // Aprobado = verificado (identidad, formación, entrevista y prueba); los antecedentes van aparte (D-121).
        verificado: p.estado === 'aprobado',
        antecedentesSinPresentar: p.antecedentes_sin_presentar === true,
        documentosVigentesHasta: p.docs_vencen ? new Date(p.docs_vencen).getTime() + DIA : ahora + 3650 * DIA,
        sexo: p.sexo,
        servicios: p.servicios,
        certificaciones: p.certificaciones,
        municipios: p.municipios,
        ubicacion: p.lat !== null && p.lon !== null ? { lat: p.lat, lon: p.lon } : null,
        distanciaMaximaKm: p.distancia_maxima_km !== null ? Number(p.distancia_maxima_km) : null,
        capacidades: p.capacidades,
        calificacionMedia: p.calificacion_media !== null ? Number(p.calificacion_media) : null,
        serviciosCompletados: p.servicios_completados,
        enPeriodoPrueba: p.en_periodo_prueba,
        fechaAlta: new Date(p.aprobado_en ?? p.alta).getTime(),
        deudaEfectivoUsd: Math.max(0, Number(p.deuda_centavos)) / 100,
        incidenciaGraveAbierta: p.incidencia,
        bloqueadoPorClientes: (s.prestadores_bloqueados as string[]).includes(p.usuario_id) ? [s.cliente_id] : [],
        disponibilidad: await this.disponibilidad.ventanas(
          p.usuario_id,
          turno.inicio.getTime() - DIA,
          turno.fin.getTime() + DIA,
          c,
        ),
        turnos: turnos.rows.map((t) => ({ inicio: t.inicio.getTime(), fin: t.fin.getTime() })),
        ultimaAsignacion: p.ultima_asignacion ? new Date(p.ultima_asignacion).getTime() : null,
        ultimoRechazo: p.ultimo_rechazo ? new Date(p.ultimo_rechazo).getTime() : null,
        horasDisponiblesVentana:
          asig.modoEquidad === 'proporcional_disponibilidad'
            ? await this.disponibilidad.horasDeclaradas(p.usuario_id, desde, ahora, c)
            : undefined,
      });
    }
    return {
      reglasMotor,
      prestadores,
      solicitud: {
        id: turno.id,
        clienteId: s.cliente_id,
        servicio: s.servicio,
        certificacionesAceptadas: s.certificaciones_aceptadas,
        municipio: s.municipio,
        ubicacion: null,
        intervalo: { inicio: turno.inicio.getTime(), fin: turno.fin.getTime() },
        preferenciaSexo: s.preferencia_sexo,
        requisitosObligatorios: s.requisitos,
        // Continuidad en planes: quien ya tiene un turno del plan va primero; si no, el favorito del cliente.
        favoritoId: s.continuidad ?? s.favorito_id,
        excluidos: s.prestadores_bloqueados,
        urgente: s.urgente || turno.sustitucion_desde !== null,
        efectivo: s.forma_pago === 'efectivo',
      },
    };
  }
}
