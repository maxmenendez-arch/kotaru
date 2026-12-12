import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { instanteHabana, localHabana, sumarDias } from '@e24/config';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { AsignacionServicio } from '../src/asignacion/asignacion.servicio';
import { leerEntorno } from '../src/config/entorno';
import { ConfiguracionServicio } from '../src/configuracion/configuracion.servicio';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import type { Identidad } from '../src/identidad/tokens';
import {
  SustitucionServicio,
  compensacionCentavos,
  esJustificada,
  planRecordatorios,
} from '../src/sustitucion/sustitucion.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;
const HORA = 3_600_000;
const MIN = 60_000;

describe('confirmación previa: reglas puras', () => {
  it('el recordatorio de 24 h pide confirmar y el de 3 h solo recuerda a quien confirmó', () => {
    expect(planRecordatorios([3, 24, 24], 3)).toEqual([
      { horas: 24, pideConfirmar: true },
      { horas: 3, pideConfirmar: false },
    ]);
  });
  it('solo la cancelación por enfermedad o emergencia es justificada', () => {
    expect(esJustificada('cancelacion_prestador', 'enfermedad')).toBe(true);
    expect(esJustificada('cancelacion_prestador', 'emergencia')).toBe(true);
    expect(esJustificada('cancelacion_prestador', 'personal')).toBe(false);
    expect(esJustificada('sin_confirmacion', null)).toBe(false);
    expect(esJustificada('no_presentado', 'enfermedad')).toBe(false);
  });
  it('la compensación es una fracción del precio de ese turno', () => {
    expect(compensacionCentavos(10_000, 1, 0.2)).toBe(2000);
    expect(compensacionCentavos(70_000, 7, 0.1)).toBe(1000);
    expect(compensacionCentavos(10_000, 1, 0)).toBe(0);
  });
});

describe.skipIf(!url)('confirmación previa y sustitución (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  let asignacion: AsignacionServicio;
  let sustitucion: SustitucionServicio;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};
  let pacienteId: string;

  const pedir = (method: 'GET' | 'POST', ruta: string, quien?: string, payload?: object) =>
    app.inject({
      method,
      url: `/api/v1${ruta}`,
      payload,
      headers: quien ? { authorization: `Bearer ${t[quien]}` } : {},
    });
  const fecha = (dias: number) => sumarDias(localHabana(Date.now()).fecha, dias);
  const yo = (nombre: string, roles = ['prestador']): Identidad => ({
    usuarioId: id[nombre]!,
    roles: roles as never,
    sesion: 'x',
    mfa: true,
  });
  const nombreDe = (prestadorId: string) => Object.entries(id).find(([, v]) => v === prestadorId)![0];

  async function usuario(nombre: string, roles: string[]) {
    const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, email) VALUES ($1, $2) RETURNING id', [
      roles,
      `${nombre}@e24.test`,
    ]);
    id[nombre] = r.rows[0]!.id;
    t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, roles as never, { mfa: true })).acceso;
  }

  async function prestadora(nombre: string) {
    await usuario(nombre, ['prestador']);
    await pool.query(
      `INSERT INTO prestador (usuario_id, nombre, sexo, tipo, estado, municipios, servicios, certificaciones, antecedentes_verificados, aprobado_en)
       VALUES ($1, $2, 'mujer', 'enfermeria', 'aprobado', '{Plaza de la Revolución}', '{cuidados_basicos_enfermeria}', '{titulo_enfermeria}', true, now() - interval '400 days')`,
      [id[nombre], nombre],
    );
    for (let dia = 1; dia <= 7; dia++) {
      await pool.query(
        `INSERT INTO disponibilidad_regla (prestador_id, dia, desde, hasta) VALUES ($1, $2, '08:00', '08:00')`,
        [id[nombre], dia],
      );
    }
  }

  /** Solicitud de un turno de 12 h buscando persona; devuelve también la primera oferta. */
  async function solicitudBuscando(diasDespues: number, hora = 20) {
    const r = await pedir('POST', '/solicitudes', 'ana', {
      pacienteId,
      servicio: 'cuidados_basicos_enfermeria',
      modalidad: 'turno_12',
      inicio: new Date(instanteHabana(fecha(diasDespues), hora)).toISOString(),
      lugar: {
        tipo: 'domicilio',
        direccion: { calle: 'Línea', numero: '502', municipio: 'Plaza de la Revolución', provincia: 'La Habana' },
      },
      preferenciaSexo: 'mujer',
      formaPago: 'tarjeta',
    });
    const sid = r.json().id as string;
    await pedir('POST', `/solicitudes/${sid}/confirmar`, 'ana');
    await pedir('POST', `/solicitudes/${sid}/transicion`, 'coord', {
      a: 'buscando',
      motivo: 'Pago verificado (prueba)',
    });
    const turno = await pool.query<{ id: string; inicio: Date }>(
      'SELECT id, inicio FROM turno WHERE solicitud_id = $1',
      [sid],
    );
    return { sid, turnoId: turno.rows[0]!.id, inicio: turno.rows[0]!.inicio.getTime() };
  }
  const ofertaPendiente = async (turnoId: string) =>
    (
      await pool.query<{ id: string; prestador_id: string; enviada_en: Date; vence_en: Date }>(
        'SELECT id, prestador_id, enviada_en, vence_en FROM oferta WHERE turno_id = $1 AND respuesta IS NULL',
        [turnoId],
      )
    ).rows[0];
  const turno = async (turnoId: string) =>
    (
      await pool.query<{ estado: string; prestador_id: string | null; sustitucion_desde: Date | null }>(
        'SELECT estado, prestador_id, sustitucion_desde FROM turno WHERE id = $1',
        [turnoId],
      )
    ).rows[0]!;
  const estadoSolicitud = async (sid: string) =>
    (await pool.query<{ estado: string }>('SELECT estado FROM solicitud WHERE id = $1', [sid])).rows[0]!.estado;
  const avisos = async (usuarioId: string, plantilla: string) =>
    (
      await pool.query<{ canal: string; evento: string; datos: Record<string, string> }>(
        'SELECT canal, evento, datos FROM notificacion WHERE usuario_id = $1 AND plantilla = $2 ORDER BY canal',
        [usuarioId, plantilla],
      )
    ).rows;

  beforeAll(async () => {
    pool = new Pool({ connectionString: url, max: 20 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'a'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    asignacion = app.get(AsignacionServicio);
    sustitucion = app.get(SustitucionServicio);
    await app.get(ConfiguracionServicio).sembrar();
    await pool.query(
      `UPDATE servicio_catalogo SET base_legal = 'Autorización de prueba', activo = true WHERE codigo = 'cuidados_basicos_enfermeria'`,
    );
    await usuario('ana', ['cliente']);
    await usuario('coord', ['coordinador']);
    for (const n of ['mayra', 'yanet', 'odalys', 'lidia']) await prestadora(n);
    pacienteId = (
      await pedir('POST', '/pacientes', 'ana', { nombre: 'Caridad', sexo: 'mujer', salud: { movilidad: 'encamado' } })
    ).json().id;
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('flujo completo: recordatorio de 24 h, sin confirmación → sustitución urgente, compensación, penalización y nuevo nombre', async () => {
    const { sid, turnoId, inicio } = await solicitudBuscando(3);
    const primera = await ofertaPendiente(turnoId);
    const saliente = nombreDe(primera!.prestador_id);
    expect((await pedir('POST', `/ofertas/${primera!.id}/aceptar`, saliente)).statusCode).toBe(200);
    expect(await estadoSolicitud(sid)).toBe('asignada');

    // Antes de las 24 h no hay recordatorio; a las 24 h, uno que pide confirmar por push y SMS.
    expect((await sustitucion.procesar(inicio - 25 * HORA)).recordatorios).toBe(0);
    expect((await sustitucion.procesar(inicio - 24 * HORA + MIN)).recordatorios).toBe(1);
    expect((await sustitucion.procesar(inicio - 20 * HORA)).recordatorios).toBe(0); // no se repite
    const pide = await avisos(id[saliente]!, 'recordatorioConfirmar');
    expect(pide.map((a) => a.canal)).toEqual(['push', 'sms']);
    expect(pide[0]!.evento).toBe('recordatorio');
    expect(pide[0]!.datos.limite).toBeTruthy();

    // Aún antes del límite (3 h): nada. Al pasar el límite sin confirmar: sustitución.
    expect((await sustitucion.procesar(inicio - 4 * HORA)).sustituidos).toBe(0);
    const ahora = inicio - 3 * HORA + MIN;
    const r = await sustitucion.procesar(ahora);
    expect(r.sustituidos).toBe(1);

    const su = (
      await pool.query(
        `SELECT causa, justificada, prestador_saliente, compensacion_centavos, plazo_hasta, iniciada_en FROM sustitucion WHERE turno_id = $1`,
        [turnoId],
      )
    ).rows;
    expect(su).toHaveLength(1);
    expect(su[0]).toMatchObject({ causa: 'sin_confirmacion', justificada: false, prestador_saliente: id[saliente] });
    expect(new Date(su[0].plazo_hasta).getTime() - new Date(su[0].iniciada_en).getTime()).toBe(3 * HORA);
    // Penalización registrada (1 punto por falta de confirmación) y compensación del 10 % como saldo a favor.
    const pen = await pool.query('SELECT puntos, causa FROM penalizacion_prestador WHERE prestador_id = $1', [
      id[saliente],
    ]);
    expect(pen.rows).toEqual([{ puntos: 1, causa: 'sin_confirmacion' }]);
    const precio = (await pool.query<{ p: number }>('SELECT precio_centavos AS p FROM solicitud WHERE id = $1', [sid]))
      .rows[0]!.p;
    const cred = await pool.query('SELECT importe_centavos FROM credito_cliente WHERE cliente_id = $1', [id.ana]);
    expect(cred.rows).toEqual([{ importe_centavos: Math.round(precio * 0.1) }]);
    expect(su[0].compensacion_centavos).toBe(Math.round(precio * 0.1));

    // El turno vuelve al motor en modo urgente (oferta de 10 min) y nunca a quien falló.
    expect(await turno(turnoId)).toMatchObject({ estado: 'pendiente', prestador_id: null });
    const nueva = await ofertaPendiente(turnoId);
    expect(nueva).toBeDefined();
    expect(nueva!.prestador_id).not.toBe(id[saliente]);
    expect(nueva!.vence_en.getTime() - nueva!.enviada_en.getTime()).toBe(10 * MIN);
    expect(await estadoSolicitud(sid)).toBe('ofertada');
    const transiciones = await pool.query<{ a: string; motivo: string }>(
      'SELECT a, motivo FROM transicion_solicitud WHERE solicitud_id = $1 ORDER BY id',
      [sid],
    );
    expect(
      transiciones.rows.some((x) => x.a === 'buscando' && x.motivo.startsWith('sustitución: sin_confirmacion')),
    ).toBe(true);
    // Avisos: al cliente (crítico, dos canales) y a quien falló.
    expect((await avisos(id.ana!, 'sustitucionCliente')).map((a) => a.canal)).toEqual(['push', 'sms']);
    expect(await avisos(id[saliente]!, 'sustitucionPrestador')).toHaveLength(2);
    // La coordinación la ve abierta.
    const abiertas = (await pedir('GET', '/sustituciones?abiertas=1', 'coord')).json();
    expect(abiertas.map((x: { turnoId: string }) => x.turnoId)).toContain(turnoId);
    expect((await pedir('GET', '/sustituciones', 'ana')).statusCode).toBe(403);

    // Si la primera persona deja vencer la oferta urgente, pasa a otra; quien acepta cubre la sustitución.
    await asignacion.procesar(ahora + 11 * MIN);
    const tercera = await ofertaPendiente(turnoId);
    expect(tercera!.prestador_id).not.toBe(id[saliente]);
    expect(tercera!.prestador_id).not.toBe(nueva!.prestador_id);
    const entrante = nombreDe(tercera!.prestador_id);
    await asignacion.aceptar(yo(entrante), tercera!.id, ahora + 12 * MIN);
    expect(await turno(turnoId)).toMatchObject({
      estado: 'asignado',
      prestador_id: id[entrante],
      sustitucion_desde: null,
    });
    const cubierta = await pool.query('SELECT prestador_entrante, cubierta_en FROM sustitucion WHERE turno_id = $1', [
      turnoId,
    ]);
    expect(cubierta.rows[0].prestador_entrante).toBe(id[entrante]);
    expect(cubierta.rows[0].cubierta_en).not.toBeNull();
    // El cliente recibe el nombre nuevo.
    const nombre = await avisos(id.ana!, 'asignacionCliente');
    expect(nombre.some((a) => a.datos.prestador === entrante)).toBe(true);
    // Aceptó ya dentro del límite: cuenta como confirmación y la solicitud queda confirmada.
    expect((await sustitucion.procesar(ahora + 13 * MIN)).autoconfirmados).toBe(1);
    expect((await turno(turnoId)).estado).toBe('confirmado');
    expect(await estadoSolicitud(sid)).toBe('confirmada');
    expect((await pedir('GET', '/sustituciones?abiertas=1', 'coord')).json()).toHaveLength(0);
  });

  it('confirmar a tiempo evita la sustitución; el no presentado penaliza (3 puntos) y compensa el 20 %', async () => {
    const { sid, turnoId, inicio } = await solicitudBuscando(4, 9);
    const o = await ofertaPendiente(turnoId);
    const quien = nombreDe(o!.prestador_id);
    await pedir('POST', `/ofertas/${o!.id}/aceptar`, quien);
    const otra = ['mayra', 'yanet', 'odalys', 'lidia'].find((n) => n !== quien)!;
    // pertenencia: POST /prestadores/yo/turnos/:id/confirmar
    expect((await pedir('POST', `/prestadores/yo/turnos/${turnoId}/confirmar`, otra)).statusCode).toBe(403);
    const conf = await pedir('POST', `/prestadores/yo/turnos/${turnoId}/confirmar`, quien);
    expect(conf.statusCode).toBe(200);
    expect(conf.json().estado).toBe('confirmado');
    expect((await pedir('POST', `/prestadores/yo/turnos/${turnoId}/confirmar`, quien)).statusCode).toBe(200);
    expect(await estadoSolicitud(sid)).toBe('confirmada');

    // A las 3 h: recordatorio sin consecuencias (solo push) y ninguna sustitución.
    const r3 = await sustitucion.procesar(inicio - 3 * HORA + MIN);
    expect(r3.sustituidos).toBe(0);
    expect((await avisos(id[quien]!, 'recordatorioTurno')).map((a) => a.canal)).toEqual(['push']);

    // No presentado: solo cuando el turno ya empezó.
    const antes = await pedir('POST', `/turnos/${turnoId}/no-presentado`, 'coord', { motivo: 'No llegó ni avisó' });
    expect(antes.statusCode).toBe(409);
    const enCurso = inicio + 20 * MIN;
    const np = await sustitucion.noPresentado(yo('coord', ['coordinador']), turnoId, 'No llegó ni avisó', enCurso);
    expect(np.justificada).toBe(false);
    const precio = (await pool.query<{ p: number }>('SELECT precio_centavos AS p FROM solicitud WHERE id = $1', [sid]))
      .rows[0]!.p;
    expect(np.compensacionCentavos).toBe(Math.round(precio * 0.2));
    const pen = await pool.query('SELECT puntos FROM penalizacion_prestador WHERE prestador_id = $1 AND causa = $2', [
      id[quien],
      'no_presentado',
    ]);
    expect(pen.rows).toEqual([{ puntos: 3 }]);
    const estados = (
      await pool.query<{ a: string }>('SELECT a FROM transicion_solicitud WHERE solicitud_id = $1 ORDER BY id', [sid])
    ).rows.map((x) => x.a);
    expect(estados.slice(-3)).toEqual(['no_presentado', 'buscando', 'ofertada']);
    // Aunque el turno ya empezó, el motor ofrece en modo urgente a otra persona.
    const urgente = await ofertaPendiente(turnoId);
    expect(urgente!.prestador_id).not.toBe(id[quien]);
    expect(urgente!.vence_en.getTime() - urgente!.enviada_en.getTime()).toBe(10 * MIN);
    // Repetir la marca no duplica nada.
    await expect(
      sustitucion.noPresentado(yo('coord', ['coordinador']), turnoId, 'otra vez', enCurso),
    ).rejects.toThrow();
  });

  it('dejar un turno por enfermedad activa la sustitución sin penalizar; por motivo personal penaliza', async () => {
    const a = await solicitudBuscando(5, 9);
    const oa = await ofertaPendiente(a.turnoId);
    const qa = nombreDe(oa!.prestador_id);
    await pedir('POST', `/ofertas/${oa!.id}/aceptar`, qa);
    const ra = await pedir('POST', `/prestadores/yo/turnos/${a.turnoId}/cancelar`, qa, { motivo: 'enfermedad' });
    expect(ra.statusCode).toBe(200);
    expect(ra.json()).toMatchObject({ justificada: true, estado: 'buscando_sustituto', oferta: 'ofertada' });
    expect((await ofertaPendiente(a.turnoId))!.prestador_id).not.toBe(id[qa]);
    const sinPenalizar = await pool.query(
      `SELECT 1 FROM penalizacion_prestador p JOIN sustitucion s ON s.id = p.sustitucion_id WHERE s.turno_id = $1`,
      [a.turnoId],
    );
    expect(sinPenalizar.rows).toHaveLength(0);
    // A quien deja el turno no se le manda el aviso de «pasó a otra persona»: lo decidió ella.
    const avisoSaliente = await pool.query(
      `SELECT 1 FROM notificacion n JOIN sustitucion s ON n.clave LIKE 'sustitucion:' || s.id || ':saliente%' WHERE s.turno_id = $1`,
      [a.turnoId],
    );
    expect(avisoSaliente.rows).toHaveLength(0);

    const b = await solicitudBuscando(6, 9);
    const ob = await ofertaPendiente(b.turnoId);
    const qb = nombreDe(ob!.prestador_id);
    await pedir('POST', `/ofertas/${ob!.id}/aceptar`, qb);
    expect(
      (await pedir('POST', `/prestadores/yo/turnos/${b.turnoId}/cancelar`, qb, { motivo: 'nada' })).statusCode,
    ).toBe(400);
    const rb = await pedir('POST', `/prestadores/yo/turnos/${b.turnoId}/cancelar`, qb, {
      motivo: 'personal',
      detalle: 'Viaje',
    });
    expect(rb.json().justificada).toBe(false);
    const pb = await pool.query(
      `SELECT p.puntos FROM penalizacion_prestador p JOIN sustitucion s ON s.id = p.sustitucion_id WHERE s.turno_id = $1`,
      [b.turnoId],
    );
    expect(pb.rows).toEqual([{ puntos: 2 }]);
    // Un turno que ya no es suyo no se puede dejar otra vez.
    // pertenencia: POST /prestadores/yo/turnos/:id/cancelar
    expect(
      (await pedir('POST', `/prestadores/yo/turnos/${b.turnoId}/cancelar`, qb, { motivo: 'personal' })).statusCode,
    ).toBe(403);
  });
});
