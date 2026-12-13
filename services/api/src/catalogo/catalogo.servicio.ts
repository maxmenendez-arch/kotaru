import { Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { Idioma } from '@e24/config';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { PG_POOL } from '../db/tokens';
import type { Actor } from '../configuracion/configuracion.servicio';

/** Lo que se puede ofrecer (D-112). Las solicitudes antiguas pueden tener visita, turno_8 o plan_15. */
export const MODALIDADES = ['turno_12', 'turno_24', 'plan_3', 'plan_7', 'plan_30'] as const;

const textoIdiomas = z.object({
  'es-CU': z.string().trim().min(2).max(400),
  en: z.string().trim().min(2).max(400).optional(),
});

/** Lo que el administrador puede editar de un servicio. La activación va aparte. */
export const datosServicio = z.object({
  categoria: z.enum(['enfermeria_basica', 'acompanamiento_cuidado', 'otro']),
  nombre: textoIdiomas,
  descripcion: textoIdiomas,
  certificacionesAceptadas: z.array(z.string().regex(/^[a-z_]{3,60}$/)).max(10),
  modalidades: z.array(z.enum(MODALIDADES)).min(1),
  admiteUrgente: z.boolean(),
  admiteEfectivo: z.boolean(),
  baseLegal: z.string().trim().min(5).max(500).nullable(),
  autorizacionNumero: z.string().trim().max(120).nullable(),
  autorizacionVence: z.iso.date().nullable(),
});
export type DatosServicio = z.infer<typeof datosServicio>;

export interface Servicio extends DatosServicio {
  codigo: string;
  activo: boolean;
}

interface Fila {
  codigo: string;
  categoria: DatosServicio['categoria'];
  nombre: DatosServicio['nombre'];
  descripcion: DatosServicio['descripcion'];
  certificaciones_aceptadas: string[];
  modalidades: DatosServicio['modalidades'];
  admite_urgente: boolean;
  admite_efectivo: boolean;
  base_legal: string | null;
  autorizacion_numero: string | null;
  autorizacion_vence: string | null;
  activo: boolean;
}

const COLUMNAS = `codigo, categoria, nombre, descripcion, certificaciones_aceptadas, modalidades, admite_urgente,
  admite_efectivo, base_legal, autorizacion_numero, to_char(autorizacion_vence, 'YYYY-MM-DD') AS autorizacion_vence, activo`;

const aServicio = (f: Fila): Servicio => ({
  codigo: f.codigo,
  categoria: f.categoria,
  nombre: f.nombre,
  descripcion: f.descripcion,
  certificacionesAceptadas: f.certificaciones_aceptadas,
  modalidades: f.modalidades,
  admiteUrgente: f.admite_urgente,
  admiteEfectivo: f.admite_efectivo,
  baseLegal: f.base_legal,
  autorizacionNumero: f.autorizacion_numero,
  autorizacionVence: f.autorizacion_vence,
  activo: f.activo,
});

/** Fecha de hoy en La Habana (las autorizaciones vencen por día civil cubano). */
export function hoyEnLaHabana(ahora = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Havana' }).format(ahora);
}

/**
 * Catálogo de servicios. Solo se ofrece lo autorizado: un servicio no se activa sin base
 * legal registrada ni con la autorización vencida, y todo cambio queda auditado.
 */
@Injectable()
export class CatalogoServicio {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async todos(): Promise<Servicio[]> {
    const { rows } = await this.pool.query<Fila>(`SELECT ${COLUMNAS} FROM servicio_catalogo ORDER BY codigo`);
    return rows.map(aServicio);
  }

  /** Lo que ve el público: solo servicios activos y con la autorización en vigor, en su idioma. */
  async publico(idioma: Idioma, hoy = hoyEnLaHabana()) {
    const { rows } = await this.pool.query<Fila>(
      `SELECT ${COLUMNAS} FROM servicio_catalogo
        WHERE activo AND (autorizacion_vence IS NULL OR autorizacion_vence >= $1::date) ORDER BY codigo`,
      [hoy],
    );
    return rows.map((f) => ({
      codigo: f.codigo,
      categoria: f.categoria,
      nombre: f.nombre[idioma] ?? f.nombre['es-CU'],
      descripcion: f.descripcion[idioma] ?? f.descripcion['es-CU'],
      modalidades: f.modalidades,
      admiteUrgente: f.admite_urgente,
    }));
  }

  async obtener(codigo: string): Promise<Servicio> {
    const { rows } = await this.pool.query<Fila>(`SELECT ${COLUMNAS} FROM servicio_catalogo WHERE codigo = $1`, [
      codigo,
    ]);
    if (!rows[0]) throw new NotFoundException({ error: 'servicio_desconocido' });
    return aServicio(rows[0]);
  }

  /** Crea o actualiza un servicio (nunca lo activa). Si está activo, no se le puede quitar la base legal. */
  async guardar(codigo: string, datos: DatosServicio, actor: Actor): Promise<Servicio> {
    return this.enTransaccion(async (c) => {
      const previo = await c.query<Fila>(`SELECT ${COLUMNAS} FROM servicio_catalogo WHERE codigo = $1 FOR UPDATE`, [
        codigo,
      ]);
      if (previo.rows[0]?.activo && !datos.baseLegal)
        throw new UnprocessableEntityException({ error: 'activo_exige_base_legal' });
      const { rows } = await c.query<Fila>(
        `INSERT INTO servicio_catalogo (codigo, categoria, nombre, descripcion, certificaciones_aceptadas, modalidades,
            admite_urgente, admite_efectivo, base_legal, autorizacion_numero, autorizacion_vence)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (codigo) DO UPDATE SET categoria = $2, nombre = $3, descripcion = $4, certificaciones_aceptadas = $5,
            modalidades = $6, admite_urgente = $7, admite_efectivo = $8, base_legal = $9, autorizacion_numero = $10,
            autorizacion_vence = $11, actualizado_en = now()
         RETURNING ${COLUMNAS}`,
        [
          codigo,
          datos.categoria,
          datos.nombre,
          datos.descripcion,
          datos.certificacionesAceptadas,
          datos.modalidades,
          datos.admiteUrgente,
          datos.admiteEfectivo,
          datos.baseLegal,
          datos.autorizacionNumero,
          datos.autorizacionVence,
        ],
      );
      const nuevo = aServicio(rows[0]!);
      await this.auditar(
        c,
        actor,
        'guardar_servicio',
        codigo,
        previo.rows[0] ? aServicio(previo.rows[0]) : null,
        nuevo,
      );
      return nuevo;
    });
  }

  async activar(codigo: string, activo: boolean, actor: Actor, hoy = hoyEnLaHabana()): Promise<Servicio> {
    return this.enTransaccion(async (c) => {
      const previo = await c.query<Fila>(`SELECT ${COLUMNAS} FROM servicio_catalogo WHERE codigo = $1 FOR UPDATE`, [
        codigo,
      ]);
      const s = previo.rows[0];
      if (!s) throw new NotFoundException({ error: 'servicio_desconocido' });
      if (activo) {
        if (!s.base_legal?.trim()) throw new UnprocessableEntityException({ error: 'falta_base_legal' });
        if (s.autorizacion_vence && s.autorizacion_vence < hoy)
          throw new UnprocessableEntityException({ error: 'autorizacion_vencida' });
      }
      const { rows } = await c.query<Fila>(
        `UPDATE servicio_catalogo SET activo = $2, actualizado_en = now() WHERE codigo = $1 RETURNING ${COLUMNAS}`,
        [codigo, activo],
      );
      const nuevo = aServicio(rows[0]!);
      await this.auditar(c, actor, activo ? 'activar_servicio' : 'desactivar_servicio', codigo, aServicio(s), nuevo);
      return nuevo;
    });
  }

  /** Servicios activos cuya autorización vence dentro de `dias` (para avisar con tiempo). */
  async porVencer(dias: number, hoy = hoyEnLaHabana()): Promise<Servicio[]> {
    const { rows } = await this.pool.query<Fila>(
      `SELECT ${COLUMNAS} FROM servicio_catalogo
        WHERE activo AND autorizacion_vence IS NOT NULL AND autorizacion_vence <= $1::date + $2::int
        ORDER BY autorizacion_vence`,
      [hoy, dias],
    );
    return rows.map(aServicio);
  }

  private async auditar(c: PoolClient, actor: Actor, accion: string, codigo: string, antes: unknown, despues: unknown) {
    await c.query(
      `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, valor_anterior, valor_nuevo, ip)
       VALUES ($1, $2, $3, 'servicio_catalogo', $4, $5::jsonb, $6::jsonb, $7)`,
      [actor.usuarioId, actor.rol, accion, codigo, JSON.stringify(antes), JSON.stringify(despues), actor.ip ?? null],
    );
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
