import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { lugarServicio } from '@e24/esquemas';
import {
  type Intervalo,
  type OpcionEfectivo,
  calcularCancelacion,
  calcularPrecio,
  evaluarEfectivo,
} from '@e24/precios';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { CatalogoServicio } from '../catalogo/catalogo.servicio';
import { ConfiguracionServicio } from '../configuracion/configuracion.servicio';
import { Cifrador, contextoCampo } from '../cripto/cifrado';
import { NotificacionesServicio, fechaCorta } from '../notificaciones/notificaciones.servicio';
import { ReembolsosServicio } from '../reembolsos/reembolsos.servicio';
import { CIFRADOR, PG_POOL } from '../db/tokens';
import { type Identidad, ROLES_PERSONAL } from '../identidad/tokens';
import { type Actor, type EstadoSolicitud, ESTADOS, puedeTransitar } from './maquina';

const HORA = 3_600_000;
const DURACION_TURNO: Record<string, number> = { turno_8: 8, turno_12: 12, turno_24: 24 };
const DIAS_PLAN: Record<string, number> = { plan_7: 7, plan_15: 15, plan_30: 30 };
/** En un plan nadie cubre más de 12 h de un mismo día: lo que pase de ahí exige rotación. */
export const MAX_HORAS_POR_PERSONA_Y_DIA = 12;

export const nuevaSolicitud = z
  .object({
    pacienteId: z.uuid(),
    servicio: z.string().regex(/^[a-z][a-z0-9_]{2,59}$/),
    modalidad: z.enum(['visita', 'turno_8', 'turno_12', 'turno_24', 'plan_7', 'plan_15', 'plan_30']),
    inicio: z.iso.datetime({ offset: true }),
    /** Solo visitas: de 1 a 3 h, en cuartos de hora. */
    duracionHoras: z.number().min(1).max(3).multipleOf(0.25).optional(),
    /** Solo planes: horas de cada turno diario. */
    turnoHoras: z.union([z.literal(8), z.literal(12), z.literal(24)]).optional(),
    lugar: lugarServicio,
    preferenciaSexo: z.enum(['mujer', 'hombre', 'indiferente']),
    requisitos: z
      .array(z.enum(['demencia', 'encamados', 'pediatria', 'movilizar_peso', 'no_fumador', 'idioma_en']))
      .default([]),
    favoritoId: z.uuid().optional(),
    formaPago: z.enum(['tarjeta', 'efectivo']),
  })
  .refine((s) => s.modalidad !== 'visita' || s.duracionHoras !== undefined, {
    message: 'Una visita necesita duracionHoras',
  });
export type NuevaSolicitud = z.infer<typeof nuevaSolicitud>;

/** Turnos de una solicitud según su modalidad. */
export function turnosDe(
  s: Pick<NuevaSolicitud, 'modalidad' | 'inicio' | 'duracionHoras' | 'turnoHoras'>,
): Intervalo[] {
  const inicio = Date.parse(s.inicio);
  if (s.modalidad === 'visita') return [{ inicio, fin: inicio + (s.duracionHoras ?? 1) * HORA }];
  if (DURACION_TURNO[s.modalidad]) return [{ inicio, fin: inicio + DURACION_TURNO[s.modalidad]! * HORA }];
  // Planes: un bloque diario. Más de 12 h al día se parte en bloques de 12 h como máximo, que el
  // motor nunca da seguidos a la misma persona (descanso tras turno largo): rotación de dos o más.
  const horas = s.turnoHoras ?? 12;
  const bloques = Math.ceil(horas / MAX_HORAS_POR_PERSONA_Y_DIA);
  const largo = (horas / bloques) * HORA;
  return Array.from({ length: DIAS_PLAN[s.modalidad]! }, (_, d) =>
    Array.from({ length: bloques }, (_, b) => ({
      inicio: inicio + d * 24 * HORA + b * largo,
      fin: inicio + d * 24 * HORA + (b + 1) * largo,
    })),
  ).flat();
}

/**
 * Solicitudes y turnos. El cliente pide con precio cerrado; el estado avanza solo por la
 * máquina de estados (maquina.ts) y cada cambio queda registrado con actor y motivo.
 */
@Injectable()
export class SolicitudesServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CIFRADOR) private readonly cifrador: Cifrador,
    private readonly configuracion: ConfiguracionServicio,
    private readonly catalogo: CatalogoServicio,
    private readonly reembolsos: ReembolsosServicio,
    private readonly notificaciones: NotificacionesServicio,
  ) {}

  /**
   * «Volver a pedir a [nombre]»: quienes atendieron a este cliente en el último año, siguen
   * aprobados y no están bloqueados por él. Solo el nombre de pila. Es la única forma de elegir
   * favorito: así nadie puede pedir a una persona concreta que no conoce.
   */
  async prestadoresAnteriores(yo: Identidad) {
    const { rows } = await this.pool.query<{ prestadorId: string; nombre: string; ultimaVez: Date; turnos: number }>(
      `SELECT p.usuario_id AS "prestadorId", split_part(trim(p.nombre), ' ', 1) AS nombre,
              max(t.fin) AS "ultimaVez", count(*)::int AS turnos
         FROM turno t JOIN solicitud s ON s.id = t.solicitud_id JOIN prestador p ON p.usuario_id = t.prestador_id
         LEFT JOIN cliente cl ON cl.usuario_id = s.cliente_id
        WHERE s.cliente_id = $1 AND t.estado IN ('asignado', 'confirmado', 'en_curso', 'completado')
          AND t.inicio > now() - interval '365 days' AND p.estado = 'aprobado'
          AND NOT (p.usuario_id = ANY (coalesce(cl.prestadores_bloqueados, '{}')))
        GROUP BY p.usuario_id, p.nombre ORDER BY max(t.fin) DESC LIMIT 10`,
      [yo.usuarioId],
    );
    return rows;
  }

  /**
   * Crea la solicitud en borrador. `porTelefono`: la coordinación la da de alta en nombre del
   * cliente (F1-32); se aplican las reglas del cliente y el historial dice quién la creó.
   */
  async crear(
    yo: Identidad,
    d: NuevaSolicitud,
    ahora = Date.now(),
    porTelefono?: { coordinadorId: string; motivo: string },
  ) {
    const paciente = await this.pool.query(
      'SELECT id FROM paciente WHERE id = $1 AND cliente_id = $2 AND archivado_en IS NULL',
      [d.pacienteId, yo.usuarioId],
    );
    if (!paciente.rows[0]) throw new NotFoundException({ error: 'paciente_no_encontrado' });

    const servicio = await this.catalogo.obtener(d.servicio).catch(() => null);
    const vigente =
      servicio?.activo &&
      (!servicio.autorizacionVence || servicio.autorizacionVence >= new Date(ahora).toISOString().slice(0, 10));
    if (!servicio || !vigente) throw new UnprocessableEntityException({ error: 'servicio_no_disponible' });
    if (!servicio.modalidades.includes(d.modalidad))
      throw new UnprocessableEntityException({ error: 'modalidad_no_disponible' });

    const municipio = await this.pool.query(
      `SELECT 1 FROM municipio m JOIN provincia p ON p.codigo = m.provincia_codigo
        WHERE m.nombre = $1 AND m.activo AND p.activa AND p.nombre = $2`,
      [d.lugar.direccion.municipio, d.lugar.direccion.provincia],
    );
    if (!municipio.rows[0]) throw new UnprocessableEntityException({ error: 'zona_sin_servicio' });

    if (d.favoritoId && !(await this.prestadoresAnteriores(yo)).some((p) => p.prestadorId === d.favoritoId))
      throw new UnprocessableEntityException({ error: 'favorito_no_valido' });

    const turnos = turnosDe(d);
    const precios = await this.configuracion.obtener('precios');
    const antelacionHoras = (turnos[0]!.inicio - ahora) / HORA;
    if (antelacionHoras < 0.5) throw new UnprocessableEntityException({ error: 'inicio_demasiado_pronto' });
    const urgente = antelacionHoras < precios.horasParaUrgente;
    if (urgente && !servicio.admiteUrgente) throw new UnprocessableEntityException({ error: 'urgente_no_disponible' });

    const tasa = await this.configuracion.obtener('moneda.tasa_cup');
    const plan = d.modalidad.startsWith('plan_') ? (d.modalidad as 'plan_7' | 'plan_15' | 'plan_30') : null;
    const precio = calcularPrecio(
      { servicio: d.servicio, turnos, urgente, plan, membresia: false, tasaCup: tasa.cupPorUsd },
      precios,
    );

    if (d.formaPago === 'efectivo') {
      const efectivo = await this.opcionEfectivo(
        yo,
        d.modalidad,
        servicio.admiteEfectivo,
        turnos,
        precio.totalCentavos,
      );
      if (!efectivo.disponible)
        throw new UnprocessableEntityException({ error: 'efectivo_no_permitido', motivo: efectivo.motivo });
    }

    return this.enTransaccion(async (c) => {
      await c.query('INSERT INTO cliente (usuario_id) VALUES ($1) ON CONFLICT DO NOTHING', [yo.usuarioId]);
      const { rows } = await c.query<{ id: string }>('SELECT gen_random_uuid() AS id');
      const id = rows[0]!.id;
      await c.query(
        `INSERT INTO solicitud (id, cliente_id, paciente_id, servicio, modalidad, municipio, lugar_cifrado, preferencia_sexo, requisitos,
            favorito_id, urgente, forma_pago, precio_centavos, precio_detalle)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          id,
          yo.usuarioId,
          d.pacienteId,
          d.servicio,
          d.modalidad,
          d.lugar.direccion.municipio,
          this.cifrador.cifrarJson(d.lugar, contextoCampo('solicitud', id, 'lugar')),
          d.preferenciaSexo,
          d.requisitos,
          d.favoritoId ?? null,
          urgente,
          d.formaPago,
          precio.totalCentavos,
          JSON.stringify(precio),
        ],
      );
      for (const t of turnos) {
        await c.query('INSERT INTO turno (solicitud_id, inicio, fin) VALUES ($1, $2, $3)', [
          id,
          new Date(t.inicio),
          new Date(t.fin),
        ]);
      }
      await c.query(
        `INSERT INTO transicion_solicitud (solicitud_id, de, a, actor_tipo, actor_id, motivo) VALUES ($1, NULL, 'borrador', $2, $3, $4)`,
        porTelefono
          ? [id, 'coordinador', porTelefono.coordinadorId, `creada por teléfono: ${porTelefono.motivo}`]
          : [id, 'cliente', yo.usuarioId, 'creada'],
      );
      return {
        id,
        estado: 'borrador' as const,
        urgente,
        precio,
        politicaCancelacion: await this.configuracion.obtener('cancelacion'),
        turnos: turnos.map((t) => ({ inicio: new Date(t.inicio).toISOString(), fin: new Date(t.fin).toISOString() })),
      };
    });
  }

  /** Precio al instante, sin crear nada (para la pantalla de solicitud). */
  async cotizar(d: z.infer<typeof cotizacion>, ahora = Date.now(), yo: Identidad | null = null) {
    const turnos = turnosDe({ ...d, duracionHoras: d.duracionHoras ?? 1 });
    const precios = await this.configuracion.obtener('precios');
    const tasa = await this.configuracion.obtener('moneda.tasa_cup');
    const urgente = (turnos[0]!.inicio - ahora) / HORA < precios.horasParaUrgente;
    const plan = d.modalidad.startsWith('plan_') ? (d.modalidad as 'plan_7' | 'plan_15' | 'plan_30') : null;
    if (!precios.tarifas[d.servicio]) throw new NotFoundException({ error: 'servicio_desconocido' });
    const precio = calcularPrecio(
      { servicio: d.servicio, turnos, urgente, plan, membresia: false, tasaCup: tasa.cupPorUsd },
      precios,
    );
    const servicio = await this.catalogo.obtener(d.servicio).catch(() => null);
    const efectivo = await this.opcionEfectivo(
      yo,
      d.modalidad,
      servicio?.admiteEfectivo ?? false,
      turnos,
      precio.totalCentavos,
    );
    // La tarjeta va siempre primero; el efectivo solo si la regla lo permite, y si no, con su motivo.
    // La política de cancelación va con el precio: el resumen la muestra antes de crear nada.
    return {
      urgente,
      precio,
      formasPago: { tarjeta: { disponible: true as const }, efectivo },
      politicaCancelacion: await this.configuracion.obtener('cancelacion'),
    };
  }

  /** El cliente acepta el resumen: pasa a pendiente de pago. En efectivo, si ya es cliente conocido, se busca prestador. */
  async confirmar(yo: Identidad, id: string) {
    const s = await this.propia(yo, id);
    return this.enTransaccion(async (c) => {
      await this.transitar(c, id, 'pendiente_pago', 'cliente', yo.usuarioId, 'resumen aceptado');
      if (s.forma_pago === 'efectivo') {
        const efectivo = await this.configuracion.obtener('efectivo');
        const previos = await c.query(
          `SELECT count(*)::int AS n FROM solicitud WHERE cliente_id = $1 AND estado IN ('completada', 'calificada')`,
          [yo.usuarioId],
        );
        if (efectivo.clienteNuevoRequiereLlamada && previos.rows[0].n === 0) {
          await c.query('UPDATE solicitud SET requiere_llamada = true WHERE id = $1', [id]);
          return { estado: 'pendiente_pago', requiereLlamada: true };
        }
        await this.transitar(c, id, 'buscando', 'sistema', null, 'efectivo: cliente conocido');
        return { estado: 'buscando', requiereLlamada: false };
      }
      return { estado: 'pendiente_pago', requiereLlamada: false };
    });
  }

  /** Cancelación del cliente con la política vigente: cuánto se retiene, cuánto se devuelve y cuánto compensa al prestador. */
  async cancelar(yo: Identidad, id: string, motivo: string, ahora = Date.now()) {
    const s = await this.propia(yo, id);
    const primero = await this.pool.query<{ inicio: Date }>(
      'SELECT min(inicio) AS inicio FROM turno WHERE solicitud_id = $1',
      [id],
    );
    const politica = await this.configuracion.obtener('cancelacion');
    const precios = await this.configuracion.obtener('precios');
    // Sin pago aún (borrador o pendiente de pago con tarjeta) no se retiene nada.
    const pagado =
      ['borrador', 'pendiente_pago'].includes(s.estado) && s.forma_pago === 'tarjeta' ? 0 : s.precio_centavos;
    const c = calcularCancelacion(
      pagado,
      (primero.rows[0]!.inicio.getTime() - ahora) / HORA,
      politica,
      precios.fraccionCompensacionPrestador,
    );
    const libro = await this.enTransaccion(async (cl) => {
      await this.transitar(cl, id, 'cancelada_cliente', 'cliente', yo.usuarioId, motivo);
      await cl.query(`UPDATE solicitud SET cancelacion = $2 WHERE id = $1`, [id, JSON.stringify(c)]);
      // Con tarjeta ya cobrada: reembolso y compensación al prestador en el libro, en la misma transacción.
      // El prestador del primer turno se lee antes de cancelar los turnos.
      const r = await this.reembolsos.deCancelacion(cl, id, c, yo.usuarioId);
      // Aviso crítico (push y SMS, F1-23) a cada prestador con turnos pendientes, en la misma transacción.
      const asignados = await cl.query<{ prestador_id: string; inicio: Date }>(
        `SELECT prestador_id, min(inicio) AS inicio FROM turno
         WHERE solicitud_id = $1 AND prestador_id IS NOT NULL AND estado IN ('asignado', 'confirmado')
         GROUP BY prestador_id`,
        [id],
      );
      for (const p of asignados.rows)
        await this.notificaciones.encolar(cl, {
          clave: `cancelacion:${id}`,
          evento: 'cancelacion',
          usuarioId: p.prestador_id,
          plantilla: 'cancelacion',
          datos: { fecha: fechaCorta(p.inicio) },
          referencia: id,
        });
      await cl.query(
        `UPDATE turno SET estado = 'cancelado' WHERE solicitud_id = $1 AND estado IN ('pendiente', 'asignado', 'confirmado')`,
        [id],
      );
      return r;
    });
    return { estado: 'cancelada_cliente', ...c, reembolsoId: libro.reembolsoId };
  }

  /** Cambio manual de la coordinación: siempre con motivo y dentro de la tabla de transiciones. */
  async transicionManual(yo: Identidad, id: string, a: EstadoSolicitud, motivo: string) {
    await this.fila(id);
    await this.enTransaccion((c) => this.transitar(c, id, a, 'coordinador', yo.usuarioId, motivo));
    return { estado: a };
  }

  /**
   * Única puerta para cambiar el estado: bloquea la fila, comprueba la tabla de transiciones y
   * deja el registro. Lo usan los demás módulos (pagos, motor, ejecución).
   */
  async transitar(
    c: PoolClient,
    id: string,
    a: EstadoSolicitud,
    actor: Actor,
    actorId: string | null,
    motivo: string,
  ): Promise<void> {
    const { rows } = await c.query<{ estado: EstadoSolicitud }>(
      'SELECT estado FROM solicitud WHERE id = $1 FOR UPDATE',
      [id],
    );
    const de = rows[0]?.estado;
    if (!de) throw new NotFoundException({ error: 'solicitud_no_encontrada' });
    if (!puedeTransitar(de, a, actor)) throw new ConflictException({ error: 'transicion_no_permitida', de, a, actor });
    await c.query('UPDATE solicitud SET estado = $2, actualizado_en = now() WHERE id = $1', [id, a]);
    await c.query(
      `INSERT INTO transicion_solicitud (solicitud_id, de, a, actor_tipo, actor_id, motivo) VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, de, a, actor, actorId, motivo],
    );
  }

  async listar(yo: Identidad) {
    const { rows } = await this.pool.query(
      `SELECT s.id, s.servicio, s.modalidad, s.estado, s.precio_centavos AS "precioCentavos", s.forma_pago AS "formaPago",
              p.nombre AS paciente, (SELECT min(inicio) FROM turno WHERE solicitud_id = s.id) AS inicio
         FROM solicitud s JOIN paciente p ON p.id = s.paciente_id WHERE s.cliente_id = $1 ORDER BY s.creado_en DESC`,
      [yo.usuarioId],
    );
    return rows;
  }

  async detalle(yo: Identidad, id: string) {
    const s = await this.fila(id);
    const personal = yo.roles.some((r) => ROLES_PERSONAL.includes(r)) && yo.mfa;
    if (s.cliente_id !== yo.usuarioId && !personal) throw new NotFoundException({ error: 'solicitud_no_encontrada' });
    const [turnos, historial] = await Promise.all([
      // Ficha del prestador para el seguimiento del cliente (F1-31): nombre de pila, tipo,
      // certificaciones verificadas, calificación publicada y servicios; nunca teléfono ni email.
      this.pool.query(
        `SELECT t.id, t.inicio, t.fin, t.estado, t.prestador_id AS "prestadorId",
                t.checkout_en AS "checkoutEn", t.checkout_confirmado_en IS NOT NULL AS "checkoutConfirmado",
                CASE WHEN p.usuario_id IS NULL THEN NULL ELSE json_build_object(
                  'nombre', split_part(trim(p.nombre), ' ', 1), 'tipo', p.tipo,
                  'certificaciones', p.certificaciones, 'calificacionMedia', p.calificacion_media::float8,
                  'serviciosCompletados', p.servicios_completados,
                  'antecedentesVerificados', coalesce(p.antecedentes_verificados, false)) END AS prestador
           FROM turno t LEFT JOIN prestador p ON p.usuario_id = t.prestador_id
          WHERE t.solicitud_id = $1 ORDER BY t.inicio`,
        [id],
      ),
      this.pool.query(
        `SELECT de, a, actor_tipo AS actor, motivo, creado_en AS fecha FROM transicion_solicitud WHERE solicitud_id = $1 ORDER BY id`,
        [id],
      ),
    ]);
    return {
      id: s.id,
      estado: s.estado,
      servicio: s.servicio,
      pacienteId: s.paciente_id,
      modalidad: s.modalidad,
      urgente: s.urgente,
      formaPago: s.forma_pago,
      requiereLlamada: s.requiere_llamada,
      precio: s.precio_detalle,
      cancelacion: s.cancelacion,
      lugar: this.cifrador.descifrarJson(s.lugar_cifrado, contextoCampo('solicitud', id, 'lugar')),
      turnos: turnos.rows,
      historial: historial.rows,
    };
  }

  /**
   * Reglas del efectivo (configurables, F1-20). Sin sesión no se sabe si el cliente es nuevo ni
   * si perdió el efectivo; con sesión se comprueba: nunca completó un servicio (requiere llamada)
   * o tuvo una cancelación tardía en efectivo, con cargo que no pagó (pierde el efectivo, D-35).
   */
  async opcionEfectivo(
    yo: Identidad | null,
    modalidad: string,
    admite: boolean,
    turnos: Intervalo[],
    totalCentavos: number,
  ): Promise<OpcionEfectivo> {
    const [flag, reglas, tasa] = await Promise.all([
      this.configuracion.obtener('flag.efectivo'),
      this.configuracion.obtener('efectivo'),
      this.configuracion.obtener('moneda.tasa_cup'),
    ]);
    let clienteNuevo: boolean | null = null;
    let incumplimiento = false;
    if (yo) {
      const { rows } = await this.pool.query<{ completadas: number; incumplimientos: number }>(
        `SELECT count(*) FILTER (WHERE estado IN ('completada', 'calificada'))::int AS completadas,
                count(*) FILTER (WHERE forma_pago = 'efectivo' AND estado = 'cancelada_cliente'
                                   AND coalesce((cancelacion->>'cargoCentavos')::int, 0) > 0)::int AS incumplimientos
           FROM solicitud WHERE cliente_id = $1`,
        [yo.usuarioId],
      );
      clienteNuevo = rows[0]!.completadas === 0;
      incumplimiento = rows[0]!.incumplimientos > 0;
    }
    return evaluarEfectivo(reglas, {
      flagEfectivo: flag,
      servicioAdmiteEfectivo: admite,
      modalidad,
      horas: turnos.reduce((s, t) => s + (t.fin - t.inicio) / HORA, 0),
      totalCentavos,
      tasaCup: tasa.cupPorUsd,
      clienteNuevo,
      incumplimiento,
    });
  }

  private async fila(id: string) {
    if (!z.uuid().safeParse(id).success) throw new NotFoundException({ error: 'solicitud_no_encontrada' });
    const { rows } = await this.pool.query('SELECT * FROM solicitud WHERE id = $1', [id]);
    if (!rows[0]) throw new NotFoundException({ error: 'solicitud_no_encontrada' });
    return rows[0];
  }

  private async propia(yo: Identidad, id: string) {
    const s = await this.fila(id);
    if (s.cliente_id !== yo.usuarioId) throw new NotFoundException({ error: 'solicitud_no_encontrada' });
    return s;
  }

  private async enTransaccion<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } catch (error) {
      await c.query('ROLLBACK');
      throw error;
    } finally {
      c.release();
    }
  }
}

export const transicionManual = z.object({ a: z.enum(ESTADOS), motivo: z.string().trim().min(3).max(500) });

export const cotizacion = z.object({
  servicio: z.string().regex(/^[a-z][a-z0-9_]{2,59}$/),
  modalidad: z.enum(['visita', 'turno_8', 'turno_12', 'turno_24', 'plan_7', 'plan_15', 'plan_30']),
  inicio: z.iso.datetime({ offset: true }),
  duracionHoras: z.number().min(1).max(3).multipleOf(0.25).optional(),
  turnoHoras: z.union([z.literal(8), z.literal(12), z.literal(24)]).optional(),
});
