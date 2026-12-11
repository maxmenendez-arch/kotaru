import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { ESQUEMAS, VALORES_INICIALES } from '../src/configuracion/claves';
import { ConfiguracionServicio } from '../src/configuracion/configuracion.servicio';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';

describe('valores iniciales de configuración', () => {
  it('cumplen sus propios esquemas', () => {
    for (const [clave, valor] of Object.entries(VALORES_INICIALES)) {
      expect(ESQUEMAS[clave as keyof typeof ESQUEMAS].safeParse(valor).success, clave).toBe(true);
    }
  });

  it('rechazan una política de cancelación desordenada', () => {
    const mala = [
      { masDeHoras: 3, cargo: 0.5 },
      { masDeHoras: 24, cargo: 0 },
    ];
    expect(ESQUEMAS.cancelacion.safeParse(mala).success).toBe(false);
  });
});

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('configuración editable y auditada (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  let servicio: ConfiguracionServicio;
  let admin: string;
  let coordinador: string;

  const pedir = (method: 'GET' | 'PUT', ruta: string, token?: string, payload?: object) =>
    app.inject({ method, url: `/api/v1${ruta}`, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'k'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    servicio = app.get(ConfiguracionServicio);
    const sesiones = app.get(SesionesServicio);
    const usuarios = await pool.query<{ id: string }>(
      `INSERT INTO usuario (roles, email) VALUES ('{administrador}', 'admin@e24.test'), ('{coordinador}', 'coord@e24.test') RETURNING id`,
    );
    admin = (await sesiones.abrir(usuarios.rows[0]!.id, ['administrador'], { mfa: true })).acceso;
    coordinador = (await sesiones.abrir(usuarios.rows[1]!.id, ['coordinador'], { mfa: true })).acceso;
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('siembra los valores iniciales una sola vez, sin pisar cambios', async () => {
    expect(await servicio.sembrar()).toBe(Object.keys(VALORES_INICIALES).length);
    expect(await servicio.sembrar()).toBe(0);
    expect(await servicio.obtener('comision')).toEqual({
      general: 0.2,
      desdeCuartoServicioMismoCliente: 0.15,
      planes: 0.12,
    });
  });

  it('la parte pública no exige sesión y no muestra reglas internas', async () => {
    const r = await pedir('GET', '/configuracion/publica');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({
      'flag.efectivo': true,
      'flag.idioma_en': true,
      'flag.registro_prestadores': true,
      'moneda.tasa_cup': { cupPorUsd: null },
    });
  });

  it('el coordinador lee todo pero no cambia nada; sin sesión, nada', async () => {
    expect((await pedir('GET', '/configuracion')).statusCode).toBe(401);
    expect((await pedir('GET', '/configuracion', coordinador)).json()).toHaveLength(
      Object.keys(VALORES_INICIALES).length,
    );
    const r = await pedir('PUT', '/configuracion/flag.efectivo', coordinador, { valor: false, version: 1 });
    expect(r.json()).toEqual({ error: 'rol_insuficiente' });
  });

  it('el administrador fija la tasa CUP: valida, versiona y audita con valor anterior y nuevo', async () => {
    const r = await pedir('PUT', '/configuracion/moneda.tasa_cup', admin, { valor: { cupPorUsd: 410 }, version: 1 });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ clave: 'moneda.tasa_cup', valor: { cupPorUsd: 410 }, version: 2 });
    expect(await servicio.obtener('moneda.tasa_cup')).toEqual({ cupPorUsd: 410 }); // sin esperar a la caché
    const { rows } = await pool.query(
      `SELECT accion, entidad_id, valor_anterior, valor_nuevo FROM auditoria WHERE entidad = 'configuracion'`,
    );
    expect(rows).toEqual([
      {
        accion: 'cambiar_configuracion',
        entidad_id: 'moneda.tasa_cup',
        valor_anterior: { cupPorUsd: null },
        valor_nuevo: { cupPorUsd: 410 },
      },
    ]);
  });

  it('no deja pisar el cambio de otra persona (versión desactualizada)', async () => {
    const r = await pedir('PUT', '/configuracion/moneda.tasa_cup', admin, { valor: { cupPorUsd: 400 }, version: 1 });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({ error: 'version_desactualizada', versionActual: 2 });
  });

  it('rechaza valores fuera de esquema y claves desconocidas', async () => {
    const negativa = await pedir('PUT', '/configuracion/moneda.tasa_cup', admin, {
      valor: { cupPorUsd: -5 },
      version: 2,
    });
    expect(negativa.statusCode).toBe(400);
    const comision = await pedir('PUT', '/configuracion/comision', admin, { valor: { general: 1.5 }, version: 1 });
    expect(comision.json().error).toBe('valor_invalido');
    expect((await pedir('PUT', '/configuracion/inventada', admin, { valor: 1, version: 1 })).statusCode).toBe(404);
  });

  it('un feature flag se apaga sin desplegar', async () => {
    await pedir('PUT', '/configuracion/flag.efectivo', admin, { valor: false, version: 1 });
    expect((await pedir('GET', '/configuracion/publica')).json()['flag.efectivo']).toBe(false);
  });
});
