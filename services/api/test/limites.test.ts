import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { ContadorVentanas, POLITICAS, type Politicas } from '../src/comun/limites';
import { leerEntorno } from '../src/config/entorno';
import { migrar } from '../src/db/migrar';
import { NotificadorSimulado } from '../src/notificaciones/notificador';

describe('contador de ventanas fijas', () => {
  it('deja pasar hasta el máximo, frena después con los segundos que faltan y se reinicia al acabar la ventana', () => {
    const c = new ContadorVentanas();
    const v = { max: 3, segundos: 60 };
    expect([0, 1, 2].map((i) => c.contar('a', v, 1000 + i))).toEqual([null, null, null]);
    expect(c.contar('a', v, 31_000)).toBe(30);
    expect(c.contar('a', v, 60_999)).toBe(1);
    // Otra clave lleva su propia cuenta.
    expect(c.contar('b', v, 31_000)).toBeNull();
    // Acabada la ventana, se empieza de cero.
    expect(c.contar('a', v, 61_000)).toBeNull();
  });

  it('purga las claves vencidas para no crecer sin fin', () => {
    const c = new ContadorVentanas(10);
    const v = { max: 1, segundos: 1 };
    for (let i = 0; i < 11; i++) c.contar(`k${i}`, v, 0);
    expect(c.tamano).toBe(11);
    c.contar('nueva', v, 5_000);
    expect(c.tamano).toBe(1);
  });

  it('las políticas cubren registro, códigos, ofertas y pagos, con más margen por IP que por usuario (CGNAT de ETECSA)', () => {
    for (const g of ['codigo', 'acceso', 'registro', 'ofertas', 'pagos', 'notificacion_pago', 'exportacion'] as const) {
      const p = POLITICAS[g];
      expect(p.porIp.max).toBeGreaterThan(0);
      if (p.porUsuario) expect(p.porIp.max).toBeGreaterThan(p.porUsuario.max);
    }
  });
});

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('límites de frecuencia en la API (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const notificador = new NotificadorSimulado(true);
  const limites: Politicas = {
    ...POLITICAS,
    codigo: { porIp: { max: 3, segundos: 900 } },
    pagos: { porIp: { max: 100, segundos: 600 }, porUsuario: { max: 2, segundos: 600 } },
  };

  const post = (ruta: string, payload: object, extra: { ip?: string; token?: string } = {}) =>
    app.inject({
      method: 'POST',
      url: `/api/v1${ruta}`,
      payload,
      remoteAddress: extra.ip ?? '10.1.1.1',
      headers: extra.token ? { authorization: `Bearer ${extra.token}` } : {},
    });

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'a'.repeat(48) });
    app = await crearAplicacion(entorno, pool, undefined, { notificador, limites });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('pedir códigos: 429 con Retry-After pasado el límite por IP, sin datos personales en la respuesta; otra IP sigue', async () => {
    const destinos = ['+5351000001', '+5351000002', '+5351000003', '+5351000004'];
    const r = [];
    for (const destino of destinos) r.push(await post('/auth/codigo', { destino }, { ip: '10.9.9.9' }));
    expect(r.slice(0, 3).map((x) => x.statusCode)).toEqual([202, 202, 202]);
    expect(r[3]!.statusCode).toBe(429);
    const espera = Number(r[3]!.headers['retry-after']);
    expect(espera).toBeGreaterThan(0);
    expect(espera).toBeLessThanOrEqual(900);
    expect(r[3]!.json()).toEqual({ error: 'demasiadas_peticiones', reintentarEnSegundos: espera });
    expect(r[3]!.body).not.toContain('5351000004');
    // El frenado no llegó a crear el código ni a mandar el SMS.
    expect(notificador.ultimoPara('+5351000004')).toBeUndefined();
    expect((await post('/auth/codigo', { destino: '+5351000004' }, { ip: '10.8.8.8' })).statusCode).toBe(202);
  });

  it('pagos: el límite por usuario frena a la misma cuenta aunque cambie de IP', async () => {
    const destino = '+5351000099';
    await post('/auth/codigo', { destino }, { ip: '10.7.7.1' });
    const sesion = await post(
      '/auth/verificar',
      { destino, codigo: notificador.ultimoPara(destino)!.datos.codigo! },
      { ip: '10.7.7.1' },
    );
    const token = sesion.json().acceso as string;
    const id = '00000000-0000-4000-8000-000000000000';
    const r = [];
    for (const ip of ['10.7.7.2', '10.7.7.3', '10.7.7.4'])
      r.push(await post(`/solicitudes/${id}/pago`, {}, { ip, token }));
    expect(r[0]!.statusCode).not.toBe(429);
    expect(r[1]!.statusCode).not.toBe(429);
    expect(r[2]!.statusCode).toBe(429);
    // Sin sesión no se cuenta: el acceso responde antes que el límite.
    expect((await post(`/solicitudes/${id}/pago`, {}, { ip: '10.7.7.5' })).statusCode).toBe(401);
  });
});
