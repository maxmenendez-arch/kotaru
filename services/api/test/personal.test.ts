import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('personal del panel: dar y quitar roles (D-118, con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};

  const pedir = (method: 'GET' | 'POST', ruta: string, quien?: string, payload?: object) =>
    app.inject({
      method,
      url: `/api/v1${ruta}`,
      payload,
      headers: quien ? { authorization: `Bearer ${t[quien]}` } : {},
    });
  const roles = async (email: string) =>
    (await pool.query<{ roles: string[] }>('SELECT roles FROM usuario WHERE email = $1', [email])).rows[0]?.roles;

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 's'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    for (const [nombre, r] of [
      ['max', ['administrador']],
      ['coord', ['coordinador']],
      ['ana', ['cliente']],
    ] as const) {
      const u = await pool.query<{ id: string }>('INSERT INTO usuario (roles, email) VALUES ($1, $2) RETURNING id', [
        r,
        `${nombre}@demo.enfermera24.com`,
      ]);
      id[nombre] = u.rows[0]!.id;
      t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, [...r], { mfa: true })).acceso;
    }
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('solo la administración ve el personal y cambia roles', async () => {
    expect((await pedir('GET', '/personal', 'coord')).statusCode).toBe(403);
    expect((await pedir('GET', '/personal', 'ana')).statusCode).toBe(403);
    expect(
      (
        await pedir('POST', '/personal/roles', 'coord', {
          destino: 'coord@demo.enfermera24.com',
          rol: 'administrador',
          accion: 'dar',
        })
      ).statusCode,
    ).toBe(403);
    const lista = (await pedir('GET', '/personal', 'max')).json();
    expect(lista.map((m: { email: string }) => m.email).sort()).toEqual([
      'coord@demo.enfermera24.com',
      'max@demo.enfermera24.com',
    ]);
    expect(lista[0]).toHaveProperty('dobleFactor', false);
  });

  it('la administración se da a sí misma verificación y coordinación, y queda auditado', async () => {
    for (const rol of ['verificador', 'coordinador'])
      expect(
        (
          await pedir('POST', '/personal/roles', 'max', { destino: ' MAX@demo.enfermera24.com ', rol, accion: 'dar' })
        ).json(),
      ).toMatchObject({ id: id.max });
    expect(await roles('max@demo.enfermera24.com')).toEqual(['administrador', 'verificador', 'coordinador']);
    // Darlo otra vez no cambia nada ni deja otra línea en la auditoría.
    await pedir('POST', '/personal/roles', 'max', {
      destino: 'max@demo.enfermera24.com',
      rol: 'verificador',
      accion: 'dar',
    });
    const a = await pool.query(
      `SELECT accion, actor, valor_nuevo FROM auditoria WHERE entidad = 'usuario' ORDER BY id`,
    );
    expect(a.rows.map((r) => r.accion)).toEqual(['dar_rol', 'dar_rol']);
    expect(a.rows[1]).toMatchObject({
      actor: id.max,
      valor_nuevo: { roles: ['administrador', 'verificador', 'coordinador'] },
    });
  });

  it('una cuenta que aún no existe se crea con el rol y entra con código como siempre', async () => {
    const r = await pedir('POST', '/personal/roles', 'max', {
      destino: 'nueva.coordinadora@demo.enfermera24.com',
      rol: 'coordinador',
      accion: 'dar',
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(await roles('nueva.coordinadora@demo.enfermera24.com')).toEqual(['coordinador']);
    expect(
      (
        await pedir('POST', '/personal/roles', 'max', {
          destino: 'nadie@demo.enfermera24.com',
          rol: 'soporte',
          accion: 'quitar',
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await pedir('POST', '/personal/roles', 'max', { destino: 'no es nada', rol: 'soporte', accion: 'dar' }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await pedir('POST', '/personal/roles', 'max', {
          destino: 'x@demo.enfermera24.com',
          rol: 'prestador',
          accion: 'dar',
        })
      ).statusCode,
    ).toBe(400);
  });

  it('quitar un rol cierra las sesiones de esa cuenta', async () => {
    const r = await pedir('POST', '/personal/roles', 'max', {
      destino: 'coord@demo.enfermera24.com',
      rol: 'coordinador',
      accion: 'quitar',
    });
    expect(r.json()).toEqual({ id: id.coord, roles: [] });
    const s = await pool.query(
      'SELECT count(*)::int AS n FROM sesion_renovacion WHERE usuario_id = $1 AND revocado_en IS NULL',
      [id.coord],
    );
    expect(s.rows[0].n).toBe(0);
  });

  it('nadie se quita a sí mismo la administración y siempre queda una', async () => {
    const yo = await pedir('POST', '/personal/roles', 'max', {
      destino: 'max@demo.enfermera24.com',
      rol: 'administrador',
      accion: 'quitar',
    });
    expect(yo.statusCode).toBe(409);
    expect(yo.json()).toEqual({ error: 'no_puedes_quitarte_administrador' });
    // Con otra administradora sí se le puede quitar a ella; a la última, no.
    await pedir('POST', '/personal/roles', 'max', {
      destino: 'ana@demo.enfermera24.com',
      rol: 'administrador',
      accion: 'dar',
    });
    await pool.query(`UPDATE usuario SET estado = 'suspendido' WHERE id = $1`, [id.max]);
    const ultima = await pedir('POST', '/personal/roles', 'max', {
      destino: 'ana@demo.enfermera24.com',
      rol: 'administrador',
      accion: 'quitar',
    });
    expect(ultima.json()).toEqual({ error: 'ultimo_administrador' });
    await pool.query(`UPDATE usuario SET estado = 'activo' WHERE id = $1`, [id.max]);
    expect(
      (
        await pedir('POST', '/personal/roles', 'max', {
          destino: 'ana@demo.enfermera24.com',
          rol: 'administrador',
          accion: 'quitar',
        })
      ).json(),
    ).toEqual({ id: id.ana, roles: ['cliente'] });
  });
});
