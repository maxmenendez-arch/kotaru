import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { instanteHabana, localHabana, sumarDias } from '@e24/config';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { ConfiguracionServicio } from '../src/configuracion/configuracion.servicio';
import { ContabilidadServicio } from '../src/contabilidad/contabilidad.servicio';
import { migrar } from '../src/db/migrar';
import { EfectivoServicio } from '../src/efectivo/efectivo.servicio';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('comisiones y efectivo (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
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
  const dia = (dias: number, hora: number) =>
    new Date(instanteHabana(sumarDias(localHabana(Date.now()).fecha, dias), hora)).toISOString();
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
  const cotizacion = (cambios: object = {}) => ({
    servicio: 'cuidados_basicos_enfermeria',
    modalidad: 'turno_12',
    inicio: dia(3, 9),
    ...cambios,
  });
  const cambiar = async (clave: string, f: (v: Record<string, unknown>) => unknown) => {
    const cfg = app.get(ConfiguracionServicio);
    const fila = (await pool.query('SELECT valor, version FROM configuracion WHERE clave = $1', [clave])).rows[0];
    await cfg.cambiar(clave, f(fila.valor), fila.version, { usuarioId: id.admin!, rol: 'administrador' });
  };

  /** Solicitud en efectivo ya en curso con la enfermera asignada (el check-in llega en otra tarea). */
  async function turnoEnCurso(inicio: string, estadoTurno = 'en_curso') {
    const r = await pedir('POST', '/solicitudes', 'ana', {
      pacienteId,
      ...cotizacion({ inicio }),
      lugar,
      preferenciaSexo: 'mujer',
      formaPago: 'efectivo',
    });
    expect(r.statusCode, r.body).toBe(201);
    const sid = r.json().id as string;
    const estadoSolicitud = estadoTurno === 'completado' ? 'completada' : 'en_curso';
    await pool.query('UPDATE solicitud SET estado = $2 WHERE id = $1', [sid, estadoSolicitud]);
    const tr = await pool.query<{ id: string }>(
      'UPDATE turno SET prestador_id = $2, estado = $3 WHERE solicitud_id = $1 RETURNING id',
      [sid, id.enfermera, estadoTurno],
    );
    return { sid, turno: tr.rows[0]!.id };
  }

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
      `UPDATE servicio_catalogo SET base_legal = 'Autorización de prueba', activo = true, admite_efectivo = true
        WHERE codigo = 'cuidados_basicos_enfermeria'`,
    );
    for (const [nombre, roles] of [
      ['ana', ['cliente']],
      ['otro', ['cliente']],
      ['coord', ['coordinador']],
      ['admin', ['administrador']],
      ['enfermera', ['prestador']],
      ['otra', ['prestador']],
    ] as const) {
      const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, email) VALUES ($1, $2) RETURNING id', [
        roles,
        `${nombre}@e24.test`,
      ]);
      id[nombre] = r.rows[0]!.id;
      t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, [...roles], { mfa: true })).acceso;
    }
    for (const n of ['enfermera', 'otra'])
      await pool.query(
        `INSERT INTO prestador (usuario_id, nombre, sexo, tipo, estado) VALUES ($1, 'Yanet', 'mujer', 'enfermeria', 'aprobado')`,
        [id[n]],
      );
    // Precios de prueba (D-112): lo que se prueba aquí son las reglas del efectivo, no la lista.
    // Sin festivos: las fechas de estas pruebas son relativas a hoy y podrían caer en uno (recargo +50 %).
    await cambiar('precios', (v) => ({
      ...v,
      festivos: [],
      tarifas: {
        ...(v.tarifas as object),
        cuidados_basicos_enfermeria: { turno_12: 28, turno_24: 70, plan_3: 150, plan_7: 330, plan_30: 1200 },
      },
    }));
    pacienteId = (
      await pedir('POST', '/pacientes', 'ana', {
        nombre: 'Caridad Pérez',
        sexo: 'mujer',
        salud: { movilidad: 'encamado' },
      })
    ).json().id;
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('la cotización muestra la tarjeta primero y el efectivo solo si aplica, con su motivo', async () => {
    const corto = (await pedir('POST', '/solicitudes/cotizar', undefined, cotizacion())).json();
    expect(corto.formasPago).toEqual({
      tarjeta: { disponible: true },
      // Sin tasa del día solo USD; sin sesión no se sabe si hará falta la llamada.
      efectivo: { disponible: true, requiereLlamada: null, importes: [{ moneda: 'USD', importe: 28 }] },
    });
    const largo = (
      await pedir('POST', '/solicitudes/cotizar', undefined, cotizacion({ modalidad: 'turno_24' }))
    ).json();
    expect(largo.formasPago.efectivo).toEqual({
      disponible: false,
      motivo: 'importe_excede_efectivo',
      variables: { importeMaximoUsd: 60 },
    });
    const plan = (
      await pedir('POST', '/solicitudes/cotizar', undefined, cotizacion({ modalidad: 'plan_7', turnoHoras: 12 }))
    ).json();
    expect(plan.formasPago.efectivo).toMatchObject({ disponible: false, motivo: 'plan_exige_tarjeta' });
  });

  it('las reglas se cambian desde la configuración sin desplegar', async () => {
    await cambiar('efectivo', (v) => ({ ...v, importeMaximoUsd: 150 }));
    await cambiar('moneda.tasa_cup', () => ({ cupPorUsd: 400 }));
    const largo = (
      await pedir('POST', '/solicitudes/cotizar', undefined, cotizacion({ modalidad: 'turno_24' }))
    ).json();
    expect(largo.formasPago.efectivo).toMatchObject({ disponible: true });
    expect(largo.formasPago.efectivo.importes.map((i: { moneda: string }) => i.moneda)).toEqual(['USD', 'CUP']);
    await cambiar('efectivo', (v) => ({ ...v, importeMaximoUsd: 60, monedas: ['USD'] }));
    expect(
      (await pedir('POST', '/solicitudes/cotizar', undefined, cotizacion())).json().formasPago.efectivo.importes,
    ).toEqual([{ moneda: 'USD', importe: 28 }]);
    await cambiar('flag.efectivo', () => false);
    expect(
      (await pedir('POST', '/solicitudes/cotizar', undefined, cotizacion())).json().formasPago.efectivo,
    ).toMatchObject({ disponible: false, motivo: 'efectivo_desactivado' });
    await cambiar('flag.efectivo', () => true);
    await cambiar('efectivo', (v) => ({ ...v, monedas: ['USD', 'CUP'] }));
  });

  it('con sesión avisa al cliente nuevo de la llamada de la coordinación', async () => {
    const r = (await pedir('POST', '/solicitudes/formas-pago', 'ana', cotizacion())).json();
    expect(r.formasPago.efectivo).toMatchObject({ disponible: true, requiereLlamada: true });
  });

  it('el prestador marca el cobro, el cliente lo confirma y nace la deuda de comisión (20 %)', async () => {
    const { turno } = await turnoEnCurso(dia(3, 9));
    // pertenencia: POST /turnos/:id/efectivo
    expect((await pedir('POST', `/turnos/${turno}/efectivo`, 'otra', { moneda: 'USD' })).statusCode).toBe(404);
    const m = await pedir('POST', `/turnos/${turno}/efectivo`, 'enfermera', { moneda: 'USD' });
    expect(m.json()).toMatchObject({ estado: 'marcado', moneda: 'USD', importeMoneda: 28, importeCentavos: 2800 });
    // Repetir lo mismo no cambia nada; cambiar de moneda una vez marcado, sí es un error.
    expect((await pedir('POST', `/turnos/${turno}/efectivo`, 'enfermera', { moneda: 'USD' })).statusCode).toBe(200);
    expect((await pedir('POST', `/turnos/${turno}/efectivo`, 'enfermera', { moneda: 'CUP' })).statusCode).toBe(409);
    expect((await pedir('GET', '/efectivo/pendientes', 'coord')).json()).toHaveLength(1);
    // pertenencia: GET /turnos/:id/efectivo
    expect([403, 404]).toContain((await pedir('GET', `/turnos/${turno}/efectivo`, 'otro')).statusCode);
    expect((await pedir('GET', `/turnos/${turno}/efectivo`, 'ana')).json()).toMatchObject({
      estado: 'marcado',
      importeMoneda: 28,
    });

    // pertenencia: POST /turnos/:id/efectivo/respuesta
    expect([403, 404]).toContain(
      (await pedir('POST', `/turnos/${turno}/efectivo/respuesta`, 'otro', { conforme: true })).statusCode,
    );
    const r = await pedir('POST', `/turnos/${turno}/efectivo/respuesta`, 'ana', { conforme: true });
    expect(r.json()).toMatchObject({
      estado: 'confirmado',
      tasaComision: 0.2,
      motivoComision: 'general',
      comisionCentavos: 560,
    });
    expect((await pedir('POST', `/turnos/${turno}/efectivo/respuesta`, 'ana', { conforme: true })).statusCode).toBe(
      200,
    );
    expect(await app.get(ContabilidadServicio).saldoCuenta(ContabilidadServicio.deuda(id.enfermera!))).toBe(560);
    expect((await pedir('GET', '/prestadores/yo/saldo', 'enfermera')).json()).toMatchObject({
      deuda: 560,
      limiteDeudaCentavos: 5000,
      efectivoBloqueado: false,
    });
    expect((await pedir('GET', '/efectivo/pendientes', 'coord')).json()).toHaveLength(0);
  });

  it('desde el cuarto servicio con el mismo cliente la comisión baja al 15 %', async () => {
    for (const d of [4, 5, 6]) await turnoEnCurso(dia(d, 9), 'completado');
    const { turno } = await turnoEnCurso(dia(7, 9));
    await pedir('POST', `/turnos/${turno}/efectivo`, 'enfermera', { moneda: 'CUP' });
    const r = await pedir('POST', `/turnos/${turno}/efectivo/respuesta`, 'coord', { conforme: true });
    expect(r.json()).toMatchObject({
      estado: 'confirmado',
      moneda: 'CUP',
      importeMoneda: 11_200,
      tasaComision: 0.15,
      motivoComision: 'fidelidad',
      comisionCentavos: 420,
    });
    const auditoria = await pool.query(
      `SELECT accion FROM auditoria WHERE entidad = 'cobro_efectivo' AND entidad_id = $1`,
      [turno],
    );
    expect(auditoria.rows).toEqual([{ accion: 'confirmar_efectivo' }]);
  });

  it('en planes la comisión es del 12 % y se calcula sobre la parte del precio de cada turno', async () => {
    const r = await pedir('POST', '/solicitudes', 'ana', {
      pacienteId,
      ...cotizacion({ modalidad: 'plan_7', turnoHoras: 12, inicio: dia(20, 9) }),
      lugar,
      preferenciaSexo: 'mujer',
      formaPago: 'tarjeta',
    });
    const s = r.json();
    const turnos = await pool.query<{ id: string }>(
      `UPDATE turno SET prestador_id = $2 WHERE solicitud_id = $1 RETURNING id`,
      [s.id, id.otra],
    );
    const c = await app.get(EfectivoServicio).comisionDeTurno(turnos.rows[0]!.id);
    expect(c).toMatchObject({ tasa: 0.12, motivo: 'plan' });
    expect(c.brutoCentavos * 7 - s.precio.totalCentavos).toBeLessThan(7);
    expect(c.comisionCentavos).toBe(Math.round(c.brutoCentavos * 0.12));
  });

  it('si el cliente no reconoce el pago se abre una disputa y no nace deuda', async () => {
    const { sid, turno } = await turnoEnCurso(dia(8, 9));
    await pedir('POST', `/turnos/${turno}/efectivo`, 'enfermera', { moneda: 'USD' });
    expect((await pedir('POST', `/turnos/${turno}/efectivo/respuesta`, 'ana', { conforme: false })).statusCode).toBe(
      400,
    );
    const r = await pedir('POST', `/turnos/${turno}/efectivo/respuesta`, 'ana', {
      conforme: false,
      motivo: 'No pagué',
    });
    expect(r.json()).toMatchObject({ estado: 'disputado', comisionCentavos: null });
    expect((await pedir('GET', `/solicitudes/${sid}`, 'ana')).json().estado).toBe('en_disputa');
    expect((await pedir('POST', `/turnos/${turno}/efectivo/respuesta`, 'ana', { conforme: true })).statusCode).toBe(
      409,
    );
    expect(await app.get(ContabilidadServicio).saldoCuenta(ContabilidadServicio.deuda(id.enfermera!))).toBe(980);
  });

  it('al pasar el límite de deuda el prestador queda sin efectivo (lo lee el motor del libro)', async () => {
    await app.get(ContabilidadServicio).ajuste({
      clave: 'deuda-prueba',
      motivo: 'Deuda de prueba por encima del límite',
      creadoPor: id.admin!,
      lineas: [
        { cuenta: ContabilidadServicio.deuda(id.enfermera!), importe: 5000 },
        { cuenta: 'ajustes', importe: -5000 },
      ],
    });
    expect((await pedir('GET', '/prestadores/yo/saldo', 'enfermera')).json()).toMatchObject({
      efectivoBloqueado: true,
    });
  });

  it('pierde el efectivo tras una cancelación tardía en efectivo sin pagar', async () => {
    const r = await pedir('POST', '/solicitudes', 'ana', {
      pacienteId,
      ...cotizacion({
        inicio: new Date(Date.now() + 2 * 3_600_000).toISOString(),
      }),
      lugar,
      preferenciaSexo: 'mujer',
      formaPago: 'efectivo',
    });
    expect(r.statusCode, r.body).toBe(201);
    await pedir('POST', `/solicitudes/${r.json().id}/confirmar`, 'ana');
    const c = await pedir('POST', `/solicitudes/${r.json().id}/cancelar`, 'ana', { motivo: 'Ya no hace falta' });
    expect(c.json().cargoCentavos).toBeGreaterThan(0);
    expect(
      (await pedir('POST', '/solicitudes/formas-pago', 'ana', cotizacion())).json().formasPago.efectivo,
    ).toMatchObject({
      disponible: false,
      motivo: 'efectivo_perdido',
    });
    const n = await pedir('POST', '/solicitudes', 'ana', {
      pacienteId,
      ...cotizacion(),
      lugar,
      preferenciaSexo: 'mujer',
      formaPago: 'efectivo',
    });
    expect(n.json()).toEqual({ error: 'efectivo_no_permitido', motivo: 'efectivo_perdido' });
  });
});
