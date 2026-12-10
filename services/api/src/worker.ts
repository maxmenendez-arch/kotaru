import { realpathSync } from 'node:fs';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { leerEntorno } from './config/entorno';

/**
 * Worker de tareas asíncronas (BullMQ): ofertas con tiempo límite, recordatorios, reintentos
 * de SMS, conciliación. De momento solo late cada minuto para comprobar la cola de punta a punta.
 */
const COLA_LATIDO = 'e24-latido';

async function arrancar(): Promise<void> {
  const entorno = leerEntorno();
  if (!entorno.REDIS_URL) throw new Error('El worker necesita REDIS_URL');
  const conexion = new Redis(entorno.REDIS_URL, { maxRetriesPerRequest: null });

  const cola = new Queue(COLA_LATIDO, { connection: conexion });
  await cola.upsertJobScheduler('latido-minuto', { every: 60_000 }, { name: 'latido', data: {} });
  new Worker(
    COLA_LATIDO,
    async () => {
      await conexion.set('e24:worker:ultimo_latido', new Date().toISOString(), 'EX', 300);
    },
    { connection: conexion, concurrency: 1 },
  );
  console.log(`worker ${entorno.version} en marcha`);
  vigilarVersion();
}

/**
 * En el VPS el código vive en /opt/e24/actual (un enlace a la versión instalada). Si el
 * contenedor de la API instala una versión nueva, el worker sale y Docker lo reinicia con ella.
 */
function vigilarVersion(): void {
  const enlace = process.env.E24_ENLACE_ACTUAL ?? '/opt/e24/actual';
  let inicial: string;
  try {
    inicial = realpathSync(enlace);
  } catch {
    return; // en desarrollo no hay enlace
  }
  setInterval(() => {
    try {
      if (realpathSync(enlace) !== inicial) {
        console.log('versión nueva instalada: reinicio el worker');
        process.exit(0);
      }
    } catch {
      /* el enlace se está cambiando: se vuelve a mirar en la siguiente vuelta */
    }
  }, 30_000).unref();
}

arrancar().catch((error: unknown) => {
  console.error('No pude arrancar el worker:', error instanceof Error ? error.message : error);
  process.exit(1);
});
