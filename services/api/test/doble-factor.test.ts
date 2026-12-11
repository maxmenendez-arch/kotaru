import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { migrar } from '../src/db/migrar';
import { base32, codigoTotp, desdeBase32, pasoActual, uriOtpauth, verificarTotp } from '../src/identidad/totp';
import { NotificadorSimulado } from '../src/notificaciones/notificador';

describe('TOTP (RFC 6238)', () => {
  // Vector de prueba del RFC 6238 (SHA1, secreto "12345678901234567890").
  const secretoRfc = base32(Buffer.from('12345678901234567890'));

  it('reproduce los vectores del RFC', () => {
    expect(codigoTotp(secretoRfc, Math.floor(59 / 30))).toBe('287082');
    expect(codigoTotp(secretoRfc, Math.floor(1111111109 / 30))).toBe('081804');
    expect(codigoTotp(secretoRfc, Math.floor(2000000000 / 30))).toBe('279037');
  });

  it('base32 ida y vuelta', () => {
    const b = Buffer.from('hola enfermera24');
    expect(desdeBase32(base32(b))).toEqual(b);
  });

  it('acepta un paso de desfase de reloj (±30 s) pero no más, y nunca el mismo paso dos veces', () => {
    const ahora = Date.UTC(2027, 0, 1, 12, 0, 15);
    const paso = pasoActual(ahora);
    expect(verificarTotp(secretoRfc, codigoTotp(secretoRfc, paso - 1), 0, ahora)).toBe(paso - 1);
    expect(verificarTotp(secretoRfc, codigoTotp(secretoRfc, paso + 1), 0, ahora)).toBe(paso + 1);
    expect(verificarTotp(secretoRfc, codigoTotp(secretoRfc, paso - 2), 0, ahora)).toBeNull();
    expect(verificarTotp(secretoRfc, codigoTotp(secretoRfc, paso), paso, ahora)).toBeNull();
    expect(verificarTotp(secretoRfc, 'abcdef', 0, ahora)).toBeNull();
  });

  it('genera la dirección para el QR', () => {
    expect(uriOtpauth('ABC', 'admin@e24.test', 'enfermera24')).toBe(
      'otpauth://totp/enfermera24%3Aadmin%40e24.test?secret=ABC&issuer=enfermera24&algorithm=SHA1&digits=6&period=30',
    );
  });
});

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('doble factor obligatorio para el personal (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const notificador = new NotificadorSimulado(true);
  const EMAIL = 'coordinacion@e24.test';
  let secreto: string;

  const post = (ruta: string, payload: object, token?: string) =>
    app.inject({
      method: 'POST',
      url: `/api/v1${ruta}`,
      payload,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  const get = (ruta: string, token: string) =>
    app.inject({ method: 'GET', url: `/api/v1${ruta}`, headers: { authorization: `Bearer ${token}` } });
  async function entrar() {
    await pool.query('DELETE FROM codigo_acceso'); // el límite de 3 códigos por 15 min no es lo que se prueba aquí
    await post('/auth/codigo', { destino: EMAIL });
    return (
      await post('/auth/verificar', { destino: EMAIL, codigo: notificador.ultimoPara(EMAIL)!.datos.codigo! })
    ).json();
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'd'.repeat(48) });
    app = await crearAplicacion(entorno, pool, undefined, { notificador });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await pool.query(`INSERT INTO usuario (roles, email) VALUES ('{coordinador}', $1)`, [EMAIL]);
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('sin doble factor, el personal entra pero el panel no abre', async () => {
    const s = await entrar();
    expect(s).toMatchObject({ requiere2fa: true, tiene2fa: false });
    expect((await get('/configuracion', s.acceso)).json()).toEqual({ error: 'requiere_2fa' });
  });

  it('configura el 2FA, recibe códigos de recuperación y una sesión con 2FA que sí abre el panel', async () => {
    const s = await entrar();
    const inicio = (await post('/yo/2fa/iniciar', {}, s.acceso)).json();
    secreto = inicio.secreto;
    expect(inicio.uri).toContain('otpauth://totp/enfermera24');
    const { rows } = await pool.query('SELECT secreto_cifrado FROM usuario_totp');
    expect(rows[0].secreto_cifrado).not.toContain(secreto);
    expect((await post('/yo/2fa/confirmar', { codigo: '000000' }, s.acceso)).json()).toEqual({
      error: 'codigo_2fa_invalido',
    });
    const confirmado = (
      await post('/yo/2fa/confirmar', { codigo: codigoTotp(secreto, pasoActual()) }, s.acceso)
    ).json();
    expect(confirmado.codigosRecuperacion).toHaveLength(10);
    expect((await get('/configuracion', confirmado.acceso)).statusCode).toBe(200);
    expect((await get('/yo', confirmado.acceso)).json()).toMatchObject({ mfa: true });
    // La renovación conserva el doble factor.
    const renovado = (await post('/auth/renovar', { renovacion: confirmado.renovacion })).json();
    expect((await get('/configuracion', renovado.acceso)).statusCode).toBe(200);
    (globalThis as { recuperacion?: string }).recuperacion = confirmado.codigosRecuperacion[0];
  });

  it('las siguientes veces completa el acceso con TOTP o con un código de recuperación de un solo uso', async () => {
    const s = await entrar();
    expect(s).toMatchObject({ requiere2fa: true, tiene2fa: true });
    expect((await post('/yo/2fa/iniciar', {}, s.acceso)).json()).toEqual({ error: '2fa_ya_configurado' });
    const recuperacion = (globalThis as { recuperacion?: string }).recuperacion!;
    const con = await post('/auth/2fa', { codigo: recuperacion.toLowerCase() }, s.acceso);
    expect(con.statusCode).toBe(200);
    expect((await get('/configuracion', con.json().acceso)).statusCode).toBe(200);
    expect((await post('/auth/2fa', { codigo: recuperacion }, s.acceso)).json()).toEqual({
      error: 'codigo_2fa_invalido',
    });
    const { rows } = await pool.query(
      `SELECT extract(epoch FROM expira_en - creado_en) / 3600 AS horas FROM sesion_renovacion WHERE mfa ORDER BY id DESC LIMIT 1`,
    );
    expect(Number(rows[0].horas)).toBe(12);
  });

  it('bloquea 15 minutos tras 5 códigos fallidos', async () => {
    const s = await entrar();
    for (let i = 0; i < 4; i++)
      expect((await post('/auth/2fa', { codigo: '000001' }, s.acceso)).json()).toEqual({
        error: 'codigo_2fa_invalido',
      });
    await post('/auth/2fa', { codigo: '000001' }, s.acceso);
    const bueno = codigoTotp(secreto, pasoActual() + 1);
    expect((await post('/auth/2fa', { codigo: bueno }, s.acceso)).json()).toEqual({ error: 'demasiados_intentos' });
  });
});
