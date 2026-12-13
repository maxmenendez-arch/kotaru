import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { limpiarTexto } from '../src/comun/registro';
import { leerEntorno } from '../src/config/entorno';
import { migrar } from '../src/db/migrar';
import {
  AdministradorInicialServicio,
  REGLAS_ALTA_ADMIN,
  normalizarCodigoAlta,
  nuevoCodigoAlta,
} from '../src/identidad/administrador-inicial.servicio';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';

describe('código de alta del primer administrador', () => {
  it('16 caracteres base32 en grupos de 4, distintos cada vez, y el registro no lo oculta', () => {
    const a = nuevoCodigoAlta();
    expect(a).toMatch(/^[A-Z2-7]{4}(-[A-Z2-7]{4}){3}$/);
    expect(nuevoCodigoAlta()).not.toBe(a);
    expect(normalizarCodigoAlta(` ${a.toLowerCase().replace(/-/g, ' ')} `)).toBe(a.replace(/-/g, ''));
    expect(limpiarTexto(`ALTA DE ADMINISTRADOR: código ${a} .`)).toContain(a);
  });
});

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('alta del primer administrador (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  let servicio: AdministradorInicialServicio;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};

  const pedir = (method: 'GET' | 'POST', ruta: string, token?: string, payload?: object) =>
    app.inject({
      method,
      url: `/api/v1${ruta}`,
      payload,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  const canjear = (quien: string, codigo: string) => pedir('POST', '/auth/administrador-inicial', t[quien], { codigo });

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'a'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    servicio = app.get(AdministradorInicialServicio);
    for (const [nombre, email] of [
      ['max', 'max@demo.enfermera24.com'],
      ['otra', 'otra@demo.enfermera24.com'],
    ] as const) {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO usuario (roles, email) VALUES ('{cliente}', $1) RETURNING id`,
        [email],
      );
      id[nombre] = r.rows[0]!.id;
      t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, ['cliente'])).acceso;
    }
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('sin sesión 401; sin código vigente 410; un código caducado tampoco vale', async () => {
    expect(
      (await pedir('POST', '/auth/administrador-inicial', undefined, { codigo: 'AAAA-BBBB-CCCC-DDDD' })).statusCode,
    ).toBe(401);
    const sinCodigo = await canjear('max', 'AAAA-BBBB-CCCC-DDDD');
    expect(sinCodigo.statusCode).toBe(410);
    expect(sinCodigo.json()).toMatchObject({ error: 'codigo_alta_no_vigente' });
    const viejo = await servicio.preparar(Date.now() - (REGLAS_ALTA_ADMIN.horasValidez + 1) * 3_600_000);
    expect((await canjear('max', viejo!)).json()).toMatchObject({ error: 'codigo_alta_no_vigente' });
  });

  it('tras 5 fallos el código queda bloqueado aunque después llegue el bueno', async () => {
    const codigo = await servicio.preparar();
    for (let i = 0; i < REGLAS_ALTA_ADMIN.intentos; i++) {
      const r = await canjear('otra', 'AAAA-BBBB-CCCC-DDDD');
      expect(r.statusCode).toBe(400);
      expect(r.json()).toMatchObject({ error: 'codigo_alta_incorrecto' });
    }
    const bloqueado = await canjear('otra', codigo!);
    expect(bloqueado.statusCode).toBe(410);
    expect(bloqueado.json()).toMatchObject({ error: 'codigo_alta_bloqueado' });
    expect((await pool.query(`SELECT 1 FROM usuario WHERE 'administrador' = ANY (roles)`)).rowCount).toBe(0);
  });

  it('con el código vigente (en minúsculas y sin guiones vale) la cuenta pasa a administradora, auditado', async () => {
    const codigo = await servicio.preparar();
    const r = await canjear('max', codigo!.toLowerCase().replace(/-/g, ' '));
    expect(r.statusCode, r.body).toBe(200);
    const cuerpo = r.json();
    expect(cuerpo).toMatchObject({ roles: ['cliente', 'administrador'], requiere2fa: true, tiene2fa: false });
    expect(typeof cuerpo.acceso).toBe('string');
    const u = await pool.query(`SELECT roles FROM usuario WHERE id = $1`, [id.max]);
    expect(u.rows[0].roles).toEqual(['cliente', 'administrador']);
    const aud = await pool.query(
      `SELECT actor, actor_rol, valor_anterior, valor_nuevo FROM auditoria WHERE accion = 'alta_administrador_inicial'`,
    );
    expect(aud.rows).toEqual([
      {
        actor: id.max,
        actor_rol: 'administrador',
        valor_anterior: { roles: ['cliente'] },
        valor_nuevo: { roles: ['cliente', 'administrador'] },
      },
    ]);
    // La sesión nueva solo sirve para configurar el doble factor: el panel sigue pidiendo 2FA.
    const panel = await pedir('GET', '/catalogo/todos', cuerpo.acceso);
    expect(panel.statusCode).toBe(403);
    expect(panel.json()).toMatchObject({ error: 'requiere_2fa' });
    expect((await pedir('POST', '/yo/2fa/iniciar', cuerpo.acceso)).statusCode).toBe(200);
  });

  it('con un administrador ya no hay más altas: 409 y ningún código nuevo al arrancar', async () => {
    const otra = await canjear('otra', 'AAAA-BBBB-CCCC-DDDD');
    expect(otra.statusCode).toBe(409);
    expect(otra.json()).toMatchObject({ error: 'ya_hay_administrador' });
    expect(await servicio.preparar()).toBeNull();
  });
});
