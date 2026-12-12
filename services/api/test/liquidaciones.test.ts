import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { ContabilidadServicio } from '../src/contabilidad/contabilidad.servicio';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import { semanaHabana } from '../src/liquidaciones/liquidaciones.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;

describe('semana de la liquidación', () => {
  it('es el lunes de la semana en La Habana', () => {
    // Jueves 2026-12-10 a mediodía → lunes 7; domingo 13 → también el 7; lunes 14 → el 14.
    expect(semanaHabana(Date.UTC(2026, 11, 10, 17))).toBe('2026-12-07');
    expect(semanaHabana(Date.UTC(2026, 11, 13, 17))).toBe('2026-12-07');
    expect(semanaHabana(Date.UTC(2026, 11, 14, 17))).toBe('2026-12-14');
  });
});

describe.skipIf(!url)('liquidación semanal asistida (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};

  const pedir = (method: 'GET' | 'POST', ruta: string, quien?: string, payload?: object) =>
    app.inject({
      method,
      url: `/api/v1${ruta}`,
      payload,
      headers: quien ? { authorization: `Bearer ${t[quien]}` } : {},
    });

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
      ['otra', ['prestador']],
    ] as const) {
      const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, email) VALUES ($1, $2) RETURNING id', [
        roles,
        `${nombre}@e24.test`,
      ]);
      id[nombre] = r.rows[0]!.id;
      t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, [...roles], { mfa: true })).acceso;
    }
    await pool.query(
      `INSERT INTO prestador (usuario_id, nombre, sexo, tipo, estado) VALUES ($1, 'Yanet Núñez', 'mujer', 'enfermeria', 'aprobado')`,
      [id.enfermera],
    );
    // Servicio con tarjeta completado hace 3 días: 100 USD brutos, 20 de comisión, ya fuera de la retención.
    await app.get(ContabilidadServicio).ganancia({
      turnoId: 'turno-liq-1',
      prestadorId: id.enfermera!,
      bruto: 10000,
      comision: 2000,
      ahora: Date.now() - 3 * 24 * 3_600_000,
    });
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('propuesta, liquidación una sola vez por semana y comprobante PDF', async () => {
    expect((await pedir('GET', '/liquidaciones/propuesta', 'ana')).statusCode).toBe(403);
    const p = await pedir('GET', '/liquidaciones/propuesta', 'finanzas');
    expect(p.statusCode, p.body).toBe(200);
    expect(p.json().semana).toBe(semanaHabana(Date.now()));
    expect(p.json().prestadores).toEqual([
      expect.objectContaining({
        prestadorId: id.enfermera,
        nombre: 'Yanet Núñez',
        liquidable: 8000,
        liquidadaEstaSemana: false,
        asientoId: null,
      }),
    ]);

    const r = await pedir('POST', '/liquidaciones', 'finanzas', { prestadorId: id.enfermera });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ pagado: 8000, compensado: 0, repetida: false });
    const asientoId = r.json().asientoId as string;
    const otra = await pedir('POST', '/liquidaciones', 'finanzas', { prestadorId: id.enfermera });
    expect(otra.json()).toMatchObject({ pagado: 0, repetida: true, asientoId });
    expect((await pedir('GET', '/liquidaciones/propuesta', 'finanzas')).json().prestadores[0]).toMatchObject({
      liquidable: 0,
      liquidadaEstaSemana: true,
      asientoId,
    });
    const auditoria = await pool.query(`SELECT 1 FROM auditoria WHERE accion = 'liquidar' AND entidad_id = $1`, [
      asientoId,
    ]);
    expect(auditoria.rowCount).toBe(1);

    // Criterio: comprobante PDF generado (la propia enfermera y finanzas; otra prestadora no).
    const pdf = await pedir('GET', `/liquidaciones/${asientoId}/comprobante`, 'enfermera');
    expect(pdf.statusCode, pdf.body).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    const texto = pdf.rawPayload.toString('latin1');
    expect(texto.startsWith('%PDF-1.4')).toBe(true);
    expect(texto).toContain('(Prestador: Yanet Núñez) Tj');
    expect(texto).toContain('(Importe pagado: 80,00 USD) Tj');
    const en = await pedir('GET', `/liquidaciones/${asientoId}/comprobante?idioma=en`, 'finanzas');
    expect(en.rawPayload.toString('latin1')).toContain('(Amount paid: 80.00 USD) Tj');
    expect((await pedir('GET', `/liquidaciones/${asientoId}/comprobante`, 'otra')).statusCode).toBe(403);
    expect(
      (await pedir('GET', `/liquidaciones/00000000-0000-0000-0000-000000000000/comprobante`, 'finanzas')).statusCode,
    ).toBe(404);

    // Certificado de ingresos del año: 80 USD acreditados y 80 pagados.
    const anio = new Date(Date.now() - 3 * 24 * 3_600_000).getUTCFullYear();
    const cert = await pedir('GET', `/liquidaciones/certificado?anio=${anio}`, 'enfermera');
    expect(cert.statusCode, cert.body).toBe(200);
    const ct = cert.rawPayload.toString('latin1');
    expect(ct).toContain('(Prestador: Yanet Núñez) Tj');
    expect(ct).toContain('(Ingresos acreditados \\(después de comisiones\\): 80,00 USD) Tj');
    expect(ct).toContain('(Pagado en liquidaciones: 80,00 USD) Tj');
    expect(
      (await pedir('GET', `/liquidaciones/certificado?anio=${anio}&prestadorId=${id.enfermera}`, 'otra')).statusCode,
    ).toBe(403);
    expect(
      (await pedir('GET', `/liquidaciones/certificado?anio=${anio}&prestadorId=${id.enfermera}`, 'finanzas'))
        .statusCode,
    ).toBe(200);
    expect((await pedir('GET', `/liquidaciones/certificado?anio=${anio}`, 'finanzas')).statusCode).toBe(404);
  });
});
