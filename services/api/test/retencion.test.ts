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
import { IndicadoresServicio } from '../src/panel/indicadores.servicio';
import { RetencionServicio, UMBRALES_FUGA, VENTANAS_RECOMPRA } from '../src/panel/retencion.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;
const HORA = 3_600_000;
const DIA = 24 * HORA;

describe('retención: umbrales', () => {
  it('las ventanas y umbrales de la especificación', () => {
    expect(VENTANAS_RECOMPRA).toEqual([30, 60, 90]);
    expect(UMBRALES_FUGA.cancelaciones).toBeGreaterThanOrEqual(2);
    expect(UMBRALES_FUGA.diasSinVolver).toBeLessThan(60);
  });
});

describe.skipIf(!url)('retención y fuga (con Postgres y datos sintéticos)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};
  const paciente: Record<string, string> = {};
  const N = Date.now();
  const hace = (dias: number) => new Date(N - dias * DIA);
  const desde = N - 30 * DIA;

  const pedir = (ruta: string, quien?: string) =>
    app.inject({
      method: 'GET',
      url: `/api/v1${ruta}`,
      headers: quien ? { authorization: `Bearer ${t[quien]}` } : {},
    });

  /** Solicitud pagada (paso a «buscando») en `pagada`. */
  async function solicitud(cliente: string, pagada: Date) {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO solicitud (cliente_id, paciente_id, servicio, modalidad, municipio, lugar_cifrado, preferencia_sexo,
         urgente, forma_pago, precio_centavos, precio_detalle, estado, creado_en)
       VALUES ($1, $2, 'cuidados_basicos_enfermeria', 'turno_8', 'Plaza de la Revolución', 'e24c1.sintetico', 'indiferente',
         false, 'tarjeta', 8000, '{}', 'completada', $3) RETURNING id`,
      [id[cliente], paciente[cliente], new Date(+pagada - 5 * 60_000)],
    );
    const s = rows[0]!.id;
    await pool.query(
      `INSERT INTO transicion_solicitud (solicitud_id, de, a, actor_tipo, creado_en)
       VALUES ($1, 'pendiente_pago', 'buscando', 'sistema', $2)`,
      [s, pagada],
    );
    return s;
  }

  async function turno(s: string, prestador: string, inicio: Date, estado = 'completado') {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO turno (solicitud_id, inicio, fin, prestador_id, estado) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [s, inicio, new Date(+inicio + 8 * HORA), id[prestador], estado],
    );
    return rows[0]!.id;
  }

  async function intento(turnoId: string, s: string, autor: string, cuando: Date) {
    const m = randomUUID();
    await pool.query(
      `INSERT INTO chat_mensaje (id, turno_id, solicitud_id, autor_id, autor_rol, texto_cifrado, original_cifrado, oculto, creado_en)
       VALUES ($1, $2, $3, $4, 'prestador', 'e24c1.x', 'e24c1.y', true, $5)`,
      [m, turnoId, s, id[autor], cuando],
    );
    await pool.query(
      `INSERT INTO chat_intento_contacto (mensaje_id, turno_id, usuario_id, tipos, creado_en) VALUES ($1, $2, $3, '{telefono}', $4)`,
      [m, turnoId, id[autor], cuando],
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

    const usuarios: Array<[string, string, boolean]> = [
      ['c1', 'cliente', false],
      ['c2', 'cliente', false],
      ['c3', 'cliente', false],
      ['c4', 'cliente', false],
      ['c5', 'cliente', false],
      ['p1', 'prestador', false],
      ['p2', 'prestador', false],
      ['p3', 'prestador', false],
      ['coord', 'coordinador', true],
      ['finanzas', 'finanzas', true],
      ['soporte', 'soporte', true],
    ];
    let n = 0;
    for (const [nombre, rol, mfa] of usuarios) {
      const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, telefono) VALUES ($1, $2) RETURNING id', [
        [rol],
        `+53512400${String(n++).padStart(2, '0')}`,
      ]);
      id[nombre] = r.rows[0]!.id;
      t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, [rol] as never, { mfa })).acceso;
      if (rol === 'cliente') {
        await pool.query('INSERT INTO cliente (usuario_id) VALUES ($1)', [id[nombre]]);
        paciente[nombre] = (
          await pool.query<{ id: string }>(
            `INSERT INTO paciente (cliente_id, nombre, sexo, salud_cifrada) VALUES ($1, 'Paciente sintético', 'mujer', 'e24c1.x') RETURNING id`,
            [id[nombre]],
          )
        ).rows[0]!.id;
      }
      if (rol === 'prestador')
        await pool.query(
          `INSERT INTO prestador (usuario_id, nombre, sexo, tipo, estado) VALUES ($1, $2, 'mujer', 'enfermeria', 'aprobado')`,
          [id[nombre], `Prestadora ${nombre}`],
        );
    }

    // p1 declara 8 horas todos los días (56 por semana): trabaja menos que eso, sin caída de disponibilidad.
    // p3 no declara nada y completó un turno hace 4 días: caída de disponibilidad.
    for (let dia = 1; dia <= 7; dia++)
      await pool.query(
        `INSERT INTO disponibilidad_regla (prestador_id, dia, desde, hasta) VALUES ($1, $2, '08:00', '16:00')`,
        [id.p1, dia],
      );

    // c1: primera pagada hace 45 días y otra 25 días después → cohorte de 30 días, vuelve.
    //     Dos turnos completados con p1 (el último hace 19 días): par reciente, sin señal.
    const c1a = await solicitud('c1', hace(45));
    await turno(c1a, 'p1', hace(25));
    const c1b = await solicitud('c1', hace(20));
    await turno(c1b, 'p1', hace(19));
    // c2: primera hace 50 días y otra 45 días después → cohorte de 30 días, no vuelve dentro de 30.
    //     Dos turnos cancelados con p2 en los últimos 60 días: cancelaciones repetidas.
    await solicitud('c2', hace(50));
    const c2b = await solicitud('c2', hace(5));
    await turno(c2b, 'p2', hace(10), 'cancelado');
    await turno(c2b, 'p2', hace(6), 'cancelado');
    // c3: primera hace 75 días y otra 45 días después → cohorte de 60 días, vuelve.
    //     Un solo turno cancelado con p3: no es señal. Un intento de contacto de p3 hace 3 días: señal.
    await solicitud('c3', hace(75));
    const c3b = await solicitud('c3', hace(30));
    await turno(c3b, 'p3', hace(29), 'cancelado');
    const t3 = await turno(c3b, 'p3', hace(4));
    await intento(t3, c3b, 'p3', hace(3));
    // Un intento de hace 40 días con otro par (c1 y p1) queda fuera de la ventana de 30.
    const tViejo = await turno(c1a, 'p1', hace(41));
    await intento(tViejo, c1a, 'p1', hace(40));
    // c4: primera hace 100 días y otra 80 días después → cohorte de 90 días, vuelve.
    //     Dos turnos completados con p2 hace 99 y 98 días, pero volvió a pagar: sin señal.
    const c4a = await solicitud('c4', hace(100));
    await turno(c4a, 'p2', hace(99));
    await turno(c4a, 'p2', hace(98));
    await solicitud('c4', hace(20));
    // c5: una sola solicitud hace 110 días (un plan de dos turnos con p1) y no vuelve:
    //     cohorte de 90 días sin recompra y par sin volver.
    const c5a = await solicitud('c5', hace(110));
    await turno(c5a, 'p1', hace(109));
    await turno(c5a, 'p1', hace(108));
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('recompra a 30, 60 y 90 días por cohortes y clientes con 2 o más servicios', async () => {
    const r = await app.get(RetencionServicio).calcular(desde, N, N);
    expect(r.recompra).toEqual([
      { dias: 30, cohorte: 2, vuelven: 1, valor: 0.5 },
      { dias: 60, cohorte: 1, vuelven: 1, valor: 1 },
      { dias: 90, cohorte: 2, vuelven: 1, valor: 0.5 },
    ]);
    expect(r.dosOMas).toEqual({ clientes: 5, conDosOMas: 4, valor: 0.8 });
    // La recompra a 60 días coincide con el indicador del panel.
    const i = await app.get(IndicadoresServicio).calcular(desde, N, N);
    const r60 = i.indicadores.find((x) => x.clave === 'recompra60')!;
    expect([r60.numerador, r60.denominador]).toEqual([1, 1]);
  });

  it('un periodo sin cohortes da «sin datos» (null), no cero', async () => {
    const r = await app.get(RetencionServicio).recompra(30, N - 400 * DIA, N - 370 * DIA);
    expect(r).toEqual({ cohorte: 0, vuelven: 0 });
    const c = await app.get(RetencionServicio).calcular(N - 400 * DIA, N - 370 * DIA, N);
    expect(c.recompra.every((x) => x.valor === null)).toBe(true);
  });

  it('señales de fuga por par: sin volver, cancelaciones repetidas e intentos de contacto', async () => {
    const r = await app.get(RetencionServicio).calcular(desde, N, N);
    const resumen = r.senales.map((s) => [s.tipo, s.clienteId, s.prestadorId, s.cuenta]);
    expect(resumen).toEqual([
      ['par_sin_volver', id.c5, id.p1, 2],
      ['cancelaciones_repetidas', id.c2, id.p2, 2],
      ['intentos_contacto', id.c3, id.p3, 1],
      ['caida_disponibilidad', null, id.p3, 1],
    ]);
    expect(r.senales[3]!.horasSemana).toEqual({ disponibles: 0, trabajadas: 2 });
    expect(r.senales[0]!.ultimo).toBe(hace(108).toISOString());
    // Con el corte 60 días atrás, c1 y p1 tenían el intento viejo dentro de su ventana.
    const antes = await app.get(RetencionServicio).senales(N - 20 * DIA);
    expect(antes.filter((s) => s.tipo === 'intentos_contacto').map((s) => s.clienteId)).toEqual([id.c1]);
  });

  it('GET /panel/retencion: solo coordinación, finanzas y administración; sin datos personales', async () => {
    expect((await pedir('/panel/retencion')).statusCode).toBe(401);
    expect((await pedir('/panel/retencion', 'c1')).statusCode).toBe(403);
    expect((await pedir('/panel/retencion', 'soporte')).statusCode).toBe(403);
    expect(
      (await pedir('/panel/retencion?desde=2027-01-02T00:00:00Z&hasta=2027-01-01T00:00:00Z', 'coord')).statusCode,
    ).toBe(400);
    expect((await pedir('/panel/retencion', 'finanzas')).statusCode).toBe(200);
    const r = await pedir('/panel/retencion', 'coord');
    expect(r.statusCode).toBe(200);
    const cuerpo = r.json();
    expect(cuerpo.recompra.map((x: { dias: number }) => x.dias)).toEqual([30, 60, 90]);
    expect(cuerpo.senales).toHaveLength(4);
    expect(cuerpo.embudo.pasos.map((p: { paso: string }) => p.paso)).toEqual([
      'creada',
      'pagada',
      'asignada',
      'completada',
    ]);
    expect(r.body).not.toMatch(/\+535|Paciente|Prestadora|e24c1|Plaza/);
  });

  it('caída de disponibilidad: un bloqueo que cubre los próximos 14 días la provoca', async () => {
    const servicio = app.get(RetencionServicio);
    expect((await servicio.caidasDisponibilidad(N)).map((s) => s.prestadorId)).toEqual([id.p3]);
    await pool.query(
      `INSERT INTO disponibilidad_excepcion (prestador_id, tipo, inicio, fin, motivo) VALUES ($1, 'bloqueo', $2, $3, 'viaje')`,
      [id.p1, new Date(N - DIA), new Date(N + 15 * DIA)],
    );
    const caidas = await servicio.caidasDisponibilidad(N);
    // p1: último turno completado hace 19 días; p3: hace 4. De la más reciente a la más antigua.
    expect(caidas.map((s) => [s.prestadorId, s.clienteId, s.cuenta])).toEqual([
      [id.p3, null, 1],
      [id.p1, null, 3],
    ]);
    expect(caidas[1]!.horasSemana).toEqual({ disponibles: 0, trabajadas: 4 });
    // Un bloqueo de solo 3 días deja más de la mitad: sin señal para p1.
    await pool.query(`UPDATE disponibilidad_excepcion SET fin = $2 WHERE prestador_id = $1`, [
      id.p1,
      new Date(N + 3 * DIA),
    ]);
    expect((await servicio.caidasDisponibilidad(N)).map((s) => s.prestadorId)).toEqual([id.p3]);
    // Un prestador suspendido no cuenta.
    await pool.query(`UPDATE prestador SET estado = 'suspendido' WHERE usuario_id = $1`, [id.p3]);
    expect(await servicio.caidasDisponibilidad(N)).toEqual([]);
    await pool.query(`UPDATE prestador SET estado = 'aprobado' WHERE usuario_id = $1`, [id.p3]);
    await pool.query(`DELETE FROM disponibilidad_excepcion WHERE prestador_id = $1`, [id.p1]);
  });

  // Va al final: añade solicitudes pagadas hace casi un año que cambiarían las cohortes de las pruebas anteriores.
  it('embudo de solicitudes del periodo: pasos, conversiones y salidas, solo recuentos', async () => {
    const pasar = (s: string, a: string, dias: number) =>
      pool.query(
        `INSERT INTO transicion_solicitud (solicitud_id, de, a, actor_tipo, creado_en) VALUES ($1, null, $2, 'sistema', $3)`,
        [s, a, hace(dias)],
      );
    const e1 = await solicitud('c1', hace(295));
    await pasar(e1, 'asignada', 294.9);
    await pasar(e1, 'completada', 294);
    const e2 = await solicitud('c2', hace(295));
    await pasar(e2, 'cancelada_cliente', 294);
    const e3 = await solicitud('c3', hace(295));
    await pasar(e3, 'sin_cobertura', 294);
    // Creada pero nunca pagada.
    const e4 = await solicitud('c4', hace(295));
    await pool.query(`DELETE FROM transicion_solicitud WHERE solicitud_id = $1`, [e4]);
    const r = await app.get(RetencionServicio).embudo(N - 300 * DIA, N - 290 * DIA);
    expect(r).toEqual({
      pasos: [
        { paso: 'creada', cuenta: 4, conversion: null },
        { paso: 'pagada', cuenta: 3, conversion: 0.75 },
        { paso: 'asignada', cuenta: 1, conversion: 1 / 3 },
        { paso: 'completada', cuenta: 1, conversion: 1 },
      ],
      salidas: [
        { paso: 'cancelada', cuenta: 1 },
        { paso: 'sin_cobertura', cuenta: 1 },
      ],
    });
    // Un periodo vacío: todo a cero y conversiones sin datos.
    const vacio = await app.get(RetencionServicio).embudo(N - 500 * DIA, N - 490 * DIA);
    expect(vacio.pasos.map((p) => [p.cuenta, p.conversion])).toEqual([
      [0, null],
      [0, null],
      [0, null],
      [0, null],
    ]);
  });
});
