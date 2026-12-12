import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { Cifrador, contextoCampo } from '../cripto/cifrado';
import { CIFRADOR, PG_POOL } from '../db/tokens';
import { claveIdempotencia } from '../ejecucion/ejecucion.servicio';
import type { Identidad } from '../identidad/tokens';
import { fechaCorta, NotificacionesServicio } from '../notificaciones/notificaciones.servicio';
import { registro } from '../comun/registro';

const HORA = 3_600_000;
const PERSONAL = ['coordinador', 'soporte', 'administrador'] as const;

export const TIPOS_INCIDENCIA = [
  'no_presentado',
  'retraso',
  'trato_inadecuado',
  'dano_perdida',
  'cobro',
  'seguridad',
  'acoso',
] as const;
export type TipoIncidencia = (typeof TIPOS_INCIDENCIA)[number] | 'sos';

/** Críticas: riesgo para alguien. Piden respuesta en 2 h (especificación); el resto, en 24 h. */
export const TIPOS_CRITICOS: readonly TipoIncidencia[] = ['seguridad', 'acoso', 'sos'];
/** Acoso o riesgo para la seguridad: suspensión preventiva inmediata de la otra parte mientras se investiga. */
export const TIPOS_SUSPENSION: readonly TipoIncidencia[] = ['seguridad', 'acoso'];
export const PLAZO_RESPUESTA_H = { critica: 2, normal: 24 } as const;

/**
 * Números de emergencia de Cuba según la especificación. Pendientes de verificar antes del lanzamiento:
 * la app los muestra con esa advertencia y la plataforma no sustituye a los servicios de emergencia.
 */
export const NUMEROS_EMERGENCIA = {
  verificados: false,
  numeros: [
    { servicio: 'ambulancia', numero: '104' },
    { servicio: 'bomberos', numero: '105' },
    { servicio: 'policia', numero: '106' },
  ],
  protocolo: {
    es: 'Llame primero a emergencias. La plataforma no sustituye a los servicios de emergencia; la coordinación ya recibió su alerta.',
    en: 'Call emergency services first. The platform does not replace emergency services; our coordinators have your alert.',
  },
  nota: 'Números pendientes de verificar antes del lanzamiento.',
} as const;

export function gravedadDe(tipo: TipoIncidencia, grave = false): 'critica' | 'normal' {
  return grave || TIPOS_CRITICOS.includes(tipo) ? 'critica' : 'normal';
}

export function responderAntes(gravedad: 'critica' | 'normal', creada: number): Date {
  return new Date(creada + PLAZO_RESPUESTA_H[gravedad] * HORA);
}

export const nuevaIncidencia = z.object({
  tipo: z.enum(TIPOS_INCIDENCIA),
  descripcion: z.string().trim().min(3).max(4000),
  /** Quien reporta puede elevar a crítica cualquier tipo. */
  grave: z.boolean().optional(),
  idLocal: claveIdempotencia.optional(),
});
const ubicacion = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) });
export const nuevoSos = z.object({
  idLocal: claveIdempotencia.optional(),
  ubicacion: ubicacion.optional(),
  nota: z.string().trim().max(1000).optional(),
});
export const nuevaEvidencia = z
  .object({
    tipo: z.enum(['bitacora', 'checkin', 'chat', 'nota']),
    referencia: z.string().trim().min(1).max(200).optional(),
    nota: z.string().trim().min(1).max(4000).optional(),
  })
  .refine((e) => e.referencia || e.nota, { message: 'referencia o nota' });
export const resolucionIncidencia = z.object({
  resolucion: z.enum(['reembolso', 'credito', 'advertencia', 'suspension', 'baja', 'sin_accion']),
  nota: z.string().trim().min(3).max(4000),
});
export const filtroIncidencias = z.object({
  estado: z.enum(['abierta', 'en_revision', 'resuelta']).optional(),
  abiertas: z.enum(['0', '1']).optional(),
  turnoId: z.uuid().optional(),
});

interface TurnoIncidencia {
  id: string;
  solicitud_id: string;
  cliente_id: string;
  prestador_id: string | null;
  inicio: Date;
}

interface FilaIncidencia {
  id: string;
  turno_id: string;
  solicitud_id: string;
  tipo: TipoIncidencia;
  gravedad: 'critica' | 'normal';
  estado: string;
  reportada_por: string;
  reportante_rol: string;
  contra_usuario_id: string | null;
  descripcion_cifrada: string | null;
  responder_antes: Date;
  primera_respuesta_en: Date | null;
  suspension_preventiva: boolean;
  resolucion: string | null;
  resolucion_nota_cifrada: string | null;
  resuelta_en: Date | null;
  creada_en: Date;
}

type Rol = 'cliente' | 'prestador' | 'coordinacion';

/**
 * Incidencias y SOS (F1-28, D-50). Cualquiera de las partes del turno reporta; la coordinación responde en
 * el plazo (2 h críticas, 24 h el resto), reúne evidencias y resuelve. Acoso o seguridad suspenden de forma
 * preventiva a la otra parte. El SOS es una incidencia crítica que además avisa en el acto a cada persona
 * de coordinación por push y SMS y devuelve los números de emergencia.
 */
@Injectable()
export class IncidenciasServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CIFRADOR) private readonly cifrador: Cifrador,
    private readonly notificaciones: NotificacionesServicio,
  ) {}

  async reportar(yo: Identidad, turnoId: string, d: z.infer<typeof nuevaIncidencia>, ahora = Date.now()) {
    const t = await this.turno(turnoId);
    const rol = this.rol(yo, t);
    return this.crear(
      yo,
      rol,
      t,
      { tipo: d.tipo, grave: d.grave, descripcion: d.descripcion, idLocal: d.idLocal },
      ahora,
    );
  }

  /** Botón SOS: incidencia crítica, alerta inmediata a la coordinación y números de emergencia. */
  async sos(yo: Identidad, turnoId: string, d: z.infer<typeof nuevoSos>, ahora = Date.now()) {
    const t = await this.turno(turnoId);
    const rol = this.rol(yo, t);
    if (rol === 'coordinacion') throw new ForbiddenException({ error: 'sos_solo_partes' });
    const r = await this.crear(
      yo,
      rol,
      t,
      { tipo: 'sos', descripcion: d.nota ?? null, idLocal: d.idLocal, ubicacion: d.ubicacion },
      ahora,
    );
    return { ...r, emergencias: NUMEROS_EMERGENCIA };
  }

  private async crear(
    yo: Identidad,
    rol: Rol,
    t: TurnoIncidencia,
    d: {
      tipo: TipoIncidencia;
      grave?: boolean;
      descripcion: string | null;
      idLocal?: string;
      ubicacion?: { lat: number; lon: number };
    },
    ahora: number,
  ) {
    if (d.idLocal) {
      const previa = await this.porIdLocal(yo.usuarioId, d.idLocal);
      if (previa) return { ...this.resumen(previa), duplicada: true };
    }
    const gravedad = gravedadDe(d.tipo, d.grave);
    const contra = rol === 'cliente' ? t.prestador_id : rol === 'prestador' ? t.cliente_id : null;
    const suspender = TIPOS_SUSPENSION.includes(d.tipo) && contra !== null;
    const id = randomUUID();
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await c.query<FilaIncidencia>(
        `INSERT INTO incidencia (id, turno_id, solicitud_id, tipo, gravedad, reportada_por, reportante_rol, contra_usuario_id,
                                 id_local, descripcion_cifrada, ubicacion, responder_antes, suspension_preventiva, creada_en)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $14)
         ON CONFLICT (reportada_por, id_local) DO NOTHING RETURNING *`,
        [
          id,
          t.id,
          t.solicitud_id,
          d.tipo,
          gravedad,
          yo.usuarioId,
          rol,
          contra,
          d.idLocal ?? null,
          d.descripcion ? this.cifrador.cifrar(d.descripcion, contextoCampo('incidencia', id, 'descripcion')) : null,
          d.ubicacion ? JSON.stringify(d.ubicacion) : null,
          responderAntes(gravedad, ahora),
          suspender,
          new Date(ahora),
        ],
      );
      const fila = r.rows[0];
      if (!fila) {
        await c.query('ROLLBACK');
        return { ...this.resumen((await this.porIdLocal(yo.usuarioId, d.idLocal!))!), duplicada: true };
      }
      if (suspender) await this.suspenderPreventivamente(c, contra!, id);
      if (gravedad === 'critica') await this.alertarCoordinacion(c, fila, t, ahora);
      await this.auditar(c, yo, rol, d.tipo === 'sos' ? 'sos_activado' : 'incidencia_reportada', id);
      await c.query('COMMIT');
      if (gravedad === 'critica') {
        registro('incidencias').alerta(
          `${d.tipo === 'sos' ? 'SOS' : 'incidencia crítica'}: ${id} en el turno ${t.id} (${d.tipo})`,
          {
            incidencia: id,
            turno: t.id,
            tipo: d.tipo,
          },
        );
      }
      return { ...this.resumen(fila), duplicada: false };
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  /** Incidencias para la coordinación, las de plazo más próximo primero, con si ya vencieron sin respuesta. */
  async listar(yo: Identidad, f: z.infer<typeof filtroIncidencias>, ahora = Date.now()) {
    const r = await this.pool.query<FilaIncidencia>(
      `SELECT * FROM incidencia
        WHERE ($1::text IS NULL OR estado = $1) AND ($2::boolean IS NOT TRUE OR estado <> 'resuelta')
          AND ($3::uuid IS NULL OR turno_id = $3)
        ORDER BY (estado = 'resuelta'), (gravedad = 'normal'), responder_antes LIMIT 200`,
      [f.estado ?? null, f.abiertas === '1', f.turnoId ?? null],
    );
    return r.rows.map((x) => ({ ...this.resumen(x, ahora), descripcion: this.descripcion(x) }));
  }

  /** Detalle: la coordinación todo (auditado); quien reportó, su incidencia sin las evidencias internas. */
  async detalle(yo: Identidad, incidenciaId: string, ahora = Date.now()) {
    const x = await this.incidencia(incidenciaId);
    const personal = this.esPersonal(yo);
    if (!personal && x.reportada_por !== yo.usuarioId) throw new ForbiddenException({ error: 'incidencia_ajena' });
    const base = { ...this.resumen(x, ahora), descripcion: this.descripcion(x) };
    if (!personal) return base;
    await this.auditar(this.pool, yo, 'coordinacion', 'incidencia_leida', x.id);
    const ev = await this.pool.query<{
      id: string;
      tipo: string;
      referencia: string | null;
      nota_cifrada: string | null;
      agregada_por: string;
      creada_en: Date;
    }>(
      `SELECT id, tipo, referencia, nota_cifrada, agregada_por, creada_en FROM incidencia_evidencia
        WHERE incidencia_id = $1 ORDER BY creada_en, id`,
      [x.id],
    );
    return {
      ...base,
      resolucionNota: x.resolucion_nota_cifrada
        ? this.cifrador.descifrar(x.resolucion_nota_cifrada, contextoCampo('incidencia', x.id, 'resolucion'))
        : null,
      evidencias: ev.rows.map((e) => ({
        id: e.id,
        tipo: e.tipo,
        referencia: e.referencia,
        nota: e.nota_cifrada ? this.cifrador.descifrar(e.nota_cifrada, contextoCampo('evidencia', e.id, 'nota')) : null,
        agregadaPor: e.agregada_por,
        creadaEn: e.creada_en.toISOString(),
      })),
    };
  }

  /** La coordinación toma la incidencia: cuenta como primera respuesta (mide el plazo). */
  async tomar(yo: Identidad, incidenciaId: string, ahora = Date.now()) {
    const x = await this.incidencia(incidenciaId);
    if (x.estado === 'resuelta') throw new ConflictException({ error: 'incidencia_resuelta' });
    const r = await this.pool.query<FilaIncidencia>(
      `UPDATE incidencia SET estado = 'en_revision', atendida_por = $2,
              primera_respuesta_en = COALESCE(primera_respuesta_en, $3)
        WHERE id = $1 RETURNING *`,
      [x.id, yo.usuarioId, new Date(ahora)],
    );
    await this.auditar(this.pool, yo, 'coordinacion', 'incidencia_tomada', x.id);
    return this.resumen(r.rows[0]!, ahora);
  }

  async agregarEvidencia(yo: Identidad, incidenciaId: string, e: z.infer<typeof nuevaEvidencia>, ahora = Date.now()) {
    const x = await this.incidencia(incidenciaId);
    if (x.estado === 'resuelta') throw new ConflictException({ error: 'incidencia_resuelta' });
    if (e.tipo !== 'nota' && e.referencia && !z.uuid().safeParse(e.referencia).success) {
      throw new BadRequestException({ error: 'referencia_invalida' });
    }
    const id = randomUUID();
    await this.pool.query(
      `INSERT INTO incidencia_evidencia (id, incidencia_id, tipo, referencia, nota_cifrada, agregada_por, creada_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        x.id,
        e.tipo,
        e.referencia ?? null,
        e.nota ? this.cifrador.cifrar(e.nota, contextoCampo('evidencia', id, 'nota')) : null,
        yo.usuarioId,
        new Date(ahora),
      ],
    );
    await this.pool.query(
      `UPDATE incidencia SET primera_respuesta_en = COALESCE(primera_respuesta_en, $2),
              estado = CASE WHEN estado = 'abierta' THEN 'en_revision' ELSE estado END,
              atendida_por = COALESCE(atendida_por, $3)
        WHERE id = $1`,
      [x.id, new Date(ahora), yo.usuarioId],
    );
    await this.auditar(this.pool, yo, 'coordinacion', 'incidencia_evidencia', x.id);
    return { id, tipo: e.tipo };
  }

  /**
   * Resolución. Advertencia o sin acción levantan la suspensión preventiva; suspensión la mantiene y baja la
   * hace definitiva. Reembolso y crédito se registran aquí y se ejecutan con sus propios flujos
   * (`/reembolsos`, saldo a favor).
   */
  async resolver(yo: Identidad, incidenciaId: string, d: z.infer<typeof resolucionIncidencia>, ahora = Date.now()) {
    const x = await this.incidencia(incidenciaId);
    if (x.estado === 'resuelta') throw new ConflictException({ error: 'incidencia_resuelta' });
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await c.query<FilaIncidencia>(
        `UPDATE incidencia SET estado = 'resuelta', resolucion = $2, resolucion_nota_cifrada = $3, resuelta_por = $4,
                resuelta_en = $5, primera_respuesta_en = COALESCE(primera_respuesta_en, $5),
                atendida_por = COALESCE(atendida_por, $4)
          WHERE id = $1 AND estado <> 'resuelta' RETURNING *`,
        [
          x.id,
          d.resolucion,
          this.cifrador.cifrar(d.nota, contextoCampo('incidencia', x.id, 'resolucion')),
          yo.usuarioId,
          new Date(ahora),
        ],
      );
      if (!r.rows[0]) throw new ConflictException({ error: 'incidencia_resuelta' });
      if (
        x.contra_usuario_id &&
        (x.suspension_preventiva || d.resolucion === 'suspension' || d.resolucion === 'baja')
      ) {
        await this.aplicarResolucion(c, x.contra_usuario_id, x.id, d.resolucion);
      }
      await this.auditar(c, yo, 'coordinacion', `incidencia_resuelta:${d.resolucion}`, x.id);
      await c.query('COMMIT');
      return this.resumen(r.rows[0], ahora);
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  private async suspenderPreventivamente(c: PoolClient, usuarioId: string, incidenciaId: string) {
    const motivo = `suspension_preventiva:${incidenciaId}`;
    await c.query(
      `UPDATE prestador SET estado = 'suspendido', motivo_estado = $2 WHERE usuario_id = $1 AND estado = 'aprobado'`,
      [usuarioId, motivo],
    );
    await c.query(
      `UPDATE usuario SET estado = 'suspendido' WHERE id = $1 AND estado = 'activo' AND NOT ('prestador' = ANY (roles))`,
      [usuarioId],
    );
  }

  private async aplicarResolucion(c: PoolClient, usuarioId: string, incidenciaId: string, resolucion: string) {
    const motivo = `suspension_preventiva:${incidenciaId}`;
    if (resolucion === 'baja') {
      await c.query(`UPDATE prestador SET estado = 'baja', motivo_estado = $2 WHERE usuario_id = $1`, [
        usuarioId,
        `baja:${incidenciaId}`,
      ]);
      await c.query(`UPDATE usuario SET estado = 'baja' WHERE id = $1`, [usuarioId]);
    } else if (resolucion === 'suspension') {
      await c.query(
        `UPDATE prestador SET estado = 'suspendido', motivo_estado = $2 WHERE usuario_id = $1 AND estado IN ('aprobado', 'suspendido')`,
        [usuarioId, `suspension:${incidenciaId}`],
      );
      await c.query(
        `UPDATE usuario SET estado = 'suspendido' WHERE id = $1 AND estado = 'activo' AND NOT ('prestador' = ANY (roles))`,
        [usuarioId],
      );
    } else {
      // Solo se levanta la suspensión que puso esta incidencia; otras siguen en pie.
      await c.query(
        `UPDATE prestador SET estado = 'aprobado', motivo_estado = NULL WHERE usuario_id = $1 AND estado = 'suspendido' AND motivo_estado = $2`,
        [usuarioId, motivo],
      );
      const otras = await c.query(
        `SELECT 1 FROM incidencia WHERE contra_usuario_id = $1 AND suspension_preventiva AND estado <> 'resuelta' AND id <> $2`,
        [usuarioId, incidenciaId],
      );
      if (!otras.rowCount) {
        await c.query(
          `UPDATE usuario SET estado = 'activo' WHERE id = $1 AND estado = 'suspendido' AND NOT ('prestador' = ANY (roles))`,
          [usuarioId],
        );
      }
    }
  }

  /** Alerta en el monitor y aviso urgente (push y SMS) a cada persona de coordinación activa. */
  private async alertarCoordinacion(c: PoolClient, x: FilaIncidencia, t: TurnoIncidencia, ahora: number) {
    const sos = x.tipo === 'sos';
    await c.query(
      `INSERT INTO alerta_operaciones (tipo, referencia, mensaje) VALUES ($1, $2, $3) ON CONFLICT (tipo, referencia) DO NOTHING`,
      [
        sos ? 'sos' : 'incidencia_critica',
        x.id,
        `${sos ? 'SOS' : `Incidencia crítica (${x.tipo})`} en el turno ${t.id} de la solicitud ${t.solicitud_id}; responder antes de ${fechaCorta(x.responder_antes)}`,
      ],
    );
    const coord = await c.query<{ id: string }>(
      `SELECT id FROM usuario WHERE 'coordinador' = ANY (roles) AND estado = 'activo' ORDER BY creado_en LIMIT 50`,
    );
    for (const u of coord.rows) {
      await this.notificaciones.encolar(
        c,
        {
          clave: `incidencia:${x.id}`,
          evento: 'emergencia',
          usuarioId: u.id,
          plantilla: 'emergencia',
          datos: { fecha: fechaCorta(t.inicio) },
          referencia: t.solicitud_id,
        },
        ahora,
      );
    }
  }

  private resumen(x: FilaIncidencia, ahora = Date.now()) {
    return {
      id: x.id,
      turnoId: x.turno_id,
      solicitudId: x.solicitud_id,
      tipo: x.tipo,
      gravedad: x.gravedad,
      estado: x.estado,
      reportanteRol: x.reportante_rol,
      suspensionPreventiva: x.suspension_preventiva,
      responderAntes: x.responder_antes.toISOString(),
      primeraRespuestaEn: x.primera_respuesta_en?.toISOString() ?? null,
      vencida: x.primera_respuesta_en
        ? x.primera_respuesta_en.getTime() > x.responder_antes.getTime()
        : ahora > x.responder_antes.getTime(),
      resolucion: x.resolucion,
      resueltaEn: x.resuelta_en?.toISOString() ?? null,
      creadaEn: x.creada_en.toISOString(),
    };
  }

  private descripcion(x: FilaIncidencia) {
    return x.descripcion_cifrada
      ? this.cifrador.descifrar(x.descripcion_cifrada, contextoCampo('incidencia', x.id, 'descripcion'))
      : null;
  }

  private esPersonal(yo: Identidad) {
    return PERSONAL.some((r) => yo.roles.includes(r));
  }

  private rol(yo: Identidad, t: TurnoIncidencia): Rol {
    if (t.cliente_id === yo.usuarioId) return 'cliente';
    if (t.prestador_id && t.prestador_id === yo.usuarioId) return 'prestador';
    if (this.esPersonal(yo)) return 'coordinacion';
    throw new ForbiddenException({ error: 'turno_ajeno' });
  }

  private async auditar(
    e: Pick<Pool | PoolClient, 'query'>,
    yo: Identidad,
    rol: Rol,
    accion: string,
    entidadId: string,
  ) {
    const actorRol = rol === 'coordinacion' ? (PERSONAL.find((r) => yo.roles.includes(r)) ?? yo.roles[0]) : rol;
    await e.query(
      `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id) VALUES ($1, $2, $3, 'incidencia', $4)`,
      [yo.usuarioId, actorRol, accion, entidadId],
    );
  }

  private async porIdLocal(autorId: string, idLocal: string) {
    const r = await this.pool.query<FilaIncidencia>(
      `SELECT * FROM incidencia WHERE reportada_por = $1 AND id_local = $2`,
      [autorId, idLocal],
    );
    return r.rows[0] ?? null;
  }

  private async incidencia(id: string): Promise<FilaIncidencia> {
    if (!z.uuid().safeParse(id).success) throw new NotFoundException({ error: 'incidencia_no_encontrada' });
    const r = await this.pool.query<FilaIncidencia>('SELECT * FROM incidencia WHERE id = $1', [id]);
    if (!r.rows[0]) throw new NotFoundException({ error: 'incidencia_no_encontrada' });
    return r.rows[0];
  }

  private async turno(turnoId: string): Promise<TurnoIncidencia> {
    if (!z.uuid().safeParse(turnoId).success) throw new NotFoundException({ error: 'turno_no_encontrado' });
    const r = await this.pool.query<TurnoIncidencia>(
      `SELECT t.id, t.solicitud_id, s.cliente_id, t.prestador_id, t.inicio
         FROM turno t JOIN solicitud s ON s.id = t.solicitud_id WHERE t.id = $1`,
      [turnoId],
    );
    if (!r.rows[0]) throw new NotFoundException({ error: 'turno_no_encontrado' });
    return r.rows[0];
  }
}
