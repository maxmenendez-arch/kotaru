import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { ConfiguracionServicio } from '../src/configuracion/configuracion.servicio';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import { evaluar, indicador, mediana, resolverPeriodo, type Indicador } from '../src/panel/indicadores';
import { IndicadoresServicio } from '../src/panel/indicadores.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;
const MIN = 60_000;
const HORA = 60 * MIN;
const DIA = 24 * HORA;

describe('indicadores: reglas puras', () => {
  it('compara cada tipo de meta', () => {
    expect(evaluar({ tipo: 'minimo', valor: 0.95 }, 0.95)).toBe('cumple');
    expect(evaluar({ tipo: 'minimo', valor: 0.95 }, 0.94)).toBe('no_cumple');
    expect(evaluar({ tipo: 'maximo', valor: 0.15 }, 0.15)).toBe('cumple');
    expect(evaluar({ tipo: 'maximo', valor: 30, estricta: true }, 30)).toBe('no_cumple');
    expect(evaluar({ tipo: 'maximo', valor: 30, estricta: true }, 29.5)).toBe('cumple');
    expect(evaluar({ tipo: 'sube' }, 0.5, 0.4)).toBe('cumple');
    expect(evaluar({ tipo: 'sube' }, 0.4, 0.4)).toBe('no_cumple');
    expect(evaluar({ tipo: 'sube' }, 0.4, null)).toBe('sin_datos');
    expect(evaluar({ tipo: 'baja' }, 0, 0)).toBe('cumple');
    expect(evaluar({ tipo: 'baja' }, 1, 0)).toBe('no_cumple');
    expect(evaluar({ tipo: 'minimo', valor: 4.6 }, null)).toBe('sin_datos');
    expect(indicador('calificacionMedia', null)).toEqual({
      clave: 'calificacionMedia',
      unidad: 'nota',
      meta: { tipo: 'minimo', valor: 4.6 },
      valor: null,
      estado: 'sin_datos',
    });
    expect(indicador('pagoTarjeta', 0.5, { numerador: 1, denominador: 2 }).anterior).toBeNull();
  });

  it('mediana y periodo', () => {
    expect(mediana([])).toBeNull();
    expect(mediana([40, 10, 20])).toBe(20);
    expect(mediana([20, 30])).toBe(25);
    const ahora = Date.parse('2027-01-31T12:00:00Z');
    expect(resolverPeriodo({}, ahora)).toEqual({ desde: ahora - 30 * DIA, hasta: ahora });
    expect(resolverPeriodo({ desde: '2027-01-01T00:00:00-05:00', hasta: '2027-01-02T00:00:00-05:00' }, ahora)).toEqual({
      desde: Date.parse('2027-01-01T05:00:00Z'),
      hasta: Date.parse('2027-01-02T05:00:00Z'),
    });
    expect(resolverPeriodo({ desde: '2027-01-02T00:00:00Z', hasta: '2027-01-01T00:00:00Z' }, ahora)).toBeNull();
    expect(resolverPeriodo({ desde: '2026-10-01T00:00:00Z', hasta: '2027-01-01T00:00:00Z' }, ahora)).toBeNull();
    expect(resolverPeriodo({ desde: '2027-01-01T00:00:00Z', hasta: '2027-01-01T00:30:00Z' }, ahora)).toBeNull();
  });
});

describe.skipIf(!url)('indicadores clave en el panel (con Postgres y datos de prueba)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};
  const paciente: Record<string, string> = {};
  const N = Date.now();
  const hace = (ms: number) => new Date(N - ms);

  const pedir = (ruta: string, quien?: string) =>
    app.inject({
      method: 'GET',
      url: `/api/v1${ruta}`,
      headers: quien ? { authorization: `Bearer ${t[quien]}` } : {},
    });

  /** Solicitud pagada en `pagada`, con sus transiciones (y «asignada» si se asignó). */
  async function solicitud(
    cliente: string,
    pagada: Date,
    o: { urgente?: boolean; estado?: string; asignada?: boolean; forma?: 'tarjeta' | 'efectivo' } = {},
  ) {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO solicitud (cliente_id, paciente_id, servicio, modalidad, municipio, lugar_cifrado, preferencia_sexo,
         urgente, forma_pago, precio_centavos, precio_detalle, estado, creado_en)
       VALUES ($1, $2, 'cuidados_basicos_enfermeria', 'turno_8', 'Plaza de la Revolución', 'e24c1.sintetico', 'indiferente',
         $3, $4, 8000, '{}', $5, $6) RETURNING id`,
      [
        id[cliente],
        paciente[cliente],
        o.urgente ?? false,
        o.forma ?? 'tarjeta',
        o.estado ?? 'completada',
        new Date(+pagada - 5 * MIN),
      ],
    );
    const s = rows[0]!.id;
    await pool.query(
      `INSERT INTO transicion_solicitud (solicitud_id, de, a, actor_tipo, creado_en)
       VALUES ($1, 'pendiente_pago', 'buscando', 'sistema', $2)`,
      [s, pagada],
    );
    if (o.asignada ?? true)
      await pool.query(
        `INSERT INTO transicion_solicitud (solicitud_id, de, a, actor_tipo, creado_en) VALUES ($1, 'ofertada', 'asignada', 'prestador', $2)`,
        [s, new Date(+pagada + 10 * MIN)],
      );
    return s;
  }

  async function turno(
    s: string,
    inicio: Date,
    o: { horas?: number; prestador?: string | null; estado?: string; asignadoEn?: Date; checkinEn?: Date } = {},
  ) {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO turno (solicitud_id, inicio, fin, prestador_id, estado, asignado_en, checkin_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [
        s,
        inicio,
        new Date(+inicio + (o.horas ?? 8) * HORA),
        o.prestador === null ? null : id[o.prestador ?? 'p1'],
        o.estado ?? 'completado',
        o.asignadoEn ?? null,
        o.checkinEn ?? null,
      ],
    );
    return rows[0]!.id;
  }

  async function pago(s: string, cliente: string, centavos: number, cobrado: Date) {
    await pool.query(
      `INSERT INTO pago (solicitud_id, cliente_id, proveedor, importe_centavos, estado, clave_idempotencia, cobrado_en)
       VALUES ($1, $2, 'simulada', $3, 'cobrado', $4, $5)`,
      [s, id[cliente], centavos, randomUUID(), cobrado],
    );
  }

  async function efectivo(s: string, turnoId: string, prestador: string, centavos: number, confirmado: Date) {
    await pool.query(
      `INSERT INTO cobro_efectivo (turno_id, solicitud_id, prestador_id, importe_centavos, moneda, importe_moneda, estado,
         respondido_por, respondido_como, respondido_en, comision_centavos)
       VALUES ($1, $2, $3, $4, 'USD', $5, 'confirmado', $6, 'coordinador', $7, 0)`,
      [turnoId, s, id[prestador], centavos, centavos / 100, id.coord, confirmado],
    );
  }

  async function sustitucion(
    turnoId: string,
    s: string,
    causa: string,
    saliente: string,
    iniciada: Date,
    cubierta: Date | null,
    entrante?: string,
  ) {
    await pool.query(
      `INSERT INTO sustitucion (turno_id, solicitud_id, prestador_saliente, causa, justificada, actor_tipo, iniciada_en,
         plazo_hasta, prestador_entrante, cubierta_en)
       VALUES ($1, $2, $3, $4, false, 'sistema', $5, $6, $7, $8)`,
      [
        turnoId,
        s,
        id[saliente],
        causa,
        iniciada,
        new Date(+iniciada + 2 * HORA),
        entrante ? id[entrante] : null,
        cubierta,
      ],
    );
  }

  async function calificar(turnoId: string, s: string, autor: string, rol: string, destinatario: string, nota: number) {
    await pool.query(
      `INSERT INTO calificacion (id, turno_id, solicitud_id, autor_id, autor_rol, destinatario_id, nota, publicar_desde, creada_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
      [randomUUID(), turnoId, s, id[autor], rol, id[destinatario], nota, hace(DIA)],
    );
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

    const usuarios: Array<[string, string[], boolean]> = [
      ['c1', ['cliente'], false],
      ['c2', ['cliente'], false],
      ['c3', ['cliente'], false],
      ['c4', ['cliente'], false],
      ['p1', ['prestador'], false],
      ['p2', ['prestador'], false],
      ['p3', ['prestador'], false],
      ['p4', ['prestador'], false],
      ['coord', ['coordinador'], true],
      ['finanzas', ['finanzas'], true],
      ['soporte', ['soporte'], true],
      ['coordSin2fa', ['coordinador'], false],
    ];
    let n = 0;
    for (const [nombre, roles, mfa] of usuarios) {
      const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, telefono) VALUES ($1, $2) RETURNING id', [
        roles,
        `+53512300${String(n++).padStart(2, '0')}`,
      ]);
      id[nombre] = r.rows[0]!.id;
      t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, roles as never, { mfa })).acceso;
      if (roles[0] === 'cliente') {
        await pool.query('INSERT INTO cliente (usuario_id) VALUES ($1)', [id[nombre]]);
        paciente[nombre] = (
          await pool.query<{ id: string }>(
            `INSERT INTO paciente (cliente_id, nombre, sexo, salud_cifrada) VALUES ($1, 'Paciente sintético', 'mujer', 'e24c1.x') RETURNING id`,
            [id[nombre]],
          )
        ).rows[0]!.id;
      }
    }
    for (const [p, estado] of [
      ['p1', 'aprobado'],
      ['p2', 'aprobado'],
      ['p3', 'aprobado'],
      ['p4', 'suspendido'],
    ] as const) {
      await pool.query(
        `INSERT INTO prestador (usuario_id, nombre, sexo, tipo, estado) VALUES ($1, $2, 'mujer', 'enfermeria', $3)`,
        [id[p], `Prestadora ${p}`, estado],
      );
    }
    // p1, p2 y p4 con la misma disponibilidad (todos los días de 8:00 a 20:00); p3 sin disponibilidad declarada.
    for (const p of ['p1', 'p2', 'p4'])
      for (let dia = 1; dia <= 7; dia++)
        await pool.query(
          `INSERT INTO disponibilidad_regla (prestador_id, dia, desde, hasta) VALUES ($1, $2, '08:00', '20:00')`,
          [id[p], dia],
        );

    // Antes del periodo: cohorte de la recompra (primera solicitud pagada hace 60 a 90 días).
    const s1 = await solicitud('c1', hace(80 * DIA));
    await turno(s1, hace(79 * DIA), { prestador: 'p1' });
    const s2 = await solicitud('c1', hace(50 * DIA), { forma: 'efectivo' }); // vuelve a los 30 días
    const t2 = await turno(s2, hace(49 * DIA), { prestador: 'p1' });
    await efectivo(s2, t2, 'p1', 8000, hace(49 * DIA)); // periodo anterior: todo en efectivo
    const s3 = await solicitud('c2', hace(75 * DIA));
    await turno(s3, hace(74 * DIA), { prestador: 'p2' });
    const s4 = await solicitud('c2', hace(72 * DIA)); // vuelve a los 3 días y no vuelve a pedir: fuga con p2
    await turno(s4, hace(71 * DIA), { prestador: 'p2' });
    const s5 = await solicitud('c3', hace(70 * DIA)); // no vuelve
    await turno(s5, hace(69 * DIA), { prestador: 'p1' });

    // Dentro del periodo (últimos 30 días).
    const s6 = await solicitud('c4', hace(10 * DIA));
    const t6 = await turno(s6, hace(9 * DIA), {
      prestador: 'p1',
      asignadoEn: new Date(+hace(10 * DIA) + 20 * MIN),
      checkinEn: new Date(+hace(9 * DIA) + 5 * MIN),
    });
    await pago(s6, 'c4', 10000, hace(10 * DIA));
    await sustitucion(t6, s6, 'sin_confirmacion', 'p2', hace(9 * DIA + 3 * HORA), hace(9 * DIA + 2 * HORA), 'p1');
    await calificar(t6, s6, 'c4', 'cliente', 'p1', 5);
    await calificar(t6, s6, 'p1', 'prestador', 'c4', 3);

    const s7 = await solicitud('c4', hace(8 * DIA), { forma: 'efectivo' });
    const t7 = await turno(s7, hace(7 * DIA), {
      prestador: 'p2',
      horas: 12,
      asignadoEn: new Date(+hace(8 * DIA) + 30 * MIN),
      checkinEn: new Date(+hace(7 * DIA) + 20 * MIN),
    });
    await efectivo(s7, t7, 'p2', 5000, hace(7 * DIA));
    await calificar(t7, s7, 'c4', 'cliente', 'p2', 4);

    const s8 = await solicitud('c4', hace(6 * DIA), { urgente: true, estado: 'no_presentado' });
    const t8 = await turno(s8, hace(5 * DIA), {
      prestador: null,
      estado: 'cancelado',
      asignadoEn: new Date(+hace(6 * DIA) + 5 * MIN),
    });
    await pago(s8, 'c4', 6000, hace(6 * DIA));
    await sustitucion(t8, s8, 'no_presentado', 'p1', hace(5 * DIA), null);

    const s9 = await solicitud('c4', hace(2 * DIA), { estado: 'buscando', asignada: false });
    const t9 = await turno(s9, new Date(N + 2 * DIA), { prestador: null, estado: 'pendiente' });
    await sustitucion(t9, s9, 'cancelacion_prestador', 'p2', hace(HORA), null); // aún dentro de plazo: no cuenta
    await solicitud('c4', hace(3 * DIA), { estado: 'cancelada_cliente', asignada: false }); // no cuenta en cobertura
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('solo coordinación, finanzas y administración con 2FA; periodo inválido 400', async () => {
    expect((await pedir('/panel/indicadores')).statusCode).toBe(401);
    expect((await pedir('/panel/indicadores', 'c1')).statusCode).toBe(403);
    expect((await pedir('/panel/indicadores', 'p1')).statusCode).toBe(403);
    expect((await pedir('/panel/indicadores', 'soporte')).statusCode).toBe(403);
    const sin2fa = await pedir('/panel/indicadores', 'coordSin2fa');
    expect(sin2fa.statusCode).toBe(403);
    expect(sin2fa.json().error).toBe('requiere_2fa');
    expect((await pedir('/panel/indicadores', 'finanzas')).statusCode).toBe(200);
    const malo = await pedir('/panel/indicadores?desde=2027-01-02T00:00:00Z&hasta=2027-01-01T00:00:00Z', 'coord');
    expect(malo.statusCode).toBe(400);
    expect(malo.json().error).toBe('rango_invalido');
    expect((await pedir('/panel/indicadores?otro=1', 'coord')).statusCode).toBe(400);
  });

  it('los diez indicadores de la especificación con los datos de prueba', async () => {
    const r = await pedir('/panel/indicadores', 'coord');
    expect(r.statusCode).toBe(200);
    const cuerpo = r.json() as { desde: string; hasta: string; indicadores: Indicador[] };
    expect(Date.parse(cuerpo.hasta) - Date.parse(cuerpo.desde)).toBe(30 * DIA);
    const i = Object.fromEntries(cuerpo.indicadores.map((x) => [x.clave, x]));
    expect(cuerpo.indicadores.map((x) => x.clave)).toEqual([
      'recompra60',
      'cobertura',
      'equidad',
      'tiempoAsignacion',
      'puntualidad',
      'noPresentados',
      'sustitucionATiempo',
      'calificacionMedia',
      'pagoTarjeta',
      'fugaEstimada',
    ]);
    // Recompra: c1 y c2 vuelven dentro de 60 días, c3 no; c4 empezó dentro del periodo.
    expect(i.recompra60).toMatchObject({ numerador: 2, denominador: 3, estado: 'cumple' });
    expect(i.recompra60!.valor).toBeCloseTo(2 / 3);
    // Cobertura: s6, s7 y s8 asignadas, s9 buscando; la cancelada por el cliente antes de asignarse no cuenta.
    expect(i.cobertura).toMatchObject({ valor: 0.75, numerador: 3, denominador: 4, estado: 'no_cumple' });
    // Equidad: p1 con 8 h y p2 con 12 h con igual disponibilidad; p3 sin disponibilidad y p4 suspendida no cuentan.
    expect(i.equidad).toMatchObject({ denominador: 2, estado: 'no_cumple' });
    expect(i.equidad!.valor).toBeCloseTo(1 / 3);
    // Tiempo de asignación: 20 y 30 min en programados (el urgente no cuenta) → 25 min.
    expect(i.tiempoAsignacion).toMatchObject({ valor: 25, denominador: 2, estado: 'cumple', unidad: 'minutos' });
    expect(i.puntualidad).toMatchObject({ valor: 0.5, numerador: 1, denominador: 2, estado: 'no_cumple' });
    expect(i.noPresentados).toMatchObject({ numerador: 1, denominador: 3, estado: 'no_cumple' });
    expect(i.sustitucionATiempo).toMatchObject({ valor: 0.5, numerador: 1, denominador: 2, estado: 'no_cumple' });
    // Solo las notas de clientes: 5 y 4 (la de la prestadora no cuenta).
    expect(i.calificacionMedia).toMatchObject({ valor: 4.5, denominador: 2, estado: 'no_cumple', unidad: 'nota' });
    // Pago con tarjeta: 160 USD de 210 frente a 0 de 80 en el periodo anterior: sube.
    expect(i.pagoTarjeta).toMatchObject({ numerador: 16000, denominador: 21000, anterior: 0, estado: 'cumple' });
    expect(i.pagoTarjeta!.valor).toBeCloseTo(16 / 21);
    // Fuga: c2 con p2 (2 servicios, el último hace 71 días, no volvió a pedir); c1 con p1 aún no cumple 60 días.
    expect(i.fugaEstimada).toMatchObject({
      valor: 1,
      anterior: 0,
      denominador: 2,
      estado: 'no_cumple',
      unidad: 'pares',
    });
  });

  it('un periodo sin actividad dice «sin datos» en vez de inventar cifras', async () => {
    const vacio = await app.get(IndicadoresServicio).calcular(N - 400 * DIA, N - 370 * DIA, N);
    for (const x of vacio.indicadores) {
      if (x.clave === 'fugaEstimada') expect(x).toMatchObject({ valor: 0, anterior: 0, estado: 'cumple' });
      else expect(x.estado).toBe('sin_datos');
    }
  });
});
