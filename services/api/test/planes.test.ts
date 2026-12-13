import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { conflictosDeHorario } from '@e24/asignacion';
import { instanteHabana, localHabana, sumarDias } from '@e24/config';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { ConfiguracionServicio } from '../src/configuracion/configuracion.servicio';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import { turnosDe } from '../src/solicitudes/solicitudes.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;
const HORA = 3_600_000;
const PRESTADORAS = ['mayra', 'yanet', 'odalys', 'dayana'];

describe('turnosDe: planes', () => {
  it('más de 12 h al día se parte en bloques de 12 h (rotación)', () => {
    const inicio = '2027-01-10T08:00:00-04:00';
    const t = turnosDe({ modalidad: 'plan_7', inicio, turnoHoras: 24 });
    expect(t).toHaveLength(14);
    expect(t.every((x) => x.fin - x.inicio === 12 * HORA)).toBe(true);
    expect(t[1]!.inicio).toBe(t[0]!.fin);
    expect(turnosDe({ modalidad: 'plan_3', inicio, turnoHoras: 12 })).toHaveLength(3);
    expect(turnosDe({ modalidad: 'plan_30', inicio, turnoHoras: 12 })).toHaveLength(30);
  });
});

describe.skipIf(!url)('planes y continuidad (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};
  let pacienteId: string;

  const pedir = (method: 'GET' | 'POST', ruta: string, quien: string, payload?: object) =>
    app.inject({ method, url: `/api/v1${ruta}`, payload, headers: { authorization: `Bearer ${t[quien]}` } });
  const fecha = (dias: number) => sumarDias(localHabana(Date.now()).fecha, dias);
  const nombreDe = (prestadorId: string) => Object.entries(id).find(([, v]) => v === prestadorId)![0];

  async function usuario(nombre: string, roles: string[]) {
    const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, email) VALUES ($1, $2) RETURNING id', [
      roles,
      `${nombre}@e24.test`,
    ]);
    id[nombre] = r.rows[0]!.id;
    t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, roles as never, { mfa: true })).acceso;
  }

  async function plan(modalidad: string, turnoHoras: number, diasDespues: number, extra: object = {}) {
    const r = await pedir('POST', '/solicitudes', 'ana', {
      pacienteId,
      servicio: 'cuidados_basicos_enfermeria',
      modalidad,
      turnoHoras,
      inicio: new Date(instanteHabana(fecha(diasDespues), 8)).toISOString(),
      lugar: {
        tipo: 'domicilio',
        direccion: { calle: 'Línea', numero: '502', municipio: 'Plaza de la Revolución', provincia: 'La Habana' },
      },
      preferenciaSexo: 'indiferente',
      formaPago: 'tarjeta',
      ...extra,
    });
    expect(r.statusCode, r.body).toBe(201);
    const sid: string = r.json().id;
    await pedir('POST', `/solicitudes/${sid}/confirmar`, 'ana');
    await pedir('POST', `/solicitudes/${sid}/transicion`, 'coord', {
      a: 'buscando',
      motivo: 'Pago verificado (prueba)',
    });
    return sid;
  }

  const pendientes = async (sid: string) =>
    (
      await pool.query<{ id: string; prestador_id: string }>(
        `SELECT o.id, o.prestador_id FROM oferta o JOIN turno t ON t.id = o.turno_id
          WHERE t.solicitud_id = $1 AND o.respuesta IS NULL ORDER BY t.inicio`,
        [sid],
      )
    ).rows;

  /** Cada persona con ofertas acepta el plan entero, hasta que no quede nada pendiente. */
  async function todosAceptan(sid: string) {
    for (let vuelta = 0; vuelta < 20; vuelta++) {
      const quienes = [...new Set((await pendientes(sid)).map((o) => o.prestador_id))];
      if (!quienes.length) return;
      for (const p of quienes) await pedir('POST', `/ofertas/plan/${sid}/aceptar`, nombreDe(p));
    }
    throw new Error('el plan no terminó de asignarse');
  }

  const turnosDelPlan = async (sid: string) =>
    (
      await pool.query<{ prestador_id: string | null; inicio: Date; fin: Date; escalado_en: Date | null }>(
        'SELECT prestador_id, inicio, fin, escalado_en FROM turno WHERE solicitud_id = $1 ORDER BY inicio',
        [sid],
      )
    ).rows;

  /** Ninguna persona supera el máximo semanal ni encadena bloques sin descanso. */
  async function sinConflictos() {
    const { rows } = await pool.query<{ prestador_id: string; inicio: Date; fin: Date }>(
      `SELECT prestador_id, inicio, fin FROM turno WHERE prestador_id IS NOT NULL ORDER BY inicio`,
    );
    const reglas = { umbralTurnoLargoHoras: 12, descansoMinimoHorasTrasTurnoLargo: 8, maxHorasSemana: 60 };
    for (const p of new Set(rows.map((r) => r.prestador_id))) {
      const suyos = rows
        .filter((r) => r.prestador_id === p)
        .map((r) => ({ inicio: r.inicio.getTime(), fin: r.fin.getTime() }));
      suyos.forEach((turno, i) => {
        const otros = suyos.filter((_, j) => j !== i);
        expect(
          conflictosDeHorario(otros, turno, reglas),
          `${nombreDe(p)} ${new Date(turno.inicio).toISOString()}`,
        ).toEqual([]);
      });
    }
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url, max: 20 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'a'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await app.get(ConfiguracionServicio).sembrar();
    await pool.query(
      `UPDATE servicio_catalogo SET base_legal = 'Autorización de prueba', activo = true WHERE codigo = 'cuidados_basicos_enfermeria'`,
    );
    await usuario('ana', ['cliente']);
    await usuario('coord', ['coordinador']);
    for (const n of PRESTADORAS) {
      await usuario(n, ['prestador']);
      await pool.query(
        `INSERT INTO prestador (usuario_id, nombre, sexo, tipo, estado, municipios, servicios, certificaciones, antecedentes_verificados, aprobado_en)
         VALUES ($1, $2, 'mujer', 'enfermeria', 'aprobado', '{Plaza de la Revolución}', '{cuidados_basicos_enfermeria}', '{titulo_enfermeria}', true, now() - interval '400 days')`,
        [id[n], `${n[0]!.toUpperCase()}${n.slice(1)} Pérez`],
      );
      for (let dia = 1; dia <= 7; dia++) {
        await pool.query(
          `INSERT INTO disponibilidad_regla (prestador_id, dia, desde, hasta) VALUES ($1, $2, '00:00', '00:00')`,
          [id[n], dia],
        );
      }
    }
    pacienteId = (
      await pedir('POST', '/pacientes', 'ana', { nombre: 'Caridad', sexo: 'mujer', salud: { movilidad: 'encamado' } })
    ).json().id;
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('dos semanas seguidas (D-112): la segunda empieza al acabar la primera y va primero a la misma persona', async () => {
    const sid = await plan('plan_7', 12, 3);
    // Mientras nadie tenga el primer turno, solo se ofrece ese.
    const primera = await pendientes(sid);
    expect(primera).toHaveLength(1);
    const titular = primera[0]!.prestador_id;
    id.titular = titular;
    expect((await pedir('POST', `/ofertas/${primera[0]!.id}/aceptar`, nombreDe(titular))).json()).toMatchObject({
      estado: 'asignado',
    });

    // Aceptado el primero, el resto del plan se le ofrece primero a ella (continuidad).
    const resto = await pendientes(sid);
    expect(resto).toHaveLength(6);
    expect(resto.every((o) => o.prestador_id === titular)).toBe(true);
    // pertenencia: POST /ofertas/plan/:solicitudId/aceptar
    const ajena = PRESTADORAS.find((n) => n !== nombreDe(titular))!;
    expect((await pedir('POST', `/ofertas/plan/${sid}/aceptar`, ajena)).statusCode).toBe(404);
    const r = (await pedir('POST', `/ofertas/plan/${sid}/aceptar`, nombreDe(titular))).json();
    expect(r.aceptados + r.noCaben).toBe(6);
    await todosAceptan(sid);
    const semana1 = await turnosDelPlan(sid);
    expect(semana1).toHaveLength(7);
    expect(semana1.every((x) => x.prestador_id)).toBe(true);
    expect((await pedir('GET', `/solicitudes/${sid}`, 'ana')).json().estado).toBe('asignada');

    // La segunda semana empieza justo 7 días después y se le ofrece primero a quien hizo la primera.
    const sid2 = await plan('plan_7', 12, 10, { favoritoId: titular });
    const semana2 = await turnosDelPlan(sid2);
    expect(semana2).toHaveLength(7);
    expect(semana2[0]!.inicio.getTime() - semana1[0]!.inicio.getTime()).toBe(7 * 24 * HORA);
    expect((await pendientes(sid2))[0]!.prestador_id).toBe(titular);
    await todosAceptan(sid2);
    expect((await turnosDelPlan(sid2)).every((x) => x.prestador_id)).toBe(true);
    await sinConflictos();
  }, 120_000);

  it('más de 12 h al día: dos o más personas en rotación, nunca dos bloques seguidos', async () => {
    const sid = await plan('plan_7', 24, 25);
    expect(await pendientes(sid)).toHaveLength(1);
    await todosAceptan(sid);
    const turnos = await turnosDelPlan(sid);
    expect(turnos).toHaveLength(14);
    for (let d = 0; d < 7; d++) {
      const [dia, noche] = [turnos[2 * d]!, turnos[2 * d + 1]!];
      if (dia.prestador_id && noche.prestador_id) expect(dia.prestador_id).not.toBe(noche.prestador_id);
    }
    expect(new Set(turnos.map((x) => x.prestador_id).filter(Boolean)).size).toBeGreaterThanOrEqual(2);
    expect(turnos.filter((x) => x.prestador_id).length).toBeGreaterThanOrEqual(12);
    await sinConflictos();
  }, 120_000);

  it('«Volver a pedir a [nombre]»: solo quienes ya la atendieron, y va primero', async () => {
    const lista = (await pedir('GET', '/solicitudes/prestadores-anteriores', 'ana')).json();
    const titular = lista.find((p: { prestadorId: string }) => p.prestadorId === id.titular);
    expect(titular.nombre).not.toContain('Pérez'); // solo el nombre de pila
    expect(titular.turnos).toBeGreaterThanOrEqual(10);

    await usuario('desconocida', ['prestador']);
    await pool.query(
      `INSERT INTO prestador (usuario_id, nombre, sexo, tipo, estado, antecedentes_verificados) VALUES ($1, 'Desconocida', 'mujer', 'enfermeria', 'aprobado', true)`,
      [id.desconocida],
    );
    const malo = await pedir('POST', '/solicitudes', 'ana', {
      pacienteId,
      servicio: 'cuidados_basicos_enfermeria',
      modalidad: 'turno_12',
      inicio: new Date(instanteHabana(fecha(40), 8)).toISOString(),
      lugar: {
        tipo: 'domicilio',
        direccion: { calle: 'Línea', numero: '502', municipio: 'Plaza de la Revolución', provincia: 'La Habana' },
      },
      preferenciaSexo: 'indiferente',
      favoritoId: id.desconocida,
      formaPago: 'tarjeta',
    });
    expect(malo.json()).toEqual({ error: 'favorito_no_valido' });

    const sid = await plan('plan_7', 12, 45, { favoritoId: id.titular });
    expect((await pendientes(sid))[0]!.prestador_id).toBe(id.titular);

    await pool.query('UPDATE cliente SET prestadores_bloqueados = $2 WHERE usuario_id = $1', [id.ana, [id.titular]]);
    const sinElla = (await pedir('GET', '/solicitudes/prestadores-anteriores', 'ana')).json();
    expect(sinElla.map((p: { prestadorId: string }) => p.prestadorId)).not.toContain(id.titular);
  }, 60_000);
});
