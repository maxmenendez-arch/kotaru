import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../db/tokens';
import { type FiltroAuditoria, LIMITE_POR_DEFECTO, enmascarar, enmascararIp, resumenHash } from './auditoria';

interface FilaAuditoria {
  id: string;
  creado_en: Date;
  actor: string | null;
  actor_rol: string | null;
  accion: string;
  entidad: string;
  entidad_id: string | null;
  valor_anterior: unknown;
  valor_nuevo: unknown;
  ip: string | null;
  hash: Buffer;
  hash_anterior: Buffer | null;
  integra: boolean;
}

export interface EntradaAuditoria {
  id: number;
  creadoEn: string;
  actorId: string | null;
  actorRol: string | null;
  accion: string;
  entidad: string;
  entidadId: string | null;
  valorAnterior: unknown;
  valorNuevo: unknown;
  ip: string | null;
  hash: string | null;
  hashAnterior: string | null;
  /** El hash guardado coincide con el que sale de recalcularlo con el contenido de la fila. */
  integra: boolean;
}

/** Mismo cálculo que el disparador `auditoria_encadenar` (migración 0001). */
const HASH_RECALCULADO = `digest(
  coalesce(encode(a.hash_anterior, 'hex'), '') || '|' || a.accion || '|' || a.entidad || '|' ||
  coalesce(a.entidad_id, '') || '|' || coalesce(a.actor::text, '') || '|' ||
  coalesce(a.valor_anterior::text, '') || '|' || coalesce(a.valor_nuevo::text, '') || '|' ||
  to_char(a.creado_en AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
  'sha256')`;

@Injectable()
export class AuditoriaServicio {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Página de la auditoría, de la más reciente a la más antigua, con los datos sensibles tapados. */
  async listar(f: FiltroAuditoria) {
    const limite = f.limite ?? LIMITE_POR_DEFECTO;
    const condiciones: string[] = [];
    const valores: unknown[] = [];
    const poner = (sql: string, valor: unknown) => {
      valores.push(valor);
      condiciones.push(sql.replace('?', `$${valores.length}`));
    };
    if (f.entidad) poner('a.entidad = ?', f.entidad);
    if (f.accion) poner('a.accion = ?', f.accion);
    if (f.entidadId) poner('a.entidad_id = ?', f.entidadId);
    if (f.actor) poner('a.actor = ?', f.actor);
    if (f.desde) poner('a.creado_en >= ?', f.desde);
    if (f.hasta) poner('a.creado_en < ?', f.hasta);
    if (f.antesDe) poner('a.id < ?', f.antesDe);
    valores.push(limite + 1);
    const donde = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
    const { rows } = await this.pool.query<FilaAuditoria>(
      `SELECT a.id, a.creado_en, a.actor, a.actor_rol, a.accion, a.entidad, a.entidad_id, a.valor_anterior,
              a.valor_nuevo, host(a.ip) AS ip, a.hash, a.hash_anterior, ${HASH_RECALCULADO} = a.hash AS integra
         FROM auditoria a ${donde}
        ORDER BY a.id DESC
        LIMIT $${valores.length}`,
      valores,
    );
    const hayMas = rows.length > limite;
    const pagina = rows.slice(0, limite);
    const elementos: EntradaAuditoria[] = pagina.map((r) => ({
      id: Number(r.id),
      creadoEn: r.creado_en.toISOString(),
      actorId: r.actor,
      actorRol: r.actor_rol,
      accion: r.accion,
      entidad: r.entidad,
      entidadId: r.entidad_id,
      valorAnterior: enmascarar(r.valor_anterior),
      valorNuevo: enmascarar(r.valor_nuevo),
      ip: enmascararIp(r.ip),
      hash: resumenHash(r.hash),
      hashAnterior: resumenHash(r.hash_anterior),
      integra: r.integra,
    }));
    return { elementos, siguiente: hayMas ? elementos[elementos.length - 1]!.id : null };
  }

  /** Entidades y acciones que ya aparecen en la auditoría, para los filtros del panel. */
  async opciones() {
    const [entidades, acciones] = await Promise.all([
      this.pool.query<{ v: string }>('SELECT DISTINCT entidad AS v FROM auditoria ORDER BY 1'),
      this.pool.query<{ v: string }>('SELECT DISTINCT accion AS v FROM auditoria ORDER BY 1'),
    ]);
    return { entidades: entidades.rows.map((r) => r.v), acciones: acciones.rows.map((r) => r.v) };
  }
}
