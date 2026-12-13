import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { hoyEnLaHabana } from '../src/catalogo/catalogo.servicio';
import { leerEntorno } from '../src/config/entorno';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';

describe('hoy en La Habana', () => {
  it('usa el día civil cubano, no el de UTC', () => {
    expect(hoyEnLaHabana(new Date('2027-03-02T03:00:00Z'))).toBe('2027-03-01'); // 22:00 del día 1 en La Habana
  });
});

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('catálogo con base legal (con Postgres)', () => {
  let pool: Pool;
  let trasMigrar: unknown[] = [];
  let auditoriaMigracion: unknown[] = [];
  let app: NestFastifyApplication;
  let admin: string;
  let cliente: string;
  const pedir = (method: 'GET' | 'PUT' | 'POST', ruta: string, token?: string, payload?: object) =>
    app.inject({ method, url: `/api/v1${ruta}`, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
  const datos = (cambios: object = {}) => ({
    categoria: 'enfermeria_basica',
    nombre: { 'es-CU': 'Cuidados básicos de enfermería', en: 'Basic nursing care' },
    descripcion: { 'es-CU': 'Signos vitales y curas sencillas.', en: 'Vital signs and simple wound care.' },
    certificacionesAceptadas: ['titulo_enfermeria'],
    modalidades: ['turno_12', 'turno_24'],
    admiteUrgente: true,
    admiteEfectivo: true,
    baseLegal: null,
    autorizacionNumero: null,
    autorizacionVence: null,
    ...cambios,
  });

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    // Lo que dejó la migración 0033 (base legal dada por Max, D-96); después se vuelve al estado sembrado
    // para probar las reglas desde cero.
    trasMigrar = (
      await pool.query(`SELECT codigo, activo, base_legal, autorizacion_numero FROM servicio_catalogo ORDER BY codigo`)
    ).rows;
    auditoriaMigracion = (
      await pool.query(
        `SELECT actor, actor_rol, accion, entidad_id FROM auditoria WHERE entidad = 'servicio_catalogo' ORDER BY id`,
      )
    ).rows;
    await pool.query(
      `UPDATE servicio_catalogo SET activo = false, base_legal = NULL, autorizacion_numero = NULL, autorizacion_vence = NULL`,
    );
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'c'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const u = await pool.query<{ id: string }>(
      `INSERT INTO usuario (roles, email) VALUES ('{administrador}', 'a@e24.test'), ('{cliente}', 'c@e24.test') RETURNING id`,
    );
    const sesiones = app.get(SesionesServicio);
    admin = (await sesiones.abrir(u.rows[0]!.id, ['administrador'], { mfa: true })).acceso;
    cliente = (await sesiones.abrir(u.rows[1]!.id, ['cliente'])).acceso;
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('la migración 0033 activa los dos servicios con la base legal de Max (sin línea de auditoría: la traza es la migración)', () => {
    const base = 'Nuevas medidas anunciadas a puerta cerrada a empresas de la industria';
    expect(trasMigrar).toEqual([
      { codigo: 'acompanamiento_cuidado', activo: true, base_legal: base, autorizacion_numero: '500-03' },
      { codigo: 'cuidados_basicos_enfermeria', activo: true, base_legal: base, autorizacion_numero: '500-02' },
    ]);
    expect(auditoriaMigracion).toEqual([]);
  });

  it('siembra los dos servicios autorizados, inactivos hasta registrar su autorización', async () => {
    const todos = (await pedir('GET', '/catalogo/todos', admin)).json();
    expect(todos.map((s: { codigo: string; activo: boolean }) => [s.codigo, s.activo])).toEqual([
      ['acompanamiento_cuidado', false],
      ['cuidados_basicos_enfermeria', false],
    ]);
    expect((await pedir('GET', '/catalogo')).json()).toEqual([]);
  });

  it('no deja activar sin base legal, ni en la API ni en la base de datos', async () => {
    expect((await pedir('POST', '/catalogo/cuidados_basicos_enfermeria/activar', admin)).json()).toEqual({
      error: 'falta_base_legal',
    });
    await expect(
      pool.query(`UPDATE servicio_catalogo SET activo = true WHERE codigo = 'acompanamiento_cuidado'`),
    ).rejects.toThrow(/activo_exige_base_legal/);
  });

  it('registra la autorización, activa, publica en el idioma pedido y audita', async () => {
    const guardado = await pedir(
      'PUT',
      '/catalogo/cuidados_basicos_enfermeria',
      admin,
      datos({
        baseLegal: 'Licencia de la mipyme para cuidados básicos (pendiente de validación legal)',
        autorizacionVence: '2099-12-31',
      }),
    );
    expect(guardado.statusCode).toBe(200);
    expect((await pedir('POST', '/catalogo/cuidados_basicos_enfermeria/activar', admin)).json()).toMatchObject({
      activo: true,
    });
    expect((await pedir('GET', '/catalogo?idioma=en')).json()).toEqual([
      {
        codigo: 'cuidados_basicos_enfermeria',
        categoria: 'enfermeria_basica',
        nombre: 'Basic nursing care',
        descripcion: 'Vital signs and simple wound care.',
        modalidades: ['turno_12', 'turno_24'],
        admiteUrgente: true,
      },
    ]);
    expect((await pedir('GET', '/catalogo')).json()[0].nombre).toBe('Cuidados básicos de enfermería');
    const { rows } = await pool.query(`SELECT accion FROM auditoria WHERE entidad = 'servicio_catalogo' ORDER BY id`);
    expect(rows.map((r) => r.accion)).toEqual(['guardar_servicio', 'activar_servicio']);
  });

  it('a un servicio activo no se le puede quitar la base legal', async () => {
    const r = await pedir('PUT', '/catalogo/cuidados_basicos_enfermeria', admin, datos({ baseLegal: null }));
    expect(r.json()).toEqual({ error: 'activo_exige_base_legal' });
  });

  it('no activa con la autorización vencida y deja de publicar al vencer', async () => {
    await pedir('PUT', '/catalogo/acompanamiento_cuidado', admin, {
      ...datos({ baseLegal: 'Autorización de cuidado de personas', autorizacionVence: '2020-01-01' }),
      categoria: 'acompanamiento_cuidado',
    });
    expect((await pedir('POST', '/catalogo/acompanamiento_cuidado/activar', admin)).json()).toEqual({
      error: 'autorizacion_vencida',
    });
    await pool.query(
      `UPDATE servicio_catalogo SET autorizacion_vence = '2020-01-01' WHERE codigo = 'cuidados_basicos_enfermeria'`,
    );
    expect((await pedir('GET', '/catalogo')).json()).toEqual([]);
    await pool.query(
      `UPDATE servicio_catalogo SET autorizacion_vence = '2099-12-31' WHERE codigo = 'cuidados_basicos_enfermeria'`,
    );
  });

  it('avisa de las autorizaciones que vencen pronto', async () => {
    const pronto = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    await pool.query(
      `UPDATE servicio_catalogo SET autorizacion_vence = $1 WHERE codigo = 'cuidados_basicos_enfermeria'`,
      [pronto],
    );
    expect(
      (await pedir('GET', '/catalogo/por-vencer?dias=30', admin)).json().map((s: { codigo: string }) => s.codigo),
    ).toEqual(['cuidados_basicos_enfermeria']);
    expect((await pedir('GET', '/catalogo/por-vencer?dias=5', admin)).json()).toEqual([]);
  });

  it('solo el administrador edita; un cliente no ve los datos legales', async () => {
    expect((await pedir('GET', '/catalogo/todos', cliente)).statusCode).toBe(403);
    expect((await pedir('PUT', '/catalogo/nuevo_servicio', cliente, datos())).statusCode).toBe(403);
    expect((await pedir('PUT', '/catalogo/Mal-Codigo', admin, datos())).statusCode).toBe(400);
    expect((await pedir('PUT', '/catalogo/nuevo_servicio', admin, datos({ modalidades: ['siesta'] }))).statusCode).toBe(
      400,
    );
  });
});
