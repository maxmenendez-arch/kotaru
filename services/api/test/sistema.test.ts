import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { Metricas, clase, percentil } from '../src/comun/metricas';
import { leerEntorno } from '../src/config/entorno';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import { alertasSistema, leerTareas, type DatosSistema } from '../src/panel/sistema.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;
const MIN = 60_000;
const HORA = 60 * MIN;

describe('métricas de la API en memoria (F1-41, D-83)', () => {
  it('clases y percentiles', () => {
    expect([200, 204, 301, 404, 429, 500, 503].map(clase)).toEqual(['2xx', '2xx', '3xx', '4xx', '4xx', '5xx', '5xx']);
    expect(percentil([], 50)).toBeNull();
    expect(percentil([7], 95)).toBe(7);
    const cien = Array.from({ length: 100 }, (_, i) => 100 - i);
    expect(percentil(cien, 50)).toBe(50);
    expect(percentil(cien, 95)).toBe(95);
    expect(percentil(cien, 100)).toBe(100);
  });

  it('cuenta la última hora por clase y por ruta, y olvida lo de antes', () => {
    const t0 = Date.parse('2027-01-01T10:00:30Z');
    const m = new Metricas(t0 - HORA);
    m.registrar('GET', '/panel/monitor', 200, 10, t0 - 2 * HORA); // fuera de la ventana
    for (let i = 1; i <= 20; i++) m.registrar('GET', '/panel/monitor', 200, i * 10, t0 - i * MIN);
    m.registrar('POST', '/auth/codigo', 429, 3, t0 - 5 * MIN);
    m.registrar('GET', '/pacientes/:id', 500, 40, t0 - 59 * MIN);
    m.registrar('GET', '/pacientes/:id', 503, 80, t0 - 30 * MIN);
    const r = m.resumen(t0);
    expect(r.ventanaMinutos).toBe(60);
    expect(r.peticiones).toEqual({ total: 23, '2xx': 20, '3xx': 0, '4xx': 1, '5xx': 2 });
    expect(r.rutas[0]).toEqual({ ruta: 'GET /panel/monitor', peticiones: 20, errores5xx: 0, p50: 100, p95: 190 });
    expect(r.rutas.find((x) => x.ruta === 'GET /pacientes/:id')).toMatchObject({ peticiones: 2, errores5xx: 2 });
    // los errores recientes, del más nuevo al más viejo, sin nada más que ruta, estado y hora
    expect(r.errores.map((e) => [e.ruta, e.estado])).toEqual([
      ['GET /pacientes/:id', 503],
      ['GET /pacientes/:id', 500],
    ]);
    expect(Object.keys(r.errores[0]!).sort()).toEqual(['en', 'estado', 'ruta']);
    // una hora más tarde ya no queda nada
    const despues = m.resumen(t0 + HORA);
    expect(despues.peticiones.total).toBe(0);
    expect(despues.rutas).toEqual([]);
    expect(despues.errores).toEqual([]);
  });

  it('acota la memoria: muestras por minuto, errores recientes y rutas del resumen', () => {
    const t0 = Date.parse('2027-01-01T10:00:00Z');
    const m = new Metricas(t0);
    for (let i = 0; i < 1000; i++) m.registrar('GET', '/catalogo', 200, i, t0);
    for (let i = 0; i < 50; i++) m.registrar('GET', `/ruta${i}`, 500, 1, t0);
    const r = m.resumen(t0);
    expect(r.peticiones.total).toBe(1050);
    expect(r.rutas).toHaveLength(15);
    expect(r.rutas[0]).toMatchObject({ ruta: 'GET /catalogo', peticiones: 1000, p95: 189 }); // 200 muestras guardadas
    expect(r.errores).toHaveLength(20);
    expect(r.errores[0]!.ruta).toBe('GET /ruta49');
  });
});

describe('alertas del sistema (reglas puras)', () => {
  it('lee las tareas del worker e ignora lo dañado', () => {
    expect(
      leerTareas({
        latido: JSON.stringify({ en: '2027-01-01T12:00:00.000Z', resultado: 'ok' }),
        copia: JSON.stringify({ en: '2027-01-01T08:30:00.000Z', resultado: 'fallida' }),
        rota: '{no es json',
        rara: JSON.stringify({ en: 5, resultado: 'quizas' }),
      }),
    ).toEqual([
      { nombre: 'copia', en: '2027-01-01T08:30:00.000Z', resultado: 'fallida' },
      { nombre: 'latido', en: '2027-01-01T12:00:00.000Z', resultado: 'ok' },
    ]);
    expect(leerTareas(null)).toEqual([]);
  });

  const ahora = Date.parse('2027-01-01T12:00:00Z');
  const sano: DatosSistema = {
    baseDeDatos: 'ok',
    redis: 'ok',
    ultimoLatido: new Date(ahora - 30_000).toISOString(),
    tareas: [{ nombre: 'latido', en: new Date(ahora - 30_000).toISOString(), resultado: 'ok' }],
    ultimaCopia: {
      archivo: 'e24-2027-01-01.copia',
      creadaEn: new Date(ahora - 8 * HORA).toISOString(),
      restauracion: 'ok',
    },
    ultimaCopiaOk: new Date(ahora - 8 * HORA).toISOString(),
    avisosFallidos24h: 0,
    avisosAtascados: 0,
    api: { peticiones: { total: 10, '2xx': 10, '3xx': 0, '4xx': 0, '5xx': 0 } },
  };

  it('nada que avisar con todo sano', () => {
    expect(alertasSistema(sano, ahora)).toEqual([]);
    // sin Redis configurado (desarrollo) no se mira el latido
    expect(alertasSistema({ ...sano, redis: 'sin_configurar', ultimoLatido: null }, ahora)).toEqual([]);
  });

  it('cada problema da su alerta con su nivel', () => {
    expect(alertasSistema({ ...sano, ultimoLatido: new Date(ahora - 4 * MIN).toISOString() }, ahora)).toEqual([
      { codigo: 'worker_sin_latido', nivel: 'critica', valor: 4 },
    ]);
    expect(alertasSistema({ ...sano, ultimoLatido: null }, ahora)).toEqual([
      { codigo: 'worker_sin_latido', nivel: 'critica' },
    ]);
    expect(alertasSistema({ ...sano, redis: 'error', ultimoLatido: null }, ahora).map((a) => a.codigo)).toEqual([
      'redis_error',
      'worker_sin_latido',
    ]);
    expect(alertasSistema({ ...sano, ultimaCopiaOk: new Date(ahora - 27 * HORA).toISOString() }, ahora)).toEqual([
      { codigo: 'copia_vencida', nivel: 'critica' },
    ]);
    expect(
      alertasSistema(
        { ...sano, ultimaCopia: { ...sano.ultimaCopia!, restauracion: 'fallida' }, ultimaCopiaOk: null },
        ahora,
      ).map((a) => a.codigo),
    ).toEqual(['copia_vencida', 'copia_fallida']);
    expect(
      alertasSistema(
        {
          ...sano,
          baseDeDatos: 'error',
          avisosFallidos24h: 2,
          avisosAtascados: 5,
          tareas: [
            { nombre: 'conciliacion', en: new Date(ahora - HORA).toISOString(), resultado: 'fallida' },
            { nombre: 'latido', en: new Date(ahora).toISOString(), resultado: 'ok' },
          ],
          api: { peticiones: { ...sano.api.peticiones, '5xx': 3 } },
        },
        ahora,
      ),
    ).toEqual([
      { codigo: 'base_error', nivel: 'critica' },
      { codigo: 'avisos_fallidos', nivel: 'aviso', valor: 2 },
      { codigo: 'avisos_atascados', nivel: 'aviso', valor: 5 },
      { codigo: 'tareas_fallidas', nivel: 'aviso', valor: 1 },
      { codigo: 'errores_5xx', nivel: 'aviso', valor: 3 },
    ]);
  });
});

describe.skipIf(!url)('estado del sistema en el panel (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};

  const pedir = (quien?: string) =>
    app.inject({
      method: 'GET',
      url: '/api/v1/panel/sistema',
      headers: quien ? { authorization: `Bearer ${t[quien]}` } : {},
    });

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 's'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const usuarios: Array<[string, string[], boolean]> = [
      ['cliente', ['cliente'], false],
      ['coord', ['coordinador'], true],
      ['soporte', ['soporte'], true],
      ['finanzas', ['finanzas'], true],
      ['coordSin2fa', ['coordinador'], false],
    ];
    let n = 0;
    for (const [nombre, roles, mfa] of usuarios) {
      const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, telefono) VALUES ($1, $2) RETURNING id', [
        roles,
        `+53512399${String(n++).padStart(2, '0')}`,
      ]);
      id[nombre] = r.rows[0]!.id;
      t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, roles as never, { mfa })).acceso;
    }
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('solo el personal con doble factor (y no finanzas)', async () => {
    expect((await pedir()).statusCode).toBe(401);
    expect((await pedir('cliente')).statusCode).toBe(403);
    expect((await pedir('finanzas')).statusCode).toBe(403);
    const sin2fa = await pedir('coordSin2fa');
    expect(sin2fa.statusCode).toBe(403);
    expect(sin2fa.json().error).toBe('requiere_2fa');
    expect((await pedir('soporte')).statusCode).toBe(200);
  });

  it('versión, métricas, copia y avisos, con sus alertas y sin datos personales', async () => {
    // Sin copias: alerta de copia vencida.
    let r = await pedir('coord');
    expect(r.statusCode).toBe(200);
    let cuerpo = r.json();
    expect(cuerpo).toMatchObject({
      entorno: 'desarrollo',
      baseDeDatos: 'ok',
      redis: 'sin_configurar',
      tareas: [],
      ultimaCopia: null,
    });
    expect(typeof cuerpo.version).toBe('string');
    expect(cuerpo.alertas.map((a: { codigo: string }) => a.codigo)).toEqual(['copia_vencida']);
    // Las peticiones anteriores (401 y 403 incluidas) cuentan en la ruta declarada, sin el prefijo.
    const ruta = cuerpo.api.rutas.find((x: { ruta: string }) => x.ruta === 'GET /panel/sistema');
    expect(ruta.peticiones).toBeGreaterThanOrEqual(5);
    expect(cuerpo.api.peticiones['4xx']).toBeGreaterThanOrEqual(4);

    // Una copia buena de hace 2 h, una fallida de ahora y avisos fallidos y atascados.
    await pool.query(
      `INSERT INTO copia_seguridad (archivo, creada_en, version, bytes, sha256, tablas, filas, restauracion)
       VALUES ('e24-2027-01-01.copia', now() - interval '2 hours', 'v', 10, $1, 1, 1, 'ok'),
              ('e24-2027-01-02.copia', now(), 'v', 10, $1, 1, 1, 'fallida')`,
      ['a'.repeat(64)],
    );
    await pool.query(
      `INSERT INTO notificacion (clave, evento, critico, usuario_id, canal, plantilla, estado, proximo_intento)
       VALUES ('k1', 'aviso', false, $1, 'sms', 'p', 'fallida', now()),
              ('k2', 'aviso', false, $1, 'sms', 'p', 'pendiente', now() - interval '30 minutes'),
              ('k3', 'aviso', false, $1, 'sms', 'p', 'pendiente', now())`,
      [id.cliente],
    );
    r = await pedir('coord');
    cuerpo = r.json();
    expect(cuerpo.ultimaCopia).toMatchObject({ archivo: 'e24-2027-01-02.copia', restauracion: 'fallida' });
    expect(Date.parse(cuerpo.ultimaCopiaOk)).toBeLessThan(Date.now() - HORA);
    expect(cuerpo).toMatchObject({ avisosFallidos24h: 1, avisosAtascados: 1 });
    expect(cuerpo.alertas).toEqual([
      { codigo: 'copia_fallida', nivel: 'critica' },
      { codigo: 'avisos_fallidos', nivel: 'aviso', valor: 1 },
      { codigo: 'avisos_atascados', nivel: 'aviso', valor: 1 },
    ]);
    // Nada personal: ni el teléfono ni el id del usuario de los avisos.
    expect(r.body).not.toContain('+5351239900');
    expect(r.body).not.toContain(id.cliente!);
  });
});
