import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import { z } from 'zod';
import { AsignacionServicio } from '../asignacion/asignacion.servicio';
import { PG_POOL } from '../db/tokens';
import { AlertasServicio, TIPOS_ALERTA_OPERACION } from './alertas.servicio';
import { normalizarDestino } from '../identidad/identidad.servicio';
import type { Identidad } from '../identidad/tokens';
import { ESTADOS } from '../solicitudes/maquina';
import { SolicitudesServicio, nuevaSolicitud } from '../solicitudes/solicitudes.servicio';

const MINUTO = 60_000;
/** Especificación: más de 15 min de retraso sin check-in alerta al coordinador. */
export const MINUTOS_CHECKIN_TARDIO = 15;
/** Un turno asignado que empieza en menos de 24 h y nadie ha confirmado aparece en el monitor. */
export const HORAS_SIN_CONFIRMAR = 24;
const LIMITE = 50;

/** Estados que la cola muestra por defecto: los que aún pueden necesitar a la coordinación. */
export const ESTADOS_ACTIVOS = [
  'pendiente_pago',
  'buscando',
  'ofertada',
  'asignada',
  'confirmada',
  'en_curso',
  'sin_cobertura',
  'en_disputa',
] as const;

export const filtroCola = z.object({ estado: z.enum(ESTADOS).optional() });

export const altaTelefonica = z.object({
  clienteId: z.uuid(),
  /** Quién llamó y qué acordó: queda en el historial y en la auditoría. */
  motivo: z.string().trim().min(3).max(500),
  solicitud: nuevaSolicitud,
});

const COLUMNAS_TURNO = `t.id AS "turnoId", s.id AS "solicitudId", s.servicio, s.modalidad, s.municipio, s.urgente,
  s.estado, t.inicio, t.fin, t.estado AS "estadoTurno", p.nombre AS paciente, u.telefono AS "telefonoCliente"`;
const UNIONES_TURNO = `FROM turno t JOIN solicitud s ON s.id = t.solicitud_id JOIN paciente p ON p.id = s.paciente_id
  JOIN usuario u ON u.id = s.cliente_id`;

/**
 * Panel de operaciones (F1-32): monitor, cola y alta por teléfono. Solo lectura salvo el alta,
 * que pasa por el mismo servicio de solicitudes que usa el cliente (precio, zona, catálogo y
 * reglas de efectivo iguales) y deja constancia de quién la hizo.
 */
@Injectable()
export class PanelServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly solicitudes: SolicitudesServicio,
    private readonly asignacion: AsignacionServicio,
    private readonly alertas: AlertasServicio,
  ) {}

  async monitor(ahora = Date.now()) {
    const instante = new Date(ahora);
    const [sinAsignar, sinConfirmar, checkinTardio, llamadas, incidencias, alertas, escalados] = await Promise.all([
      this.pool.query(
        `SELECT ${COLUMNAS_TURNO} ${UNIONES_TURNO}
          WHERE t.estado = 'pendiente' AND s.estado IN ('buscando', 'ofertada', 'sin_cobertura') AND t.fin > $1
          ORDER BY s.urgente DESC, t.inicio LIMIT ${LIMITE}`,
        [instante],
      ),
      this.pool.query(
        `SELECT ${COLUMNAS_TURNO} ${UNIONES_TURNO}
          WHERE t.estado = 'asignado' AND t.inicio > $1 AND t.inicio <= $2
          ORDER BY t.inicio LIMIT ${LIMITE}`,
        [instante, new Date(ahora + HORAS_SIN_CONFIRMAR * 60 * MINUTO)],
      ),
      this.pool.query(
        `SELECT ${COLUMNAS_TURNO}, floor(extract(epoch FROM ($1::timestamptz - t.inicio)) / 60)::int AS "minutosTarde"
           ${UNIONES_TURNO}
          WHERE t.estado IN ('asignado', 'confirmado') AND t.inicio <= $2 AND t.fin > $1
            AND s.estado IN ('asignada', 'confirmada', 'en_curso')
          ORDER BY t.inicio LIMIT ${LIMITE}`,
        [instante, new Date(ahora - MINUTOS_CHECKIN_TARDIO * MINUTO)],
      ),
      this.pool.query(
        `SELECT s.id AS "solicitudId", s.servicio, s.modalidad, s.municipio, s.urgente, s.estado, s.forma_pago AS "formaPago",
                s.creado_en AS creada, p.nombre AS paciente, u.telefono AS "telefonoCliente",
                (SELECT min(inicio) FROM turno WHERE solicitud_id = s.id) AS inicio
           FROM solicitud s JOIN paciente p ON p.id = s.paciente_id JOIN usuario u ON u.id = s.cliente_id
          WHERE s.requiere_llamada AND s.estado = 'pendiente_pago'
          ORDER BY s.creado_en LIMIT ${LIMITE}`,
      ),
      // Incidencias sin resolver (F1-47): críticas primero y, dentro, las que vencen antes. Sin descripción.
      this.pool.query(
        `SELECT i.id, i.tipo, i.gravedad, i.estado, i.turno_id AS "turnoId", i.solicitud_id AS "solicitudId",
                i.reportante_rol AS "reportanteRol", i.responder_antes AS "responderAntes",
                i.primera_respuesta_en AS "primeraRespuestaEn", i.creada_en AS "creadaEn",
                i.suspension_preventiva AS "suspensionPreventiva", i.resolucion, i.resuelta_en AS "resueltaEn",
                NULL::text AS descripcion, (i.primera_respuesta_en IS NULL AND i.responder_antes < $1) AS vencida
           FROM incidencia i
          WHERE i.estado <> 'resuelta'
          ORDER BY (i.gravedad = 'critica') DESC, i.responder_antes LIMIT ${LIMITE}`,
        [instante],
      ),
      this.alertas.sinVer(TIPOS_ALERTA_OPERACION),
      // Turnos que el motor escaló a la coordinación y nadie ha cubierto (salida: «Asignar a mano»).
      this.pool.query(
        `SELECT ${COLUMNAS_TURNO}, t.escalado_en AS "escaladoEn", t.motivo_escalado AS "motivoEscalado" ${UNIONES_TURNO}
          WHERE t.escalado_en IS NOT NULL AND t.prestador_id IS NULL AND t.fin > $1
          ORDER BY t.inicio LIMIT ${LIMITE}`,
        [instante],
      ),
    ]);
    return {
      generado: instante.toISOString(),
      sinAsignar: sinAsignar.rows,
      sinConfirmar: sinConfirmar.rows,
      checkinTardio: checkinTardio.rows,
      llamadasPendientes: llamadas.rows,
      escalados: escalados.rows,
      incidenciasAbiertas: { disponible: true as const, elementos: incidencias.rows },
      alertas,
    };
  }

  async cola(estado?: (typeof ESTADOS)[number]) {
    const { rows } = await this.pool.query(
      `SELECT s.id, s.estado, s.servicio, s.modalidad, s.municipio, s.urgente, s.forma_pago AS "formaPago",
              s.requiere_llamada AS "requiereLlamada", s.precio_centavos AS "precioCentavos", s.creado_en AS creada,
              p.nombre AS paciente, u.telefono AS "telefonoCliente",
              (SELECT min(inicio) FROM turno WHERE solicitud_id = s.id) AS inicio,
              (SELECT count(*)::int FROM turno WHERE solicitud_id = s.id) AS turnos,
              (SELECT count(*)::int FROM turno WHERE solicitud_id = s.id AND prestador_id IS NULL AND estado = 'pendiente') AS "turnosSinAsignar"
         FROM solicitud s JOIN paciente p ON p.id = s.paciente_id JOIN usuario u ON u.id = s.cliente_id
        WHERE s.estado = ANY ($1::text[])
        ORDER BY s.urgente DESC, inicio NULLS LAST, s.creado_en
        LIMIT 100`,
      [estado ? [estado] : [...ESTADOS_ACTIVOS]],
    );
    return rows;
  }

  /** Busca al cliente que llama por su teléfono (o email) y sus personas cuidadas, sin datos de salud. */
  async buscarCliente(entrada: string) {
    const d = normalizarDestino(entrada);
    if (!d) throw new NotFoundException({ error: 'cliente_no_encontrado' });
    const columna = d.canal === 'sms' ? 'telefono' : 'email';
    const { rows } = await this.pool.query<{
      id: string;
      telefono: string | null;
      email: string | null;
      idioma: string;
    }>(
      `SELECT id, telefono, email, idioma FROM usuario WHERE ${columna} = $1 AND 'cliente' = ANY (roles) AND estado = 'activo'`,
      [d.destino],
    );
    const cliente = rows[0];
    if (!cliente) throw new NotFoundException({ error: 'cliente_no_encontrado' });
    const pacientes = await this.pool.query(
      `SELECT id, nombre FROM paciente WHERE cliente_id = $1 AND archivado_en IS NULL ORDER BY nombre`,
      [cliente.id],
    );
    return { ...cliente, pacientes: pacientes.rows };
  }

  /**
   * Alta por teléfono en nombre del cliente: se crea con sus reglas (las de él, no las del
   * coordinador) y se da por aceptado el resumen leído por teléfono. En efectivo, la propia
   * llamada cumple la «llamada de verificación» y se pasa a buscar; con tarjeta queda pendiente
   * de pago y el cliente paga desde su app («Pagar ahora»).
   */
  async altaPorTelefono(yo: Identidad, d: z.infer<typeof altaTelefonica>, ip?: string) {
    const cliente = await this.pool.query(`SELECT 1 FROM usuario WHERE id = $1 AND 'cliente' = ANY (roles)`, [
      d.clienteId,
    ]);
    if (!cliente.rows[0]) throw new NotFoundException({ error: 'cliente_no_encontrado' });
    const comoCliente: Identidad = { usuarioId: d.clienteId, roles: ['cliente'], sesion: yo.sesion, mfa: false };
    const creada = await this.solicitudes.crear(comoCliente, d.solicitud, Date.now(), {
      coordinadorId: yo.usuarioId,
      motivo: d.motivo,
    });
    const c = await this.pool.connect();
    let estado: 'pendiente_pago' | 'buscando' = 'pendiente_pago';
    try {
      await c.query('BEGIN');
      await this.solicitudes.transitar(
        c,
        creada.id,
        'pendiente_pago',
        'coordinador',
        yo.usuarioId,
        'resumen leído por teléfono',
      );
      if (d.solicitud.formaPago === 'efectivo') {
        await this.solicitudes.transitar(
          c,
          creada.id,
          'buscando',
          'coordinador',
          yo.usuarioId,
          'efectivo acordado por teléfono',
        );
        estado = 'buscando';
      }
      await c.query(
        `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, valor_nuevo, ip)
         VALUES ($1, 'coordinador', 'alta_por_telefono', 'solicitud', $2, $3::jsonb, $4)`,
        [yo.usuarioId, creada.id, JSON.stringify({ clienteId: d.clienteId, motivo: d.motivo }), ip ?? null],
      );
      await c.query('COMMIT');
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
    if (estado === 'buscando') await this.asignacion.procesar();
    return { id: creada.id, estado, urgente: creada.urgente, precio: creada.precio, turnos: creada.turnos };
  }
}
