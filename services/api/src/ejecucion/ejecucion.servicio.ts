import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomInt } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { ContabilidadServicio } from '../contabilidad/contabilidad.servicio';
import { PG_POOL } from '../db/tokens';
import { EfectivoServicio } from '../efectivo/efectivo.servicio';
import type { Identidad } from '../identidad/tokens';
import { NotificacionesServicio, fechaCorta } from '../notificaciones/notificaciones.servicio';
import { SolicitudesServicio } from '../solicitudes/solicitudes.servicio';

const MIN = 60_000;
const HORA = 60 * MIN;
/** Más de 15 min sin check-in: alerta a la coordinación y aviso al cliente (especificación § Check-in y check-out). */
export const RETRASO_ALERTA_MIN = 15;
/** Tras 5 códigos equivocados el turno se bloquea: el código lo dicta la coordinación (que lo puede regenerar). */
export const MAX_INTENTOS_CODIGO = 5;
/** Hora del dispositivo (sin conexión) aceptada: hasta 2 h antes del inicio y nunca más de 2 min en el futuro. */
const TOLERANCIA_FUTURO = 2 * MIN;

const ubicacion = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  precision: z.number().min(0).max(10_000).optional(),
});

export const claveIdempotencia = z
  .string()
  .trim()
  .min(8)
  .max(100)
  .regex(/^[A-Za-z0-9_.:-]+$/);

export const datosCheckin = z.object({
  codigo: z.string().regex(/^[0-9]{4}$/),
  ubicacion: ubicacion.optional(),
  /** Cuándo ocurrió en el teléfono (si se registró sin conexión y se sincroniza después). */
  registradoEn: z.iso.datetime().optional(),
});

export const datosCheckout = z.object({
  /** Si falta, se calculan desde el check-in hasta la hora del check-out. */
  minutosReales: z
    .number()
    .int()
    .min(0)
    .max(24 * 60)
    .optional(),
  resumen: z.string().trim().min(3).max(2000),
  ubicacion: ubicacion.optional(),
  registradoEn: z.iso.datetime().optional(),
  cobradoEfectivo: z.boolean().optional(),
});

export const confirmacionCheckout = z.object({
  conforme: z.boolean(),
  comentario: z.string().trim().max(1000).optional(),
});

export const pedidoHorasExtra = z.object({ minutos: z.number().int().min(30).max(480).multipleOf(30) });
export const respuestaHorasExtra = z.object({ acepta: z.boolean() });

/** Código de 4 dígitos (0000–9999) con el generador criptográfico. */
export function generarCodigo(): string {
  return String(randomInt(0, 10_000)).padStart(4, '0');
}

/**
 * Hora que cuenta para un registro que pudo hacerse sin conexión: la del teléfono si es creíble
 * (no en el futuro y no antes de `desde`); si no, la de llegada al servidor.
 */
export function horaRegistro(registradoEn: string | undefined, recibido: number, desde: number): number {
  if (!registradoEn) return recibido;
  const t = Date.parse(registradoEn);
  if (Number.isNaN(t) || t > recibido + TOLERANCIA_FUTURO || t < desde) return recibido;
  return Math.min(t, recibido);
}

/** Minutos reales entre check-in y check-out, redondeados al minuto. */
export function minutosEntre(desde: number, hasta: number): number {
  return Math.max(0, Math.round((hasta - desde) / MIN));
}

/** Precio de las horas extra: proporcional al precio por minuto de ese turno, redondeado al centavo. */
export function precioHorasExtra(precioSolicitud: number, turnos: number, minutosTurno: number, minutos: number) {
  if (turnos <= 0 || minutosTurno <= 0) return 0;
  return Math.round((precioSolicitud / turnos / minutosTurno) * minutos);
}

class CodigoIncorrecto extends Error {}

interface TurnoFila {
  id: string;
  solicitud_id: string;
  prestador_id: string | null;
  estado: string;
  inicio: Date;
  fin: Date;
  codigo_checkin: string | null;
  checkin_intentos_fallidos: number;
  checkin_en: Date | null;
  checkout_en: Date | null;
  minutos_reales: number | null;
  checkout_confirmado_en: Date | null;
  cliente_id: string;
  paciente_id: string;
  solicitud_estado: string;
  forma_pago: string;
  precio_centavos: number;
}

/**
 * Ejecución del servicio (F1-25, D-46): código de check-in por turno, check-in con ubicación opcional,
 * alerta de retraso, check-out con horas reales, confirmación del cliente o un familiar y horas extra.
 * Todo lo que llega del móvil lleva clave de idempotencia: repetir (p. ej. al sincronizar sin conexión)
 * devuelve la misma respuesta sin repetir el cambio.
 */
@Injectable()
export class EjecucionServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly solicitudes: SolicitudesServicio,
    private readonly notificaciones: NotificacionesServicio,
    private readonly efectivo: EfectivoServicio,
    private readonly contabilidad: ContabilidadServicio,
  ) {}

  /** El código que muestra la app del cliente (o que dicta la coordinación). Se crea la primera vez. */
  async codigo(yo: Identidad, turnoId: string, regenerar = false) {
    const t = await this.turno(this.pool, turnoId);
    const personal = yo.roles.includes('coordinador') || yo.roles.includes('administrador');
    if (!personal && t.cliente_id !== yo.usuarioId) throw new ForbiddenException({ error: 'turno_ajeno' });
    if (!['asignado', 'confirmado'].includes(t.estado)) throw new ConflictException({ error: 'turno_sin_checkin' });
    if (regenerar && !personal) throw new ForbiddenException({ error: 'solo_coordinacion' });
    const r = await this.pool.query<{ codigo_checkin: string }>(
      `UPDATE turno SET codigo_checkin = CASE WHEN $3 OR codigo_checkin IS NULL THEN $2 ELSE codigo_checkin END,
              checkin_intentos_fallidos = CASE WHEN $3 THEN 0 ELSE checkin_intentos_fallidos END
        WHERE id = $1 RETURNING codigo_checkin`,
      [turnoId, generarCodigo(), regenerar],
    );
    // El personal que ve o regenera el código queda auditado (F1-47): el código abre el check-in.
    if (personal && t.cliente_id !== yo.usuarioId)
      await this.pool.query(
        `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id)
         VALUES ($1, $2, $3, 'turno', $4)`,
        [
          yo.usuarioId,
          yo.roles.includes('coordinador') ? 'coordinador' : 'administrador',
          regenerar ? 'codigo_checkin_regenerado' : 'codigo_checkin_visto',
          turnoId,
        ],
      );
    return { turnoId, codigo: r.rows[0]!.codigo_checkin, regenerado: regenerar };
  }

  /** Check-in del prestador con el código; `asignado`/`confirmado` → `en_curso`. Idempotente por clave y por turno. */
  async checkin(yo: Identidad, turnoId: string, clave: string, d: z.infer<typeof datosCheckin>, ahora = Date.now()) {
    try {
      return await this.hacerCheckin(yo, turnoId, clave, d, ahora);
    } catch (error) {
      if (!(error instanceof CodigoIncorrecto)) throw error;
      // El fallo cuenta después de deshacer la transacción (que tenía el turno bloqueado).
      await this.pool.query(
        'UPDATE turno SET checkin_intentos_fallidos = checkin_intentos_fallidos + 1 WHERE id = $1',
        [turnoId],
      );
      throw new BadRequestException({ error: 'codigo_incorrecto' });
    }
  }

  private async hacerCheckin(
    yo: Identidad,
    turnoId: string,
    clave: string,
    d: z.infer<typeof datosCheckin>,
    ahora: number,
  ) {
    return this.idempotente(yo.usuarioId, clave, `checkin:${turnoId}`, async (c) => {
      const t = await this.turno(c, turnoId, true);
      if (t.prestador_id !== yo.usuarioId) throw new ForbiddenException({ error: 'turno_ajeno' });
      if (t.checkin_en) return this.estadoCheckin(t.checkin_en); // ya hecho (otra clave, mismo turno): no se duplica
      if (!['asignado', 'confirmado'].includes(t.estado)) throw new ConflictException({ error: 'turno_sin_checkin' });
      const en = horaRegistro(d.registradoEn, ahora, t.inicio.getTime() - 2 * HORA);
      if (en < t.inicio.getTime() - 2 * HORA || en >= t.fin.getTime())
        throw new ConflictException({ error: 'fuera_de_horario' });
      if (t.checkin_intentos_fallidos >= MAX_INTENTOS_CODIGO)
        throw new ConflictException({ error: 'codigo_bloqueado' });
      if (!t.codigo_checkin || t.codigo_checkin !== d.codigo) throw new CodigoIncorrecto();
      await c.query(
        `UPDATE turno SET estado = 'en_curso', checkin_en = $2, checkin_ubicacion = $3, checkin_recibido_en = $4,
                confirmado_en = COALESCE(confirmado_en, $2)
          WHERE id = $1`,
        [turnoId, new Date(en), d.ubicacion ? JSON.stringify(d.ubicacion) : null, new Date(ahora)],
      );
      if (['asignada', 'confirmada'].includes(t.solicitud_estado))
        await this.solicitudes.transitar(c, t.solicitud_id, 'en_curso', 'prestador', yo.usuarioId, 'check-in');
      await this.notificaciones.encolar(c, {
        clave: `checkin:${turnoId}`,
        evento: 'aviso',
        usuarioId: t.cliente_id,
        plantilla: 'checkinCliente',
        datos: { hora: fechaCorta(en) },
        referencia: t.solicitud_id,
      });
      return this.estadoCheckin(new Date(en));
    });
  }

  /** Check-out con horas reales y resumen; el turno queda `completado` a la espera de la confirmación del cliente. */
  async checkout(yo: Identidad, turnoId: string, clave: string, d: z.infer<typeof datosCheckout>, ahora = Date.now()) {
    return this.idempotente(yo.usuarioId, clave, `checkout:${turnoId}`, async (c) => {
      const t = await this.turno(c, turnoId, true);
      if (t.prestador_id !== yo.usuarioId) throw new ForbiddenException({ error: 'turno_ajeno' });
      if (t.checkout_en) return this.estadoCheckout(t.checkout_en, t.minutos_reales ?? 0);
      if (t.estado !== 'en_curso' || !t.checkin_en) throw new ConflictException({ error: 'sin_checkin' });
      const en = horaRegistro(d.registradoEn, ahora, t.checkin_en.getTime());
      const minutos = d.minutosReales ?? minutosEntre(t.checkin_en.getTime(), en);
      await c.query(
        `UPDATE turno SET estado = 'completado', checkout_en = $2, checkout_ubicacion = $3, minutos_reales = $4,
                resumen = $5, cobrado_efectivo = $6
          WHERE id = $1`,
        [
          turnoId,
          new Date(en),
          d.ubicacion ? JSON.stringify(d.ubicacion) : null,
          minutos,
          d.resumen,
          d.cobradoEfectivo ?? false,
        ],
      );
      // La ficha pública y el motor cuentan los servicios completados (D-56); el check-out repetido
      // sale antes, así que solo suma una vez.
      await c.query('UPDATE prestador SET servicios_completados = servicios_completados + 1 WHERE usuario_id = $1', [
        yo.usuarioId,
      ]);
      // Con tarjeta, el bruto del turno pasa de los anticipos al prestador (retenido 48 h desde el
      // check-out) menos la comisión, en la misma transacción (D-89). En efectivo la comisión se
      // asienta como deuda al confirmar el cobro (F1-20).
      if (t.forma_pago === 'tarjeta' && t.prestador_id) {
        const com = await this.efectivo.comisionDeTurno(turnoId, undefined, c);
        await this.contabilidad.ganancia(
          {
            turnoId,
            prestadorId: t.prestador_id,
            bruto: com.brutoCentavos,
            comision: com.comisionCentavos,
            ahora: en,
          },
          c,
        );
      }
      // La solicitud termina cuando no le queda ningún turno por hacer.
      const quedan = await c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM turno WHERE solicitud_id = $1 AND estado IN ('pendiente', 'asignado', 'confirmado', 'en_curso')`,
        [t.solicitud_id],
      );
      if (quedan.rows[0]!.n === 0 && t.solicitud_estado === 'en_curso')
        await this.solicitudes.transitar(c, t.solicitud_id, 'completada', 'prestador', yo.usuarioId, 'check-out');
      await this.notificaciones.encolar(c, {
        clave: `checkout:${turnoId}`,
        evento: 'aviso',
        usuarioId: t.cliente_id,
        plantilla: 'checkoutCliente',
        datos: { horas: (minutos / 60).toFixed(1) },
        referencia: t.solicitud_id,
      });
      return this.estadoCheckout(new Date(en), minutos);
    });
  }

  /** El cliente, un familiar activo del paciente o la coordinación (por teléfono) confirma el check-out. */
  async confirmarCheckout(yo: Identidad, turnoId: string, d: z.infer<typeof confirmacionCheckout>) {
    const t = await this.turno(this.pool, turnoId);
    await this.puedeConfirmar(yo, t);
    if (!t.checkout_en) throw new ConflictException({ error: 'sin_checkout' });
    if (t.checkout_confirmado_en) return { confirmado: true, repetido: true };
    await this.pool.query(
      `UPDATE turno SET checkout_confirmado_en = now(), checkout_confirmado_por = $2, checkout_conforme = $3,
              checkout_comentario = $4
        WHERE id = $1 AND checkout_confirmado_en IS NULL`,
      [turnoId, yo.usuarioId, d.conforme, d.comentario ?? null],
    );
    return { confirmado: true, conforme: d.conforme };
  }

  /** El cliente pide horas extra durante el turno; se cobran aparte cuando el prestador las acepta. */
  async pedirHorasExtra(yo: Identidad, turnoId: string, minutos: number) {
    const t = await this.turno(this.pool, turnoId);
    if (t.cliente_id !== yo.usuarioId) throw new ForbiddenException({ error: 'turno_ajeno' });
    if (t.estado !== 'en_curso') throw new ConflictException({ error: 'turno_no_en_curso' });
    const n = await this.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM turno WHERE solicitud_id = $1', [
      t.solicitud_id,
    ]);
    const precio = precioHorasExtra(
      t.precio_centavos,
      n.rows[0]!.n,
      minutosEntre(t.inicio.getTime(), t.fin.getTime()),
      minutos,
    );
    const r = await this.pool.query<{ id: string }>(
      `INSERT INTO horas_extra (turno_id, solicitud_id, minutos, precio_centavos, pedida_por)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id`,
      [turnoId, t.solicitud_id, minutos, precio, yo.usuarioId],
    );
    if (!r.rows[0]) throw new ConflictException({ error: 'horas_extra_ya_pedidas' });
    await this.notificaciones.encolar(this.pool, {
      clave: `horas-extra:${r.rows[0].id}`,
      evento: 'aviso',
      usuarioId: t.prestador_id!,
      plantilla: 'horasExtraPrestador',
      datos: { minutos: String(minutos) },
      referencia: t.solicitud_id,
    });
    return { id: r.rows[0].id, minutos, precioCentavos: precio, estado: 'pedida' };
  }

  /** El prestador acepta o rechaza unas horas extra (desde el móvil, con clave de idempotencia). */
  async responderHorasExtra(yo: Identidad, id: string, clave: string, acepta: boolean) {
    return this.idempotente(yo.usuarioId, clave, `horas-extra:${id}`, async (c) => {
      const r = await c.query<{ estado: string; prestador_id: string; minutos: number; precio_centavos: number }>(
        `SELECT h.estado, t.prestador_id, h.minutos, h.precio_centavos
           FROM horas_extra h JOIN turno t ON t.id = h.turno_id WHERE h.id = $1 FOR UPDATE OF h`,
        [id],
      );
      const h = r.rows[0];
      if (!h) throw new NotFoundException({ error: 'horas_extra_no_encontradas' });
      if (h.prestador_id !== yo.usuarioId) throw new ForbiddenException({ error: 'turno_ajeno' });
      if (h.estado !== 'pedida') throw new ConflictException({ error: 'horas_extra_ya_respondidas' });
      const estado = acepta ? 'aceptada' : 'rechazada';
      await c.query('UPDATE horas_extra SET estado = $2, respondida_en = now() WHERE id = $1', [id, estado]);
      return { id, estado, minutos: h.minutos, precioCentavos: h.precio_centavos };
    });
  }

  /** Lo que corre el worker cada minuto: turnos con más de 15 min de retraso sin check-in. */
  async alertarRetrasos(ahora = Date.now()): Promise<{ alertas: number }> {
    const { rows } = await this.pool.query<{ id: string; solicitud_id: string; cliente_id: string; inicio: Date }>(
      `UPDATE turno t SET alerta_retraso_en = $1
         FROM solicitud s
        WHERE s.id = t.solicitud_id AND t.checkin_en IS NULL AND t.alerta_retraso_en IS NULL
          AND t.estado IN ('asignado', 'confirmado') AND t.prestador_id IS NOT NULL
          AND t.inicio <= $1::timestamptz - $2 * interval '1 minute' AND t.fin > $1
       RETURNING t.id, t.solicitud_id, s.cliente_id, t.inicio`,
      [new Date(ahora), RETRASO_ALERTA_MIN],
    );
    for (const t of rows) {
      await this.pool.query(
        `INSERT INTO alerta_operaciones (tipo, referencia, mensaje) VALUES ('retraso_checkin', $1, $2)
         ON CONFLICT (tipo, referencia) DO NOTHING`,
        [t.id, `Turno ${t.id} de la solicitud ${t.solicitud_id}: más de ${RETRASO_ALERTA_MIN} min sin check-in`],
      );
      await this.notificaciones.encolar(this.pool, {
        clave: `retraso:${t.id}`,
        evento: 'aviso',
        usuarioId: t.cliente_id,
        plantilla: 'retrasoCliente',
        datos: { fecha: fechaCorta(t.inicio) },
        referencia: t.solicitud_id,
      });
    }
    return { alertas: rows.length };
  }

  /** Turnos con retraso y sin check-in, para el monitor de la coordinación. */
  async retrasos() {
    const { rows } = await this.pool.query(
      `SELECT t.id AS "turnoId", t.solicitud_id AS "solicitudId", t.inicio, t.fin, t.alerta_retraso_en AS "alertaEn",
              p.nombre AS prestador
         FROM turno t LEFT JOIN prestador p ON p.usuario_id = t.prestador_id
        WHERE t.alerta_retraso_en IS NOT NULL AND t.checkin_en IS NULL AND t.estado IN ('asignado', 'confirmado')
        ORDER BY t.inicio LIMIT 200`,
    );
    return rows;
  }

  private estadoCheckin(en: Date) {
    return { estado: 'en_curso', checkinEn: en.toISOString() };
  }

  private estadoCheckout(en: Date, minutos: number) {
    return { estado: 'completado', checkoutEn: en.toISOString(), minutosReales: minutos };
  }

  private async puedeConfirmar(yo: Identidad, t: TurnoFila) {
    if (yo.roles.includes('coordinador') || yo.roles.includes('administrador')) return;
    if (t.cliente_id === yo.usuarioId) return;
    const f = await this.pool.query(
      `SELECT 1 FROM familiar_observador WHERE paciente_id = $1 AND usuario_id = $2 AND estado = 'activo'`,
      [t.paciente_id, yo.usuarioId],
    );
    if (!f.rowCount) throw new ForbiddenException({ error: 'turno_ajeno' });
  }

  private async turno(db: Pool | PoolClient, turnoId: string, bloquear = false): Promise<TurnoFila> {
    if (!z.uuid().safeParse(turnoId).success) throw new NotFoundException({ error: 'turno_no_encontrado' });
    const r = await db.query<TurnoFila>(
      `SELECT t.id, t.solicitud_id, t.prestador_id, t.estado, t.inicio, t.fin, t.codigo_checkin, t.checkin_intentos_fallidos,
              t.checkin_en, t.checkout_en, t.minutos_reales, t.checkout_confirmado_en,
              s.cliente_id, s.paciente_id, s.estado AS solicitud_estado, s.precio_centavos, s.forma_pago
         FROM turno t JOIN solicitud s ON s.id = t.solicitud_id WHERE t.id = $1 ${bloquear ? 'FOR UPDATE OF t' : ''}`,
      [turnoId],
    );
    if (!r.rows[0]) throw new NotFoundException({ error: 'turno_no_encontrado' });
    return r.rows[0];
  }

  /**
   * Ejecuta `fn` una sola vez por (usuario, clave). La fila de la clave se inserta en la misma transacción
   * que el cambio: una repetición concurrente espera y luego recibe la respuesta guardada.
   */
  private async idempotente<T>(usuarioId: string, clave: string, operacion: string, fn: (c: PoolClient) => Promise<T>) {
    if (!claveIdempotencia.safeParse(clave).success) throw new BadRequestException({ error: 'clave_idempotencia' });
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const nueva = await c.query(
        `INSERT INTO operacion_movil (usuario_id, clave, operacion) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING 1`,
        [usuarioId, clave, operacion],
      );
      if (!nueva.rowCount) {
        await c.query('ROLLBACK');
        const previa = await this.pool.query<{ operacion: string; respuesta: T | null }>(
          'SELECT operacion, respuesta FROM operacion_movil WHERE usuario_id = $1 AND clave = $2',
          [usuarioId, clave],
        );
        const p = previa.rows[0]!;
        if (p.operacion !== operacion) throw new ConflictException({ error: 'clave_reutilizada' });
        return p.respuesta as T;
      }
      const respuesta = await fn(c);
      await c.query('UPDATE operacion_movil SET respuesta = $3 WHERE usuario_id = $1 AND clave = $2', [
        usuarioId,
        clave,
        JSON.stringify(respuesta),
      ]);
      await c.query('COMMIT');
      return respuesta;
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  }
}
