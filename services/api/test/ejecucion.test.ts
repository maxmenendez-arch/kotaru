import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { instanteHabana, localHabana, sumarDias } from '@e24/config';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { ConfiguracionServicio } from '../src/configuracion/configuracion.servicio';
import { migrar } from '../src/db/migrar';
import {
  EjecucionServicio,
  generarCodigo,
  horaRegistro,
  minutosEntre,
  precioHorasExtra,
} from '../src/ejecucion/ejecucion.servicio';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;
const MIN = 60_000;
const HORA = 60 * MIN;

describe('check-in y check-out: reglas puras', () => {
  it('el código tiene siempre 4 dígitos', () => {
    for (let i = 0; i < 200; i++) expect(generarCodigo()).toMatch(/^[0-9]{4}$/);
  });
  it('la hora del teléfono cuenta si es creíble; si no, la de llegada', () => {
    const recibido = Date.parse('2026-12-11T15:00:00Z');
    const desde = recibido - 3 * HORA;
    expect(horaRegistro(undefined, recibido, desde)).toBe(recibido);
    expect(horaRegistro('2026-12-11T14:40:00Z', recibido, desde)).toBe(recibido - 20 * MIN);
    expect(horaRegistro('2026-12-11T15:01:00Z', recibido, desde)).toBe(recibido); // reloj algo adelantado
    expect(horaRegistro('2026-12-11T16:00:00Z', recibido, desde)).toBe(recibido); // en el futuro: no
    expect(horaRegistro('2026-12-11T10:00:00Z', recibido, desde)).toBe(recibido); // antes de lo posible: no
  });
  it('minutos reales y precio de las horas extra', () => {
    expect(minutosEntre(0, 8 * HORA + 29_000)).toBe(480);
    expect(minutosEntre(10, 0)).toBe(0);
    // Turno de 12 h a 60 USD: 60 min extra = 5 USD.
    expect(precioHorasExtra(6000, 1, 720, 60)).toBe(500);
    expect(precioHorasExtra(42_000, 7, 720, 90)).toBe(750);
    expect(precioHorasExtra(6000, 0, 720, 60)).toBe(0);
  });
});

describe.skipIf(!url)('check-in y check-out (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  let ejecucion: EjecucionServicio;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};
  let pacienteId: string;

  const pedir = (method: 'GET' | 'POST', ruta: string, quien?: string, payload?: object, clave?: string) =>
    app.inject({
      method,
      url: `/api/v1${ruta}`,
      payload,
      headers: {
        ...(quien ? { authorization: `Bearer ${t[quien]}` } : {}),
        ...(clave ? { 'idempotency-key': clave } : {}),
      },
    });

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
  }

  /** Turno de 12 h ya confirmado por `quien`, que empezó hace `haceMin` minutos. */
  async function turnoConfirmado(quien: string, haceMin: number, estadoTurno = 'confirmado') {
    const r = await pedir('POST', '/solicitudes', 'ana', {
      pacienteId,
      servicio: 'cuidados_basicos_enfermeria',
      modalidad: 'turno_12',
      inicio: new Date(instanteHabana(sumarDias(localHabana(Date.now()).fecha, 2), 20)).toISOString(),
      lugar: {
        tipo: 'domicilio',
        direccion: { calle: 'Línea', numero: '502', municipio: 'Plaza de la Revolución', provincia: 'La Habana' },
      },
      preferenciaSexo: 'mujer',
      formaPago: 'tarjeta',
    });
    const sid = r.json().id as string;
    const inicio = Date.now() - haceMin * MIN;
    const tr = await pool.query<{ id: string }>(
      `UPDATE turno SET prestador_id = $2, estado = $3, inicio = $4, fin = $5, asignado_en = $4::timestamptz - interval '1 day'
        WHERE solicitud_id = $1 RETURNING id`,
      [sid, id[quien], estadoTurno, new Date(inicio), new Date(inicio + 12 * HORA)],
    );
    await pool.query(`UPDATE solicitud SET estado = $2 WHERE id = $1`, [
      sid,
      estadoTurno === 'confirmado' ? 'confirmada' : 'asignada',
    ]);
    return { sid, turnoId: tr.rows[0]!.id, inicio };
  }

  const codigoDe = async (turnoId: string) =>
    (await pedir('GET', `/turnos/${turnoId}/codigo-checkin`, 'ana')).json().codigo as string;
  const fila = async (turnoId: string) =>
    (
      await pool.query(
        `SELECT estado, checkin_en, checkin_ubicacion, checkin_intentos_fallidos, checkout_en, minutos_reales,
                checkout_confirmado_en, checkout_conforme, alerta_retraso_en FROM turno WHERE id = $1`,
        [turnoId],
      )
    ).rows[0]!;
  const estadoSolicitud = async (sid: string) =>
    (await pool.query<{ estado: string }>('SELECT estado FROM solicitud WHERE id = $1', [sid])).rows[0]!.estado;
  const transiciones = async (sid: string, a: string) =>
    (await pool.query('SELECT 1 FROM transicion_solicitud WHERE solicitud_id = $1 AND a = $2', [sid, a])).rowCount;
  const avisos = async (usuarioId: string, plantilla: string) =>
    (
      await pool.query<{ canal: string }>(
        'SELECT canal FROM notificacion WHERE usuario_id = $1 AND plantilla = $2 ORDER BY canal',
        [usuarioId, plantilla],
      )
    ).rows.map((r) => r.canal);

  beforeAll(async () => {
    pool = new Pool({ connectionString: url, max: 20 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'a'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    ejecucion = app.get(EjecucionServicio);
    await app.get(ConfiguracionServicio).sembrar();
    await pool.query(
      `UPDATE servicio_catalogo SET base_legal = 'Autorización de prueba', activo = true WHERE codigo = 'cuidados_basicos_enfermeria'`,
    );
    await usuario('ana', ['cliente']);
    await usuario('coord', ['coordinador']);
    await usuario('hija', ['observador']);
    await usuario('extrano', ['observador']);
    for (const n of ['mayra', 'yanet']) await prestadora(n);
    pacienteId = (
      await pedir('POST', '/pacientes', 'ana', { nombre: 'Caridad', sexo: 'mujer', salud: { movilidad: 'encamado' } })
    ).json().id;
    await pool.query(
      `INSERT INTO familiar_observador (paciente_id, destino, invitado_por, estado, usuario_id, aceptado_en)
       VALUES ($1, 'hija@e24.test', $2, 'activo', $3, now())`,
      [pacienteId, id.ana, id.hija],
    );
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('criterio: repetir un check-in sin conexión no lo duplica', async () => {
    const { sid, turnoId, inicio } = await turnoConfirmado('mayra', 5);
    const codigo = await codigoDe(turnoId);
    expect(codigo).toMatch(/^[0-9]{4}$/);
    expect(await codigoDe(turnoId)).toBe(codigo); // el mismo código cada vez

    // Hecho sin conexión 3 min después del inicio; el teléfono lo manda varias veces al recuperar la red.
    const registradoEn = new Date(inicio + 3 * MIN).toISOString();
    const cuerpo = { codigo, ubicacion: { lat: 23.1365, lon: -82.3966, precision: 25 }, registradoEn };
    const r1 = await pedir('POST', `/prestadores/yo/turnos/${turnoId}/checkin`, 'mayra', cuerpo, 'movil-checkin-0001');
    expect(r1.statusCode).toBe(200);
    expect(r1.json()).toEqual({ estado: 'en_curso', checkinEn: registradoEn });
    const r2 = await pedir('POST', `/prestadores/yo/turnos/${turnoId}/checkin`, 'mayra', cuerpo, 'movil-checkin-0001');
    expect(r2.statusCode).toBe(200);
    expect(r2.json()).toEqual(r1.json());
    // Con otra clave (p. ej. la app se reinstaló) tampoco se duplica: devuelve el check-in que ya existe.
    const r3 = await pedir('POST', `/prestadores/yo/turnos/${turnoId}/checkin`, 'mayra', cuerpo, 'movil-checkin-0002');
    expect(r3.json()).toEqual(r1.json());

    const f = await fila(turnoId);
    expect(f.estado).toBe('en_curso');
    expect(f.checkin_en.toISOString()).toBe(registradoEn);
    expect(f.checkin_ubicacion).toEqual({ lat: 23.1365, lon: -82.3966, precision: 25 });
    expect(await estadoSolicitud(sid)).toBe('en_curso');
    expect(await transiciones(sid, 'en_curso')).toBe(1);
    expect(await avisos(id.ana!, 'checkinCliente')).toEqual(['push']);
    expect((await pool.query('SELECT 1 FROM operacion_movil WHERE usuario_id = $1', [id.mayra])).rowCount).toBe(2);

    // Ya en curso no hay alerta de retraso.
    expect((await ejecucion.alertarRetrasos(inicio + 20 * MIN)).alertas).toBe(0);
  });

  it('código: sin clave 400, otra persona 403, código malo cuenta y bloquea; la coordinación lo regenera', async () => {
    const { turnoId } = await turnoConfirmado('mayra', 2);
    const codigo = await codigoDe(turnoId);
    const malo = codigo === '0000' ? '1111' : '0000';
    const ruta = `/prestadores/yo/turnos/${turnoId}/checkin`;
    expect((await pedir('POST', ruta, 'mayra', { codigo })).statusCode).toBe(400); // sin Idempotency-Key
    // pertenencia: POST /prestadores/yo/turnos/:id/checkin
    expect((await pedir('POST', ruta, 'yanet', { codigo }, 'yanet-clave-0001')).statusCode).toBe(403);
    expect((await pedir('GET', `/turnos/${turnoId}/codigo-checkin`, 'yanet')).statusCode).toBe(403);
    // pertenencia: GET /turnos/:id/codigo-checkin
    expect([403, 404]).toContain((await pedir('GET', `/turnos/${turnoId}/codigo-checkin`, 'extrano')).statusCode);
    for (let i = 1; i <= 5; i++) {
      const r = await pedir('POST', ruta, 'mayra', { codigo: malo }, `malo-${i}-000000`);
      expect(r.statusCode).toBe(400);
      expect(r.json().error).toBe('codigo_incorrecto');
    }
    expect((await fila(turnoId)).checkin_intentos_fallidos).toBe(5);
    const bloqueado = await pedir('POST', ruta, 'mayra', { codigo }, 'bueno-tras-bloqueo');
    expect(bloqueado.statusCode).toBe(409);
    expect(bloqueado.json().error).toBe('codigo_bloqueado');
    // El cliente no puede regenerar; la coordinación sí, y lo dicta por teléfono.
    expect((await pedir('GET', `/turnos/${turnoId}/codigo-checkin?regenerar=1`, 'ana')).statusCode).toBe(403);
    const regenerado = (await pedir('GET', `/turnos/${turnoId}/codigo-checkin?regenerar=1`, 'coord')).json();
    expect(regenerado.regenerado).toBe(true);
    const nuevo = regenerado.codigo as string;
    // La coordinación que regenera queda auditada (F1-47); el cliente que lo lee, no.
    const aud = await pool.query(
      `SELECT accion, actor_rol FROM auditoria WHERE entidad = 'turno' AND entidad_id = $1 AND accion LIKE 'codigo_checkin_%'`,
      [turnoId],
    );
    expect(aud.rows).toEqual([{ accion: 'codigo_checkin_regenerado', actor_rol: 'coordinador' }]);
    // La misma clave que falló se puede reintentar: un fallo no guarda respuesta.
    const ok = await pedir('POST', ruta, 'mayra', { codigo: nuevo }, 'bueno-tras-bloqueo');
    expect(ok.statusCode).toBe(200);
    expect((await fila(turnoId)).estado).toBe('en_curso');
  });

  it('un turno aceptado dentro del plazo (aún «asignado») también hace check-in y la solicitud pasa a en curso', async () => {
    const { sid, turnoId } = await turnoConfirmado('yanet', 1, 'asignado');
    const codigo = await codigoDe(turnoId);
    const r = await pedir('POST', `/prestadores/yo/turnos/${turnoId}/checkin`, 'yanet', { codigo }, 'yanet-asig-0001');
    expect(r.statusCode).toBe(200);
    expect(await estadoSolicitud(sid)).toBe('en_curso');
    // Seguimiento del cliente (F1-31): ficha del prestador asignado sin teléfono ni email.
    const det = (await pedir('GET', `/solicitudes/${sid}`, 'ana')).json();
    const turno = det.turnos.find((x: { id: string }) => x.id === turnoId);
    expect(turno.prestador).toEqual({
      nombre: 'yanet',
      tipo: 'enfermeria',
      certificaciones: ['titulo_enfermeria'],
      calificacionMedia: null,
      serviciosCompletados: 0,
      antecedentesVerificados: true,
    });
    expect(JSON.stringify(det.turnos)).not.toMatch(/telefono|email|@/);
    // La bitácora de la vista de seguimiento necesita el paciente; el check-out aún no existe.
    expect(det.pacienteId).toMatch(/^[0-9a-f-]{36}$/);
    expect(turno).toMatchObject({ checkoutEn: null, checkoutConfirmado: false });
  });

  it('más de 15 min sin check-in: alerta a la coordinación y aviso al cliente, una sola vez', async () => {
    const tarde = await turnoConfirmado('yanet', 20);
    const aTiempo = await turnoConfirmado('mayra', 10);
    const r = await ejecucion.alertarRetrasos();
    expect(r.alertas).toBe(1);
    expect((await fila(tarde.turnoId)).alerta_retraso_en).not.toBeNull();
    expect((await fila(aTiempo.turnoId)).alerta_retraso_en).toBeNull();
    const alerta = await pool.query(
      `SELECT mensaje FROM alerta_operaciones WHERE tipo = 'retraso_checkin' AND referencia = $1`,
      [tarde.turnoId],
    );
    expect(alerta.rows[0].mensaje).toContain('15 min');
    expect(await avisos(id.ana!, 'retrasoCliente')).toEqual(['push']);
    expect((await ejecucion.alertarRetrasos()).alertas).toBe(0); // no se repite
    const lista = await pedir('GET', '/turnos/retrasos', 'coord');
    expect(lista.json().map((x: { turnoId: string }) => x.turnoId)).toContain(tarde.turnoId);
    expect((await pedir('GET', '/turnos/retrasos', 'ana')).statusCode).toBe(403);
  });

  it('check-out con horas reales, confirmación de un familiar y horas extra pedidas y aceptadas', async () => {
    const { sid, turnoId, inicio } = await turnoConfirmado('mayra', 9 * 60 + 10);
    const codigo = await codigoDe(turnoId);
    await pedir(
      'POST',
      `/prestadores/yo/turnos/${turnoId}/checkin`,
      'mayra',
      { codigo, registradoEn: new Date(inicio + 2 * MIN).toISOString() },
      'co-checkin-0001',
    );

    // Horas extra: las pide el cliente; solo una pedida a la vez; la prestadora acepta (idempotente).
    expect((await pedir('POST', `/turnos/${turnoId}/horas-extra`, 'ana', { minutos: 45 })).statusCode).toBe(400);
    // pertenencia: POST /turnos/:id/horas-extra
    expect([403, 404]).toContain(
      (await pedir('POST', `/turnos/${turnoId}/horas-extra`, 'extrano', { minutos: 60 })).statusCode,
    );
    const he = await pedir('POST', `/turnos/${turnoId}/horas-extra`, 'ana', { minutos: 60 });
    expect(he.statusCode).toBe(201);
    const precio = (await pool.query('SELECT precio_centavos FROM solicitud WHERE id = $1', [sid])).rows[0]
      .precio_centavos as number;
    expect(he.json()).toMatchObject({ minutos: 60, estado: 'pedida', precioCentavos: Math.round(precio / 12) });
    expect((await pedir('POST', `/turnos/${turnoId}/horas-extra`, 'ana', { minutos: 30 })).statusCode).toBe(409);
    expect(await avisos(id.mayra!, 'horasExtraPrestador')).toEqual(['push']);
    const ruta = `/prestadores/yo/horas-extra/${he.json().id}/responder`;
    // pertenencia: POST /prestadores/yo/horas-extra/:id/responder
    expect((await pedir('POST', ruta, 'yanet', { acepta: true }, 'yanet-he-000001')).statusCode).toBe(403);
    const a1 = await pedir('POST', ruta, 'mayra', { acepta: true }, 'mayra-he-000001');
    expect(a1.json()).toMatchObject({ estado: 'aceptada', minutos: 60 });
    expect((await pedir('POST', ruta, 'mayra', { acepta: true }, 'mayra-he-000001')).json()).toEqual(a1.json());
    expect((await pedir('POST', ruta, 'mayra', { acepta: false }, 'mayra-he-000002')).statusCode).toBe(409);
    // Una clave usada para otra operación no vale.
    expect(
      (await pedir('POST', `/prestadores/yo/turnos/${turnoId}/checkout`, 'mayra', { resumen: 'x' }, 'mayra-he-000001'))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await pedir(
          'POST',
          `/prestadores/yo/turnos/${turnoId}/checkout`,
          'mayra',
          { resumen: 'Turno tranquilo' },
          'mayra-he-000001',
        )
      ).statusCode,
    ).toBe(409);

    // Antes del check-out no se confirma nada.
    expect((await pedir('POST', `/turnos/${turnoId}/confirmar-checkout`, 'hija', { conforme: true })).statusCode).toBe(
      409,
    );
    const salida = {
      resumen: 'Turno tranquilo. Comió bien y durmió.',
      registradoEn: new Date(inicio + 9 * HORA + 2 * MIN).toISOString(),
    };
    // pertenencia: POST /prestadores/yo/turnos/:id/checkout
    expect([403, 404]).toContain(
      (await pedir('POST', `/prestadores/yo/turnos/${turnoId}/checkout`, 'yanet', salida, 'yanet-checkout-01'))
        .statusCode,
    );
    const c1 = await pedir('POST', `/prestadores/yo/turnos/${turnoId}/checkout`, 'mayra', salida, 'co-checkout-0001');
    expect(c1.statusCode).toBe(200);
    expect(c1.json()).toMatchObject({ estado: 'completado', minutosReales: 540 });
    expect(
      (await pedir('POST', `/prestadores/yo/turnos/${turnoId}/checkout`, 'mayra', salida, 'co-checkout-0001')).json(),
    ).toEqual(c1.json());
    expect(await estadoSolicitud(sid)).toBe('completada');
    expect(await transiciones(sid, 'completada')).toBe(1);
    expect(await avisos(id.ana!, 'checkoutCliente')).toEqual(['push']);
    // Con tarjeta, el check-out asienta la ganancia del prestador una sola vez (D-89): los anticipos
    // pagan el bruto del turno, el prestador lo cobra menos la comisión, retenido 48 h desde el check-out.
    const bruto = (await pool.query('SELECT precio_centavos FROM solicitud WHERE id = $1', [sid])).rows[0]
      .precio_centavos as number;
    const ganancia = await pool.query<{ cuenta_id: string; importe_centavos: number; disponible_desde: Date | null }>(
      `SELECT m.cuenta_id, m.importe_centavos::int AS importe_centavos, m.disponible_desde
         FROM asiento a JOIN movimiento_contable m ON m.asiento_id = a.id
        WHERE a.clave_idempotencia = $1 AND a.tipo = 'ganancia'`,
      [`ganancia:${turnoId}`],
    );
    const linea = (cuenta: string) => ganancia.rows.find((r) => r.cuenta_id === cuenta);
    expect(linea('anticipos_clientes')?.importe_centavos).toBe(bruto);
    const comision = -linea('ingresos_comision')!.importe_centavos;
    expect(comision).toBeGreaterThan(0);
    expect(comision).toBeLessThan(bruto);
    const alPrestador = linea(`prestador:${id.mayra}:por_pagar`)!;
    expect(alPrestador.importe_centavos).toBe(-(bruto - comision));
    expect(alPrestador.disponible_desde!.getTime()).toBe(inicio + 9 * HORA + 2 * MIN + 48 * HORA);
    expect(ganancia.rows.reduce((t, r) => t + r.importe_centavos, 0)).toBe(0);
    expect(
      (
        await pool.query(`SELECT count(*)::int AS n FROM asiento WHERE tipo = 'ganancia' AND referencia = $1`, [
          turnoId,
        ])
      ).rows[0].n,
    ).toBe(1);
    // La web del cliente ve el check-out pendiente de confirmar en el detalle (F1-31).
    const pendiente = (await pedir('GET', `/solicitudes/${sid}`, 'ana')).json();
    const tPend = pendiente.turnos.find((x: { id: string }) => x.id === turnoId);
    expect(tPend.checkoutEn).not.toBeNull();
    expect(tPend.checkoutConfirmado).toBe(false);

    // Confirma un familiar activo del paciente; un observador ajeno no puede.
    // pertenencia: POST /turnos/:id/confirmar-checkout
    expect(
      (await pedir('POST', `/turnos/${turnoId}/confirmar-checkout`, 'extrano', { conforme: true })).statusCode,
    ).toBe(403);
    const conf = await pedir('POST', `/turnos/${turnoId}/confirmar-checkout`, 'hija', {
      conforme: true,
      comentario: 'Todo bien',
    });
    expect(conf.statusCode).toBe(200);
    const f = await fila(turnoId);
    expect(f.minutos_reales).toBe(540);
    expect(f.checkout_conforme).toBe(true);
    expect(f.checkout_confirmado_en).not.toBeNull();
    const hecho = (await pedir('GET', `/solicitudes/${sid}`, 'ana')).json();
    expect(hecho.turnos.find((x: { id: string }) => x.id === turnoId).checkoutConfirmado).toBe(true);
    expect(
      (await pedir('POST', `/turnos/${turnoId}/confirmar-checkout`, 'ana', { conforme: false })).json(),
    ).toMatchObject({
      repetido: true,
    });
  });
  it('criterio F1-36: un turno entero hecho sin red se sincroniza 70 h después sin perder ni duplicar nada', async () => {
    // El turno de 12 h empezó hace 82 h; el teléfono estuvo sin red todo el turno y 70 h más.
    const { sid, turnoId, inicio } = await turnoConfirmado('mayra', 82 * 60);
    const codigo = await codigoDe(turnoId);
    const checkin = { codigo, registradoEn: new Date(inicio + 4 * MIN).toISOString() };
    const entradas = Array.from({ length: 11 }, (_, k) => ({
      idLocal: `loc-f136-${String(k + 1).padStart(4, '0')}`,
      turnoId,
      tipo: 'signos_vitales',
      datos: { temperatura: 36 + k / 10 },
      registradoEn: new Date(inicio + (k + 1) * HORA).toISOString(),
    }));
    const checkout = {
      resumen: 'Turno sin novedades, hecho sin red.',
      registradoEn: new Date(inicio + 12 * HORA - 5 * MIN).toISOString(),
    };

    // Como la cola del teléfono: en orden y cada paso dos veces (la primera respuesta se perdió).
    for (let vez = 0; vez < 2; vez++) {
      const r = await pedir('POST', `/prestadores/yo/turnos/${turnoId}/checkin`, 'mayra', checkin, 'loc-f136-checkin');
      expect(r.statusCode).toBe(200);
      expect(r.json()).toEqual({ estado: 'en_curso', checkinEn: checkin.registradoEn });
    }
    for (let vez = 0; vez < 2; vez++) {
      const r = await pedir('POST', '/prestadores/yo/bitacora', 'mayra', { entradas });
      expect(r.statusCode).toBe(200);
      const estados = (r.json().resultados as Array<{ estado: string }>).map((x) => x.estado);
      expect(estados).toEqual(Array(11).fill(vez === 0 ? 'creada' : 'duplicada'));
    }
    for (let vez = 0; vez < 2; vez++) {
      const r = await pedir(
        'POST',
        `/prestadores/yo/turnos/${turnoId}/checkout`,
        'mayra',
        checkout,
        'loc-f136-checkout',
      );
      expect(r.statusCode).toBe(200);
      expect(r.json()).toMatchObject({ estado: 'completado', minutosReales: 12 * 60 - 9 });
    }

    // Todo llegó una vez y con la hora del teléfono, no la de llegada.
    const f = await fila(turnoId);
    expect(f.checkin_en.toISOString()).toBe(checkin.registradoEn);
    expect(f.checkout_en.toISOString()).toBe(checkout.registradoEn);
    const b = await pool.query<{ creado_en: Date }>(
      'SELECT creado_en FROM bitacora_entrada WHERE turno_id = $1 ORDER BY creado_en',
      [turnoId],
    );
    expect(b.rows.map((x) => x.creado_en.toISOString())).toEqual(entradas.map((e) => e.registradoEn));
    expect(await estadoSolicitud(sid)).toBe('completada');
    expect(await transiciones(sid, 'completada')).toBe(1);
  });
});
