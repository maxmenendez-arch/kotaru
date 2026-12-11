import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { migrar } from '../src/db/migrar';
import { MAX_ENVIOS_POR_HORA } from '../src/diagnostico/diagnostico.servicio';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('diagnóstico de conectividad (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  let tokenAdmin: string;
  const informe = {
    red: 'datos_moviles',
    operador: 'Cubacel 4G',
    navegador: 'Mozilla/5.0 (Linux; Android 10)',
    pruebas: [
      { id: 'api', ok: true, modo: 'cors', ms: 840, estado: 200 },
      { id: 'descarga', ok: true, modo: 'cors', ms: 2100, estado: 200, kbps: 250 },
      { id: 'fcm', ok: false, modo: 'opaco', ms: 20000, error: 'tiempo_agotado' },
    ],
  };
  const enviar = (cuerpo: object, ip = '152.206.0.10') =>
    app.inject({ method: 'POST', url: '/api/v1/diagnostico', payload: cuerpo, remoteAddress: ip });

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'a'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const u = await pool.query<{ id: string }>(
      `INSERT INTO usuario (roles, email) VALUES ('{administrador}', 'admin@e24.test') RETURNING id`,
    );
    tokenAdmin = (await app.get(SesionesServicio).abrir(u.rows[0]!.id, ['administrador'], { mfa: true })).acceso;
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('guarda el informe sin sesión y sin la IP en claro', async () => {
    const r = await enviar(informe);
    expect(r.statusCode).toBe(201);
    const fila = (await pool.query('SELECT * FROM diagnostico')).rows[0];
    expect(fila.red).toBe('datos_moviles');
    expect(fila.pruebas).toHaveLength(3);
    expect(JSON.stringify(fila)).not.toContain('152.206.0.10');
  });

  it('rechaza informes mal formados', async () => {
    expect((await enviar({ ...informe, red: 'satelite' })).statusCode).toBe(400);
    expect((await enviar({ ...informe, pruebas: [] })).statusCode).toBe(400);
    expect((await enviar({ ...informe, pruebas: [{ id: 'X;DROP', ok: true, modo: 'cors', ms: 1 }] })).statusCode).toBe(
      400,
    );
  });

  it('limita los envíos por conexión y hora', async () => {
    for (let i = 1; i < MAX_ENVIOS_POR_HORA; i++) expect((await enviar(informe, '10.0.0.7')).statusCode).toBe(201);
    expect((await enviar(informe, '10.0.0.7')).statusCode).toBe(201);
    expect((await enviar(informe, '10.0.0.7')).json()).toEqual({ error: 'demasiados_intentos' });
    expect((await enviar(informe, '10.0.0.8')).statusCode).toBe(201);
  });

  it('el panel ve los resultados y el resumen por servicio; sin sesión, no', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/diagnostico' })).statusCode).toBe(401);
    const r = await app.inject({
      method: 'GET',
      url: '/api/v1/diagnostico',
      headers: { authorization: `Bearer ${tokenAdmin}` },
    });
    expect(r.statusCode).toBe(200);
    const { resumen, informes } = r.json();
    expect(informes.length).toBeGreaterThan(1);
    expect(resumen.find((x: { servicio: string }) => x.servicio === 'fcm')).toMatchObject({
      porcentajeOk: 0,
      red: 'datos_moviles',
    });
    expect(resumen.find((x: { servicio: string }) => x.servicio === 'api')).toMatchObject({
      porcentajeOk: 100,
      medianaMs: 840,
    });
  });
});
