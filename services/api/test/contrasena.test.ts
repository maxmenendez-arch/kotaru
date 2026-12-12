import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { verify } from '@node-rs/argon2';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { migrar } from '../src/db/migrar';
import { REGLAS_CONTRASENA } from '../src/identidad/contrasena.servicio';
import { NotificadorSimulado } from '../src/notificaciones/notificador';

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('contraseña opcional con Argon2id (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const notificador = new NotificadorSimulado(true);
  const CLAVE = 'Malecón al atardecer 1959';

  const post = (ruta: string, payload: object, token?: string) =>
    app.inject({
      method: 'POST',
      url: `/api/v1${ruta}`,
      payload,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  /** Entra con código de un solo uso y devuelve el token de acceso. */
  async function entrarConCodigo(destino: string): Promise<string> {
    await post('/auth/codigo', { destino });
    const r = await post('/auth/verificar', { destino, codigo: notificador.ultimoPara(destino)!.datos.codigo! });
    return r.json().acceso;
  }
  async function fijar(destino: string, token: string, contrasena = CLAVE) {
    await post('/auth/codigo', { destino });
    return post(
      '/yo/contrasena',
      { destino, codigo: notificador.ultimoPara(destino)!.datos.codigo!, contrasena },
      token,
    );
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'a'.repeat(48) });
    app = await crearAplicacion(entorno, pool, undefined, { notificador });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('se guarda con Argon2id y parámetros OWASP (19 MiB, t=2, p=1), nunca en claro', async () => {
    const token = await entrarConCodigo('+5351234567');
    expect((await fijar('+5351234567', token)).json()).toEqual({ fijada: true });
    const { hash } = (await pool.query('SELECT hash FROM usuario_contrasena')).rows[0];
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(hash).not.toContain(CLAVE);
    expect(await verify(hash, CLAVE)).toBe(true);
    expect(await verify(hash, `${CLAVE}!`)).toBe(false);
    expect((await pool.query(`SELECT 1 FROM auditoria WHERE accion = 'contrasena_fijada'`)).rows).toHaveLength(1);
  });

  it('entrar con teléfono y contraseña abre sesión; con una incorrecta, no', async () => {
    const bien = await post('/auth/entrar', { identificador: '+53 5 123 4567', contrasena: CLAVE });
    expect(bien.statusCode).toBe(200);
    expect(bien.json()).toMatchObject({ requiere2fa: false, usuario: { roles: ['cliente'] } });
    expect(bien.json().acceso).toBeTruthy();
    const mal = await post('/auth/entrar', { identificador: '+5351234567', contrasena: 'otra cosa distinta' });
    expect(mal.statusCode).toBe(401);
    expect(mal.json()).toEqual({ error: 'credenciales_invalidas' });
    // Misma respuesta si la cuenta no existe.
    expect((await post('/auth/entrar', { identificador: 'nadie@e24.test', contrasena: CLAVE })).json()).toEqual({
      error: 'credenciales_invalidas',
    });
  });

  it('exige un código reciente de un destino PROPIO y rechaza contraseñas débiles', async () => {
    const token = await entrarConCodigo('ana@e24.test');
    await post('/auth/codigo', { destino: 'ana@e24.test' });
    const codigo = notificador.ultimoPara('ana@e24.test')!.datos.codigo!;
    expect(
      (await post('/yo/contrasena', { destino: 'ana@e24.test', codigo: '000000', contrasena: CLAVE }, token))
        .statusCode,
    ).toBe(401);
    expect((await post('/yo/contrasena', { destino: '+5351234567', codigo, contrasena: CLAVE }, token)).json()).toEqual(
      {
        error: 'destino_ajeno',
      },
    );
    expect(
      (await post('/yo/contrasena', { destino: 'ana@e24.test', codigo, contrasena: 'corta' }, token)).statusCode,
    ).toBe(400);
    expect(
      (await post('/yo/contrasena', { destino: 'ana@e24.test', codigo, contrasena: '1234567890' }, token)).statusCode,
    ).toBe(400);
    expect(
      (await post('/yo/contrasena', { destino: 'ana@e24.test', codigo, contrasena: 'aaaaaaaaaaaa' }, token)).statusCode,
    ).toBe(400);
    // ASVS 2.1.1 (D-73): 11 caracteres ya no bastan, y las comunes de 12 o más tampoco.
    expect(
      (await post('/yo/contrasena', { destino: 'ana@e24.test', codigo, contrasena: 'Malecón 195' }, token)).statusCode,
    ).toBe(400);
    expect(
      (await post('/yo/contrasena', { destino: 'ana@e24.test', codigo, contrasena: 'Password1234' }, token)).json(),
    ).toMatchObject({ error: 'datos_invalidos' });
    expect(
      (await post('/yo/contrasena', { destino: 'ana@e24.test', codigo: '123456', contrasena: CLAVE })).statusCode,
    ).toBe(401);
  });

  it(`bloquea tras ${REGLAS_CONTRASENA.intentosFallidos} intentos fallidos, aunque luego acierte`, async () => {
    const token = await entrarConCodigo('luis@e24.test');
    await fijar('luis@e24.test', token);
    const intentos = await Promise.all(
      Array.from({ length: REGLAS_CONTRASENA.intentosFallidos }, () =>
        post('/auth/entrar', { identificador: 'luis@e24.test', contrasena: 'no es esta' }),
      ),
    );
    expect(intentos.every((r) => r.statusCode === 401)).toBe(true);
    const bloqueado = await post('/auth/entrar', { identificador: 'luis@e24.test', contrasena: CLAVE });
    expect(bloqueado.statusCode).toBe(429);
    // Otra cuenta no se ve afectada.
    expect((await post('/auth/entrar', { identificador: '+5351234567', contrasena: CLAVE })).statusCode).toBe(200);
    // Los intentos no guardan el email en claro.
    expect(JSON.stringify((await pool.query('SELECT * FROM intento_contrasena')).rows)).not.toContain('luis@');
  });

  it('el personal sigue necesitando el doble factor aunque entre con contraseña', async () => {
    const token = await entrarConCodigo('coord@e24.test');
    await pool.query(`UPDATE usuario SET roles = '{coordinador}' WHERE email = 'coord@e24.test'`);
    const tokenPersonal = await entrarConCodigo('coord@e24.test');
    expect((await fijar('coord@e24.test', token)).statusCode).toBe(200);
    const r = await post('/auth/entrar', { identificador: 'coord@e24.test', contrasena: CLAVE });
    expect(r.json()).toMatchObject({ requiere2fa: true, tiene2fa: false });
    // Con esa sesión (sin 2FA) los endpoints del personal siguen cerrados.
    const panel = await app.inject({
      method: 'GET',
      url: '/api/v1/configuracion',
      headers: { authorization: `Bearer ${r.json().acceso}` },
    });
    expect(panel.statusCode).toBe(403);
    expect(tokenPersonal).toBeTruthy();
  });

  it('se puede quitar; después ya no entra con contraseña', async () => {
    const token = await entrarConCodigo('+5351234567');
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/v1/yo/contrasena',
          headers: { authorization: `Bearer ${token}` },
        })
      ).json(),
    ).toEqual({
      quitada: true,
    });
    expect((await post('/auth/entrar', { identificador: '+5351234567', contrasena: CLAVE })).statusCode).toBe(401);
  });
});
