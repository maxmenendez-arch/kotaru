import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import { z } from 'zod';
import { limpiarTexto } from '../comun/registro';
import { PG_POOL } from '../db/tokens';
import type { Identidad } from '../identidad/tokens';
import { NotificacionesServicio } from '../notificaciones/notificaciones.servicio';
import type { TipoSenal } from './retencion.servicio';

const DIA = 86_400_000;

export const TIPOS_SENAL = [
  'par_sin_volver',
  'cancelaciones_repetidas',
  'intentos_contacto',
  'caida_disponibilidad',
] as const satisfies readonly TipoSenal[];
export const TIPOS_ACCION = ['encuesta', 'credito_regreso', 'tarea'] as const;
export type TipoAccion = (typeof TIPOS_ACCION)[number];

/**
 * Reglas de las acciones sobre una señal de fuga (D-87). La misma encuesta o el mismo crédito no se
 * repiten al mismo par antes de estos días; el importe del crédito es un MARCADOR hasta que Max lo fije.
 */
export const REGLAS_ACCIONES = {
  diasEntreAcciones: 30,
  creditoPorDefectoUsd: 5,
  creditoMaximoUsd: 25,
  /** Tope de filas en la bandeja y en las acciones recientes. */
  maximo: 200,
} as const;

export const accionRetencion = z
  .object({
    tipo: z.enum(TIPOS_ACCION),
    senal: z
      .object({
        tipo: z.enum(TIPOS_SENAL),
        clienteId: z.uuid().nullable().optional(),
        prestadorId: z.uuid(),
      })
      .strict(),
    /** Solo el crédito de regreso; sin él, el importe por defecto. */
    importeUsd: z.number().positive().max(REGLAS_ACCIONES.creditoMaximoUsd).optional(),
    /** Nota corta del personal (sin datos de salud; teléfonos y emails se enmascaran). */
    nota: z.string().trim().min(1).max(500).optional(),
  })
  .strict()
  .refine((a) => a.tipo === 'tarea' || !!a.senal.clienteId, { message: 'la encuesta y el crédito van a un cliente' })
  .refine((a) => a.tipo === 'credito_regreso' || a.importeUsd === undefined, {
    message: 'solo el crédito lleva importe',
  });
export type AccionRetencion = z.infer<typeof accionRetencion>;

export const cierreTarea = z.object({ nota: z.string().trim().min(1).max(500).optional() }).strict();

interface FilaAccion {
  id: string;
  tipo: TipoAccion;
  tipo_senal: TipoSenal;
  cliente_id: string | null;
  prestador_id: string;
  importe_centavos: number | null;
  estado: 'abierta' | 'hecha' | null;
  nota: string | null;
  creado_en: Date;
  cerrada_en: Date | null;
}

const COLUMNAS = `id, tipo, tipo_senal, cliente_id, prestador_id, importe_centavos, estado, nota, creado_en, cerrada_en`;

function vista(f: FilaAccion) {
  return {
    id: f.id,
    tipo: f.tipo,
    senal: { tipo: f.tipo_senal, clienteId: f.cliente_id, prestadorId: f.prestador_id },
    importeUsd: f.importe_centavos === null ? null : f.importe_centavos / 100,
    estado: f.estado,
    nota: f.nota,
    creadaEn: f.creado_en.toISOString(),
    cerradaEn: f.cerrada_en?.toISOString() ?? null,
  };
}

const notaLimpia = (nota?: string) => (nota ? limpiarTexto(nota) : null);

/**
 * Acciones de la coordinación sobre una señal de fuga (F1-42, parte 3, D-87): encuesta al cliente
 * (aviso push con plantilla), crédito de regreso (al libro `credito_cliente`, como las compensaciones
 * de sustitución; nunca un cobro) y tarea para la coordinación (llamada o revisión del prestador, que
 * tiene derecho a explicarse). Todo auditado; nada sanciona a nadie de forma automática.
 */
@Injectable()
export class AccionesRetencionServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly notificaciones: NotificacionesServicio,
  ) {}

  async crear(yo: Identidad, a: AccionRetencion, ip?: string, ahora = Date.now()) {
    const clienteId =
      a.tipo === 'tarea' && a.senal.tipo === 'caida_disponibilidad' ? null : (a.senal.clienteId ?? null);
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      // Una acción a la vez por par y tipo: dos clics seguidos no dan dos créditos.
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `retencion:${a.tipo}:${a.senal.prestadorId}:${clienteId ?? '-'}`,
      ]);
      const existe = await c.query<{ p: boolean; c: boolean; idioma: string | null }>(
        `SELECT EXISTS (SELECT 1 FROM prestador WHERE usuario_id = $1) AS p,
                ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM cliente WHERE usuario_id = $2)) AS c`,
        [a.senal.prestadorId, clienteId],
      );
      if (!existe.rows[0]!.p || !existe.rows[0]!.c) throw new NotFoundException({ error: 'senal_desconocida' });

      if (a.tipo === 'tarea') {
        const abierta = await c.query(
          `SELECT 1 FROM accion_retencion
            WHERE tipo = 'tarea' AND estado = 'abierta' AND tipo_senal = $1 AND prestador_id = $2
              AND cliente_id IS NOT DISTINCT FROM $3::uuid`,
          [a.senal.tipo, a.senal.prestadorId, clienteId],
        );
        if (abierta.rowCount) throw new ConflictException({ error: 'tarea_abierta' });
      } else {
        const reciente = await c.query(
          `SELECT 1 FROM accion_retencion
            WHERE tipo = $1 AND prestador_id = $2 AND cliente_id = $3 AND creado_en > $4`,
          [a.tipo, a.senal.prestadorId, clienteId, new Date(ahora - REGLAS_ACCIONES.diasEntreAcciones * DIA)],
        );
        if (reciente.rowCount) throw new ConflictException({ error: 'accion_reciente' });
      }

      const importe =
        a.tipo === 'credito_regreso' ? Math.round((a.importeUsd ?? REGLAS_ACCIONES.creditoPorDefectoUsd) * 100) : null;
      const { rows } = await c.query<FilaAccion>(
        `INSERT INTO accion_retencion (tipo, tipo_senal, cliente_id, prestador_id, importe_centavos, estado, nota, creada_por, creado_en)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${COLUMNAS}`,
        [
          a.tipo,
          a.senal.tipo,
          clienteId,
          a.senal.prestadorId,
          importe,
          a.tipo === 'tarea' ? 'abierta' : null,
          notaLimpia(a.nota),
          yo.usuarioId,
          new Date(ahora),
        ],
      );
      const accion = rows[0]!;

      if (a.tipo === 'credito_regreso')
        await c.query(
          `INSERT INTO credito_cliente (cliente_id, importe_centavos, motivo, referencia, clave)
           VALUES ($1, $2, 'crédito de regreso', $3, $4)`,
          [clienteId, importe, accion.id, `retencion:${accion.id}`],
        );
      if (a.tipo !== 'tarea')
        await this.notificaciones.encolar(
          c,
          {
            clave: `retencion:${accion.id}`,
            evento: 'aviso',
            usuarioId: clienteId!,
            plantilla: a.tipo === 'encuesta' ? 'encuestaRetencion' : 'creditoRegreso',
            datos: a.tipo === 'credito_regreso' ? { importe: `${(importe! / 100).toFixed(2)} USD` } : {},
            referencia: accion.id,
          },
          ahora,
        );

      await c.query(
        `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, valor_nuevo, ip)
         VALUES ($1, $2, $3, 'accion_retencion', $4, $5::jsonb, $6)`,
        [
          yo.usuarioId,
          yo.roles.includes('coordinador') ? 'coordinador' : 'administrador',
          `retencion_${a.tipo}`,
          accion.id,
          JSON.stringify({
            senal: a.senal.tipo,
            clienteId,
            prestadorId: a.senal.prestadorId,
            ...(importe ? { importeCentavos: importe } : {}),
          }),
          ip ?? null,
        ],
      );
      await c.query('COMMIT');
      return vista(accion);
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  }

  /** Acciones de los últimos días (para no repetirlas desde el panel) y la bandeja de tareas abiertas. */
  async listar(ahora = Date.now()) {
    const [recientes, tareas] = await Promise.all([
      this.pool.query<FilaAccion>(
        `SELECT ${COLUMNAS} FROM accion_retencion WHERE creado_en > $1 ORDER BY creado_en DESC LIMIT $2`,
        [new Date(ahora - REGLAS_ACCIONES.diasEntreAcciones * DIA), REGLAS_ACCIONES.maximo],
      ),
      this.pool.query<FilaAccion>(
        `SELECT ${COLUMNAS} FROM accion_retencion WHERE tipo = 'tarea' AND estado = 'abierta'
          ORDER BY creado_en LIMIT $1`,
        [REGLAS_ACCIONES.maximo],
      ),
    ]);
    return {
      diasEntreAcciones: REGLAS_ACCIONES.diasEntreAcciones,
      creditoPorDefectoUsd: REGLAS_ACCIONES.creditoPorDefectoUsd,
      creditoMaximoUsd: REGLAS_ACCIONES.creditoMaximoUsd,
      recientes: recientes.rows.map(vista),
      tareas: tareas.rows.map(vista),
    };
  }

  /** Cierra una tarea de la bandeja, con una nota opcional que sustituye a la anterior si se da. */
  async cerrarTarea(yo: Identidad, id: string, nota?: string, ip?: string, ahora = Date.now()) {
    if (!z.uuid().safeParse(id).success) throw new NotFoundException({ error: 'tarea_no_encontrada' });
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const actual = await c.query<{ estado: string }>(
        `SELECT estado FROM accion_retencion WHERE id = $1 AND tipo = 'tarea' FOR UPDATE`,
        [id],
      );
      if (!actual.rowCount) throw new NotFoundException({ error: 'tarea_no_encontrada' });
      if (actual.rows[0]!.estado !== 'abierta') throw new ConflictException({ error: 'tarea_cerrada' });
      const { rows } = await c.query<FilaAccion>(
        `UPDATE accion_retencion SET estado = 'hecha', cerrada_por = $2, cerrada_en = $3, nota = coalesce($4, nota)
          WHERE id = $1 RETURNING ${COLUMNAS}`,
        [id, yo.usuarioId, new Date(ahora), notaLimpia(nota)],
      );
      await c.query(
        `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, ip)
         VALUES ($1, $2, 'retencion_tarea_hecha', 'accion_retencion', $3, $4)`,
        [yo.usuarioId, yo.roles.includes('coordinador') ? 'coordinador' : 'administrador', id, ip ?? null],
      );
      await c.query('COMMIT');
      return vista(rows[0]!);
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  }
}
