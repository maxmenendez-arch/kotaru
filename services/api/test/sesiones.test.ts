import { Controller, Get } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { migrar } from '../src/db/migrar';
import { Roles } from '../src/identidad/acceso';
import { FirmaTokens } from '../src/identidad/tokens';
import { NotificadorSimulado } from '../src/notificaciones/notificador';

const SECRETO = 's'.repeat(48);

describe('token de acceso (JWT HS256)', () => {
  const firma = new FirmaTokens(SECRETO);
  const yo = { usuarioId: 'u-1', roles: ['cliente' as const], sesion: 'f-1', mfa: false };
  const ahora = 1_800_000_000;

  it('emite y verifica', () => {
    expect(firma.verificar(firma.emitir(yo, ahora), ahora + 60)).toEqual(yo);
  });

  it('caduca a los 15 minutos', () => {
    const t = firma.emitir(yo, ahora);
    expect(firma.verificar(t, ahora + 15 * 60 - 1)).not.toBeNull();
    expect(firma.verificar(t, ahora + 15 * 60)).toBeNull();
  });

  it('rechaza tokens alterados, sin firma, con otro algoritmo u otro secreto', () => {
    const [cab, cuerpo, sello] = firma.emitir(yo, ahora).split('.');
    const datos = JSON.parse(Buffer.from(cuerpo!, 'base64url').toString());
    const escalado = Buffer.from(JSON.stringify({ ...datos, roles: ['administrador'] })).toString('base64url');
    expect(firma.verificar(`${cab}.${escalado}.${sello}`, ahora)).toBeNull();
    const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    expect(firma.verificar(`${none}.${cuerpo}.`, ahora)).toBeNull();
    expect(new FirmaTokens('o'.repeat(48)).verificar(firma.emitir(yo, ahora), ahora)).toBeNull();
    expect(firma.verificar('basura', ahora)).toBeNull();
  });

  it('exige un secreto largo', () => {
    expect(() => new FirmaTokens('corto')).toThrow();
  });
});

@Controller('prueba')
class PruebaController {
  @Get('admin')
  @Roles('administrador', 'coordinador')
  admin() {
    return { ok: true };
  }

  @Get('sin-declarar')
  olvidado() {
    return { ok: true };
  }
}

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('sesiones, renovación rotativa y roles (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const notificador = new NotificadorSimulado(true);
  const TEL = '+5352223344';

  const post = (ruta: string, payload: object) => app.inject({ method: 'POST', url: `/api/v1${ruta}`, payload });
  const get = (ruta: string, token?: string) =>
    app.inject({ method: 'GET', url: `/api/v1${ruta}`, headers: token ? { authorization: `Bearer ${token}` } : {} });
  async function entrar() {
    await post('/auth/codigo', { destino: TEL });
    const r = await post('/auth/verificar', { destino: TEL, codigo: notificador.ultimoPara(TEL)!.datos.codigo! });
    expect(r.statusCode).toBe(200);
    return r.json() as { acceso: string; renovacion: string; expiraEnSegundos: number; usuario: { id: string } };
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: SECRETO });
    app = await crearAplicacion(entorno, pool, undefined, { notificador, controladoresExtra: [PruebaController] });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  beforeEach(async () => {
    await pool.query('TRUNCATE sesion_renovacion, codigo_acceso, usuario CASCADE');
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('al verificar entrega acceso de 15 min y renovación; /yo exige el token', async () => {
    const s = await entrar();
    expect(s.expiraEnSegundos).toBe(900);
    expect((await get('/yo')).json()).toEqual({ error: 'no_autenticado' });
    expect((await get('/yo', 'x.y.z')).statusCode).toBe(401);
    expect((await get('/yo', s.acceso)).json()).toEqual({ usuarioId: s.usuario.id, roles: ['cliente'], mfa: false });
    const { rows } = await pool.query('SELECT hash FROM sesion_renovacion');
    expect(rows).toHaveLength(1);
    expect(rows[0].hash.toString('base64url')).not.toBe(s.renovacion); // solo el hash
  });

  it('renueva rotando el token; reutilizar uno gastado revoca toda la sesión', async () => {
    const s = await entrar();
    const r1 = await post('/auth/renovar', { renovacion: s.renovacion });
    expect(r1.statusCode).toBe(200);
    const nuevo = r1.json();
    expect(nuevo.renovacion).not.toBe(s.renovacion);
    expect((await get('/yo', nuevo.acceso)).statusCode).toBe(200);

    const robado = await post('/auth/renovar', { renovacion: s.renovacion });
    expect(robado.json()).toEqual({ error: 'reutilizacion_detectada' });
    expect((await post('/auth/renovar', { renovacion: nuevo.renovacion })).json()).toEqual({
      error: 'renovacion_invalida',
    });
  });

  it('cerrar sesión revoca la renovación', async () => {
    const s = await entrar();
    expect((await post('/auth/salir', { renovacion: s.renovacion })).statusCode).toBe(204);
    expect((await post('/auth/renovar', { renovacion: s.renovacion })).statusCode).toBe(401);
  });

  it('una cuenta suspendida no puede renovar', async () => {
    const s = await entrar();
    await pool.query("UPDATE usuario SET estado = 'suspendido'");
    expect((await post('/auth/renovar', { renovacion: s.renovacion })).json()).toEqual({ error: 'cuenta_no_activa' });
  });

  it('una renovación vencida no sirve', async () => {
    const s = await entrar();
    await pool.query("UPDATE sesion_renovacion SET expira_en = now() - interval '1 second'");
    expect((await post('/auth/renovar', { renovacion: s.renovacion })).statusCode).toBe(401);
  });

  it('niega el acceso por rol y a los endpoints que no declaran su control de acceso', async () => {
    const s = await entrar();
    expect((await get('/prueba/admin', s.acceso)).json()).toEqual({ error: 'rol_insuficiente' });
    await pool.query("UPDATE usuario SET roles = '{cliente,coordinador}'");
    const conRol = (await post('/auth/renovar', { renovacion: s.renovacion })).json();
    // Con rol de personal pero sin doble factor, el panel no abre.
    expect((await get('/prueba/admin', conRol.acceso)).json()).toEqual({ error: 'requiere_2fa' });
    expect((await get('/prueba/sin-declarar', conRol.acceso)).json()).toEqual({ error: 'acceso_no_declarado' });
  });

  it('la salud sigue siendo pública', async () => {
    expect((await get('/salud')).statusCode).toBe(200);
  });
});
