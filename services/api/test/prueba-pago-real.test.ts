import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { ConfiguracionServicio } from '../src/configuracion/configuracion.servicio';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import { ProveedorPagoTropiPay, camposDeImporte } from '../src/pagos/tropipay';

/** Respuestas sintéticas con la forma de la documentación de TropiPay: ninguna prueba sale a la red. */
const g = JSON.parse(readFileSync(join(__dirname, 'grabaciones', 'tropipay.json'), 'utf8'));
const cred = g.credenciales as { clientId: string; clientSecret: string };

describe('prueba de cobro real (D-113): entorno', () => {
  const minimo = {
    DATABASE_URL: 'postgres://x@localhost/x',
    E24_CLAVE_DATOS: 'a'.repeat(64),
    E24_SECRETO_JWT: 'b'.repeat(48),
    REDIS_URL: 'redis://localhost',
    E24_TROPIPAY_ENTORNO: 'produccion',
    E24_TROPIPAY_CLIENT_ID: cred.clientId,
    E24_TROPIPAY_CLIENT_SECRET: cred.clientSecret,
  };

  it('en la vista previa admite TropiPay real solo para la prueba, con los pagos del sitio simulados', () => {
    const e = leerEntorno({ ...minimo, E24_ENTORNO: 'piloto', E24_TROPIPAY_PRUEBA_REAL: 'si' });
    expect(e).toMatchObject({ E24_PAGOS_PROVEEDOR: 'simulado', E24_TROPIPAY_ENTORNO: 'produccion' });
    expect(() =>
      leerEntorno({
        ...minimo,
        E24_ENTORNO: 'piloto',
        E24_TROPIPAY_PRUEBA_REAL: 'si',
        E24_PAGOS_PROVEEDOR: 'tropipay',
      }),
    ).toThrow(/siguen simulados/);
    expect(() => leerEntorno({ ...minimo, E24_ENTORNO: 'piloto' })).toThrow(/dinero real/);
    expect(() =>
      leerEntorno({
        ...minimo,
        E24_ENTORNO: 'produccion',
        E24_PAGOS_PROVEEDOR: 'tropipay',
        E24_TROPIPAY_PRUEBA_REAL: 'si',
      }),
    ).toThrow(/solo para la vista previa/);
    expect(() =>
      leerEntorno({
        ...minimo,
        E24_ENTORNO: 'piloto',
        E24_TROPIPAY_PRUEBA_REAL: 'si',
        E24_TROPIPAY_CLIENT_SECRET: '',
      }),
    ).toThrow(/E24_TROPIPAY_CLIENT_SECRET para la prueba/);
    expect(leerEntorno({ ...minimo, E24_TROPIPAY_ENTORNO: '', E24_TROPIPAY_PRUEBA_REAL: '' })).toMatchObject({
      E24_TROPIPAY_PRUEBA_REAL: 'no',
    });
  });

  it('del aviso y de los movimientos solo guarda importes, monedas y estados', () => {
    expect(
      camposDeImporte({
        amount: 100,
        originalCurrencyAmount: '100',
        destinationAmount: 96,
        fee: 4,
        currency: 'USD',
        state: 'completed',
        bankOrderCode: 'ORD-1',
        signaturev2: 'f'.repeat(64),
        userEmail: 'alguien@correo.cu',
        cardPan: '411111******1111',
        holderName: 'Nombre Apellido',
        reference: 'prueba-x',
      }),
    ).toEqual({
      amount: 100,
      originalCurrencyAmount: '100',
      destinationAmount: 96,
      fee: 4,
      currency: 'USD',
      state: 'completed',
      bankOrderCode: 'ORD-1',
    });
  });
});

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('prueba de cobro real (D-113, con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};
  const llamadas: { metodo: string; ruta: string; cuerpo: Record<string, unknown> | null }[] = [];
  /** Lo que TropiPay devuelve al consultar movimientos (lo cambia cada prueba). */
  let movimientos: unknown = { items: [] };

  const falso = (async (u: string | URL, init?: RequestInit) => {
    const ruta = new URL(String(u)).pathname;
    const metodo = init?.method ?? 'GET';
    llamadas.push({ metodo, ruta, cuerpo: init?.body ? JSON.parse(String(init.body)) : null });
    const json =
      ruta === '/api/v3/access/token'
        ? g.token
        : ruta === '/api/v3/paymentcards'
          ? { ...g.paymentcard, shortUrl: 'https://www.tropipay.com/money-request/prueba' }
          : ruta === '/api/v3/movements/'
            ? movimientos
            : null;
    return new Response(JSON.stringify(json ?? {}), { status: json ? 200 : 404 });
  }) as typeof fetch;

  const pedir = (method: 'GET' | 'POST', ruta: string, quien?: string, payload?: object) =>
    app.inject({
      method,
      url: `/api/v1${ruta}`,
      payload,
      headers: quien ? { authorization: `Bearer ${t[quien]}` } : {},
    });

  const aviso = (referencia: string, firma = g.notificacionOk.data.signaturev2 as string) => ({
    ...g.notificacionOk,
    data: { ...g.notificacionOk.data, reference: referencia, signaturev2: firma, userEmail: 'alguien@correo.cu' },
  });

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 's'.repeat(48) });
    const proveedorPruebaReal = new ProveedorPagoTropiPay({ entorno: 'produccion', ...cred, fetch: falso });
    app = await crearAplicacion(entorno, pool, undefined, { proveedorPruebaReal });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await app.get(ConfiguracionServicio).sembrar();
    for (const [nombre, roles] of [
      ['admin', ['administrador']],
      ['coord', ['coordinador']],
    ] as const) {
      const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, email) VALUES ($1, $2) RETURNING id', [
        roles,
        `${nombre}@e24.test`,
      ]);
      id[nombre] = r.rows[0]!.id;
      t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, [...roles], { mfa: true })).acceso;
    }
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('solo la administración la ve y la usa, de 1 a 5 USD', async () => {
    expect((await pedir('GET', '/panel/prueba-pago-real', 'coord')).statusCode).toBe(403);
    expect((await pedir('POST', '/panel/prueba-pago-real', 'coord', { importeUsd: 1 })).statusCode).toBe(403);
    expect((await pedir('GET', '/panel/prueba-pago-real')).statusCode).toBe(401);
    expect((await pedir('GET', '/panel/prueba-pago-real', 'admin')).json()).toMatchObject({
      disponible: true,
      minimoUsd: 1,
      maximoUsd: 5,
      pruebas: [],
    });
    for (const importeUsd of [0.5, 5.01, 10, 1.005])
      expect((await pedir('POST', '/panel/prueba-pago-real', 'admin', { importeUsd })).statusCode).toBe(400);
  });

  it('crea el enlace de TropiPay, recibe el aviso firmado y confirma con su API', async () => {
    const r = await pedir('POST', '/panel/prueba-pago-real', 'admin', { importeUsd: 1 });
    expect(r.statusCode, r.body).toBe(201);
    const { id: pruebaId, referencia, url: enlace } = r.json();
    expect(referencia).toMatch(/^prueba-[0-9a-f-]{36}$/);
    expect(enlace).toBe('https://www.tropipay.com/money-request/prueba');
    const tarjeta = llamadas.find((l) => l.ruta === '/api/v3/paymentcards')!;
    expect(tarjeta.cuerpo).toMatchObject({
      reference: referencia,
      amount: 100,
      currency: 'USD',
      urlNotification: 'https://enfermera24.com/api/v1/pagos/prueba-real/notificacion',
      urlSuccess: 'https://panel.enfermera24.com/',
    });
    const audit = await pool.query(`SELECT accion, actor FROM auditoria WHERE entidad = 'prueba_pago_real'`);
    expect(audit.rows).toEqual([{ accion: 'crear_prueba_pago_real', actor: id.admin }]);

    // Firma mala, referencia ajena o desconocida: no se toca nada.
    const n = (cuerpo: object) => pedir('POST', '/pagos/prueba-real/notificacion', undefined, cuerpo);
    expect((await n(aviso(referencia, 'a'.repeat(64)))).statusCode).toBe(401);
    expect((await n(aviso('3f1c2b9a-7d4e-4c1a-9b2f-6e5d4c3b2a10'))).statusCode).toBe(404);
    // El aviso dice OK pero TropiPay aún no tiene el movimiento: 503 para que reintente.
    expect((await n(aviso(referencia))).statusCode).toBe(503);

    movimientos = {
      items: [
        {
          id: 1,
          amount: 100,
          fee: 4,
          destinationAmount: 96,
          currency: 'USD',
          state: 'completed',
          reference: referencia,
        },
        { id: 2, amount: 9900, currency: 'USD', state: 'completed', reference: 'otro-cobro', userEmail: 'x@y.cu' },
      ],
    };
    const ok = await n(aviso(referencia));
    expect(ok.statusCode, ok.body).toBe(200);
    const fila = (await pedir('GET', '/panel/prueba-pago-real', 'admin')).json().pruebas[0];
    expect(fila).toMatchObject({
      id: pruebaId,
      estado: 'pagado',
      importeCentavos: 100,
      importeConfirmadoCentavos: 100,
    });
    expect(fila.pagadoEn).toBeTruthy();
    expect(fila.detalle.movimientos).toEqual([
      { amount: 100, fee: 4, destinationAmount: 96, currency: 'USD', state: 'completed' },
    ]);
    expect(fila.detalle.notificacion).toMatchObject({ destinationAmount: 2365, originalCurrencyAmount: '2450' });
    expect(JSON.stringify(fila.detalle)).not.toMatch(/correo|signaturev2|x@y/);

    // «Comprobar» pregunta a TropiPay de nuevo y no cambia lo confirmado.
    const c = await pedir('POST', `/panel/prueba-pago-real/${pruebaId}/comprobar`, 'admin');
    expect(c.json()).toMatchObject({ estado: 'pagado', importeConfirmadoCentavos: 100 });
    expect((await pedir('POST', '/panel/prueba-pago-real/no-es-un-id/comprobar', 'admin')).statusCode).toBe(400);
  });

  it('como mucho tres pruebas al día', async () => {
    expect((await pedir('POST', '/panel/prueba-pago-real', 'admin', { importeUsd: 2 })).statusCode).toBe(201);
    expect((await pedir('POST', '/panel/prueba-pago-real', 'admin', { importeUsd: 5 })).statusCode).toBe(201);
    const cuarta = await pedir('POST', '/panel/prueba-pago-real', 'admin', { importeUsd: 1 });
    expect(cuarta.statusCode).toBe(409);
    expect(cuarta.json()).toMatchObject({ error: 'limite_pruebas', maximoPorDia: 3 });
  });
});

describe.skipIf(!url)('prueba de cobro real apagada (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  let token: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 's'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const r = await pool.query<{ id: string }>(
      `INSERT INTO usuario (roles, email) VALUES ('{administrador}', 'admin@e24.test') RETURNING id`,
    );
    token = (await app.get(SesionesServicio).abrir(r.rows[0]!.id, ['administrador'], { mfa: true })).acceso;
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('sin E24_TROPIPAY_PRUEBA_REAL=si no hay prueba ni aviso que atender', async () => {
    const h = { authorization: `Bearer ${token}` };
    const resumen = await app.inject({ method: 'GET', url: '/api/v1/panel/prueba-pago-real', headers: h });
    expect(resumen.json()).toMatchObject({ disponible: false, entorno: null });
    const crear = await app.inject({
      method: 'POST',
      url: '/api/v1/panel/prueba-pago-real',
      headers: h,
      payload: { importeUsd: 1 },
    });
    expect(crear.json()).toEqual({ error: 'prueba_real_no_disponible' });
    const aviso = await app.inject({
      method: 'POST',
      url: '/api/v1/pagos/prueba-real/notificacion',
      payload: { ...g.notificacionOk, data: { ...g.notificacionOk.data, reference: 'prueba-x' } },
    });
    expect(aviso.statusCode).toBe(403);
  });
});
