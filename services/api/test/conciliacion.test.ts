import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { instanteHabana, sumarDias } from '@e24/config';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { ConciliacionServicio, ayerHabana, compararPago } from '../src/conciliacion/conciliacion.servicio';
import { leerEntorno } from '../src/config/entorno';
import { ContabilidadServicio } from '../src/contabilidad/contabilidad.servicio';
import { migrar } from '../src/db/migrar';
import { comprobanteLiquidacionPdf, importeUsd, lineasComprobante } from '../src/documentos/comprobante';
import { escaparTextoPdf, generarPdf } from '../src/documentos/pdf';

const url = process.env.DATABASE_URL_PRUEBAS;

describe('comparar un pago con la pasarela y el libro', () => {
  const ok = {
    estado: 'cobrado',
    importe: 5000,
    importeAsiento: 5000,
    externo: { estado: 'pagado', importeCentavos: 5000 },
  } as const;
  it('todo igual: sin diferencias', () => {
    expect(compararPago(ok)).toEqual([]);
    expect(
      compararPago({
        ...ok,
        estado: 'pendiente',
        importeAsiento: null,
        externo: { estado: 'pendiente', importeCentavos: 5000 },
      }),
    ).toEqual([]);
    expect(compararPago({ ...ok, estado: 'duplicado', importeAsiento: null })).toEqual([]);
  });
  it('detecta cada tipo de diferencia', () => {
    expect(compararPago({ ...ok, externo: { estado: 'fallido', importeCentavos: 5000 } }).map((d) => d.tipo)).toEqual([
      'estado',
    ]);
    expect(compararPago({ ...ok, estado: 'pendiente', importeAsiento: null }).map((d) => d.tipo)).toEqual(['estado']);
    expect(compararPago({ ...ok, externo: { estado: 'pagado', importeCentavos: 4000 } }).map((d) => d.tipo)).toEqual([
      'importe',
    ]);
    expect(compararPago({ ...ok, importeAsiento: null }).map((d) => d.tipo)).toEqual(['sin_asiento']);
    expect(compararPago({ ...ok, importeAsiento: 4500 }).map((d) => d.tipo)).toEqual(['asiento_importe']);
    expect(compararPago({ ...ok, externo: null }).map((d) => d.tipo)).toEqual(['consulta_fallida']);
  });
  it('el worker concilia el día anterior de La Habana', () => {
    // 2026-03-10 02:00 UTC aún es el 9 en La Habana: el día anterior es el 8.
    expect(ayerHabana(Date.UTC(2026, 2, 10, 2, 0))).toBe('2026-03-08');
    expect(ayerHabana(Date.UTC(2026, 2, 10, 12, 0))).toBe('2026-03-09');
  });
});

describe('PDF de comprobante', () => {
  it('escapa paréntesis y barras y cambia lo que no es latín 1', () => {
    expect(escaparTextoPdf('a(b)c\\d')).toBe('a\\(b\\)c\\\\d');
    expect(escaparTextoPdf('Ñandú • 😀')).toBe('Ñandú - ?');
  });
  it('la tabla xref apunta a cada objeto', () => {
    const muchas = Array.from({ length: 80 }, (_, i) => ({ texto: `Línea ${i}` }));
    const pdf = generarPdf(muchas, 'prueba');
    const s = pdf.toString('latin1');
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(s).toMatch(/\/Count 2 /); // 80 líneas no caben en una página A4
    const inicio = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(inicio, inicio + 4)).toBe('xref');
    const entradas = s
      .slice(inicio)
      .split('\n')
      .slice(3)
      .filter((l) => / 00000 n $/.test(l));
    entradas.forEach((l, i) => expect(s.slice(Number(l.slice(0, 10))).startsWith(`${i + 1} 0 obj`)).toBe(true));
  });
  it('comprobante de liquidación en es y en', () => {
    const datos = {
      numero: 'a1b2',
      prestadorNombre: 'María Pérez',
      desde: '2026-12-01',
      hasta: '2026-12-07',
      fecha: '2026-12-08T14:00:00Z',
      disponible: 123456,
      compensado: 2000,
      pagado: 121456,
      idioma: 'es' as const,
    };
    expect(importeUsd(123456, 'es')).toMatch(/^1\.?234,56 USD$/);
    expect(importeUsd(5, 'en')).toBe('0.05 USD');
    const es = lineasComprobante(datos).map((l) => l.texto);
    expect(es).toContain('Prestador: María Pérez');
    expect(es.some((t) => t.includes('Pendiente de validación legal'))).toBe(true);
    const en = lineasComprobante({ ...datos, idioma: 'en' }).map((l) => l.texto);
    expect(en).toContain('Amount paid: 1,214.56 USD');
    const pdf = comprobanteLiquidacionPdf(datos).toString('latin1');
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf).toContain('(Prestador: María Pérez) Tj');
  });
});

describe.skipIf(!url)('conciliación diaria (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const ayer = ayerHabana(Date.now());
  let n = 0;

  /** Pago sintético: nuestro registro, la pasarela simulada y, si se pide, el asiento de cobro. */
  async function pago(o: {
    fecha: string;
    nuestro: string;
    importe: number;
    pasarela: string;
    importePasarela?: number;
    asiento?: number;
  }) {
    const pid = randomUUID();
    const ext = `sim-conc-${++n}`;
    const instante = new Date(instanteHabana(o.fecha, 10));
    const c = await pool.connect();
    try {
      // Sin solicitud ni cliente reales: se saltan las claves foráneas solo en esta conexión.
      await c.query(`SET session_replication_role = replica`);
      await c.query(
        `INSERT INTO pago (id, solicitud_id, cliente_id, proveedor, id_externo, importe_centavos, estado, clave_idempotencia, creado_en, cobrado_en)
         VALUES ($1, $2, $3, 'simulado', $4, $5, $6, $7, $8, $9)`,
        [
          pid,
          randomUUID(),
          randomUUID(),
          ext,
          o.importe,
          o.nuestro,
          `conc:${pid}`,
          instante,
          o.nuestro === 'cobrado' ? instante : null,
        ],
      );
      await c.query(`SET session_replication_role = origin`);
    } finally {
      c.release();
    }
    await pool.query(
      `INSERT INTO pasarela_simulada (id_externo, clave_idempotencia, referencia, importe_centavos, estado, url_retorno)
       VALUES ($1, $2, $3, $4, $5, 'http://x')`,
      [ext, `conc:${pid}`, pid, o.importePasarela ?? o.importe, o.pasarela],
    );
    if (o.asiento) await app.get(ContabilidadServicio).cobro({ pagoId: pid, importe: o.asiento });
    return pid;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url, max: 10 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'a'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('las diferencias generan alerta; un día que cuadra no', async () => {
    const bueno = await pago({ fecha: ayer, nuestro: 'cobrado', importe: 5000, pasarela: 'pagado', asiento: 5000 });
    const noCobrado = await pago({
      fecha: ayer,
      nuestro: 'cobrado',
      importe: 3000,
      pasarela: 'pendiente',
      asiento: 3000,
    });
    const perdido = await pago({ fecha: ayer, nuestro: 'pendiente', importe: 2000, pasarela: 'pagado' });
    const otroImporte = await pago({
      fecha: ayer,
      nuestro: 'cobrado',
      importe: 4000,
      pasarela: 'pagado',
      importePasarela: 3900,
      asiento: 4000,
    });
    const sinAsiento = await pago({ fecha: ayer, nuestro: 'cobrado', importe: 1000, pasarela: 'pagado' });
    const antes = sumarDias(ayer, -2);
    await pago({ fecha: antes, nuestro: 'cobrado', importe: 1000, pasarela: 'fallido', asiento: 1000 });

    const servicio = app.get(ConciliacionServicio);
    const r = await servicio.conciliar(ayer);
    expect(r).toMatchObject({
      fecha: ayer,
      proveedor: 'simulado',
      revisados: 5,
      diferencias: 4,
      estado: 'con_diferencias',
    });
    const { rows } = await pool.query<{ pago_id: string; tipo: string }>(
      'SELECT pago_id, tipo FROM conciliacion_diferencia WHERE conciliacion_id = $1 ORDER BY id',
      [r.id],
    );
    const porPago = Object.fromEntries(rows.map((d) => [d.pago_id, d.tipo]));
    expect(porPago).toEqual({
      [noCobrado]: 'estado',
      [perdido]: 'estado',
      [otroImporte]: 'importe',
      [sinAsiento]: 'sin_asiento',
    });
    expect(porPago[bueno]).toBeUndefined();
    const alertas = await servicio.alertas();
    expect(alertas).toHaveLength(1);
    expect(alertas[0]).toMatchObject({ tipo: 'conciliacion', referencia: `simulado:${ayer}` });

    // Repetir el mismo día sustituye el resultado (no duplica ni la conciliación ni la alerta).
    const r2 = await servicio.conciliar(ayer);
    expect(r2.diferencias).toBe(4);
    expect((await pool.query('SELECT count(*)::int AS n FROM conciliacion WHERE fecha = $1', [ayer])).rows[0].n).toBe(
      1,
    );
    expect(await servicio.alertas()).toHaveLength(1);

    // Un día sin pagos cuadra y no deja alerta.
    const vacio = await servicio.conciliar(sumarDias(ayer, -5));
    expect(vacio).toMatchObject({ revisados: 0, diferencias: 0, estado: 'cuadra' });
    expect(await servicio.alertas()).toHaveLength(1);
    const lista = await servicio.listar();
    expect(lista[0]).toMatchObject({ fecha: ayer, estado: 'con_diferencias' });
  });

  it('solo finanzas y administración: sin sesión 401', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/conciliaciones' });
    expect(r.statusCode).toBe(401);
  });
});
