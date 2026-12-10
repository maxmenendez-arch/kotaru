import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';

describe('GET /api/v1/salud', () => {
  let app: NestFastifyApplication;
  let baseCaida = false;

  beforeAll(async () => {
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: 'postgres://nadie@localhost/nada' });
    const pool = {
      query: async () => {
        if (baseCaida) throw new Error('caída');
        return { rows: [{ '?column?': 1 }] };
      },
    } as unknown as Pool;
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('responde ok con versión y sin datos personales', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/salud' });
    expect(r.statusCode).toBe(200);
    const cuerpo = r.json();
    expect(cuerpo).toMatchObject({ estado: 'ok', baseDeDatos: 'ok', redis: 'sin_configurar', entorno: 'desarrollo' });
    expect(Object.keys(cuerpo).sort()).toEqual(['baseDeDatos', 'entorno', 'estado', 'hora', 'redis', 'version']);
  });

  it('se declara degradada si la base no responde', async () => {
    baseCaida = true;
    const r = await app.inject({ method: 'GET', url: '/api/v1/salud' });
    expect(r.json()).toMatchObject({ estado: 'degradado', baseDeDatos: 'error' });
    baseCaida = false;
  });

  it('publica el contrato OpenAPI fuera de producción', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/docs-json' });
    expect(r.statusCode).toBe(200);
    expect(r.json().paths).toHaveProperty('/api/v1/salud');
  });
});

describe('entorno', () => {
  it('exige secretos en el piloto', () => {
    expect(() => leerEntorno({ E24_ENTORNO: 'piloto', DATABASE_URL: 'postgres://x@y/z' })).toThrow(/faltan/);
  });
});
