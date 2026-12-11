import { type LugarServicio, formatearLugar } from '@e24/esquemas';
import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { Cifrador, contextoCampo } from '../cripto/cifrado';
import { CIFRADOR, PG_POOL } from '../db/tokens';
import { claveIdempotencia } from '../ejecucion/ejecucion.servicio';
import type { Identidad } from '../identidad/tokens';
import { AVISO_OCULTO, ocultarContacto, type TipoContacto } from './filtro';

const HORA = 3_600_000;
/** El chat y la dirección del paciente siguen abiertos hasta 24 h después del servicio (especificación). */
export const PLAZO_TRAS_SERVICIO_H = 24;
const MAX_MENSAJES = 500;
const PERSONAL = ['coordinador', 'soporte', 'administrador'] as const;
const ESTADOS_CON_PERSONA = ['asignado', 'confirmado', 'en_curso', 'completado'];

export const mensajeChat = z.object({
  texto: z.string().trim().min(1).max(2000),
  /** Identificador del teléfono para reenviar sin duplicar. */
  idLocal: claveIdempotencia.optional(),
  idioma: z.enum(['es', 'en']).optional(),
});
export const filtroChat = z.object({ desde: z.iso.datetime().optional() });
export const filtroIntentos = z.object({ usuarioId: z.uuid().optional(), turnoId: z.uuid().optional() });

export interface TurnoChat {
  id: string;
  solicitud_id: string;
  cliente_id: string;
  prestador_id: string | null;
  estado: string;
  fin: Date;
  checkout_en: Date | null;
  lugar_cifrado: string;
}

/**
 * ¿Sigue abierto el turno para el prestador (chat y dirección)? Desde la asignación (hay prestador y el
 * turno está asignado, confirmado, en curso o completado) hasta 24 h después del check-out o, si no lo
 * hubo, del fin previsto.
 */
export function turnoAbierto(
  t: Pick<TurnoChat, 'prestador_id' | 'estado' | 'fin' | 'checkout_en'>,
  ahora: number,
): boolean {
  if (!t.prestador_id || !ESTADOS_CON_PERSONA.includes(t.estado)) return false;
  return ahora <= (t.checkout_en ?? t.fin).getTime() + PLAZO_TRAS_SERVICIO_H * HORA;
}

type Rol = 'cliente' | 'prestador' | 'coordinacion';

interface FilaMensaje {
  id: string;
  autor_id: string;
  autor_rol: Rol;
  texto_cifrado: string;
  oculto: boolean;
  creado_en: Date;
}

/**
 * Chat por turno (F1-27, D-49) entre el cliente, el prestador del turno y la coordinación. Cada mensaje
 * pasa por el filtro anti-contacto: lo detectado se oculta para todos, quien escribe recibe el aviso y
 * queda un registro del intento (sin sanción automática). El original solo lo ve el personal.
 */
@Injectable()
export class ChatServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CIFRADOR) private readonly cifrador: Cifrador,
  ) {}

  async enviar(yo: Identidad, turnoId: string, m: z.infer<typeof mensajeChat>, ahora = Date.now()) {
    const t = await this.turno(turnoId);
    const rol = this.rol(yo, t);
    if (rol !== 'coordinacion' && !turnoAbierto(t, ahora)) throw new ForbiddenException({ error: 'chat_cerrado' });
    const idioma = m.idioma ?? 'es';
    if (m.idLocal) {
      const previo = await this.porIdLocal(yo.usuarioId, m.idLocal);
      if (previo) return { ...previo, duplicado: true, aviso: previo.oculto ? AVISO_OCULTO[idioma] : null };
    }
    const { texto, tipos } = ocultarContacto(m.texto);
    const oculto = tipos.length > 0;
    const id = randomUUID();
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await c.query(
        `INSERT INTO chat_mensaje (id, turno_id, solicitud_id, autor_id, autor_rol, id_local, texto_cifrado, original_cifrado, oculto, creado_en)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (autor_id, id_local) DO NOTHING`,
        [
          id,
          t.id,
          t.solicitud_id,
          yo.usuarioId,
          rol,
          m.idLocal ?? null,
          this.cifrador.cifrar(texto, contextoCampo('chat', id, 'texto')),
          oculto ? this.cifrador.cifrar(m.texto, contextoCampo('chat', id, 'original')) : null,
          oculto,
          new Date(ahora),
        ],
      );
      if (!r.rowCount) {
        await c.query('ROLLBACK');
        const otro = (await this.porIdLocal(yo.usuarioId, m.idLocal!))!;
        return { ...otro, duplicado: true, aviso: otro.oculto ? AVISO_OCULTO[idioma] : null };
      }
      if (oculto) {
        await c.query(
          `INSERT INTO chat_intento_contacto (mensaje_id, turno_id, usuario_id, tipos, creado_en) VALUES ($1, $2, $3, $4, $5)`,
          [id, t.id, yo.usuarioId, tipos, new Date(ahora)],
        );
      }
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
    return {
      id,
      autorRol: rol,
      texto,
      oculto,
      creadoEn: new Date(ahora).toISOString(),
      duplicado: false,
      aviso: oculto ? AVISO_OCULTO[idioma] : null,
    };
  }

  /** Mensajes del turno en orden, con el texto filtrado y si quien lee aún puede escribir. */
  async listar(yo: Identidad, turnoId: string, f: z.infer<typeof filtroChat>, ahora = Date.now()) {
    const t = await this.turno(turnoId);
    const rol = this.rol(yo, t);
    if (rol === 'coordinacion') await this.auditar(yo, 'chat_leido', 'turno', t.id);
    const r = await this.pool.query<FilaMensaje>(
      `SELECT id, autor_id, autor_rol, texto_cifrado, oculto, creado_en FROM chat_mensaje
        WHERE turno_id = $1 AND ($2::timestamptz IS NULL OR creado_en > $2) ORDER BY creado_en, id LIMIT $3`,
      [t.id, f.desde ? new Date(f.desde) : null, MAX_MENSAJES],
    );
    return {
      puedeEscribir: rol === 'coordinacion' || turnoAbierto(t, ahora),
      mensajes: r.rows.map((x) => ({
        id: x.id,
        autorRol: x.autor_rol,
        propio: x.autor_id === yo.usuarioId,
        texto: this.cifrador.descifrar(x.texto_cifrado, contextoCampo('chat', x.id, 'texto')),
        oculto: x.oculto,
        creadoEn: x.creado_en.toISOString(),
      })),
    };
  }

  /** Intentos de contacto externo para la coordinación, con el original como evidencia (auditado). */
  async intentos(yo: Identidad, f: z.infer<typeof filtroIntentos>) {
    await this.auditar(yo, 'chat_intentos_leidos', 'usuario', f.usuarioId ?? null);
    const r = await this.pool.query<{
      id: string;
      mensaje_id: string;
      turno_id: string;
      usuario_id: string;
      autor_rol: Rol;
      tipos: TipoContacto[];
      creado_en: Date;
      original_cifrado: string;
      total: string;
    }>(
      `SELECT i.id, i.mensaje_id, i.turno_id, i.usuario_id, m.autor_rol, i.tipos, i.creado_en, m.original_cifrado,
              count(*) OVER (PARTITION BY i.usuario_id) AS total
         FROM chat_intento_contacto i JOIN chat_mensaje m ON m.id = i.mensaje_id
        WHERE ($1::uuid IS NULL OR i.usuario_id = $1) AND ($2::uuid IS NULL OR i.turno_id = $2)
        ORDER BY i.creado_en DESC LIMIT 200`,
      [f.usuarioId ?? null, f.turnoId ?? null],
    );
    return r.rows.map((x) => ({
      id: x.id,
      mensajeId: x.mensaje_id,
      turnoId: x.turno_id,
      usuarioId: x.usuario_id,
      autorRol: x.autor_rol,
      tipos: x.tipos,
      creadoEn: x.creado_en.toISOString(),
      original: this.cifrador.descifrar(x.original_cifrado, contextoCampo('chat', x.mensaje_id, 'original')),
      intentosDelUsuario: Number(x.total),
    }));
  }

  /** Dirección del paciente para el prestador del turno, solo desde la asignación hasta 24 h después. */
  async direccion(yo: Identidad, turnoId: string, ahora = Date.now()) {
    const t = await this.turno(turnoId);
    if (t.prestador_id !== yo.usuarioId) throw new ForbiddenException({ error: 'turno_ajeno' });
    if (!turnoAbierto(t, ahora)) throw new ForbiddenException({ error: 'direccion_fuera_de_plazo' });
    const lugar = this.cifrador.descifrarJson<LugarServicio>(
      t.lugar_cifrado,
      contextoCampo('solicitud', t.solicitud_id, 'lugar'),
    );
    return {
      direccion: formatearLugar(lugar),
      visibleHasta: new Date((t.checkout_en ?? t.fin).getTime() + PLAZO_TRAS_SERVICIO_H * HORA).toISOString(),
    };
  }

  private rol(yo: Identidad, t: TurnoChat): Rol {
    if (PERSONAL.some((r) => yo.roles.includes(r))) return 'coordinacion';
    if (t.cliente_id === yo.usuarioId) return 'cliente';
    if (t.prestador_id && t.prestador_id === yo.usuarioId) return 'prestador';
    throw new ForbiddenException({ error: 'turno_ajeno' });
  }

  private async auditar(yo: Identidad, accion: string, entidad: string, entidadId: string | null) {
    const rol = PERSONAL.find((r) => yo.roles.includes(r)) ?? yo.roles[0];
    await this.pool.query(
      `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id) VALUES ($1, $2, $3, $4, $5)`,
      [yo.usuarioId, rol, accion, entidad, entidadId],
    );
  }

  private async porIdLocal(autorId: string, idLocal: string) {
    const r = await this.pool.query<FilaMensaje>(
      `SELECT id, autor_id, autor_rol, texto_cifrado, oculto, creado_en FROM chat_mensaje WHERE autor_id = $1 AND id_local = $2`,
      [autorId, idLocal],
    );
    const x = r.rows[0];
    if (!x) return null;
    return {
      id: x.id,
      autorRol: x.autor_rol,
      texto: this.cifrador.descifrar(x.texto_cifrado, contextoCampo('chat', x.id, 'texto')),
      oculto: x.oculto,
      creadoEn: x.creado_en.toISOString(),
    };
  }

  private async turno(turnoId: string): Promise<TurnoChat> {
    if (!z.uuid().safeParse(turnoId).success) throw new NotFoundException({ error: 'turno_no_encontrado' });
    const r = await this.pool.query<TurnoChat>(
      `SELECT t.id, t.solicitud_id, s.cliente_id, t.prestador_id, t.estado, t.fin, t.checkout_en, s.lugar_cifrado
         FROM turno t JOIN solicitud s ON s.id = t.solicitud_id WHERE t.id = $1`,
      [turnoId],
    );
    if (!r.rows[0]) throw new NotFoundException({ error: 'turno_no_encontrado' });
    return r.rows[0];
  }
}
