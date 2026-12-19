import type { Redis } from 'ioredis';

/**
 * Tareas terminadas que se guardan en Redis (D-120): las justas para ver en el panel la última vuelta y
 * el último error. Antes no se borraba ninguna y, con una tarea cada 10 s y dos cada minuto, Redis
 * llegó a su máximo (96 MB, sin desalojo) en una semana y el worker dejó de arrancar.
 */
export const GUARDAR_TERMINADAS = { completed: 100, failed: 500 } as const;

/** Opciones de BullMQ para que cada tarea nueva se borre sola al terminar (las más viejas primero). */
export const LIMPIEZA_TAREAS = {
  removeOnComplete: { count: GUARDAR_TERMINADAS.completed },
  removeOnFail: { count: GUARDAR_TERMINADAS.failed },
} as const;

const LOTE = 1000;

/**
 * Borra las tareas terminadas que sobran, de la más vieja a la más nueva, con órdenes sueltas (ZRANGE,
 * DEL, ZREM). Redis las acepta aunque esté lleno: con `maxmemory` y `noeviction` rechaza los scripts
 * de BullMQ (que pueden escribir), pero no lo que libera memoria. Se llama al arrancar el worker.
 */
export async function purgarTerminadas(
  redis: Pick<Redis, 'zcard' | 'zrange' | 'del' | 'zrem'>,
  cola: string,
  prefijo = 'bull',
): Promise<{ completed: number; failed: number }> {
  const borradas = { completed: 0, failed: 0 };
  for (const estado of ['completed', 'failed'] as const) {
    const clave = `${prefijo}:${cola}:${estado}`;
    let sobran = (await redis.zcard(clave)) - GUARDAR_TERMINADAS[estado];
    while (sobran > 0) {
      const ids = await redis.zrange(clave, 0, Math.min(sobran, LOTE) - 1);
      if (!ids.length) break;
      await redis.del(...ids.flatMap((id) => [`${prefijo}:${cola}:${id}`, `${prefijo}:${cola}:${id}:logs`]));
      await redis.zrem(clave, ...ids);
      borradas[estado] += ids.length;
      sobran -= ids.length;
    }
  }
  return borradas;
}
