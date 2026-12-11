import { Inject, Injectable } from '@nestjs/common';
import { localHabana } from '@e24/config';
import { type ClaveTexto, es, t } from '@e24/textos';
import type { Pool, PoolClient } from 'pg';
import { NOTIFICADOR, PG_POOL } from '../db/tokens';
import { type Canal, type Notificador, enmascarar } from './notificador';

/**
 * Notificaciones con outbox transaccional (F1-23). `encolar` se llama con el cliente de la
 * transacción del cambio que provoca el aviso: si el cambio se deshace, el aviso también. El
 * worker llama a `procesar` y entrega lo pendiente con reintentos de espera creciente.
 *
 * Todo evento crítico (asignación, cambio, cancelación, emergencia) sale por push y por SMS
 * (especificación: los push pueden no llegar a teléfonos en Cuba). El resto, solo por push.
 * El registro de entregas (creado_en → enviado_en) mide el objetivo de < 2 min.
 */

export type EventoAviso = 'asignacion' | 'cambio' | 'cancelacion' | 'emergencia' | 'recordatorio' | 'aviso';
export type PlantillaAviso = Extract<keyof typeof es.avisos, string>;

/** `recordatorio` = el que pide confirmar el turno (F1-24): sin confirmación hay sustitución y penalización. */
export const EVENTOS_CRITICOS: readonly EventoAviso[] = [
  'asignacion',
  'cambio',
  'cancelacion',
  'emergencia',
  'recordatorio',
];

export function canalesDe(evento: EventoAviso): Canal[] {
  return EVENTOS_CRITICOS.includes(evento) ? ['push', 'sms'] : ['push'];
}

/** Intentos totales por fila antes de darla por fallida. */
export const MAX_INTENTOS = 6;

/** Espera antes del siguiente intento tras `intentos` fallos: 15 s, 30 s, 60 s, 2 min, 4 min… (tope 10 min). */
export function esperaReintento(intentos: number): number {
  return Math.min(15_000 * 2 ** Math.max(0, intentos - 1), 600_000);
}

/** Fecha y hora de La Habana para los textos: «12/12 09:00». */
export function fechaCorta(instante: Date | number): string {
  const l = localHabana(typeof instante === 'number' ? instante : instante.getTime());
  const [, mes, dia] = l.fecha.split('-');
  return `${dia}/${mes} ${String(l.hora).padStart(2, '0')}:${String(l.minuto).padStart(2, '0')}`;
}

export function renderizar(plantilla: PlantillaAviso, idioma: string, datos: Record<string, string>): string {
  return t(idioma === 'en' ? 'en' : 'es-CU', `avisos.${plantilla}` as ClaveTexto, datos);
}

export interface Aviso {
  /** Única por aviso: repetir `encolar` con la misma clave no duplica. */
  clave: string;
  evento: EventoAviso;
  usuarioId: string;
  plantilla: PlantillaAviso;
  datos: Record<string, string>;
  referencia?: string;
}

type Ejecutor = Pick<Pool | PoolClient, 'query'>;

interface Fila {
  id: string;
  usuario_id: string;
  canal: Canal;
  plantilla: PlantillaAviso;
  datos: Record<string, string>;
  intentos: number;
}

@Injectable()
export class NotificacionesServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(NOTIFICADOR) private readonly notificador: Notificador,
  ) {}

  /** Inserta una fila por canal en el outbox, dentro de la transacción de quien llama. */
  async encolar(ejecutor: Ejecutor, aviso: Aviso, ahora = Date.now()): Promise<void> {
    for (const canal of canalesDe(aviso.evento)) {
      await ejecutor.query(
        `INSERT INTO notificacion (clave, evento, critico, usuario_id, canal, plantilla, datos, referencia, proximo_intento, creado_en)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $9)
         ON CONFLICT (clave, usuario_id, canal) DO NOTHING`,
        [
          aviso.clave,
          aviso.evento,
          EVENTOS_CRITICOS.includes(aviso.evento),
          aviso.usuarioId,
          canal,
          aviso.plantilla,
          JSON.stringify(aviso.datos),
          aviso.referencia ?? null,
          new Date(ahora),
        ],
      );
    }
  }

  /** Registra (o renueva) el token push de un dispositivo del usuario. */
  async registrarDispositivo(usuarioId: string, token: string, plataforma: 'android' | 'ios' | 'web') {
    await this.pool.query(
      `INSERT INTO dispositivo_push (usuario_id, token, plataforma) VALUES ($1, $2, $3)
       ON CONFLICT (token) DO UPDATE SET usuario_id = EXCLUDED.usuario_id, plataforma = EXCLUDED.plataforma, visto_en = now()`,
      [usuarioId, token, plataforma],
    );
    return { registrado: true };
  }

  /** Lo que corre el worker: entrega lo que toca, con un bloqueo por fila para que dos workers no envíen lo mismo. */
  async procesar(
    ahora = Date.now(),
    limite = 50,
  ): Promise<{ enviadas: number; reintentos: number; fallidas: number; sinDestino: number }> {
    const r = { enviadas: 0, reintentos: 0, fallidas: 0, sinDestino: 0 };
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const filas = await c.query<Fila>(
        `SELECT id, usuario_id, canal, plantilla, datos, intentos FROM notificacion
         WHERE estado = 'pendiente' AND proximo_intento <= $1
         ORDER BY critico DESC, proximo_intento LIMIT $2 FOR UPDATE SKIP LOCKED`,
        [new Date(ahora), limite],
      );
      for (const f of filas.rows) {
        const u = await c.query<{
          telefono: string | null;
          email: string | null;
          idioma: string;
          token: string | null;
        }>(
          `SELECT u.telefono, u.email, u.idioma,
                  (SELECT token FROM dispositivo_push d WHERE d.usuario_id = u.id ORDER BY visto_en DESC LIMIT 1) AS token
           FROM usuario u WHERE u.id = $1`,
          [f.usuario_id],
        );
        const usuario = u.rows[0]!;
        const destino = f.canal === 'sms' ? usuario.telefono : f.canal === 'email' ? usuario.email : usuario.token;
        if (!destino) {
          await c.query(`UPDATE notificacion SET estado = 'sin_destino', ultimo_error = 'sin_destino' WHERE id = $1`, [
            f.id,
          ]);
          r.sinDestino++;
          continue;
        }
        const intentos = f.intentos + 1;
        try {
          const enviado = await this.notificador.enviar({
            canal: f.canal,
            destino,
            plantilla: f.plantilla,
            datos: f.datos,
            idioma: usuario.idioma,
            texto: renderizar(f.plantilla, usuario.idioma, f.datos),
          });
          await c.query(
            `UPDATE notificacion SET estado = 'enviada', intentos = $2, enviado_en = $3, proveedor = $4, proveedor_id = $5, ultimo_error = NULL
             WHERE id = $1`,
            [f.id, intentos, new Date(ahora), this.notificador.nombre, enviado.id],
          );
          r.enviadas++;
        } catch (error) {
          // El error del proveedor nunca lleva el destino completo al registro.
          const mensaje = (error instanceof Error ? error.message : String(error))
            .replaceAll(destino, enmascarar(destino))
            .slice(0, 300);
          const agotado = intentos >= MAX_INTENTOS;
          await c.query(
            `UPDATE notificacion SET estado = $2, intentos = $3, proximo_intento = $4, ultimo_error = $5 WHERE id = $1`,
            [f.id, agotado ? 'fallida' : 'pendiente', intentos, new Date(ahora + esperaReintento(intentos)), mensaje],
          );
          if (agotado) r.fallidas++;
          else r.reintentos++;
        }
      }
      await c.query('COMMIT');
      return r;
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  }

  /**
   * Medición del objetivo «aviso crítico entregado por al menos un canal en < 2 min en el 95 %»:
   * por cada aviso crítico de la ventana, la primera entrega de cualquiera de sus canales.
   */
  async metricas(desde: Date, hasta: Date) {
    const r = await this.pool.query<{
      avisos: string;
      a_tiempo: string;
      sin_entregar: string;
      p95_segundos: string | null;
    }>(
      `WITH avisos AS (
         SELECT clave, usuario_id, min(creado_en) AS creado, min(enviado_en) AS primera
         FROM notificacion WHERE critico AND creado_en >= $1 AND creado_en < $2
         GROUP BY clave, usuario_id
       )
       SELECT count(*) AS avisos,
              count(*) FILTER (WHERE primera IS NOT NULL AND primera - creado < interval '2 minutes') AS a_tiempo,
              count(*) FILTER (WHERE primera IS NULL) AS sin_entregar,
              percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM coalesce(primera, $2) - creado)) AS p95_segundos
       FROM avisos`,
      [desde, hasta],
    );
    const f = r.rows[0]!;
    const avisos = Number(f.avisos);
    return {
      avisos,
      aTiempo: Number(f.a_tiempo),
      sinEntregar: Number(f.sin_entregar),
      porcentajeATiempo: avisos ? Math.round((Number(f.a_tiempo) / avisos) * 1000) / 10 : null,
      p95Segundos: f.p95_segundos === null ? null : Math.round(Number(f.p95_segundos)),
      objetivoCumplido: avisos ? Number(f.a_tiempo) / avisos >= 0.95 : null,
    };
  }

  /** Registro de entregas de un aviso o de una solicitud, para el panel y las pruebas. Sin destinos. */
  async entregas(referencia: string) {
    const r = await this.pool.query(
      `SELECT clave, evento, usuario_id AS "usuarioId", canal, plantilla, estado, intentos, ultimo_error AS "ultimoError",
              creado_en AS "creadoEn", enviado_en AS "enviadoEn"
       FROM notificacion WHERE referencia = $1 ORDER BY creado_en, canal`,
      [referencia],
    );
    return r.rows;
  }
}
