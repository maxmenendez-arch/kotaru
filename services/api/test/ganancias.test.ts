import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { ContabilidadServicio } from '../src/contabilidad/contabilidad.servicio';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import { mediaRed, mesHabana, mesSiguiente, rangoMes, semanaDeClave } from '../src/liquidaciones/ganancias';

const url = process.env.DATABASE_URL_PRUEBAS;
const HORA = 3_600_000;

describe('ganancias del prestador: reglas puras', () => {
  it('mes de La Habana, mes siguiente y rango del mes', () => {
    // 1 de enero a las 02:00 UTC todavía es 31 de diciembre en La Habana.
    expect(mesHabana(Date.UTC(2027, 0, 1, 2))).toBe('2026-12');
    expect(mesHabana(Date.UTC(2027, 0, 1, 6))).toBe('2027-01');
    expect(mesSiguiente('2026-12')).toBe('2027-01');
    expect(mesSiguiente('2027-09')).toBe('2027-10');
    const r = rangoMes('2026-12');
    expect(mesHabana(+r.desde)).toBe('2026-12');
    expect(mesHabana(+r.desde - 1)).toBe('2026-11');
    expect(mesHabana(+r.hasta)).toBe('2027-01');
    expect(mesHabana(+r.hasta - 1)).toBe('2026-12');
  });

  it('media de la red solo con 3 prestadores activos o más, y semana de la clave', () => {
    expect(mediaRed([])).toBeNull();
    expect(mediaRed([600, 300])).toBeNull();
    expect(mediaRed([600, 300, 0])).toBeNull();
    expect(mediaRed([690, 600, 300])).toBe(530);
    expect(mediaRed([100, 100, 101])).toBe(100);
    expect(semanaDeClave('liquidacion:2026-12-07:abc')).toBe('2026-12-07');
    expect(semanaDeClave('ganancia:x')).toBeNull();
  });
});

describe.skipIf(!url)('GET /prestadores/yo/ganancias (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};
  let paciente = '';
  let solicitud = '';
  const mes = mesHabana(Date.now());
  const { desde } = rangoMes(mes);

  const pedir = (method: 'GET' | 'POST', ruta: string, quien?: string, payload?: object) =>
    app.inject({
      method,
      url: `/api/v1${ruta}`,
      payload,
      headers: quien ? { authorization: `Bearer ${t[quien]}` } : {},
    });

  async function turno(prestador: string, inicio: Date, horas: number, o: { estado?: string; minutos?: number } = {}) {
    await pool.query(
      `INSERT INTO turno (solicitud_id, inicio, fin, prestador_id, estado, minutos_reales) VALUES ($1, $2, $3, $4, $5, $6)`,
      [solicitud, inicio, new Date(+inicio + horas * HORA), id[prestador], o.estado ?? 'completado', o.minutos ?? null],
    );
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url, max: 10 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'a'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    for (const [nombre, roles] of [
      ['ana', ['cliente']],
      ['finanzas', ['finanzas']],
      ['enfermera', ['prestador']],
      ['otra1', ['prestador']],
      ['otra2', ['prestador']],
    ] as const) {
      const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, email) VALUES ($1, $2) RETURNING id', [
        roles,
        `${nombre}@e24.test`,
      ]);
      id[nombre] = r.rows[0]!.id;
      t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, [...roles], { mfa: true })).acceso;
    }
    for (const p of ['enfermera', 'otra1', 'otra2'])
      await pool.query(
        `INSERT INTO prestador (usuario_id, nombre, sexo, tipo, estado) VALUES ($1, $2, 'mujer', 'enfermeria', 'aprobado')`,
        [id[p], `Prestadora sintética ${p}`],
      );
    await pool.query('INSERT INTO cliente (usuario_id) VALUES ($1)', [id.ana]);
    paciente = (
      await pool.query<{ id: string }>(
        `INSERT INTO paciente (cliente_id, nombre, sexo, salud_cifrada) VALUES ($1, 'Paciente sintético', 'mujer', 'e24c1.x') RETURNING id`,
        [id.ana],
      )
    ).rows[0]!.id;
    solicitud = (
      await pool.query<{ id: string }>(
        `INSERT INTO solicitud (cliente_id, paciente_id, servicio, modalidad, municipio, lugar_cifrado, preferencia_sexo,
           urgente, forma_pago, precio_centavos, precio_detalle, estado)
         VALUES ($1, $2, 'cuidados_basicos_enfermeria', 'turno_8', 'Plaza de la Revolución', 'e24c1.sintetico', 'indiferente',
           false, 'tarjeta', 8000, '{}', 'completada') RETURNING id`,
        [id.ana, paciente],
      )
    ).rows[0]!.id;
    const conta = app.get(ContabilidadServicio);
    // Servicio de hace 3 días (ya disponible: 80 USD netos) y una propina de hoy (retenida 48 h).
    await conta.ganancia({
      turnoId: 'turno-gan-1',
      prestadorId: id.enfermera!,
      bruto: 10000,
      comision: 2000,
      ahora: Date.now() - 3 * 24 * HORA,
    });
    await conta.propina({ referencia: 'propina-gan-1', prestadorId: id.enfermera!, importe: 500 });
    // Otra prestadora con su propio dinero, que no debe aparecer.
    await conta.ganancia({ turnoId: 'turno-gan-2', prestadorId: id.otra1!, bruto: 7000, comision: 1400 });
    // Horas: 450 reales de un turno de 8 h, otro de 4 h sin check-out (240), uno cancelado y uno del mes anterior.
    await turno('enfermera', new Date(+desde + 2 * HORA), 8, { minutos: 450 });
    await turno('enfermera', new Date(+desde + 30 * HORA), 4);
    await turno('enfermera', new Date(+desde + 60 * HORA), 8, { estado: 'cancelado' });
    await turno('enfermera', new Date(+desde - 10 * HORA), 2);
    await turno('otra1', new Date(+desde + 5 * HORA), 10);
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('solo el propio prestador, y el mes se valida', async () => {
    expect((await pedir('GET', '/prestadores/yo/ganancias')).statusCode).toBe(401);
    expect((await pedir('GET', '/prestadores/yo/ganancias', 'ana')).statusCode).toBe(403);
    expect((await pedir('GET', '/prestadores/yo/ganancias', 'finanzas')).statusCode).toBe(403);
    for (const malo of ['2026-13', '2026-1', 'diciembre', '1999-12'])
      expect((await pedir('GET', `/prestadores/yo/ganancias?mes=${malo}`, 'enfermera')).statusCode, malo).toBe(400);
  });

  it('saldo, ingresos del mes, liquidación con su comprobante y horas frente a la red', async () => {
    const liq = await pedir('POST', '/liquidaciones', 'finanzas', { prestadorId: id.enfermera });
    expect(liq.statusCode, liq.body).toBe(200);
    const asientoId = liq.json().asientoId as string;

    const r = await pedir('GET', '/prestadores/yo/ganancias', 'enfermera');
    expect(r.statusCode, r.body).toBe(200);
    const g = r.json();
    expect(g.mes).toBe(mes);
    expect(g.saldo).toEqual({ porPagar: 500, retenido: 500, disponible: 0, deuda: 0, liquidable: 0 });
    expect(g.ingresos).toEqual({ servicios: 8000, propinas: 500, cancelaciones: 0, total: 8500 });
    expect(g.pagado).toBe(8000);
    expect(g.liquidaciones).toHaveLength(1);
    expect(g.liquidaciones[0]).toMatchObject({ asientoId, pagado: 8000, compensado: 0 });
    expect(g.liquidaciones[0].semana).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Con dos prestadoras activas no hay media (se deducirían las horas de la otra).
    expect(g.horas).toEqual({ minutos: 690, turnos: 2, mediaRedMinutos: null });
    expect(JSON.stringify(g)).not.toContain(id.otra1);

    // El comprobante de esa liquidación lo baja ella; otra prestadora, no.
    const pdf = await pedir('GET', `/liquidaciones/${asientoId}/comprobante`, 'enfermera');
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    // pertenencia: GET /liquidaciones/:id/comprobante
    expect((await pedir('GET', `/liquidaciones/${asientoId}/comprobante`, 'otra1')).statusCode).toBe(403);

    // Con una tercera prestadora activa ya hay media: (690 + 600 + 300) / 3.
    await turno('otra2', new Date(+desde + 8 * HORA), 5);
    const conMedia = (await pedir('GET', `/prestadores/yo/ganancias?mes=${mes}`, 'enfermera')).json();
    expect(conMedia.horas).toEqual({ minutos: 690, turnos: 2, mediaRedMinutos: 530 });
    const otra = (await pedir('GET', '/prestadores/yo/ganancias', 'otra1')).json();
    expect(otra.horas).toEqual({ minutos: 600, turnos: 1, mediaRedMinutos: 530 });
    expect(otra.ingresos.total).toBe(5600);
    expect(otra.liquidaciones).toEqual([]);

    // Mes anterior: sin ingresos ni liquidaciones, solo el turno de 2 h.
    const anterior = mesHabana(+desde - 1);
    const a = (await pedir('GET', `/prestadores/yo/ganancias?mes=${anterior}`, 'enfermera')).json();
    expect(a.mes).toBe(anterior);
    expect(a.ingresos.total).toBe(0);
    expect(a.liquidaciones).toEqual([]);
    expect(a.horas).toEqual({ minutos: 120, turnos: 1, mediaRedMinutos: null });
    // El saldo es el de hoy, sea cual sea el mes.
    expect(a.saldo.porPagar).toBe(500);
  });
});
