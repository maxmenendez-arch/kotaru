import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { instanteHabana, localHabana, sumarDias } from '@e24/config';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { ConfiguracionServicio } from '../src/configuracion/configuracion.servicio';
import { ContabilidadServicio } from '../src/contabilidad/contabilidad.servicio';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import { PagosServicio } from '../src/pagos/pagos.servicio';
import { PROVEEDOR_PAGO } from '../src/pagos/proveedor';
import { CABECERA_FIRMA, type ProveedorPagoSimulado } from '../src/pagos/simulado';

const url = process.env.DATABASE_URL_PRUEBAS;

describe('entorno de pagos', () => {
  it('la pasarela simulada no arranca en producción', () => {
    const base = {
      DATABASE_URL: 'postgres://x@localhost/x',
      E24_CLAVE_DATOS: 'a'.repeat(64),
      E24_SECRETO_JWT: 'b'.repeat(48),
      REDIS_URL: 'redis://localhost',
    };
    expect(() => leerEntorno({ ...base, E24_ENTORNO: 'produccion' })).toThrow(/simulada/);
    expect(leerEntorno({ ...base, E24_ENTORNO: 'piloto' }).E24_PAGOS_PROVEEDOR).toBe('simulado');
  });
});

describe.skipIf(!url)('pagos con tarjeta (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  let pasarela: ProveedorPagoSimulado;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};
  let pacienteId: string;

  const pedir = (
    method: 'GET' | 'POST',
    ruta: string,
    quien?: string,
    payload?: object,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method,
      url: `/api/v1${ruta}`,
      payload,
      headers: { ...headers, ...(quien ? { authorization: `Bearer ${t[quien]}` } : {}) },
    });
  const estadoSolicitud = async (sid: string) =>
    (await pool.query('SELECT estado FROM solicitud WHERE id = $1', [sid])).rows[0].estado as string;

  async function usuario(nombre: string, roles: string[]) {
    const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, email) VALUES ($1, $2) RETURNING id', [
      roles,
      `${nombre}@e24.test`,
    ]);
    id[nombre] = r.rows[0]!.id;
    t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, roles as never, { mfa: true })).acceso;
  }

  async function solicitudPorPagar(formaPago: 'tarjeta' | 'efectivo' = 'tarjeta', dias = 3) {
    const r = await pedir('POST', '/solicitudes', 'ana', {
      pacienteId,
      servicio: 'cuidados_basicos_enfermeria',
      modalidad: 'turno_12',
      inicio: new Date(instanteHabana(sumarDias(localHabana(Date.now()).fecha, dias), 20)).toISOString(),
      lugar: {
        tipo: 'domicilio',
        direccion: { calle: 'Línea', numero: '502', municipio: 'Plaza de la Revolución', provincia: 'La Habana' },
      },
      preferenciaSexo: 'indiferente',
      formaPago,
    });
    expect(r.statusCode, r.body).toBe(201);
    const sid = r.json().id;
    await pedir('POST', `/solicitudes/${sid}/confirmar`, 'ana');
    return sid as string;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url, max: 20 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'a'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    pasarela = app.get(PROVEEDOR_PAGO);
    await app.get(ConfiguracionServicio).sembrar();
    await pool.query(
      `UPDATE servicio_catalogo SET base_legal = 'Autorización de prueba', activo = true WHERE codigo = 'cuidados_basicos_enfermeria'`,
    );
    await usuario('ana', ['cliente']);
    await usuario('otro', ['cliente']);
    pacienteId = (
      await pedir('POST', '/pacientes', 'ana', { nombre: 'Caridad', sexo: 'mujer', salud: { movilidad: 'encamado' } })
    ).json().id;
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('pedir el enlace dos veces devuelve el mismo pago (clave de idempotencia)', async () => {
    const sid = await solicitudPorPagar();
    id.s1 = sid;
    const a = (await pedir('POST', `/solicitudes/${sid}/pago`, 'ana')).json();
    const b = (await pedir('POST', `/solicitudes/${sid}/pago`, 'ana')).json();
    expect(a.pagoId).toBe(b.pagoId);
    expect(a.url).toBe(b.url);
    expect(a.url).toMatch(/\/api\/v1\/pagos\/simulado\/sim_/);
    expect(a.importeCentavos).toBeGreaterThan(0);
    expect((await pool.query('SELECT count(*)::int AS n FROM pasarela_simulada')).rows[0].n).toBe(1);
    // pertenencia: POST /solicitudes/:id/pago
    expect((await pedir('POST', `/solicitudes/${sid}/pago`, 'otro')).statusCode).toBe(404);
    // pertenencia: POST /solicitudes/:id/confirmar
    expect((await pedir('POST', `/solicitudes/${sid}/confirmar`, 'otro')).statusCode).toBe(404);
    // pertenencia: POST /solicitudes/:id/cancelar
    expect((await pedir('POST', `/solicitudes/${sid}/cancelar`, 'otro', { motivo: 'No es mía' })).statusCode).toBe(404);
    // pertenencia: GET /pagos/:id
    expect([403, 404]).toContain((await pedir('GET', `/pagos/${a.pagoId}`, 'otro')).statusCode);
    id.p1 = a.pagoId;
    id.ext1 = a.url.split('/').pop();
  });

  it('la redirección del navegador sola no marca nada como pagado', async () => {
    const r = await pedir('GET', `/pagos/${id.p1}?estado=pagado&ok=1&status=APPROVED`, 'ana');
    expect(r.json()).toEqual({
      pagoId: id.p1,
      estado: 'pendiente',
      tipo: 'servicio',
      turnoId: null,
      solicitudId: id.s1,
    });
    expect(await estadoSolicitud(id.s1!)).toBe('pendiente_pago');
  });

  it('una notificación con firma falsa se rechaza', async () => {
    const cuerpo = {
      idEvento: 'evt_falso',
      idExterno: id.ext1,
      referencia: id.p1,
      estado: 'pagado',
      importeCentavos: 1,
    };
    const r = await pedir('POST', '/pagos/notificacion/simulado', undefined, cuerpo, {
      [CABECERA_FIRMA]: 'ab'.repeat(32),
    });
    expect(r.statusCode).toBe(401);
    expect((await pedir('POST', '/pagos/notificacion/simulado', undefined, cuerpo)).statusCode).toBe(401);
    expect((await pool.query('SELECT estado FROM pago WHERE id = $1', [id.p1])).rows[0].estado).toBe('pendiente');
  });

  it('la notificación firmada cobra; repetirla no duplica nada', async () => {
    const r = (await pasarela.simularResultado(id.ext1!, 'pagado'))!;
    const primera = await pedir('POST', '/pagos/notificacion/simulado', undefined, r.cuerpo, r.cabeceras);
    expect(primera.json()).toEqual({ recibida: true, repetida: false, resultado: 'cobrado' });
    const repetida = await pedir('POST', '/pagos/notificacion/simulado', undefined, r.cuerpo, r.cabeceras);
    expect(repetida.json()).toEqual({ recibida: true, repetida: true });
    // Otro evento distinto para el mismo pago tampoco cambia nada.
    const otroEvento = { ...r.cuerpo, idEvento: 'evt_otro' };
    const tercera = await pedir('POST', '/pagos/notificacion/simulado', undefined, otroEvento, {
      [CABECERA_FIRMA]: pasarela.firmarParaPruebas(otroEvento),
    });
    expect(tercera.json()).toMatchObject({ resultado: 'sin_cambios' });
    expect((await pool.query(`SELECT count(*)::int AS n FROM pago WHERE estado = 'cobrado'`)).rows[0].n).toBe(1);
    // En el libro: un solo asiento de cobro, que cuadra.
    const asientos = await pool.query(`SELECT count(*)::int AS n FROM asiento WHERE tipo = 'cobro'`);
    expect(asientos.rows[0].n).toBe(1);
    const pasarelaSaldo = await pool.query(
      `SELECT sum(importe_centavos)::int AS s FROM movimiento_contable WHERE cuenta_id = 'pasarela'`,
    );
    expect(pasarelaSaldo.rows[0].s).toBe(r.cuerpo.importeCentavos);
    expect(await estadoSolicitud(id.s1!)).toBe('buscando');
    const transiciones = await pool.query(
      `SELECT count(*)::int AS n FROM transicion_solicitud WHERE solicitud_id = $1 AND a = 'buscando'`,
      [id.s1],
    );
    expect(transiciones.rows[0].n).toBe(1);
    expect((await pedir('GET', `/pagos/${id.p1}`, 'ana')).json().estado).toBe('cobrado');
    expect((await pedir('POST', `/solicitudes/${id.s1}/pago`, 'ana')).json()).toEqual({ error: 'ya_pagado' });
  });

  it('si aplicar un aviso falla a mitad, el reintento de la pasarela lo aplica (A-10)', async () => {
    const sid = await solicitudPorPagar('tarjeta', 7);
    const p = (await pedir('POST', `/solicitudes/${sid}/pago`, 'ana')).json();
    const r = (await pasarela.simularResultado(p.url.split('/').pop(), 'pagado'))!;
    // Corte a mitad (por ejemplo, Postgres reiniciándose): el asiento del cobro falla una vez.
    const espia = vi.spyOn(app.get(ContabilidadServicio), 'cobro').mockRejectedValueOnce(new Error('conexión perdida'));
    const fallida = await pedir('POST', '/pagos/notificacion/simulado', undefined, r.cuerpo, r.cabeceras);
    expect(fallida.statusCode).toBe(500);
    espia.mockRestore();
    // Nada quedó a medias: ni el aviso registrado ni el pago cobrado.
    const avisos = await pool.query('SELECT count(*)::int AS n FROM notificacion_pago WHERE id_evento = $1', [
      r.cuerpo.idEvento,
    ]);
    expect(avisos.rows[0].n).toBe(0);
    expect((await pool.query('SELECT estado FROM pago WHERE id = $1', [p.pagoId])).rows[0].estado).toBe('pendiente');
    // El reintento ya no se da por repetido: cobra, y el siguiente sí es repetido.
    const reintento = await pedir('POST', '/pagos/notificacion/simulado', undefined, r.cuerpo, r.cabeceras);
    expect(reintento.json()).toEqual({ recibida: true, repetida: false, resultado: 'cobrado' });
    expect(await estadoSolicitud(sid)).toBe('buscando');
    const guardado = await pool.query('SELECT resultado, pago_id FROM notificacion_pago WHERE id_evento = $1', [
      r.cuerpo.idEvento,
    ]);
    expect(guardado.rows[0]).toEqual({ resultado: 'cobrado', pago_id: p.pagoId });
    const otraVez = await pedir('POST', '/pagos/notificacion/simulado', undefined, r.cuerpo, r.cabeceras);
    expect(otraVez.json()).toEqual({ recibida: true, repetida: true });
  });

  it('el mismo aviso diez veces a la vez: se aplica una vez y los demás son repetidos', async () => {
    const sid = await solicitudPorPagar('tarjeta', 8);
    const p = (await pedir('POST', `/solicitudes/${sid}/pago`, 'ana')).json();
    const r = (await pasarela.simularResultado(p.url.split('/').pop(), 'pagado'))!;
    const respuestas = await Promise.all(
      Array.from({ length: 10 }, () => pedir('POST', '/pagos/notificacion/simulado', undefined, r.cuerpo, r.cabeceras)),
    );
    const cuerpos = respuestas.map((x) => x.json());
    expect(cuerpos.filter((x) => x.resultado === 'cobrado')).toHaveLength(1);
    expect(cuerpos.filter((x) => x.repetida === true)).toHaveLength(9);
    const asientos = await pool.query(
      `SELECT count(*)::int AS n FROM movimiento_contable m JOIN asiento a ON a.id = m.asiento_id
        WHERE a.tipo = 'cobro' AND m.cuenta_id = 'pasarela' AND a.referencia = $1`,
      [p.pagoId],
    );
    expect(asientos.rows[0].n).toBe(1);
  });

  it('diez notificaciones distintas a la vez para el mismo pago: un solo cobro', async () => {
    const sid = await solicitudPorPagar('tarjeta', 4);
    const p = (await pedir('POST', `/solicitudes/${sid}/pago`, 'ana')).json();
    const ext = p.url.split('/').pop();
    await pasarela.simularResultado(ext, 'pagado');
    const avisos = Array.from({ length: 10 }, (_, i) => {
      const cuerpo = {
        idEvento: `evt_par_${i}`,
        idExterno: ext,
        referencia: p.pagoId,
        estado: 'pagado' as const,
        importeCentavos: p.importeCentavos,
      };
      return pedir('POST', '/pagos/notificacion/simulado', undefined, cuerpo, {
        [CABECERA_FIRMA]: pasarela.firmarParaPruebas(cuerpo),
      });
    });
    const resultados = (await Promise.all(avisos)).map((r) => r.json().resultado);
    expect(resultados.filter((x) => x === 'cobrado')).toHaveLength(1);
    expect(resultados.filter((x) => x === 'sin_cambios')).toHaveLength(9);
  });

  it('si la notificación se pierde, la consulta de servidor a servidor confirma el pago', async () => {
    const sid = await solicitudPorPagar('tarjeta', 5);
    const p = (await pedir('POST', `/solicitudes/${sid}/pago`, 'ana')).json();
    await pasarela.simularResultado(p.url.split('/').pop(), 'pagado'); // la notificación nunca llega
    expect((await pedir('GET', `/pagos/${p.pagoId}`, 'ana')).json().estado).toBe('cobrado');
    expect(await estadoSolicitud(sid)).toBe('buscando');
  });

  it('un importe distinto no cobra; un rechazo deja el pago fallido y permite reintentar', async () => {
    const sid = await solicitudPorPagar('tarjeta', 6);
    const p = (await pedir('POST', `/solicitudes/${sid}/pago`, 'ana')).json();
    const ext = p.url.split('/').pop();
    const corto = {
      idEvento: 'evt_corto',
      idExterno: ext,
      referencia: p.pagoId,
      estado: 'pagado' as const,
      importeCentavos: 100,
    };
    const r = await pedir('POST', '/pagos/notificacion/simulado', undefined, corto, {
      [CABECERA_FIRMA]: pasarela.firmarParaPruebas(corto),
    });
    expect(r.json().resultado).toBe('importe_no_coincide');
    expect(await estadoSolicitud(sid)).toBe('pendiente_pago');

    const rechazo = (await pasarela.simularResultado(ext, 'fallido'))!;
    expect(
      (await pedir('POST', '/pagos/notificacion/simulado', undefined, rechazo.cuerpo, rechazo.cabeceras)).json()
        .resultado,
    ).toBe('fallido');
    const nuevo = (await pedir('POST', `/solicitudes/${sid}/pago`, 'ana')).json();
    expect(nuevo.pagoId).not.toBe(p.pagoId);
    const claves = await pool.query('SELECT clave_idempotencia FROM pago WHERE solicitud_id = $1 ORDER BY creado_en', [
      sid,
    ]);
    expect(claves.rows.map((x) => x.clave_idempotencia)).toEqual([`cobro:${sid}:1`, `cobro:${sid}:2`]);
  });

  it('dos enlaces pagados para la misma solicitud: el segundo queda «duplicado» para reembolsar', async () => {
    const sid = await solicitudPorPagar('tarjeta', 7);
    const a = (await pedir('POST', `/solicitudes/${sid}/pago`, 'ana')).json();
    await pool.query(`UPDATE pago SET expira_en = now() - interval '1 minute' WHERE id = $1`, [a.pagoId]);
    const b = (await pedir('POST', `/solicitudes/${sid}/pago`, 'ana')).json();
    expect(b.pagoId).not.toBe(a.pagoId);
    // La persona había pagado el primero (caducado para nosotros) y luego paga el segundo.
    const servicio = app.get(PagosServicio);
    expect(
      await servicio.aplicar({
        idExterno: b.url.split('/').pop(),
        estado: 'pagado',
        importeCentavos: b.importeCentavos,
      }),
    ).toBe('cobrado');
    expect(
      await servicio.aplicar({
        idExterno: a.url.split('/').pop(),
        estado: 'pagado',
        importeCentavos: a.importeCentavos,
      }),
    ).toBe('duplicado');
  });

  it('el efectivo no usa la pasarela; la página simulada funciona con formularios', async () => {
    const sid = await solicitudPorPagar('efectivo', 8);
    expect((await pedir('POST', `/solicitudes/${sid}/pago`, 'ana')).json()).toEqual({
      error: 'no_es_pago_con_tarjeta',
    });

    const sidT = await solicitudPorPagar('tarjeta', 9);
    const p = (await pedir('POST', `/solicitudes/${sidT}/pago`, 'ana')).json();
    const ruta = new URL(p.url).pathname.replace('/api/v1', '');
    const pagina = await pedir('GET', ruta);
    expect(pagina.headers['content-type']).toContain('text/html');
    expect(pagina.body).toContain('SIMULADA');
    const enviar = await app.inject({
      method: 'POST',
      url: `/api/v1${ruta}/pagado`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: '',
    });
    expect(enviar.statusCode).toBe(303);
    expect(enviar.headers.location).toBe(`https://enfermera24.com/app/pago/${p.pagoId}`);
    expect(await estadoSolicitud(sidT)).toBe('buscando');
  });
});
