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
import type { Identidad } from '../identidad/tokens';

const DIA = 86_400_000;
/** Plazo para calificar y para publicar sin la otra parte (especificación: 7 días). */
export const DIAS_PUBLICACION = 7;
/** Una nota menor que esta abre revisión de la coordinación. */
export const NOTA_REVISION = 3;
const PERSONAL = ['coordinador', 'soporte', 'administrador'] as const;

/** Etiquetas cerradas por autor: sin texto libre en la vista pública. */
export const ETIQUETAS = {
  cliente: [
    'puntual',
    'amable',
    'profesional',
    'cuidadosa',
    'comunicativa',
    'impuntual',
    'descortes',
    'poco_cuidadosa',
  ],
  prestador: [
    'respetuoso',
    'claro',
    'pago_puntual',
    'entorno_seguro',
    'trato_dificil',
    'entorno_inseguro',
    'pago_tardio',
  ],
} as const;

export const nuevaCalificacion = z.object({
  nota: z.number().int().min(1).max(5),
  etiquetas: z.array(z.string().min(1).max(40)).max(8).default([]),
  comentario: z.string().trim().min(1).max(1000).optional(),
});
export const revisionCalificacion = z.object({ nota: z.string().trim().min(3).max(2000) });

interface TurnoCal {
  id: string;
  solicitud_id: string;
  cliente_id: string;
  prestador_id: string | null;
  estado: string;
  fin: Date;
  checkout_en: Date | null;
}

interface FilaCal {
  id: string;
  turno_id: string;
  autor_id: string;
  autor_rol: 'cliente' | 'prestador';
  destinatario_id: string;
  nota: number;
  etiquetas: string[];
  comentario_cifrado: string | null;
  publicar_desde: Date;
  publicada_en: Date | null;
  revision: string | null;
  creada_en: Date;
}

/** Fin efectivo del servicio: el check-out si lo hubo; si no, el fin previsto. */
export function finServicio(t: Pick<TurnoCal, 'fin' | 'checkout_en'>): Date {
  return t.checkout_en ?? t.fin;
}

/**
 * Calificaciones mutuas (F1-28, D-50). Se califica con el turno completado y hasta 7 días después. Nadie ve
 * la nota que recibió hasta que las dos partes califican o pasan los 7 días. La media del prestador solo
 * cuenta notas publicadas. Una nota menor de 3 abre revisión de la coordinación.
 */
@Injectable()
export class CalificacionesServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CIFRADOR) private readonly cifrador: Cifrador,
  ) {}

  async calificar(yo: Identidad, turnoId: string, d: z.infer<typeof nuevaCalificacion>, ahora = Date.now()) {
    const t = await this.turno(turnoId);
    const rol = t.cliente_id === yo.usuarioId ? 'cliente' : t.prestador_id === yo.usuarioId ? 'prestador' : null;
    if (!rol || !t.prestador_id) throw new ForbiddenException({ error: 'turno_ajeno' });
    if (t.estado !== 'completado') throw new ConflictException({ error: 'turno_sin_completar' });
    const fin = finServicio(t).getTime();
    if (ahora > fin + DIAS_PUBLICACION * DIA) throw new ConflictException({ error: 'plazo_calificacion_vencido' });
    const validas: readonly string[] = ETIQUETAS[rol];
    const malas = d.etiquetas.filter((e) => !validas.includes(e));
    if (malas.length) throw new BadRequestException({ error: 'etiqueta_invalida', etiquetas: malas });
    const destinatario = rol === 'cliente' ? t.prestador_id : t.cliente_id;
    const id = randomUUID();
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await c.query(
        `INSERT INTO calificacion (id, turno_id, solicitud_id, autor_id, autor_rol, destinatario_id, nota, etiquetas,
                                   comentario_cifrado, publicar_desde, revision, creada_en)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT (turno_id, autor_id) DO NOTHING`,
        [
          id,
          t.id,
          t.solicitud_id,
          yo.usuarioId,
          rol,
          destinatario,
          d.nota,
          [...new Set(d.etiquetas)],
          d.comentario ? this.cifrador.cifrar(d.comentario, contextoCampo('calificacion', id, 'comentario')) : null,
          new Date(fin + DIAS_PUBLICACION * DIA),
          d.nota < NOTA_REVISION ? 'pendiente' : null,
          new Date(ahora),
        ],
      );
      if (!r.rowCount) throw new ConflictException({ error: 'ya_calificado' });
      // Si la otra parte ya calificó, se publican las dos.
      const ambas = await c.query(`SELECT count(*)::int AS n FROM calificacion WHERE turno_id = $1`, [t.id]);
      if (ambas.rows[0].n === 2) await this.publicar(c, `turno_id = $1`, [t.id], ahora);
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
    return { id, revision: d.nota < NOTA_REVISION, ...(await this.delTurnoPara(yo, t)) };
  }

  /** Lo que cada parte ve del turno: su propia calificación y la recibida solo si ya se publicó. */
  async verTurno(yo: Identidad, turnoId: string) {
    const t = await this.turno(turnoId);
    const personal = PERSONAL.some((r) => yo.roles.includes(r));
    if (!personal && t.cliente_id !== yo.usuarioId && t.prestador_id !== yo.usuarioId) {
      throw new ForbiddenException({ error: 'turno_ajeno' });
    }
    return this.delTurnoPara(yo, t, personal);
  }

  /** Publica lo que lleva 7 días desde el fin del servicio sin la otra parte (lo llama el worker). */
  async publicarVencidas(ahora = Date.now()) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const n = await this.publicar(c, `publicar_desde <= $1`, [new Date(ahora)], ahora);
      await c.query('COMMIT');
      return { publicadas: n };
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  /** Notas bajas pendientes de revisión, con el comentario (auditado). */
  async pendientesRevision(yo: Identidad) {
    await this.auditar(yo, 'calificaciones_revision_leidas', null);
    const r = await this.pool.query<FilaCal>(
      `SELECT * FROM calificacion WHERE revision = 'pendiente' ORDER BY creada_en LIMIT 200`,
    );
    return r.rows.map((x) => ({ ...this.vista(x, true), autorId: x.autor_id, destinatarioId: x.destinatario_id }));
  }

  async revisar(yo: Identidad, calificacionId: string, d: z.infer<typeof revisionCalificacion>) {
    if (!z.uuid().safeParse(calificacionId).success)
      throw new NotFoundException({ error: 'calificacion_no_encontrada' });
    const r = await this.pool.query<FilaCal>(
      `UPDATE calificacion SET revision = 'revisada', revision_nota_cifrada = $2, revisada_por = $3
        WHERE id = $1 AND revision = 'pendiente' RETURNING *`,
      [
        calificacionId,
        this.cifrador.cifrar(d.nota, contextoCampo('calificacion', calificacionId, 'revision')),
        yo.usuarioId,
      ],
    );
    if (!r.rows[0]) {
      const existe = await this.pool.query('SELECT 1 FROM calificacion WHERE id = $1', [calificacionId]);
      if (!existe.rowCount) throw new NotFoundException({ error: 'calificacion_no_encontrada' });
      throw new ConflictException({ error: 'sin_revision_pendiente' });
    }
    await this.auditar(yo, 'calificacion_revisada', calificacionId);
    return { id: calificacionId, revision: 'revisada' };
  }

  /** Publica las filas que cumplan la condición y recalcula la media de los prestadores afectados. */
  private async publicar(c: PoolClient, condicion: string, args: unknown[], ahora: number): Promise<number> {
    const r = await c.query<{ destinatario_id: string; autor_rol: string }>(
      `UPDATE calificacion SET publicada_en = $${args.length + 1}
        WHERE publicada_en IS NULL AND ${condicion} RETURNING destinatario_id, autor_rol`,
      [...args, new Date(ahora)],
    );
    const prestadores = [...new Set(r.rows.filter((x) => x.autor_rol === 'cliente').map((x) => x.destinatario_id))];
    for (const p of prestadores) {
      await c.query(
        `UPDATE prestador SET calificacion_media = (
            SELECT round(avg(nota)::numeric, 2) FROM calificacion
             WHERE destinatario_id = $1 AND autor_rol = 'cliente' AND publicada_en IS NOT NULL)
          WHERE usuario_id = $1`,
        [p],
      );
    }
    return r.rowCount ?? 0;
  }

  private async delTurnoPara(yo: Identidad, t: TurnoCal, personal = false) {
    const r = await this.pool.query<FilaCal>(`SELECT * FROM calificacion WHERE turno_id = $1 ORDER BY creada_en`, [
      t.id,
    ]);
    const propia = r.rows.find((x) => x.autor_id === yo.usuarioId);
    const recibida = r.rows.find((x) => x.destinatario_id === yo.usuarioId);
    if (personal) return { calificaciones: r.rows.map((x) => this.vista(x, true)) };
    return {
      propia: propia ? this.vista(propia, true) : null,
      recibida: recibida?.publicada_en ? this.vista(recibida, true) : null,
      recibidaPendiente: Boolean(recibida && !recibida.publicada_en),
      puedeCalificar: !propia && t.estado === 'completado',
    };
  }

  private vista(x: FilaCal, conComentario: boolean) {
    return {
      id: x.id,
      autorRol: x.autor_rol,
      nota: x.nota,
      etiquetas: x.etiquetas,
      comentario:
        conComentario && x.comentario_cifrado
          ? this.cifrador.descifrar(x.comentario_cifrado, contextoCampo('calificacion', x.id, 'comentario'))
          : null,
      publicada: x.publicada_en !== null,
      publicarDesde: x.publicar_desde.toISOString(),
      revision: x.revision,
      creadaEn: x.creada_en.toISOString(),
    };
  }

  private async auditar(yo: Identidad, accion: string, entidadId: string | null) {
    const rol = PERSONAL.find((r) => yo.roles.includes(r)) ?? yo.roles[0];
    await this.pool.query(
      `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id) VALUES ($1, $2, $3, 'calificacion', $4)`,
      [yo.usuarioId, rol, accion, entidadId],
    );
  }

  private async turno(turnoId: string): Promise<TurnoCal> {
    if (!z.uuid().safeParse(turnoId).success) throw new NotFoundException({ error: 'turno_no_encontrado' });
    const r = await this.pool.query<TurnoCal>(
      `SELECT t.id, t.solicitud_id, s.cliente_id, t.prestador_id, t.estado, t.fin, t.checkout_en
         FROM turno t JOIN solicitud s ON s.id = t.solicitud_id WHERE t.id = $1`,
      [turnoId],
    );
    if (!r.rows[0]) throw new NotFoundException({ error: 'turno_no_encontrado' });
    return r.rows[0];
  }
}
