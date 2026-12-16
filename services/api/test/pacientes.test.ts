import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import type { Rol } from '../src/identidad/tokens';

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('pacientes, datos de salud cifrados y familia (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let pacienteId: string;

  const pedir = (method: 'GET' | 'POST' | 'PUT', ruta: string, quien?: string, payload?: object) =>
    app.inject({
      method,
      url: `/api/v1${ruta}`,
      payload,
      headers: quien ? { authorization: `Bearer ${tokens[quien]}` } : {},
    });

  const abuela = {
    nombre: 'Caridad Pérez',
    anioNacimiento: 1941,
    sexo: 'mujer',
    salud: {
      movilidad: 'encamado',
      pesoAproximadoKg: 58,
      alergias: 'Penicilina',
      medicacion: 'Enalapril 10 mg cada 12 h (indicación médica)',
    },
    contactoEmergencia: { nombre: 'Yanet', telefono: '+53 5 234 5678', parentesco: 'sobrina' },
    consentimiento: { otorgadoPor: 'Ana Pérez', parentesco: 'hija' },
  };

  async function usuario(nombre: string, roles: Rol[], telefono: string) {
    const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, telefono) VALUES ($1, $2) RETURNING id', [
      roles,
      telefono,
    ]);
    ids[nombre] = r.rows[0]!.id;
    tokens[nombre] = (await app.get(SesionesServicio).abrir(ids[nombre]!, roles, { mfa: true })).acceso;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'p'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await usuario('ana', ['cliente'], '+13055550100'); // la hija en Miami, paga
    await usuario('otro', ['cliente'], '+5351110000');
    await usuario('enfermera', ['prestador'], '+5352220000');
    await usuario('coordinadora', ['coordinador'], '+5353330000');
    await usuario('primo', ['cliente'], '+34600111222');
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('el cliente registra a su familiar; la salud y el contacto quedan cifrados en la base', async () => {
    const r = await pedir('POST', '/pacientes', 'ana', abuela);
    expect(r.statusCode).toBe(201);
    pacienteId = r.json().id;
    const { rows } = await pool.query('SELECT row_to_json(p)::text AS fila FROM paciente p');
    const fila: string = rows[0].fila;
    for (const secreto of ['Penicilina', 'Enalapril', 'encamado', 'Yanet', '2345678'])
      expect(fila).not.toContain(secreto);
    expect(fila).toContain('Caridad Pérez');
  });

  it('el dueño lee la ficha completa y la lectura queda auditada', async () => {
    const r = await pedir('GET', `/pacientes/${pacienteId}`, 'ana');
    expect(r.json()).toMatchObject({
      nombre: 'Caridad Pérez',
      salud: { movilidad: 'encamado', alergias: 'Penicilina' },
      contactoEmergencia: { telefono: '+5352345678' },
      consentimiento: { otorgadoPor: 'Ana Pérez', parentesco: 'hija' },
    });
    const { rows } = await pool.query(`SELECT actor, accion FROM auditoria WHERE accion = 'ver_datos_salud'`);
    expect(rows).toEqual([{ actor: ids.ana, accion: 'ver_datos_salud' }]);
  });

  it('otro cliente y una enfermera sin turno no la ven (ni se les confirma que existe)', async () => {
    expect((await pedir('GET', `/pacientes/${pacienteId}`, 'otro')).json()).toEqual({
      error: 'paciente_no_encontrado',
    });
    // pertenencia: GET /pacientes/:id
    expect((await pedir('GET', `/pacientes/${pacienteId}`, 'enfermera')).statusCode).toBe(404);
    // pertenencia: PUT /pacientes/:id
    expect((await pedir('PUT', `/pacientes/${pacienteId}`, 'otro', abuela)).statusCode).toBe(404);
    // pertenencia: POST /pacientes/:id/familiares
    expect([403, 404]).toContain(
      (await pedir('POST', `/pacientes/${pacienteId}/familiares`, 'otro', { destino: '+34 600 999 888' })).statusCode,
    );
    // Un identificador mal formado no puede existir: 400 sin repetir el valor (D-72).
    expect((await pedir('GET', '/pacientes/no-es-uuid', 'ana')).statusCode).toBe(400);
  });

  it('la coordinación la ve por necesidad operativa, también auditado', async () => {
    expect((await pedir('GET', `/pacientes/${pacienteId}`, 'coordinadora')).statusCode).toBe(200);
    const { rows } = await pool.query(`SELECT actor_rol FROM auditoria WHERE actor = $1`, [ids.coordinadora]);
    expect(rows).toEqual([{ actor_rol: 'coordinador' }]);
  });

  it('el familiar invitado acepta, pasa a observador y no ve la ficha de salud', async () => {
    const inv = await pedir('POST', `/pacientes/${pacienteId}/familiares`, 'ana', { destino: '+34 600 111 222' });
    expect(inv.json()).toMatchObject({ estado: 'invitado' });
    const pendientes = (await pedir('GET', '/invitaciones', 'primo')).json();
    expect(pendientes).toEqual([{ id: inv.json().id, paciente: 'Caridad Pérez' }]);
    expect((await pedir('GET', '/invitaciones', 'otro')).json()).toEqual([]);
    // pertenencia: POST /invitaciones/:id/aceptar
    expect((await pedir('POST', `/invitaciones/${inv.json().id}/aceptar`, 'otro')).statusCode).toBe(404);
    expect((await pedir('POST', `/invitaciones/${inv.json().id}/aceptar`, 'primo')).json()).toEqual({
      estado: 'activo',
    });
    const { rows } = await pool.query('SELECT roles FROM usuario WHERE id = $1', [ids.primo]);
    expect(rows[0].roles).toEqual(['cliente', 'observador']);
    expect((await pedir('GET', `/pacientes/${pacienteId}`, 'primo')).statusCode).toBe(404);
  });

  it('valida en el servidor y la lista no trae datos de salud', async () => {
    expect((await pedir('POST', '/pacientes', 'ana', { ...abuela, salud: { movilidad: 'volando' } })).statusCode).toBe(
      400,
    );
    expect((await pedir('POST', '/pacientes', 'enfermera', abuela)).statusCode).toBe(403);
    const lista = (await pedir('GET', '/pacientes', 'ana')).json();
    expect(lista).toEqual([{ id: pacienteId, nombre: 'Caridad Pérez', anioNacimiento: 1941, sexo: 'mujer' }]);
  });

  it('actualiza y vuelve a cifrar', async () => {
    const r = await pedir('PUT', `/pacientes/${pacienteId}`, 'ana', {
      ...abuela,
      salud: { ...abuela.salud, movilidad: 'con_ayuda' },
    });
    expect(r.statusCode).toBe(200);
    expect((await pedir('GET', `/pacientes/${pacienteId}`, 'ana')).json().salud.movilidad).toBe('con_ayuda');
  });

  it('condiciones médicas al crear y al editar, cifradas como el resto de la salud (D-116)', async () => {
    const conCondiciones = {
      ...abuela,
      salud: {
        ...abuela.salud,
        condiciones: ['hipertension', 'demencia'],
        otrasCondiciones: 'Glaucoma',
        medicacion: 'Enalapril 10 mg por la mañana',
      },
    };
    const r = await pedir('PUT', `/pacientes/${pacienteId}`, 'ana', conCondiciones);
    expect(r.statusCode, r.body).toBe(200);
    expect((await pedir('GET', `/pacientes/${pacienteId}`, 'ana')).json().salud).toMatchObject({
      condiciones: ['hipertension', 'demencia'],
      otrasCondiciones: 'Glaucoma',
      medicacion: 'Enalapril 10 mg por la mañana',
    });
    const fila = await pool.query('SELECT salud_cifrada FROM paciente WHERE id = $1', [pacienteId]);
    expect(fila.rows[0].salud_cifrada).not.toContain('Glaucoma');
    for (const condiciones of [['volar'], ['diabetes', 'diabetes']])
      expect(
        (await pedir('PUT', `/pacientes/${pacienteId}`, 'ana', { ...abuela, salud: { ...abuela.salud, condiciones } }))
          .statusCode,
      ).toBe(400);
    const nueva = await pedir('POST', '/pacientes', 'ana', { ...conCondiciones, nombre: 'Rosa Pérez' });
    expect(nueva.statusCode).toBe(201);
  });
});
