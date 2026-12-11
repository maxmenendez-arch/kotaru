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
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import { requiereDobleAprobacion } from '../src/reembolsos/reembolsos.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;
const HORA = 3_600_000;

describe('umbral de doble aprobación', () => {
  it('solo por encima del umbral', () => {
    expect(requiereDobleAprobacion(3000, 30)).toBe(false);
    expect(requiereDobleAprobacion(3001, 30)).toBe(true);
    expect(requiereDobleAprobacion(1, 0)).toBe(true);
  });
});

describe.skipIf(!url)('cancelaciones y reembolsos (con Postgres)', () => {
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

  /** Solicitud con tarjeta ya cobrada y asignada a la enfermera; `horasAntes` mueve el inicio del turno. */
  async function pagada(horasAntes: number | null, modalidad = 'turno_8') {
    const r = await pedir('POST', '/solicitudes', 'ana', {
      pacienteId,
      servicio: 'cuidados_basicos_enfermeria',
      modalidad,
      inicio: dia(3, 9),
      lugar,
      preferenciaSexo: 'mujer',
      formaPago: 'tarjeta',
    });
    expect(r.statusCode, r.body).toBe(201);
    const sid = r.json().id as string;
    const precio = (await pool.query('SELECT precio_centavos FROM solicitud WHERE id = $1', [sid])).rows[0]
      .precio_centavos as number;
    const pagoId = (
      await pool.query<{ id: string }>(
        `INSERT INTO pago (solicitud_id, cliente_id, proveedor, importe_centavos, estado, clave_idempotencia, cobrado_en)
         VALUES ($1, $2, 'simulado', $3, 'cobrado', $4, now()) RETURNING id`,
        [sid, id.ana, precio, `cobro:${sid}:1`],
      )
    ).rows[0]!.id;
    await app.get(ContabilidadServicio).cobro({ pagoId, importe: precio });
    await pool.query(`UPDATE solicitud SET estado = 'asignada' WHERE id = $1`, [sid]);
    await pool.query(`UPDATE turno SET prestador_id = $2, estado = 'asignado' WHERE solicitud_id = $1`, [
      sid,
      id.enfermera,
    ]);
    if (horasAntes !== null) {
      const inicio = new Date(Date.now() + horasAntes * HORA);
      await pool.query(
        `UPDATE turno SET inicio = $2, fin = $2::timestamptz + interval '8 hours' WHERE solicitud_id = $1`,
        [sid, inicio],
      );
    }
    return { sid, pagoId, precio };
  }

  /** Neto de los anticipos de esa solicitud (cobro, reembolsos y lo retenido): debe quedar en cero. */
  const netoAnticipos = async (sid: string, pagoId: string) =>
    Number(
      (
        await pool.query(
          `SELECT coalesce(sum(m.importe_centavos), 0) AS s FROM movimiento_contable m JOIN asiento a ON a.id = m.asiento_id
            WHERE m.cuenta_id = 'anticipos_clientes' AND a.referencia IN ($1, $2)`,
          [sid, pagoId],
        )
      ).rows[0].s,
    );
  const porPagarEnfermera = async () => (await app.get(ContabilidadServicio).saldoPrestador(id.enfermera!)).porPagar;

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
      ['soporte', ['soporte']],
      ['finanzas', ['finanzas']],
      ['finanzas2', ['finanzas']],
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

  it('con más de 24 h: gratis, se devuelve todo y el prestador no recibe nada', async () => {
    const antes = await porPagarEnfermera();
    const { sid, pagoId, precio } = await pagada(null);
    const r = await pedir('POST', `/solicitudes/${sid}/cancelar`, 'ana', { motivo: 'ya no lo necesito' });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ estado: 'cancelada_cliente', cargoCentavos: 0, reembolsoCentavos: precio });
    const reembolsos = (
      await pool.query('SELECT origen, importe_centavos, estado FROM reembolso WHERE solicitud_id = $1', [sid])
    ).rows;
    expect(reembolsos).toEqual([{ origen: 'cancelacion', importe_centavos: precio, estado: 'ejecutado' }]);
    expect((await pool.query('SELECT estado FROM pago WHERE id = $1', [pagoId])).rows[0].estado).toBe('reembolsado');
    expect(await netoAnticipos(sid, pagoId)).toBe(0);
    expect(await porPagarEnfermera()).toBe(antes);
    // F1-23: la cancelación deja en el outbox, en la misma transacción, el aviso crítico a la enfermera por push y SMS.
    const avisos = (
      await pool.query(
        `SELECT usuario_id, canal, evento, critico, estado FROM notificacion WHERE referencia = $1 ORDER BY canal`,
        [sid],
      )
    ).rows;
    expect(avisos).toEqual([
      { usuario_id: id.enfermera, canal: 'push', evento: 'cancelacion', critico: true, estado: 'pendiente' },
      { usuario_id: id.enfermera, canal: 'sms', evento: 'cancelacion', critico: true, estado: 'pendiente' },
    ]);
  });

  it('entre 24 h y 3 h: 50 % retenido; la mitad compensa a la enfermera y el resto a la plataforma', async () => {
    const antes = await porPagarEnfermera();
    const { sid, pagoId, precio } = await pagada(10);
    const r = await pedir('POST', `/solicitudes/${sid}/cancelar`, 'ana', { motivo: 'cambio de planes' });
    expect(r.statusCode, r.body).toBe(200);
    const cargo = Math.round(precio * 0.5);
    const compensacion = Math.round(cargo * 0.5);
    expect(r.json()).toMatchObject({
      cargoCentavos: cargo,
      reembolsoCentavos: precio - cargo,
      compensacionPrestadorCentavos: compensacion,
    });
    const reembolso = (await pool.query('SELECT importe_centavos FROM reembolso WHERE solicitud_id = $1', [sid])).rows;
    expect(reembolso).toEqual([{ importe_centavos: precio - cargo }]);
    expect((await pool.query('SELECT estado FROM pago WHERE id = $1', [pagoId])).rows[0].estado).toBe('cobrado');
    expect(await netoAnticipos(sid, pagoId)).toBe(0);
    expect((await porPagarEnfermera()) - antes).toBe(compensacion);
    const comision = await pool.query(
      `SELECT -sum(m.importe_centavos)::int AS s FROM movimiento_contable m JOIN asiento a ON a.id = m.asiento_id
        WHERE a.tipo = 'cancelacion' AND a.referencia = $1 AND m.cuenta_id = 'ingresos_comision'`,
      [sid],
    );
    expect(comision.rows[0].s).toBe(cargo - compensacion);
    // Repetir la cancelación no duplica dinero.
    expect((await pedir('POST', `/solicitudes/${sid}/cancelar`, 'ana', { motivo: 'otra vez' })).statusCode).toBe(409);
    expect(await netoAnticipos(sid, pagoId)).toBe(0);
  });

  it('con menos de 3 h: se retiene todo, sin reembolso; la mitad compensa a la enfermera', async () => {
    const antes = await porPagarEnfermera();
    const { sid, pagoId, precio } = await pagada(2);
    const r = await pedir('POST', `/solicitudes/${sid}/cancelar`, 'ana', { motivo: 'urgencia familiar' });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ cargoCentavos: precio, reembolsoCentavos: 0, reembolsoId: null });
    expect(
      (await pool.query('SELECT count(*)::int AS n FROM reembolso WHERE solicitud_id = $1', [sid])).rows[0].n,
    ).toBe(0);
    expect(await netoAnticipos(sid, pagoId)).toBe(0);
    expect((await porPagarEnfermera()) - antes).toBe(Math.round(precio * 0.5));
  });

  it('sin nadie asignado, lo retenido es de la plataforma', async () => {
    const antes = await porPagarEnfermera();
    const { sid, pagoId } = await pagada(2);
    await pool.query(`UPDATE turno SET prestador_id = NULL, estado = 'pendiente' WHERE solicitud_id = $1`, [sid]);
    await pool.query(`UPDATE solicitud SET estado = 'buscando' WHERE id = $1`, [sid]);
    expect((await pedir('POST', `/solicitudes/${sid}/cancelar`, 'ana', { motivo: 'nadie todavía' })).statusCode).toBe(
      200,
    );
    expect(await netoAnticipos(sid, pagoId)).toBe(0);
    expect(await porPagarEnfermera()).toBe(antes);
  });

  it('reembolso manual: hasta el umbral en el acto; por encima, doble aprobación de otra persona', async () => {
    const { sid, pagoId, precio } = await pagada(null, 'turno_24');
    expect(precio).toBeGreaterThan(8000);
    const asientoDe = async (rid: string) =>
      (
        await pool.query('SELECT count(*)::int AS n FROM asiento WHERE clave_idempotencia = $1', [
          `reembolso:manual:${rid}`,
        ])
      ).rows[0].n;

    // Por debajo del umbral (30 USD): ejecutado sin segunda persona.
    const chico = await pedir('POST', '/reembolsos', 'soporte', {
      solicitudId: sid,
      importeCentavos: 1000,
      motivo: 'llegó tarde',
    });
    expect(chico.statusCode, chico.body).toBe(201);
    expect(chico.json()).toMatchObject({ estado: 'ejecutado', requiereDobleAprobacion: false, umbralCentavos: 3000 });
    expect(await asientoDe(chico.json().id)).toBe(1);

    // Por encima: queda pendiente y sin dinero movido.
    const grande = await pedir('POST', '/reembolsos', 'soporte', {
      solicitudId: sid,
      importeCentavos: 4000,
      motivo: 'servicio incompleto',
    });
    expect(grande.json()).toMatchObject({ estado: 'pendiente_aprobacion', requiereDobleAprobacion: true });
    const g = grande.json().id as string;
    expect(await asientoDe(g)).toBe(0);
    // Soporte no aprueba; quien lo pidió tampoco.
    expect((await pedir('POST', `/reembolsos/${g}/aprobar`, 'soporte', { nota: 'yo mismo' })).statusCode).toBe(403);
    const propio = await pedir('POST', '/reembolsos', 'finanzas', {
      solicitudId: sid,
      importeCentavos: 3500,
      motivo: 'reclamo aceptado',
    });
    const p = propio.json().id as string;
    const mismo = await pedir('POST', `/reembolsos/${p}/aprobar`, 'finanzas', { nota: 'lo apruebo yo' });
    expect(mismo.statusCode).toBe(403);
    expect(mismo.json().error).toBe('aprobacion_de_otra_persona');
    expect(await asientoDe(p)).toBe(0);
    // Otra persona de finanzas sí.
    const ok = await pedir('POST', `/reembolsos/${p}/aprobar`, 'finanzas2', { nota: 'revisado con la bitácora' });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(await asientoDe(p)).toBe(1);
    expect((await pedir('POST', `/reembolsos/${p}/aprobar`, 'finanzas2', { nota: 'otra vez' })).statusCode).toBe(409);
    // El pendiente de soporte se rechaza; no mueve dinero.
    expect((await pedir('POST', `/reembolsos/${g}/rechazar`, 'finanzas', { nota: 'no procede' })).json().estado).toBe(
      'rechazado',
    );
    expect(await asientoDe(g)).toBe(0);
    // No se devuelve más de lo cobrado.
    const disponible = precio - 1000 - 3500;
    const demas = await pedir('POST', '/reembolsos', 'finanzas', {
      solicitudId: sid,
      importeCentavos: disponible + 1,
      motivo: 'demasiado',
    });
    expect(demas.statusCode).toBe(409);
    expect(demas.json()).toMatchObject({ error: 'importe_excede_lo_cobrado', disponibleCentavos: disponible });
    // La base también impide que la misma persona pida y apruebe.
    await expect(pool.query('UPDATE reembolso SET aprobado_por = solicitado_por WHERE id = $1', [p])).rejects.toThrow();
    // Todo auditado; la lista del panel filtra por estado.
    const acciones = (
      await pool.query(`SELECT accion FROM auditoria WHERE entidad = 'reembolso' ORDER BY creado_en`)
    ).rows.map((x) => x.accion);
    expect(acciones).toEqual([
      'reembolsar',
      'pedir_reembolso',
      'pedir_reembolso',
      'aprobar_reembolso',
      'rechazar_reembolso',
    ]);
    const pendientes = await pedir('GET', `/reembolsos?estado=pendiente_aprobacion&solicitudId=${sid}`, 'finanzas');
    expect(pendientes.json()).toEqual([]);
    expect(await netoAnticipos(sid, pagoId)).toBe(-(precio - 1000 - 3500));
    // Un cliente no pide reembolsos por aquí.
    expect(
      (await pedir('POST', '/reembolsos', 'ana', { solicitudId: sid, importeCentavos: 100, motivo: 'quiero' }))
        .statusCode,
    ).toBe(403);
  });
});
