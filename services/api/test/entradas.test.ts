import { Controller, Get, Param } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { CABECERAS_API, esErrorDeEntrada, esParametroDeId, idValido } from '../src/comun/entradas';
import { leerEntorno } from '../src/config/entorno';
import { migrar } from '../src/db/migrar';
import { Publico } from '../src/identidad/acceso';
import { NotificadorSimulado } from '../src/notificaciones/notificador';

describe('entradas de la API (F1-38)', () => {
  it('solo `id` y los que acaban en `Id` son identificadores; `idExterno`, `clave` o `codigo` no', () => {
    expect(['id', 'solicitudId', 'turnoId'].map(esParametroDeId)).toEqual([true, true, true]);
    expect(['idExterno', 'clave', 'codigo', 'proveedor', 'Id', undefined].map(esParametroDeId)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it('un identificador es un UUID o un entero positivo; nada más', () => {
    expect(idValido('0b6c9a52-3f0e-4c1a-9d7e-2f1a5b6c7d8e')).toBe(true);
    expect(idValido('0B6C9A52-3F0E-4C1A-9D7E-2F1A5B6C7D8E')).toBe(true);
    expect(idValido('42')).toBe(true);
    for (const malo of [
      '',
      '0',
      '-1',
      '01',
      '1.5',
      'abc',
      "1' OR '1'='1",
      '9'.repeat(19),
      'x'.repeat(300),
      undefined,
      7,
    ])
      expect(idValido(malo)).toBe(false);
  });

  it('reconoce los errores de Postgres que vienen de una entrada mal formada y no otros', () => {
    expect(esErrorDeEntrada({ code: '22P02', severity: 'ERROR' })).toBe(true);
    expect(esErrorDeEntrada({ code: '22003', severity: 'ERROR' })).toBe(true);
    expect(esErrorDeEntrada({ code: '23505', severity: 'ERROR' })).toBe(false);
    expect(esErrorDeEntrada({ code: '22P02' })).toBe(false);
    expect(esErrorDeEntrada(new Error('22P02'))).toBe(false);
    expect(esErrorDeEntrada(null)).toBe(false);
  });
});

const url = process.env.DATABASE_URL_PRUEBAS;
let poolPrueba: Pool;

/** Una ruta que pasa el valor a Postgres sin comprobarlo antes, para probar el filtro global. */
@Controller('prueba-entradas')
class PruebaEntradasController {
  @Get(':clave')
  @Publico()
  async consultar(@Param('clave') clave: string) {
    const { rows } = await poolPrueba.query<{ id: string }>('SELECT $1::uuid AS id', [clave]);
    return rows[0];
  }

  @Get('roto/siempre')
  @Publico()
  roto(): never {
    throw new Error('fallo interno');
  }
}

describe.skipIf(!url)('entradas y cabeceras de la API (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  let token = '';
  const notificador = new NotificadorSimulado(true);

  const pedir = (method: 'GET' | 'POST', ruta: string, conSesion = true, payload?: object) =>
    app.inject({
      method,
      url: `/api/v1${ruta}`,
      ...(payload ? { payload } : {}),
      headers: conSesion ? { authorization: `Bearer ${token}` } : {},
    });

  const cabecerasDeSeguridad = (r: { headers: Record<string, unknown> }) => {
    for (const [nombre, valor] of Object.entries(CABECERAS_API)) expect(r.headers[nombre]).toBe(valor);
  };

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    poolPrueba = pool;
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'a'.repeat(48) });
    app = await crearAplicacion(entorno, pool, undefined, {
      notificador,
      controladoresExtra: [PruebaEntradasController],
    });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const destino = '+5351000777';
    await app.inject({ method: 'POST', url: '/api/v1/auth/codigo', payload: { destino } });
    const sesion = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/verificar',
      payload: { destino, codigo: notificador.ultimoPara(destino)!.datos.codigo! },
    });
    token = sesion.json().acceso as string;
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('un `:id` mal formado da 400 sin repetir el valor, y no 500; sin sesión, 401 antes', async () => {
    const r = await pedir('GET', '/solicitudes/zzq-malformado-zzq');
    expect(r.statusCode).toBe(400);
    expect(r.json()).toEqual({
      error: 'datos_invalidos',
      campos: [{ campo: 'id', problema: 'identificador_invalido' }],
    });
    expect(r.body).not.toContain('zzq');
    cabecerasDeSeguridad(r);
    // Lo mismo en un POST con cuerpo.
    const post = await pedir('POST', '/solicitudes/zzq-malformado-zzq/pago', true, {});
    expect(post.statusCode).toBe(400);
    // Sin sesión responde el acceso, no la validación.
    const sin = await pedir('GET', '/solicitudes/zzq-malformado-zzq', false);
    expect(sin.statusCode).toBe(401);
    cabecerasDeSeguridad(sin);
  });

  it('un valor que Postgres no puede convertir da 400 sin su mensaje; los demás errores siguen siendo 500', async () => {
    const r = await pedir('GET', '/prueba-entradas/12345-zzq', false);
    expect(r.statusCode).toBe(400);
    expect(r.json()).toEqual({ error: 'datos_invalidos', campos: [] });
    expect(r.body).not.toContain('zzq');
    expect(r.body).not.toContain('uuid');
    cabecerasDeSeguridad(r);
    const bien = await pedir('GET', '/prueba-entradas/0b6c9a52-3f0e-4c1a-9d7e-2f1a5b6c7d8e', false);
    expect(bien.statusCode).toBe(200);
    expect(bien.json()).toEqual({ id: '0b6c9a52-3f0e-4c1a-9d7e-2f1a5b6c7d8e' });
    const roto = await pedir('GET', '/prueba-entradas/roto/siempre', false);
    expect(roto.statusCode).toBe(500);
    expect(roto.body).not.toContain('fallo interno');
    cabecerasDeSeguridad(roto);
  });

  it('un UUID válido que no existe sigue siendo 404 y las respuestas buenas llevan las cabeceras', async () => {
    const r = await pedir('GET', '/solicitudes/0b6c9a52-3f0e-4c1a-9d7e-2f1a5b6c7d8e');
    expect(r.statusCode).toBe(404);
    cabecerasDeSeguridad(r);
    const lista = await pedir('GET', '/solicitudes');
    expect(lista.statusCode).toBe(200);
    cabecerasDeSeguridad(lista);
  });
});
