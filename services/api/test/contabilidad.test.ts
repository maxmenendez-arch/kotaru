import fc from 'fast-check';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CUENTAS, ContabilidadServicio, RETENCION_HORAS } from '../src/contabilidad/contabilidad.servicio';
import { migrar } from '../src/db/migrar';

const url = process.env.DATABASE_URL_PRUEBAS;
const HORA = 3_600_000;
const PRESTADORES = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];

describe.skipIf(!url)('libro contable de doble entrada (con Postgres)', () => {
  let pool: Pool;
  let libro: ContabilidadServicio;

  async function vaciar() {
    await pool.query('TRUNCATE movimiento_contable, asiento');
    await pool.query(`DELETE FROM cuenta WHERE titular_tipo <> 'plataforma'`);
  }

  /** Invariantes globales: cada asiento cuadra y el libro entero suma cero. */
  async function cuadra() {
    const malos = await pool.query(
      'SELECT asiento_id FROM movimiento_contable GROUP BY asiento_id HAVING sum(importe_centavos) <> 0 OR count(*) < 2',
    );
    expect(malos.rows).toEqual([]);
    const total = await pool.query('SELECT coalesce(sum(importe_centavos), 0)::bigint AS s FROM movimiento_contable');
    expect(Number(total.rows[0].s)).toBe(0);
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url, max: 10 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    libro = new ContabilidadServicio(pool);
  }, 60_000);

  afterAll(async () => {
    await pool.end();
  });

  it('la base rechaza un asiento que no cuadra y no deja modificar ni borrar', async () => {
    await vaciar();
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const a = await c.query(
        `INSERT INTO asiento (tipo, clave_idempotencia, descripcion) VALUES ('ajuste', 'x', 'prueba') RETURNING id`,
      );
      await c.query(
        `INSERT INTO movimiento_contable (asiento_id, cuenta_id, importe_centavos) VALUES ($1, 'pasarela', 100)`,
        [a.rows[0].id],
      );
      await c.query(
        `INSERT INTO movimiento_contable (asiento_id, cuenta_id, importe_centavos) VALUES ($1, 'ajustes', -99)`,
        [a.rows[0].id],
      );
      await expect(c.query('COMMIT')).rejects.toThrow(/no cuadra/);
    } finally {
      await c.query('ROLLBACK').catch(() => undefined);
      c.release();
    }
    await libro.cobro({ pagoId: 'p1', importe: 5400 });
    await expect(pool.query('UPDATE movimiento_contable SET importe_centavos = 1')).rejects.toThrow(/no se modifica/);
    await expect(pool.query('DELETE FROM asiento')).rejects.toThrow(/no se modifica/);
    await expect(
      libro.asentar(pool, {
        tipo: 'ajuste',
        clave: 'y',
        descripcion: 'x',
        lineas: [
          { cuenta: 'pasarela', importe: 1 },
          { cuenta: 'ajustes', importe: -2 },
        ],
      }),
    ).rejects.toThrow();
  });

  it('con un cliente de la base, el asiento va en la transacción de quien llama (D-89)', async () => {
    await vaciar();
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await libro.cobro({ pagoId: '00000000-0000-4000-8000-0000000000d1', importe: 1500 }, c);
      // Dentro de la transacción se ve; desde otra conexión, todavía no.
      expect((await c.query(`SELECT 1 FROM asiento WHERE clave_idempotencia LIKE 'cobro:%'`)).rowCount).toBe(1);
      expect((await pool.query(`SELECT 1 FROM asiento WHERE clave_idempotencia LIKE 'cobro:%'`)).rowCount).toBe(0);
      await c.query('ROLLBACK');
    } finally {
      c.release();
    }
    // Quien llama deshizo su transacción: no queda asiento ni movimiento suelto.
    expect((await pool.query('SELECT 1 FROM asiento')).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM movimiento_contable')).rowCount).toBe(0);
    // Sin cliente, sigue abriendo una transacción propia.
    await libro.cobro({ pagoId: '00000000-0000-4000-8000-0000000000d2', importe: 900 });
    expect((await pool.query('SELECT 1 FROM asiento')).rowCount).toBe(1);
    await cuadra();
  });

  it('flujo completo: cobro, ganancia retenida 48 h, propina íntegra, deuda de efectivo y liquidación', async () => {
    await vaciar();
    const [p] = PRESTADORES as [string];
    const t0 = Date.UTC(2027, 0, 10, 12);
    await libro.cobro({ pagoId: 'pago-1', importe: 5400 });
    expect((await libro.cobro({ pagoId: 'pago-1', importe: 5400 })).repetido).toBe(true); // idempotente
    await libro.ganancia({ turnoId: 'turno-1', prestadorId: p, bruto: 5400, comision: 1080, ahora: t0 });
    await libro.propina({ referencia: 'turno-1', prestadorId: p, importe: 500, ahora: t0 });
    await libro.deudaEfectivo({ turnoId: 'turno-2', prestadorId: p, comision: 700 });

    expect(await libro.saldoPrestador(p, t0 + HORA)).toEqual({
      porPagar: 4820,
      retenido: 4820,
      disponible: 0,
      deuda: 700,
      liquidable: 0,
    });
    expect(await libro.liquidar({ prestadorId: p, clave: 'l1', ahora: t0 + HORA })).toEqual({
      pagado: 0,
      compensado: 0,
      repetida: false,
    });

    const despues = t0 + (RETENCION_HORAS + 1) * HORA;
    expect(await libro.saldoPrestador(p, despues)).toEqual({
      porPagar: 4820,
      retenido: 0,
      disponible: 4820,
      deuda: 700,
      liquidable: 4120,
    });
    expect(await libro.liquidar({ prestadorId: p, clave: 'l2', ahora: despues })).toEqual({
      pagado: 4120,
      compensado: 700,
      repetida: false,
    });
    expect(await libro.liquidar({ prestadorId: p, clave: 'l2', ahora: despues })).toMatchObject({ repetida: true });
    expect(await libro.saldoPrestador(p, despues)).toEqual({
      porPagar: 0,
      retenido: 0,
      disponible: 0,
      deuda: 0,
      liquidable: 0,
    });
    // Pasarela: entró 5400 + 500, salió 4120 → 1780 = comisiones 1080 + 700 de la deuda cobrada.
    expect(await libro.saldoCuenta(CUENTAS.pasarela)).toBe(1780);
    expect(await libro.saldoCuenta(CUENTAS.comisiones)).toBe(-1780);
    await cuadra();
  });

  it('propiedad: con cualquier secuencia de operaciones todo asiento cuadra y los saldos coinciden con un modelo', async () => {
    const prestador = fc.constantFrom(...PRESTADORES);
    const importe = fc.integer({ min: 1, max: 200_000 });
    const operacion = fc.oneof(
      fc.record({
        t: fc.constant('tarjeta' as const),
        p: prestador,
        bruto: importe,
        tasa: fc.constantFrom(0.12, 0.15, 0.2),
      }),
      fc.record({
        t: fc.constant('efectivo' as const),
        p: prestador,
        bruto: fc.integer({ min: 1, max: 6000 }),
        tasa: fc.constantFrom(0.15, 0.2),
      }),
      fc.record({ t: fc.constant('propina' as const), p: prestador, importe: fc.integer({ min: 1, max: 5000 }) }),
      fc.record({
        t: fc.constant('cancelacion' as const),
        importe,
        devuelto: fc.double({ min: 0, max: 1, noNaN: true }),
      }),
      fc.record({ t: fc.constant('tiempo' as const), horas: fc.integer({ min: 1, max: 72 }) }),
      fc.record({ t: fc.constant('liquidar' as const), p: prestador }),
    );

    await fc.assert(
      fc.asyncProperty(fc.array(operacion, { minLength: 1, maxLength: 25 }), async (ops) => {
        await vaciar();
        let ahora = Date.UTC(2027, 0, 1);
        let n = 0;
        // Modelo independiente: lo que «debería» haber.
        const modelo = {
          pasarela: 0,
          anticipos: 0,
          comisiones: 0,
          ganancias: new Map<string, Array<{ importe: number; desde: number }>>(),
          pagado: new Map<string, number>(),
          deuda: new Map<string, number>(),
        };
        const saldoModelo = (p: string) => {
          const lista = modelo.ganancias.get(p) ?? [];
          const total = lista.reduce((s, g) => s + g.importe, 0) - (modelo.pagado.get(p) ?? 0);
          const retenido = lista.filter((g) => g.desde > ahora).reduce((s, g) => s + g.importe, 0);
          const disponible = total - retenido;
          const deuda = modelo.deuda.get(p) ?? 0;
          return { porPagar: total, retenido, disponible, deuda, liquidable: Math.max(0, disponible - deuda) };
        };
        for (const op of ops) {
          const ref = `op${++n}`;
          if (op.t === 'tarjeta') {
            const comision = Math.round(op.bruto * op.tasa);
            await libro.cobro({ pagoId: ref, importe: op.bruto });
            await libro.ganancia({ turnoId: ref, prestadorId: op.p, bruto: op.bruto, comision, ahora });
            modelo.pasarela += op.bruto;
            modelo.comisiones += comision;
            modelo.ganancias.set(op.p, [
              ...(modelo.ganancias.get(op.p) ?? []),
              { importe: op.bruto - comision, desde: ahora + RETENCION_HORAS * HORA },
            ]);
          } else if (op.t === 'efectivo') {
            const comision = Math.max(1, Math.round(op.bruto * op.tasa));
            await libro.deudaEfectivo({ turnoId: ref, prestadorId: op.p, comision });
            modelo.comisiones += comision;
            modelo.deuda.set(op.p, (modelo.deuda.get(op.p) ?? 0) + comision);
          } else if (op.t === 'propina') {
            await libro.propina({ referencia: ref, prestadorId: op.p, importe: op.importe, ahora });
            modelo.pasarela += op.importe;
            modelo.ganancias.set(op.p, [
              ...(modelo.ganancias.get(op.p) ?? []),
              { importe: op.importe, desde: ahora + RETENCION_HORAS * HORA },
            ]);
          } else if (op.t === 'cancelacion') {
            const devuelto = Math.round(op.importe * op.devuelto);
            await libro.cobro({ pagoId: ref, importe: op.importe });
            if (devuelto > 0) await libro.reembolso({ clave: ref, pagoId: ref, importe: devuelto });
            modelo.pasarela += op.importe - devuelto;
            modelo.anticipos += op.importe - devuelto;
          } else if (op.t === 'tiempo') {
            ahora += op.horas * HORA;
          } else {
            const antes = saldoModelo(op.p);
            const r = await libro.liquidar({ prestadorId: op.p, clave: ref, ahora });
            expect(r.pagado + r.compensado).toBe(Math.max(antes.disponible, 0));
            expect(r.pagado).toBe(antes.liquidable);
            if (antes.disponible > 0) {
              modelo.pagado.set(op.p, (modelo.pagado.get(op.p) ?? 0) + antes.disponible);
              modelo.deuda.set(op.p, antes.deuda - r.compensado);
              modelo.pasarela -= r.pagado;
            }
          }
          // Tras CADA operación: saldos coherentes con el modelo.
          for (const p of PRESTADORES) {
            const real = await libro.saldoPrestador(p, ahora);
            expect(real).toEqual(saldoModelo(p));
            expect(real.retenido).toBeGreaterThanOrEqual(0);
            expect(real.disponible).toBeGreaterThanOrEqual(0);
            expect(real.deuda).toBeGreaterThanOrEqual(0);
          }
          expect(await libro.saldoCuenta(CUENTAS.pasarela)).toBe(modelo.pasarela);
          expect(0 - (await libro.saldoCuenta(CUENTAS.comisiones))).toBe(modelo.comisiones);
          expect(0 - (await libro.saldoCuenta(CUENTAS.anticipos))).toBe(modelo.anticipos);
        }
        await cuadra();
      }),
      { numRuns: 30, seed: 20261211 },
    );
  }, 300_000);

  it('dos liquidaciones simultáneas del mismo prestador pagan una sola vez', async () => {
    await vaciar();
    const [p] = PRESTADORES as [string];
    await libro.propina({ referencia: 'r1', prestadorId: p, importe: 1000, ahora: 0 });
    const rs = await Promise.all(
      Array.from({ length: 8 }, (_, i) => libro.liquidar({ prestadorId: p, clave: `l${i}`, ahora: Date.now() })),
    );
    expect(rs.reduce((s, r) => s + r.pagado, 0)).toBe(1000);
    await cuadra();
  });
});
