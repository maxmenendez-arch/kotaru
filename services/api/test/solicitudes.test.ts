import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { instanteHabana, localHabana, sumarDias } from '@e24/config';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { ConfiguracionServicio } from '../src/configuracion/configuracion.servicio';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import { ESTADOS, TRANSICIONES, puedeTransitar } from '../src/solicitudes/maquina';
import { turnosDe } from '../src/solicitudes/solicitudes.servicio';

describe('máquina de estados de la solicitud', () => {
  it('sigue el camino normal', () => {
    const camino = [
      'borrador',
      'pendiente_pago',
      'buscando',
      'ofertada',
      'asignada',
      'confirmada',
      'en_curso',
      'completada',
      'calificada',
    ] as const;
    const actores = [
      'cliente',
      'sistema',
      'sistema',
      'prestador',
      'prestador',
      'prestador',
      'prestador',
      'sistema',
    ] as const;
    for (let i = 0; i < camino.length - 1; i++)
      expect(puedeTransitar(camino[i]!, camino[i + 1]!, actores[i]!), camino[i]).toBe(true);
  });

  it('prohíbe saltos y actores equivocados', () => {
    expect(puedeTransitar('borrador', 'asignada', 'coordinador')).toBe(false);
    expect(puedeTransitar('en_curso', 'cancelada_cliente', 'cliente')).toBe(false);
    expect(puedeTransitar('pendiente_pago', 'buscando', 'cliente')).toBe(false); // el pago lo confirma el servidor, no el cliente
    expect(puedeTransitar('reembolsada', 'buscando', 'coordinador')).toBe(false);
    expect(puedeTransitar('asignada', 'no_presentado', 'sistema')).toBe(true);
  });

  it('solo menciona estados que existen', () => {
    for (const [de, destinos] of Object.entries(TRANSICIONES)) {
      expect(ESTADOS).toContain(de);
      for (const a of Object.keys(destinos ?? {})) expect(ESTADOS).toContain(a);
    }
  });

  it('turnos por modalidad: visita, turno y plan de 7 días', () => {
    const inicio = '2027-03-01T20:00:00-04:00';
    expect(turnosDe({ modalidad: 'visita', inicio, duracionHoras: 1.5 })[0]!.fin - Date.parse(inicio)).toBe(
      1.5 * 3_600_000,
    );
    expect(turnosDe({ modalidad: 'turno_12', inicio })).toHaveLength(1);
    const plan = turnosDe({ modalidad: 'plan_7', inicio, turnoHoras: 12 });
    expect(plan).toHaveLength(7);
    expect(plan[6]!.inicio - plan[0]!.inicio).toBe(6 * 86_400_000);
  });
});

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('solicitudes con precio cerrado (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};
  let pacienteId: string;

  const pedir = (method: 'GET' | 'POST' | 'PUT', ruta: string, quien?: string, payload?: object) =>
    app.inject({
      method,
      url: `/api/v1${ruta}`,
      payload,
      headers: quien ? { authorization: `Bearer ${t[quien]}` } : {},
    });
  // Mañana a las 20:00 en La Habana (programado, sin recargo de urgencia).
  const manana = (hora = 20) =>
    new Date(instanteHabana(sumarDias(localHabana(Date.now()).fecha, 2), hora)).toISOString();
  const lugar = {
    tipo: 'domicilio',
    direccion: {
      calle: 'Calle 23',
      entreCalles: ['L', 'M'],
      reparto: 'Vedado',
      municipio: 'Plaza de la Revolución',
      provincia: 'La Habana',
    },
  };
  const base = (cambios: object = {}) => ({
    pacienteId,
    servicio: 'cuidados_basicos_enfermeria',
    modalidad: 'turno_12',
    inicio: manana(),
    lugar,
    preferenciaSexo: 'mujer',
    formaPago: 'tarjeta',
    ...cambios,
  });

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 's'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await app.get(ConfiguracionServicio).sembrar();
    await pool.query(
      `UPDATE servicio_catalogo SET base_legal = 'Autorización de prueba', activo = true WHERE codigo = 'cuidados_basicos_enfermeria'`,
    );
    for (const [nombre, roles] of [
      ['ana', ['cliente']],
      ['otro', ['cliente']],
      ['coord', ['coordinador']],
      ['enfermera', ['prestador']],
    ] as const) {
      const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, email) VALUES ($1, $2) RETURNING id', [
        roles,
        `${nombre}@e24.test`,
      ]);
      id[nombre] = r.rows[0]!.id;
      t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, [...roles], { mfa: true })).acceso;
    }
    await pool.query(
      `INSERT INTO prestador (usuario_id, nombre, sexo, tipo, estado) VALUES ($1, 'Yanet', 'mujer', 'enfermeria', 'aprobado')`,
      [id.enfermera],
    );
    const p = await pedir('POST', '/pacientes', 'ana', {
      nombre: 'Caridad Pérez',
      sexo: 'mujer',
      salud: { movilidad: 'encamado' },
    });
    pacienteId = p.json().id;
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('cotiza sin sesión con el precio cerrado', async () => {
    const r = await pedir('POST', '/solicitudes/cotizar', undefined, {
      servicio: 'cuidados_basicos_enfermeria',
      modalidad: 'turno_12',
      inicio: manana(),
    });
    expect(r.json()).toMatchObject({ urgente: false, precio: { totalUsd: 54, horasNoche: 12 } });
    // El resumen enseña la política de cancelación antes de crear la solicitud (F1-30).
    expect(r.json().politicaCancelacion).toHaveLength(3);
  });

  it('crea en borrador con precio, turnos y lugar cifrado; registra la transición', async () => {
    const r = await pedir('POST', '/solicitudes', 'ana', base());
    expect(r.statusCode).toBe(201);
    const s = r.json();
    expect(s).toMatchObject({ estado: 'borrador', urgente: false, precio: { totalUsd: 54 } });
    expect(s.politicaCancelacion).toHaveLength(3);
    id.solicitud = s.id;
    const fila = await pool.query('SELECT lugar_cifrado FROM solicitud WHERE id = $1', [s.id]);
    expect(fila.rows[0].lugar_cifrado).not.toContain('Calle 23');
    const det = (await pedir('GET', `/solicitudes/${s.id}`, 'ana')).json();
    expect(det.lugar.direccion.calle).toBe('Calle 23');
    expect(det.historial).toMatchObject([{ de: null, a: 'borrador', actor: 'cliente' }]);
    // pertenencia: GET /solicitudes/:id
    expect((await pedir('GET', `/solicitudes/${s.id}`, 'otro')).statusCode).toBe(404);
    expect((await pedir('GET', `/solicitudes/${s.id}`, 'coord')).statusCode).toBe(200);
  });

  it('es urgente (con recargo) si empieza en menos de 6 h', async () => {
    const pronto = new Date(Date.now() + 2 * 3_600_000).toISOString();
    const r = await pedir(
      'POST',
      '/solicitudes',
      'ana',
      base({ inicio: pronto, modalidad: 'visita', duracionHoras: 2 }),
    );
    expect(r.json()).toMatchObject({ urgente: true });
    expect(r.json().precio.lineas.map((l: { concepto: string }) => l.concepto)).toContain('recargo_urgente');
  });

  it('rechaza servicios inactivos, zonas sin servicio, pacientes ajenos e inicios imposibles', async () => {
    // Desde la migración 0033 los dos servicios vienen activos (D-96): se desactiva uno para la prueba.
    await pool.query(`UPDATE servicio_catalogo SET activo = false WHERE codigo = 'acompanamiento_cuidado'`);
    expect((await pedir('POST', '/solicitudes', 'ana', base({ servicio: 'acompanamiento_cuidado' }))).json()).toEqual({
      error: 'servicio_no_disponible',
    });
    const cotorroMatanzas = {
      ...lugar,
      direccion: { ...lugar.direccion, municipio: 'Cárdenas', provincia: 'Matanzas' },
    };
    expect((await pedir('POST', '/solicitudes', 'ana', base({ lugar: cotorroMatanzas }))).json()).toEqual({
      error: 'zona_sin_servicio',
    });
    expect((await pedir('POST', '/solicitudes', 'otro', base())).json()).toEqual({ error: 'paciente_no_encontrado' });
    expect((await pedir('POST', '/solicitudes', 'ana', base({ inicio: new Date().toISOString() }))).json()).toEqual({
      error: 'inicio_demasiado_pronto',
    });
    expect((await pedir('POST', '/solicitudes', 'ana', base({ modalidad: 'visita' }))).statusCode).toBe(400);
  });

  it('aplica las reglas de efectivo y explica por qué no', async () => {
    const plan = await pedir(
      'POST',
      '/solicitudes',
      'ana',
      base({ modalidad: 'plan_7', turnoHoras: 12, formaPago: 'efectivo' }),
    );
    expect(plan.json()).toEqual({ error: 'efectivo_no_permitido', motivo: 'plan_exige_tarjeta' });
    // Turno de 24 h: 12×3,50 + 12×4,50 = 96 USD > 60 USD.
    const caro = await pedir(
      'POST',
      '/solicitudes',
      'ana',
      base({ modalidad: 'turno_24', inicio: manana(8), formaPago: 'efectivo' }),
    );
    expect(caro.json()).toEqual({ error: 'efectivo_no_permitido', motivo: 'importe_excede_efectivo' });
    const ok = await pedir(
      'POST',
      '/solicitudes',
      'ana',
      base({ modalidad: 'turno_8', inicio: manana(9), formaPago: 'efectivo' }),
    );
    expect(ok.statusCode).toBe(201);
    // Cliente nuevo en efectivo: espera la llamada de la coordinación.
    expect((await pedir('POST', `/solicitudes/${ok.json().id}/confirmar`, 'ana')).json()).toEqual({
      estado: 'pendiente_pago',
      requiereLlamada: true,
    });
  });

  it('confirmar con tarjeta deja la solicitud pendiente de pago; el cliente no puede marcarla pagada', async () => {
    expect((await pedir('POST', `/solicitudes/${id.solicitud}/confirmar`, 'ana')).json()).toEqual({
      estado: 'pendiente_pago',
      requiereLlamada: false,
    });
    expect((await pedir('POST', `/solicitudes/${id.solicitud}/confirmar`, 'ana')).json()).toMatchObject({
      error: 'transicion_no_permitida',
    });
  });

  it('la coordinación mueve estados con motivo y dentro de la tabla', async () => {
    expect(
      (
        await pedir('POST', `/solicitudes/${id.solicitud}/transicion`, 'coord', {
          a: 'buscando',
          motivo: 'Pago verificado por teléfono',
        })
      ).json(),
    ).toEqual({
      estado: 'buscando',
    });
    expect(
      (await pedir('POST', `/solicitudes/${id.solicitud}/transicion`, 'coord', { a: 'completada', motivo: 'atajo' }))
        .statusCode,
    ).toBe(409);
    expect(
      (await pedir('POST', `/solicitudes/${id.solicitud}/transicion`, 'ana', { a: 'buscando', motivo: 'yo mismo' }))
        .statusCode,
    ).toBe(403);
  });

  it('el prestador ve la ficha de salud solo con un turno activo con ese paciente', async () => {
    expect((await pedir('GET', `/pacientes/${pacienteId}`, 'enfermera')).statusCode).toBe(404);
    await pool.query(`UPDATE turno SET prestador_id = $1, estado = 'asignado' WHERE solicitud_id = $2`, [
      id.enfermera,
      id.solicitud,
    ]);
    expect((await pedir('GET', `/pacientes/${pacienteId}`, 'enfermera')).statusCode).toBe(200);
    await pool.query(`UPDATE turno SET estado = 'completado' WHERE solicitud_id = $1`, [id.solicitud]);
    expect((await pedir('GET', `/pacientes/${pacienteId}`, 'enfermera')).statusCode).toBe(404);
    await pool.query(`UPDATE turno SET estado = 'pendiente', prestador_id = NULL WHERE solicitud_id = $1`, [
      id.solicitud,
    ]);
  });

  it('cancelar con más de 24 h ya pagado no retiene nada; queda todo registrado', async () => {
    const r = await pedir('POST', `/solicitudes/${id.solicitud}/cancelar`, 'ana', {
      motivo: 'Le dieron el alta antes',
    });
    expect(r.json()).toMatchObject({ estado: 'cancelada_cliente', cargoCentavos: 0, reembolsoCentavos: 5400 });
    const det = (await pedir('GET', `/solicitudes/${id.solicitud}`, 'ana')).json();
    expect(det.historial.map((h: { a: string }) => h.a)).toEqual([
      'borrador',
      'pendiente_pago',
      'buscando',
      'cancelada_cliente',
    ]);
    expect(det.turnos.every((x: { estado: string }) => x.estado === 'cancelado')).toBe(true);
  });

  it('cancelar con menos de 3 h retiene el 100 % y compensa al prestador con la mitad', async () => {
    const pronto = new Date(Date.now() + 2 * 3_600_000).toISOString();
    const s = (
      await pedir('POST', '/solicitudes', 'ana', base({ inicio: pronto, modalidad: 'visita', duracionHoras: 2 }))
    ).json();
    await pedir('POST', `/solicitudes/${s.id}/confirmar`, 'ana');
    await pedir('POST', `/solicitudes/${s.id}/transicion`, 'coord', { a: 'buscando', motivo: 'Pago verificado' });
    const c = (await pedir('POST', `/solicitudes/${s.id}/cancelar`, 'ana', { motivo: 'Cambio de planes' })).json();
    expect(c.cargoCentavos).toBe(s.precio.totalCentavos);
    expect(c.compensacionPrestadorCentavos).toBe(Math.round(s.precio.totalCentavos / 2));
  });
});
