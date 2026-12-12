import { Inject, Injectable, type OnModuleDestroy, Optional } from '@nestjs/common';
import { type ClaveTexto, t } from '@e24/textos';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import { hoyEnLaHabana } from '../catalogo/catalogo.servicio';
import { metricasApi, type ResumenMetricas } from '../comun/metricas';
import type { Entorno } from '../config/entorno';
import { ENTORNO, PG_POOL, REDIS } from '../db/tokens';
import { NotificacionesServicio } from '../notificaciones/notificaciones.servicio';

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
/** El worker late cada minuto; tres minutos sin latido ya es una alerta. */
export const MINUTOS_SIN_LATIDO = 3;
/** Como el arranque del worker: sin una copia restaurada bien en 26 h, alerta. */
export const HORAS_COPIA = 26;
/** Avisos pendientes que llevan más de 10 minutos esperando su turno. */
export const MINUTOS_AVISO_ATASCADO = 10;
/** Hash de Redis donde el worker anota la última vuelta de cada tarea. */
export const CLAVE_TAREAS = 'e24:worker:tareas';
/** Cola de BullMQ del worker (la misma en la API, solo para contar). */
export const COLA_TAREAS = 'e24-tareas';
/** Más trabajos esperando que esto y el worker no da abasto o está parado (D-84). */
export const ESPERA_COLA_ATASCADA = 50;

export type ResultadoTarea = 'ok' | 'fallida';
export interface TareaWorker {
  nombre: string;
  en: string;
  resultado: ResultadoTarea;
}

/** Lee el hash de tareas del worker; lo que no se entienda se ignora. */
export function leerTareas(hash: Record<string, string> | null | undefined): TareaWorker[] {
  const tareas: TareaWorker[] = [];
  for (const [nombre, valor] of Object.entries(hash ?? {})) {
    try {
      const v = JSON.parse(valor) as { en?: unknown; resultado?: unknown };
      if (typeof v.en === 'string' && (v.resultado === 'ok' || v.resultado === 'fallida'))
        tareas.push({ nombre: nombre.slice(0, 40), en: v.en, resultado: v.resultado });
    } catch {
      /* valor dañado: se ignora */
    }
  }
  return tareas.sort((a, b) => a.nombre.localeCompare(b.nombre));
}

export type CodigoAlerta =
  | 'worker_sin_latido'
  | 'copia_vencida'
  | 'copia_fallida'
  | 'avisos_fallidos'
  | 'avisos_atascados'
  | 'tareas_fallidas'
  | 'errores_5xx'
  | 'cola_atascada'
  | 'redis_error'
  | 'base_error';

/**
 * Alertas que el worker lleva al personal de coordinación por el outbox (D-84). Fuera: las que
 * impiden avisar (base, Redis), la del propio worker y los 5xx, que solo ve la API en su memoria.
 */
export const ALERTAS_PARA_COORDINACION: readonly CodigoAlerta[] = [
  'copia_vencida',
  'copia_fallida',
  'avisos_fallidos',
  'avisos_atascados',
  'tareas_fallidas',
  'cola_atascada',
];

/** Trabajos de la cola del worker: en espera, en curso, fallidos guardados y programados. */
export interface ColaWorker {
  espera: number;
  activos: number;
  fallidos: number;
  retrasados: number;
}

export interface AlertaSistema {
  codigo: CodigoAlerta;
  nivel: 'critica' | 'aviso';
  valor?: number;
}

export interface DatosSistema {
  baseDeDatos: 'ok' | 'error';
  redis: 'ok' | 'error' | 'sin_configurar';
  ultimoLatido: string | null;
  tareas: TareaWorker[];
  ultimaCopia: { archivo: string; creadaEn: string; restauracion: string } | null;
  ultimaCopiaOk: string | null;
  avisosFallidos24h: number;
  avisosAtascados: number;
  api: Pick<ResumenMetricas, 'peticiones'>;
  /** null si Redis no está o no responde. */
  cola?: ColaWorker | null;
}

/**
 * Reglas de las alertas del sistema (D-83), puras para poder probarlas. Críticas: lo que deja
 * sin servicio o sin copia; avisos: lo que hay que mirar hoy.
 */
export function alertasSistema(d: DatosSistema, ahora = Date.now()): AlertaSistema[] {
  const alertas: AlertaSistema[] = [];
  if (d.baseDeDatos === 'error') alertas.push({ codigo: 'base_error', nivel: 'critica' });
  if (d.redis === 'error') alertas.push({ codigo: 'redis_error', nivel: 'critica' });
  if (d.redis !== 'sin_configurar') {
    const latido = d.ultimoLatido ? Date.parse(d.ultimoLatido) : NaN;
    if (!Number.isFinite(latido) || ahora - latido > MINUTOS_SIN_LATIDO * MINUTO)
      alertas.push({
        codigo: 'worker_sin_latido',
        nivel: 'critica',
        ...(Number.isFinite(latido) ? { valor: Math.floor((ahora - latido) / MINUTO) } : {}),
      });
  }
  const copiaOk = d.ultimaCopiaOk ? Date.parse(d.ultimaCopiaOk) : NaN;
  if (!Number.isFinite(copiaOk) || ahora - copiaOk > HORAS_COPIA * HORA)
    alertas.push({ codigo: 'copia_vencida', nivel: 'critica' });
  if (d.ultimaCopia?.restauracion === 'fallida') alertas.push({ codigo: 'copia_fallida', nivel: 'critica' });
  if (d.avisosFallidos24h > 0) alertas.push({ codigo: 'avisos_fallidos', nivel: 'aviso', valor: d.avisosFallidos24h });
  if (d.avisosAtascados > 0) alertas.push({ codigo: 'avisos_atascados', nivel: 'aviso', valor: d.avisosAtascados });
  const fallidas = d.tareas.filter((x) => x.resultado === 'fallida').length;
  if (fallidas) alertas.push({ codigo: 'tareas_fallidas', nivel: 'aviso', valor: fallidas });
  if (d.cola && d.cola.espera > ESPERA_COLA_ATASCADA)
    alertas.push({ codigo: 'cola_atascada', nivel: 'aviso', valor: d.cola.espera });
  if (d.api.peticiones['5xx'] > 0)
    alertas.push({ codigo: 'errores_5xx', nivel: 'aviso', valor: d.api.peticiones['5xx'] });
  return alertas;
}

/**
 * Estado técnico del sistema para el panel (F1-41): versión, métricas de la API de la última
 * hora, latido y tareas del worker, última copia de seguridad y avisos sin entregar. Sin datos
 * personales: solo rutas declaradas, cifras y fechas.
 */
@Injectable()
export class SistemaServicio implements OnModuleDestroy {
  private cola?: Queue;

  constructor(
    @Inject(ENTORNO) private readonly entorno: Entorno,
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly notificaciones: NotificacionesServicio,
    @Optional() @Inject(REDIS) private readonly redis?: Redis,
  ) {}

  async onModuleDestroy() {
    // La conexión es compartida: cerrar la cola no la cierra.
    await this.cola?.close().catch(() => {});
  }

  async estado(ahora = Date.now()) {
    const api = metricasApi.resumen(ahora);
    const [base, worker, cola] = await Promise.all([this.consultarBase(ahora), this.leerWorker(), this.leerCola()]);
    const datos: DatosSistema = {
      baseDeDatos: base ? 'ok' : 'error',
      redis: worker.redis,
      ultimoLatido: worker.latido,
      tareas: worker.tareas,
      ultimaCopia: base?.ultimaCopia ?? null,
      ultimaCopiaOk: base?.ultimaCopiaOk ?? null,
      avisosFallidos24h: base?.avisosFallidos24h ?? 0,
      avisosAtascados: base?.avisosAtascados ?? 0,
      api,
      cola,
    };
    return {
      version: this.entorno.version,
      entorno: this.entorno.E24_ENTORNO,
      hora: new Date(ahora).toISOString(),
      ...datos,
      alertas: alertasSistema(datos, ahora),
    };
  }

  /**
   * Lo que corre el worker cada minuto (D-84): las alertas del sistema que debe conocer la
   * coordinación, como aviso (push) a cada persona de coordinación activa, en su idioma y una
   * vez al día por alerta (la clave lleva el día de La Habana). El SOS y el retraso de check-in
   * avisan por su lado.
   */
  async avisarCoordinacion(ahora = Date.now()): Promise<{ alertas: number; personas: number }> {
    const { alertas } = await this.estado(ahora);
    const avisar = alertas.filter((a) => ALERTAS_PARA_COORDINACION.includes(a.codigo));
    if (!avisar.length) return { alertas: 0, personas: 0 };
    const { rows } = await this.pool.query<{ id: string; idioma: string | null }>(
      `SELECT id, idioma FROM usuario WHERE 'coordinador' = ANY (roles) AND estado = 'activo' ORDER BY creado_en LIMIT 50`,
    );
    const dia = hoyEnLaHabana(new Date(ahora));
    for (const u of rows)
      for (const a of avisar)
        await this.notificaciones.encolar(
          this.pool,
          {
            clave: `sistema:${a.codigo}:${dia}`,
            evento: 'aviso',
            usuarioId: u.id,
            plantilla: 'alertaSistema',
            datos: { alerta: textoAlerta(u.idioma ?? 'es-CU', a) },
          },
          ahora,
        );
    return { alertas: avisar.length, personas: rows.length };
  }

  private async leerCola(): Promise<ColaWorker | null> {
    if (!this.redis) return null;
    try {
      this.cola ??= new Queue(COLA_TAREAS, { connection: this.redis });
      const c = await Promise.race([
        this.cola.getJobCounts('wait', 'prioritized', 'active', 'failed', 'delayed'),
        new Promise<never>((_, rechazar) => setTimeout(() => rechazar(new Error('timeout')), 2000)),
      ]);
      return {
        espera: (c.wait ?? 0) + (c.prioritized ?? 0),
        activos: c.active ?? 0,
        fallidos: c.failed ?? 0,
        retrasados: c.delayed ?? 0,
      };
    } catch {
      return null;
    }
  }

  private async consultarBase(ahora: number) {
    try {
      const { rows } = await this.pool.query<{
        archivo: string | null;
        creada_en: Date | null;
        restauracion: string | null;
        ultima_ok: Date | null;
        fallidos: number;
        atascados: number;
      }>(
        `SELECT u.archivo, u.creada_en, u.restauracion,
                (SELECT max(creada_en) FROM copia_seguridad WHERE restauracion = 'ok') AS ultima_ok,
                (SELECT count(*) FROM notificacion WHERE estado = 'fallida' AND creado_en > $1::timestamptz - interval '24 hours')::int AS fallidos,
                (SELECT count(*) FROM notificacion WHERE estado = 'pendiente' AND proximo_intento < $1::timestamptz - make_interval(mins => $2))::int AS atascados
           FROM (SELECT 1) uno
           LEFT JOIN LATERAL (SELECT archivo, creada_en, restauracion FROM copia_seguridad ORDER BY creada_en DESC LIMIT 1) u ON true`,
        [new Date(ahora), MINUTOS_AVISO_ATASCADO],
      );
      const f = rows[0]!;
      return {
        ultimaCopia:
          f.archivo && f.creada_en && f.restauracion
            ? { archivo: f.archivo, creadaEn: f.creada_en.toISOString(), restauracion: f.restauracion }
            : null,
        ultimaCopiaOk: f.ultima_ok?.toISOString() ?? null,
        avisosFallidos24h: f.fallidos,
        avisosAtascados: f.atascados,
      };
    } catch {
      return null;
    }
  }

  private async leerWorker(): Promise<{ redis: DatosSistema['redis']; latido: string | null; tareas: TareaWorker[] }> {
    if (!this.redis) return { redis: 'sin_configurar', latido: null, tareas: [] };
    const redis = this.redis;
    try {
      const [latido, tareas] = await Promise.race([
        Promise.all([redis.get('e24:worker:ultimo_latido'), redis.hgetall(CLAVE_TAREAS)]),
        new Promise<never>((_, rechazar) => setTimeout(() => rechazar(new Error('timeout')), 2000)),
      ]);
      return { redis: 'ok', latido: latido ?? null, tareas: leerTareas(tareas) };
    } catch {
      return { redis: 'error', latido: null, tareas: [] };
    }
  }
}

/** Texto de una alerta en el idioma de quien la recibe, el mismo que muestra el panel. */
export function textoAlerta(idioma: string, a: AlertaSistema): string {
  return t(idioma === 'en' ? 'en' : 'es-CU', `panel.sis.alerta.${a.codigo}` as ClaveTexto, { n: a.valor ?? 0 });
}
