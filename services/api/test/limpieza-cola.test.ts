import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GUARDAR_TERMINADAS, LIMPIEZA_TAREAS, purgarTerminadas } from '../src/comun/limpieza-cola';

/** Redis de verdad si la máquina lo tiene (como en el VPS: maxmemory y sin desalojo). */
const hayRedis = spawnSync('redis-server', ['--version']).status === 0;
const PUERTO = 63_791;

describe.skipIf(!hayRedis)('limpieza de la cola del worker (D-120, con Redis)', () => {
  let servidor: ChildProcess;
  let redis: Redis;

  beforeAll(async () => {
    servidor = spawn('redis-server', ['--port', String(PUERTO), '--save', '', '--appendonly', 'no'], {
      stdio: 'ignore',
    });
    redis = new Redis({ port: PUERTO, maxRetriesPerRequest: null, lazyConnect: true });
    for (let i = 0; i < 50; i++) {
      try {
        await redis.connect();
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  });

  afterAll(async () => {
    await redis.quit();
    servidor.kill();
  });

  it('con Redis lleno, BullMQ no puede escribir pero la purga sí libera, de lo más viejo a lo más nuevo', async () => {
    const cola = new Queue('prueba', { connection: redis });
    // 350 terminadas sin borrar, como hasta ahora en el VPS.
    await cola.addBulk(Array.from({ length: 350 }, (_, i) => ({ name: 'latido', data: { i } })));
    const trabajador = new Worker('prueba', async () => undefined, { connection: redis, concurrency: 50 });
    while ((await cola.getCompletedCount()) < 350) await new Promise((r) => setTimeout(r, 50));
    await trabajador.close();

    // Redis lleno y sin desalojo: los scripts de BullMQ fallan como en el registro del worker.
    const usada = Number(/used_memory:(\d+)/.exec(await redis.info('memory'))![1]);
    await redis.config('SET', 'maxmemory-policy', 'noeviction');
    await redis.config('SET', 'maxmemory', String(usada - 100_000));
    await expect(cola.add('latido', {})).rejects.toThrow(/OOM/);

    const borradas = await purgarTerminadas(redis, 'prueba');
    expect(borradas).toEqual({ completed: 350 - GUARDAR_TERMINADAS.completed, failed: 0 });
    expect(await cola.getCompletedCount()).toBe(GUARDAR_TERMINADAS.completed);
    // Quedan las más nuevas y sus claves; las borradas no dejan restos.
    const quedan = await cola.getCompleted(0, -1);
    expect(Math.min(...quedan.map((j) => j.data.i as number))).toBeGreaterThanOrEqual(250);
    expect((await redis.keys('bull:prueba:[0-9]*')).length).toBe(GUARDAR_TERMINADAS.completed);
    // Con memoria libre, BullMQ vuelve a escribir.
    await redis.config('SET', 'maxmemory', '0');
    await expect(cola.add('latido', {})).resolves.toBeTruthy();
    // Una segunda vuelta no borra nada.
    expect(await purgarTerminadas(redis, 'prueba')).toEqual({ completed: 0, failed: 0 });
    await cola.obliterate({ force: true });
    await cola.close();
  }, 30_000);

  it('las tareas nuevas se borran solas al terminar y quedan las últimas', async () => {
    const cola = new Queue('prueba2', { connection: redis });
    await cola.addBulk(Array.from({ length: 150 }, () => ({ name: 'x', data: {}, opts: LIMPIEZA_TAREAS })));
    const trabajador = new Worker('prueba2', async () => undefined, {
      connection: redis,
      concurrency: 50,
      ...LIMPIEZA_TAREAS,
    });
    const pendientes = async () => {
      const c = await cola.getJobCounts('wait', 'active');
      return (c.wait ?? 0) + (c.active ?? 0);
    };
    while ((await pendientes()) > 0) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 200));
    await trabajador.close();
    expect(await cola.getCompletedCount()).toBeLessThanOrEqual(GUARDAR_TERMINADAS.completed);
    await cola.obliterate({ force: true });
    await cola.close();
  }, 30_000);
});
