import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { instanteHabana, localHabana, sumarDias } from '@e24/config';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { AsignacionServicio } from '../src/asignacion/asignacion.servicio';
import { leerEntorno } from '../src/config/entorno';
import { ConfiguracionServicio } from '../src/configuracion/configuracion.servicio';
import { ContabilidadServicio } from '../src/contabilidad/contabilidad.servicio';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import type { Identidad } from '../src/identidad/tokens';

const url = process.env.DATABASE_URL_PRUEBAS;
const HORA = 3_600_000;

describe.skipIf(!url)('oferta secuencial, explicación y concurrencia (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  let asignacion: AsignacionServicio;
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
  const yo = (nombre: string): Identidad => ({ usuarioId: id[nombre]!, roles: ['prestador'], sesion: 'x', mfa: false });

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
    const sid = r.json().id;
    await pedir('POST', `/solicitudes/${sid}/confirmar`, 'ana');
    await pedir('POST', `/solicitudes/${sid}/transicion`, 'coord', {
      a: 'buscando',
      motivo: 'Pago verificado (prueba)',
    });
    const turno = await pool.query<{ id: string }>('SELECT id FROM turno WHERE solicitud_id = $1', [sid]);
    return { sid, turnoId: turno.rows[0]!.id };
  }
  const ofertaPendiente = async (turnoId: string) =>
    (
      await pool.query<{ id: string; prestador_id: string; vence_en: Date }>(
        'SELECT id, prestador_id, vence_en FROM oferta WHERE turno_id = $1 AND respuesta IS NULL',
        [turnoId],
      )
    ).rows[0];
  const nombreDe = (prestadorId: string) => Object.entries(id).find(([, v]) => v === prestadorId)![0];

  beforeAll(async () => {
    pool = new Pool({ connectionString: url, max: 20 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'a'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    asignacion = app.get(AsignacionServicio);
    await app.get(ConfiguracionServicio).sembrar();
    await pool.query(
      `UPDATE servicio_catalogo SET base_legal = 'Autorización de prueba', activo = true WHERE codigo = 'cuidados_basicos_enfermeria'`,
    );
    await usuario('ana', ['cliente']);
    await usuario('coord', ['coordinador']);
    for (const n of ['mayra', 'yanet', 'odalys']) await prestadora(n);
    pacienteId = (
      await pedir('POST', '/pacientes', 'ana', { nombre: 'Caridad', sexo: 'mujer', salud: { movilidad: 'encamado' } })
    ).json().id;
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('al pasar a «buscando» ofrece a UNA persona, con tiempo límite y la explicación guardada', async () => {
    const { sid, turnoId } = await solicitudBuscando(3);
    id.s1 = sid;
    id.t1 = turnoId;
    const o = await ofertaPendiente(turnoId);
    expect(o).toBeDefined();
    expect(o!.vence_en.getTime() - Date.now()).toBeGreaterThan(55 * 60_000); // programado con más de 24 h: 60 min
    const exp = (await pedir('GET', `/solicitudes/${sid}/asignacion`, 'coord')).json();
    expect(exp[0].evaluaciones[0].orden).toHaveLength(3);
    expect(exp[0].evaluaciones[0].semilla).toBeTruthy();
    expect(exp[0].ofertas).toHaveLength(1);
    expect((await pedir('GET', `/solicitudes/${sid}`, 'ana')).json().estado).toBe('ofertada');
    // La persona que recibe la oferta la ve sin la dirección.
    const quien = nombreDe(o!.prestador_id);
    const vistas = (await pedir('GET', '/ofertas', quien)).json();
    expect(vistas).toHaveLength(1);
    expect(JSON.stringify(vistas)).not.toContain('Línea');
  });

  it('rechazar pasa la oferta a la siguiente persona; aceptar asigna y nadie más puede', async () => {
    const primera = await ofertaPendiente(id.t1!);
    const r = await pedir('POST', `/ofertas/${primera!.id}/rechazar`, nombreDe(primera!.prestador_id), {
      motivo: 'otro_trabajo',
    });
    expect(r.json()).toEqual({ estado: 'rechazada', rechazosSinMotivoValido30d: 1 });
    const segunda = await ofertaPendiente(id.t1!);
    expect(segunda!.prestador_id).not.toBe(primera!.prestador_id);
    const ajena = nombreDe(primera!.prestador_id);
    // pertenencia: POST /ofertas/:id/rechazar
    expect([403, 404]).toContain(
      (await pedir('POST', `/ofertas/${segunda!.id}/rechazar`, ajena, { motivo: 'otro_trabajo' })).statusCode,
    );
    // pertenencia: POST /ofertas/:id/aceptar
    expect([403, 404]).toContain((await pedir('POST', `/ofertas/${segunda!.id}/aceptar`, ajena)).statusCode);
    const acepta = await pedir('POST', `/ofertas/${segunda!.id}/aceptar`, nombreDe(segunda!.prestador_id));
    expect(acepta.json()).toMatchObject({ estado: 'asignado' });
    expect((await pedir('GET', `/solicitudes/${id.s1}`, 'ana')).json().estado).toBe('asignada');
    expect((await pedir('POST', `/ofertas/${segunda!.id}/aceptar`, nombreDe(segunda!.prestador_id))).json()).toEqual({
      error: 'oferta_ya_respondida',
    });
    expect((await pedir('POST', `/ofertas/${primera!.id}/aceptar`, nombreDe(primera!.prestador_id))).statusCode).toBe(
      409,
    );
    id.asignada = segunda!.prestador_id;
  });

  it('el siguiente trabajo va a quien menos horas tiene (la que acaba de recibir 12 h queda detrás)', async () => {
    const { turnoId } = await solicitudBuscando(5);
    const o = await ofertaPendiente(turnoId);
    expect(o!.prestador_id).not.toBe(id.asignada);
    const exp = await asignacion.explicacion(
      (await pool.query('SELECT solicitud_id FROM turno WHERE id = $1', [turnoId])).rows[0].solicitud_id,
    );
    const orden: Array<{ prestadorId: string; horasVentana: number; turnoConsumido: boolean }> =
      exp[0].evaluaciones[0].orden;
    // Primero quien no tiene horas ni rechazó; luego la de 12 h; al final quien rechazó (consumió su turno).
    expect(orden.map((c) => [c.horasVentana, c.turnoConsumido])).toEqual([
      [0, false],
      [12, false],
      [0, true],
    ]);
    expect(orden[1]!.prestadorId).toBe(id.asignada);
    // El panel recibe los nombres de todas las personas evaluadas, no solo sus ids.
    for (const c of orden) expect(exp[0].nombres[c.prestadorId]).toBeTypeOf('string');
    id.t2 = turnoId;
  });

  it('una oferta que vence pasa a la siguiente persona', async () => {
    const o = await ofertaPendiente(id.t2!);
    const r = await asignacion.vencerOfertas(o!.vence_en.getTime() + 1000);
    expect(r).toBe(1);
    const siguiente = await ofertaPendiente(id.t2!);
    expect(siguiente!.prestador_id).not.toBe(o!.prestador_id);
  });

  it('sin más candidatos escala a la coordinación, que asigna a mano con motivo auditado', async () => {
    let o = await ofertaPendiente(id.t2!);
    while (o) {
      await asignacion.rechazar(yo(nombreDe(o.prestador_id)), o.id, { motivo: 'enfermedad' });
      o = await ofertaPendiente(id.t2!);
    }
    const turno = (await pool.query('SELECT escalado_en, motivo_escalado FROM turno WHERE id = $1', [id.t2])).rows[0];
    expect(turno.escalado_en).not.toBeNull();
    // Criterio de F1-33: sin motivo (ausente, vacío, espacios o demasiado corto) es imposible asignar a mano.
    for (const cuerpo of [
      { prestadorId: id.odalys },
      { prestadorId: id.odalys, motivo: '' },
      { prestadorId: id.odalys, motivo: '      ' },
      { prestadorId: id.odalys, motivo: 'ok' },
    ]) {
      const sin = await pedir('POST', `/turnos/${id.t2}/asignar`, 'coord', cuerpo);
      expect(sin.statusCode).toBe(400);
    }
    const tras = (await pool.query('SELECT prestador_id FROM turno WHERE id = $1', [id.t2])).rows[0];
    expect(tras.prestador_id).toBeNull();
    expect((await pool.query(`SELECT 1 FROM auditoria WHERE accion = 'asignacion_manual'`)).rows).toHaveLength(0);
    const r = await pedir('POST', `/turnos/${id.t2}/asignar`, 'coord', {
      prestadorId: id.odalys,
      motivo: 'Conoce a la paciente; aceptó por teléfono',
    });
    expect(r.json()).toEqual({ estado: 'asignado' });
    const aud = await pool.query(`SELECT accion FROM auditoria WHERE accion = 'asignacion_manual'`);
    expect(aud.rows).toHaveLength(1);
    // F1-23: aviso crítico de asignación por push y SMS al cliente y a la prestadora asignada a mano.
    const avisos = (
      await pool.query<{ usuario_id: string; canal: string; plantilla: string }>(
        `SELECT n.usuario_id, n.canal, n.plantilla FROM notificacion n JOIN turno t ON t.solicitud_id::text = n.referencia
         WHERE t.id = $1 AND n.evento = 'asignacion' ORDER BY n.plantilla, n.canal`,
        [id.t2],
      )
    ).rows;
    expect(avisos.map((a) => [a.plantilla, a.canal])).toEqual([
      ['asignacionCliente', 'push'],
      ['asignacionCliente', 'sms'],
      ['asignacionPrestador', 'push'],
      ['asignacionPrestador', 'sms'],
    ]);
    expect(avisos.filter((a) => a.plantilla === 'asignacionPrestador').every((a) => a.usuario_id === id.odalys)).toBe(
      true,
    );
    expect(
      (await pedir('POST', `/turnos/${id.t2}/asignar`, 'coord', { prestadorId: id.mayra, motivo: 'otra vez' })).json(),
    ).toEqual({ error: 'turno_ya_asignado' });
  });

  it('concurrencia: 100 ofertas solapadas aceptadas a la vez por la misma persona → una sola asignación', async () => {
    await usuario('rosa', ['prestador']);
    await pool.query(
      `INSERT INTO prestador (usuario_id, nombre, sexo, tipo, estado, antecedentes_verificados) VALUES ($1, 'Rosa', 'mujer', 'enfermeria', 'aprobado', true)`,
      [id.rosa],
    );
    const base = (await pool.query('SELECT * FROM solicitud WHERE id = $1', [id.s1])).rows[0];
    const inicio = instanteHabana(fecha(10), 20);
    const ofertas: string[] = [];
    for (let i = 0; i < 100; i++) {
      const s = await pool.query<{ id: string }>(
        `INSERT INTO solicitud (cliente_id, paciente_id, servicio, modalidad, municipio, lugar_cifrado, preferencia_sexo, urgente, forma_pago,
            precio_centavos, precio_detalle, estado)
         VALUES ($1, $2, $3, 'turno_12', $4, $5, 'indiferente', false, 'tarjeta', 5400, '{}', 'ofertada') RETURNING id`,
        [base.cliente_id, base.paciente_id, base.servicio, base.municipio, base.lugar_cifrado],
      );
      const tr = await pool.query<{ id: string }>(
        'INSERT INTO turno (solicitud_id, inicio, fin) VALUES ($1, $2, $3) RETURNING id',
        [s.rows[0]!.id, new Date(inicio + (i % 5) * HORA), new Date(inicio + (i % 5) * HORA + 12 * HORA)],
      );
      const o = await pool.query<{ id: string }>(
        `INSERT INTO oferta (turno_id, prestador_id, orden, vence_en) VALUES ($1, $2, 1, now() + interval '1 hour') RETURNING id`,
        [tr.rows[0]!.id, id.rosa],
      );
      ofertas.push(o.rows[0]!.id);
    }
    const resultados = await Promise.allSettled(ofertas.map((o) => asignacion.aceptar(yo('rosa'), o)));
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const asignados = await pool.query(`SELECT count(*)::int AS n FROM turno WHERE prestador_id = $1`, [id.rosa]);
    expect(asignados.rows[0].n).toBe(1);
  }, 120_000);

  it('concurrencia: 20 llamadas simultáneas para ofrecer el mismo turno → una sola oferta pendiente', async () => {
    const { turnoId } = await solicitudBuscando(12);
    await pool.query(`UPDATE oferta SET respuesta = 'anulada' WHERE turno_id = $1 AND respuesta IS NULL`, [turnoId]);
    await Promise.all(Array.from({ length: 20 }, () => asignacion.ofrecerSiguiente(turnoId)));
    const pendientes = await pool.query(
      'SELECT count(*)::int AS n FROM oferta WHERE turno_id = $1 AND respuesta IS NULL',
      [turnoId],
    );
    expect(pendientes.rows[0].n).toBe(1);
  }, 60_000);

  it('efectivo: quien debe comisiones por encima del límite no recibe ofertas en efectivo (lo lee del libro)', async () => {
    await pool.query(
      `UPDATE servicio_catalogo SET admite_efectivo = true WHERE codigo = 'cuidados_basicos_enfermeria'`,
    );
    const deudoras = (
      await pool.query<{ usuario_id: string }>('SELECT usuario_id FROM prestador WHERE usuario_id <> $1', [id.odalys])
    ).rows.map((r) => r.usuario_id);
    for (const p of deudoras)
      await app.get(ContabilidadServicio).ajuste({
        clave: `deuda-${p}`,
        motivo: 'Deuda de efectivo de prueba',
        creadoPor: id.coord!,
        lineas: [
          { cuenta: ContabilidadServicio.deuda(p), importe: 5000 },
          { cuenta: 'ajustes', importe: -5000 },
        ],
      });
    const r = await pedir('POST', '/solicitudes', 'ana', {
      pacienteId,
      servicio: 'cuidados_basicos_enfermeria',
      modalidad: 'turno_12',
      inicio: new Date(instanteHabana(fecha(20), 9)).toISOString(),
      lugar: {
        tipo: 'domicilio',
        direccion: { calle: 'Línea', numero: '502', municipio: 'Plaza de la Revolución', provincia: 'La Habana' },
      },
      preferenciaSexo: 'mujer',
      formaPago: 'efectivo',
    });
    expect(r.statusCode, r.body).toBe(201);
    const sid = r.json().id;
    await pedir('POST', `/solicitudes/${sid}/confirmar`, 'ana');
    await pedir('POST', `/solicitudes/${sid}/transicion`, 'coord', { a: 'buscando', motivo: 'Llamada hecha (prueba)' });
    const turno = (await pool.query<{ id: string }>('SELECT id FROM turno WHERE solicitud_id = $1', [sid])).rows[0]!.id;
    expect((await ofertaPendiente(turno))?.prestador_id).toBe(id.odalys);
    const registro = await pool.query('SELECT descartes FROM registro_asignacion WHERE turno_id = $1', [turno]);
    expect(JSON.stringify(registro.rows)).toContain('deuda_efectivo');
  }, 60_000);

  it('agenda del prestador: sus turnos de los próximos 14 días con la dirección; nadie más los ve', async () => {
    // La que aceptó el primer turno (dentro de 3 días) lo ve con la dirección en una línea.
    const quien = nombreDe(id.asignada!);
    const r = await pedir('GET', '/prestadores/yo/agenda', quien);
    expect(r.statusCode).toBe(200);
    const agenda: Array<Record<string, unknown>> = r.json();
    const t1 = agenda.find((x) => x.id === id.t1);
    expect(t1).toMatchObject({
      solicitudId: id.s1,
      servicio: 'cuidados_basicos_enfermeria',
      estado: 'asignado',
      municipio: 'Plaza de la Revolución',
      direccion: 'Línea No. 502, Plaza de la Revolución',
    });
    expect(Object.keys(t1!)).not.toContain('lugar_cifrado');
    expect((t1!.servicioNombre as Record<string, string>)['es-CU']).toBeTypeOf('string');
    // Fuera de la agenda: lo que empieza dentro de más de 14 días, lo ya terminado y lo cancelado.
    const base = (await pool.query('SELECT inicio FROM turno WHERE id = $1', [id.t1])).rows[0].inicio as Date;
    const extra = async (inicioMs: number, estado: string) =>
      (
        await pool.query<{ id: string }>(
          `INSERT INTO turno (solicitud_id, inicio, fin, prestador_id, estado) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [id.s1, new Date(inicioMs), new Date(inicioMs + 12 * HORA), id.asignada, estado],
        )
      ).rows[0]!.id;
    const lejos = await extra(Date.now() + 15 * 24 * HORA, 'asignado');
    const pasado = await extra(Date.now() - 30 * HORA, 'asignado');
    const cancelado = await extra(base.getTime() + 24 * HORA, 'cancelado');
    const enCurso = await extra(Date.now() - 2 * HORA, 'en_curso');
    const ids = (
      (await pedir('GET', '/prestadores/yo/agenda', quien)).json() as Array<{ id: string; inicio: string }>
    ).map((x) => x.id);
    expect(ids).toContain(id.t1);
    expect(ids).toContain(enCurso); // empezó hace 2 h y aún no termina
    for (const fuera of [lejos, pasado, cancelado]) expect(ids).not.toContain(fuera);
    expect(ids.indexOf(enCurso)).toBeLessThan(ids.indexOf(id.t1!)); // en orden de inicio
    // Otra prestadora no ve los turnos ajenos; un cliente no tiene agenda de prestador.
    const otra = ['mayra', 'yanet', 'odalys'].find((n) => id[n] !== id.asignada)!;
    const ajena = (await pedir('GET', '/prestadores/yo/agenda', otra)).json() as Array<{ id: string }>;
    expect(ajena.map((x) => x.id)).not.toContain(id.t1);
    expect((await pedir('GET', '/prestadores/yo/agenda', 'ana')).statusCode).toBe(403);
    expect((await pedir('GET', '/prestadores/yo/agenda')).statusCode).toBe(401);
    await pool.query('DELETE FROM turno WHERE id = ANY($1)', [[lejos, pasado, cancelado, enCurso]]);
  });

  it('antecedentes (D-121): sin presentarlos al terminar los 90 días no recibe ofertas nuevas; el último día aún vale', async () => {
    const hoy = localHabana(Date.now()).fecha;
    await pool.query(
      `UPDATE prestador SET antecedentes_verificados = NULL, antecedentes_limite = CASE WHEN usuario_id = $1 THEN $2::date
         ELSE $2::date - 1 END WHERE usuario_id = ANY ($3)`,
      [id.odalys, hoy, [id.mayra, id.yanet, id.odalys]],
    );
    const { turnoId } = await solicitudBuscando(25, 9);
    expect((await ofertaPendiente(turnoId))?.prestador_id).toBe(id.odalys);
    const descartes = async (turno: string) =>
      (
        (await pool.query('SELECT descartes FROM registro_asignacion WHERE turno_id = $1 ORDER BY id', [turno])).rows[0]
          .descartes as Array<{ prestadorId: string; motivos: string[] }>
      )
        .filter((d) => d.motivos.includes('antecedentes_sin_presentar'))
        .map((d) => nombreDe(d.prestadorId))
        .sort();
    expect(await descartes(turnoId)).toEqual(['mayra', 'yanet']);
    // Uno subido y aún sin revisar cuenta como presentado: vuelve a recibir ofertas.
    await pool.query(
      `INSERT INTO documento_verificacion (prestador_id, tipo, archivo_ruta, tipo_mime) VALUES ($1, 'antecedentes_penales', 'x', 'application/pdf')`,
      [id.yanet],
    );
    const segundo = await solicitudBuscando(27, 9);
    expect(await descartes(segundo.turnoId)).toEqual(['mayra']);
  }, 60_000);
});
