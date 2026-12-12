import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { instanteHabana } from '@e24/config';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import { DisponibilidadServicio } from '../src/prestadores/disponibilidad.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('disponibilidad de prestadores (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  let token: string;
  let ajeno: string;
  let prestadorId: string;
  const pedir = (method: 'GET' | 'PUT' | 'POST' | 'DELETE', ruta: string, payload?: object, quien = token) =>
    app.inject({ method, url: `/api/v1${ruta}`, payload, headers: { authorization: `Bearer ${quien}` } });

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'w'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const u = await pool.query<{ id: string }>(
      `INSERT INTO usuario (roles, email) VALUES ('{prestador}', 'p@e24.test'), ('{cliente}', 'c@e24.test') RETURNING id`,
    );
    prestadorId = u.rows[0]!.id;
    await pool.query(
      `INSERT INTO prestador (usuario_id, nombre, sexo, tipo, estado) VALUES ($1, 'Mayra', 'mujer', 'cuidado', 'aprobado')`,
      [prestadorId],
    );
    token = (await app.get(SesionesServicio).abrir(prestadorId, ['prestador'])).acceso;
    ajeno = (await app.get(SesionesServicio).abrir(u.rows[1]!.id, ['cliente'])).acceso;
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('fija la semana tipo y la valida', async () => {
    const r = await pedir('PUT', '/prestadores/yo/disponibilidad', {
      reglas: [
        { dia: 1, desde: '08:00', hasta: '20:00' },
        { dia: 5, desde: '20:00', hasta: '08:00' },
      ],
    });
    expect(r.json()).toEqual({ reglas: 2 });
    expect(
      (await pedir('PUT', '/prestadores/yo/disponibilidad', { reglas: [{ dia: 8, desde: '25:00', hasta: '1' }] }))
        .statusCode,
    ).toBe(400);
    expect((await pedir('PUT', '/prestadores/yo/disponibilidad', { reglas: [] }, ajeno)).json()).toEqual({
      error: 'sin_solicitud_de_prestador',
    });
  });

  it('calcula las ventanas reales con bloqueos (en hora de La Habana)', async () => {
    const servicio = app.get(DisponibilidadServicio);
    const desde = instanteHabana('2027-03-01', 0); // lunes
    const hasta = instanteHabana('2027-03-08', 0);
    expect(await servicio.ventanas(prestadorId, desde, hasta)).toEqual([
      { inicio: instanteHabana('2027-03-01', 8), fin: instanteHabana('2027-03-01', 20) },
      { inicio: instanteHabana('2027-03-05', 20), fin: instanteHabana('2027-03-06', 8) },
    ]);
    const b = await pedir('POST', '/prestadores/yo/disponibilidad/excepciones', {
      tipo: 'bloqueo',
      inicio: new Date(instanteHabana('2027-03-01', 12)).toISOString(),
      fin: new Date(instanteHabana('2027-03-01', 14)).toISOString(),
      motivo: 'Consulta médica',
    });
    expect(b.statusCode).toBe(201);
    expect(await servicio.horasDeclaradas(prestadorId, desde, hasta)).toBe(10 + 12);
    // pertenencia: DELETE /prestadores/yo/disponibilidad/excepciones/:id
    expect(
      (await pedir('DELETE', `/prestadores/yo/disponibilidad/excepciones/${b.json().id}`, undefined, ajeno)).statusCode,
    ).toBe(404);
    expect((await pedir('DELETE', `/prestadores/yo/disponibilidad/excepciones/${b.json().id}`)).statusCode).toBe(204);
    expect(await servicio.horasDeclaradas(prestadorId, desde, hasta)).toBe(24);
  });

  it('resume la semana y los próximos 14 días', async () => {
    const r = (await pedir('GET', '/prestadores/yo/disponibilidad')).json();
    expect(r.reglas).toHaveLength(2);
    expect(r.ventanas.length).toBeGreaterThanOrEqual(3);
    expect(
      (
        await pedir('POST', '/prestadores/yo/disponibilidad/excepciones', {
          tipo: 'bloqueo',
          inicio: 'ayer',
          fin: 'hoy',
        })
      ).statusCode,
    ).toBe(400);
  });
});
