import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../db/tokens';

/** Horas que las ganancias del prestador quedan retenidas tras el servicio (plazo de reclamo). */
export const RETENCION_HORAS = 48;
const HORA = 3_600_000;

export type TipoAsiento =
  'cobro' | 'ganancia' | 'propina' | 'reembolso' | 'ajuste' | 'deuda_efectivo' | 'liquidacion' | 'cancelacion';

export interface Linea {
  cuenta: string;
  /** Centavos: > 0 debe, < 0 haber. */
  importe: number;
  disponibleDesde?: Date;
}

export interface SaldoPrestador {
  /** Todo lo que se le debe (incluye lo retenido). */
  porPagar: number;
  /** Ganado hace menos de 48 h: aún no se puede liquidar. */
  retenido: number;
  disponible: number;
  /** Comisiones de servicios en efectivo que debe a la plataforma. */
  deuda: number;
  /** Lo que recibiría hoy: disponible menos la deuda que se le descuenta. */
  liquidable: number;
}

export const CUENTAS = {
  pasarela: 'pasarela',
  anticipos: 'anticipos_clientes',
  comisiones: 'ingresos_comision',
  ajustes: 'ajustes',
} as const;

type Db = Pool | PoolClient;

/**
 * Libro contable de doble entrada. Cada operación es un asiento que suma cero (la base lo
 * comprueba) y lleva una clave de idempotencia: repetir la operación no duplica dinero.
 *
 * Flujo con tarjeta: cobro (pasarela ↔ anticipos) → al completar el servicio, ganancia
 * (anticipos → prestador retenido 48 h + comisión) → liquidación (prestador → pasarela, menos
 * la deuda de efectivo). En efectivo el prestador cobra en mano y queda debiendo la comisión.
 */
@Injectable()
export class ContabilidadServicio {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  static porPagar(prestadorId: string) {
    return `prestador:${prestadorId}:por_pagar`;
  }

  static deuda(prestadorId: string) {
    return `prestador:${prestadorId}:deuda_efectivo`;
  }

  private async cuentasPrestador(db: Db, prestadorId: string) {
    await db.query(
      `INSERT INTO cuenta (id, tipo, titular_tipo, titular_id, nombre) VALUES
         ($1, 'pasivo', 'prestador', $3, 'Ganancias por pagar'),
         ($2, 'activo', 'prestador', $3, 'Deuda de comisiones en efectivo')
       ON CONFLICT (id) DO NOTHING`,
      [ContabilidadServicio.porPagar(prestadorId), ContabilidadServicio.deuda(prestadorId), prestadorId],
    );
  }

  /** Crea un asiento (o devuelve el existente con la misma clave). Debe ir dentro de una transacción si `db` es un cliente. */
  async asentar(
    db: Db,
    a: {
      tipo: TipoAsiento;
      clave: string;
      descripcion: string;
      referencia?: string;
      creadoPor?: string;
      lineas: Linea[];
      /** Solo para las semillas de demostración (D-89): fecha del asiento; por defecto, ahora. */
      creadoEn?: Date;
    },
  ): Promise<{ id: string; repetido: boolean }> {
    const lineas = a.lineas.filter((l) => l.importe !== 0);
    if (lineas.length < 2) throw new BadRequestException({ error: 'asiento_incompleto' });
    if (lineas.some((l) => !Number.isSafeInteger(l.importe)))
      throw new BadRequestException({ error: 'importe_no_entero' });
    if (lineas.reduce((s, l) => s + l.importe, 0) !== 0) throw new BadRequestException({ error: 'asiento_no_cuadra' });
    const nuevo = await db.query<{ id: string }>(
      `INSERT INTO asiento (tipo, referencia, clave_idempotencia, descripcion, creado_por, creado_en)
       VALUES ($1, $2, $3, $4, $5, coalesce($6::timestamptz, now()))
       ON CONFLICT (clave_idempotencia) DO NOTHING RETURNING id`,
      [a.tipo, a.referencia ?? null, a.clave, a.descripcion, a.creadoPor ?? null, a.creadoEn ?? null],
    );
    if (!nuevo.rows[0]) {
      const existente = await db.query<{ id: string }>('SELECT id FROM asiento WHERE clave_idempotencia = $1', [
        a.clave,
      ]);
      return { id: existente.rows[0]!.id, repetido: true };
    }
    const id = nuevo.rows[0].id;
    for (const l of lineas) {
      await db.query(
        'INSERT INTO movimiento_contable (asiento_id, cuenta_id, importe_centavos, disponible_desde) VALUES ($1, $2, $3, $4)',
        [id, l.cuenta, l.importe, l.disponibleDesde ?? null],
      );
    }
    return { id, repetido: false };
  }

  /**
   * Ejecuta `f` en la transacción de quien llama si recibe un cliente de la base (`PoolClient`) y, si no,
   * en una propia. El cliente se reconoce por `release`: `connect` lo tienen también los clientes, y con
   * esa prueba los asientos iban en otra conexión, fuera de la transacción de quien llamaba (D-89).
   */
  private async enTransaccion<T>(db: Db | undefined, f: (c: Db) => Promise<T>): Promise<T> {
    if (db && typeof (db as PoolClient).release === 'function') return f(db);
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await f(c);
      await c.query('COMMIT');
      return r;
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  }

  /** Cobro con tarjeta confirmado por la pasarela: el dinero entra y se debe al cliente hasta prestar el servicio. */
  cobro(o: { pagoId: string; importe: number; creadoEn?: Date }, db?: Db) {
    return this.enTransaccion(db, (c) =>
      this.asentar(c, {
        creadoEn: o.creadoEn,
        tipo: 'cobro',
        clave: `cobro:${o.pagoId}`,
        referencia: o.pagoId,
        descripcion: 'Cobro con tarjeta confirmado por la pasarela',
        lineas: [
          { cuenta: CUENTAS.pasarela, importe: o.importe },
          { cuenta: CUENTAS.anticipos, importe: -o.importe },
        ],
      }),
    );
  }

  /** Servicio con tarjeta completado: el bruto pasa al prestador (retenido 48 h) menos la comisión. */
  ganancia(
    o: { turnoId: string; prestadorId: string; bruto: number; comision: number; ahora?: number; creadoEn?: Date },
    db?: Db,
  ) {
    if (o.comision < 0 || o.comision > o.bruto) throw new BadRequestException({ error: 'comision_invalida' });
    return this.enTransaccion(db, async (c) => {
      await this.cuentasPrestador(c, o.prestadorId);
      return this.asentar(c, {
        creadoEn: o.creadoEn,
        tipo: 'ganancia',
        clave: `ganancia:${o.turnoId}`,
        referencia: o.turnoId,
        descripcion: 'Servicio completado: ganancia del prestador y comisión',
        lineas: [
          { cuenta: CUENTAS.anticipos, importe: o.bruto },
          {
            cuenta: ContabilidadServicio.porPagar(o.prestadorId),
            importe: -(o.bruto - o.comision),
            disponibleDesde: new Date((o.ahora ?? Date.now()) + RETENCION_HORAS * HORA),
          },
          { cuenta: CUENTAS.comisiones, importe: -o.comision },
        ],
      });
    });
  }

  /** Propina: íntegra al prestador, sin comisión. */
  propina(o: { referencia: string; prestadorId: string; importe: number; ahora?: number }, db?: Db) {
    return this.enTransaccion(db, async (c) => {
      await this.cuentasPrestador(c, o.prestadorId);
      return this.asentar(c, {
        tipo: 'propina',
        clave: `propina:${o.referencia}`,
        referencia: o.referencia,
        descripcion: 'Propina (íntegra al prestador)',
        lineas: [
          { cuenta: CUENTAS.pasarela, importe: o.importe },
          {
            cuenta: ContabilidadServicio.porPagar(o.prestadorId),
            importe: -o.importe,
            disponibleDesde: new Date((o.ahora ?? Date.now()) + RETENCION_HORAS * HORA),
          },
        ],
      });
    });
  }

  /**
   * Reembolso al cliente. Por defecto sale de los anticipos (cobro aún no convertido en
   * ganancia); si el servicio ya se pagó al prestador, lo asume la plataforma (`ajustes`).
   */
  reembolso(
    o: { clave: string; pagoId: string; importe: number; desde?: 'anticipos' | 'ajustes'; creadoEn?: Date },
    db?: Db,
  ) {
    return this.enTransaccion(db, (c) =>
      this.asentar(c, {
        creadoEn: o.creadoEn,
        tipo: 'reembolso',
        clave: `reembolso:${o.clave}`,
        referencia: o.pagoId,
        descripcion: 'Reembolso al cliente',
        lineas: [
          { cuenta: o.desde === 'ajustes' ? CUENTAS.ajustes : CUENTAS.anticipos, importe: o.importe },
          { cuenta: CUENTAS.pasarela, importe: -o.importe },
        ],
      }),
    );
  }

  /**
   * Lo retenido por una cancelación tardía sale de los anticipos: la compensación va al
   * prestador (disponible en el acto: no hay servicio que reclamar) y el resto a la plataforma.
   */
  cancelacion(o: { solicitudId: string; retenido: number; prestadorId: string | null; compensacion: number }, db?: Db) {
    const compensacion = o.prestadorId ? Math.min(Math.max(o.compensacion, 0), o.retenido) : 0;
    return this.enTransaccion(db, async (c) => {
      if (o.prestadorId) await this.cuentasPrestador(c, o.prestadorId);
      const lineas: Linea[] = [{ cuenta: CUENTAS.anticipos, importe: o.retenido }];
      if (compensacion > 0)
        lineas.push({ cuenta: ContabilidadServicio.porPagar(o.prestadorId!), importe: -compensacion });
      if (o.retenido - compensacion > 0)
        lineas.push({ cuenta: CUENTAS.comisiones, importe: -(o.retenido - compensacion) });
      return this.asentar(c, {
        tipo: 'cancelacion',
        clave: `cancelacion:${o.solicitudId}`,
        referencia: o.solicitudId,
        descripcion: 'Cancelación tardía: compensación al prestador y cargo retenido',
        lineas,
      });
    });
  }

  /** Servicio en efectivo: el prestador cobró en mano y debe la comisión a la plataforma. D-14. */
  deudaEfectivo(o: { turnoId: string; prestadorId: string; comision: number; creadoEn?: Date }, db?: Db) {
    return this.enTransaccion(db, async (c) => {
      await this.cuentasPrestador(c, o.prestadorId);
      return this.asentar(c, {
        creadoEn: o.creadoEn,
        tipo: 'deuda_efectivo',
        clave: `deuda_efectivo:${o.turnoId}`,
        referencia: o.turnoId,
        descripcion: 'Comisión de un servicio cobrado en efectivo',
        lineas: [
          { cuenta: ContabilidadServicio.deuda(o.prestadorId), importe: o.comision },
          { cuenta: CUENTAS.comisiones, importe: -o.comision },
        ],
      });
    });
  }

  /** Ajuste manual con motivo (lo hace finanzas y queda auditado por quien lo crea). */
  ajuste(o: { clave: string; motivo: string; creadoPor: string; lineas: Linea[] }, db?: Db) {
    if (o.motivo.trim().length < 5) throw new BadRequestException({ error: 'motivo_obligatorio' });
    return this.enTransaccion(db, async (c) => {
      // Un ajuste puede ser el primer movimiento de un prestador: sus cuentas se crean antes.
      for (const l of o.lineas) {
        const m = /^prestador:([0-9a-f-]{36}):(por_pagar|deuda_efectivo)$/.exec(l.cuenta);
        if (m) await this.cuentasPrestador(c, m[1]!);
      }
      return this.asentar(c, {
        tipo: 'ajuste',
        clave: `ajuste:${o.clave}`,
        descripcion: o.motivo.trim(),
        creadoPor: o.creadoPor,
        lineas: o.lineas,
      });
    });
  }

  async saldoPrestador(prestadorId: string, ahora = Date.now(), db: Db = this.pool): Promise<SaldoPrestador> {
    const { rows } = await db.query<{ por_pagar: string; retenido: string; deuda: string }>(
      `SELECT coalesce(-sum(importe_centavos) FILTER (WHERE cuenta_id = $1), 0) AS por_pagar,
              coalesce(-sum(importe_centavos) FILTER (WHERE cuenta_id = $1 AND importe_centavos < 0 AND disponible_desde > $3), 0) AS retenido,
              coalesce(sum(importe_centavos) FILTER (WHERE cuenta_id = $2), 0) AS deuda
         FROM movimiento_contable WHERE cuenta_id IN ($1, $2)`,
      [ContabilidadServicio.porPagar(prestadorId), ContabilidadServicio.deuda(prestadorId), new Date(ahora)],
    );
    const porPagar = Number(rows[0]!.por_pagar);
    const retenido = Math.min(Number(rows[0]!.retenido), Math.max(porPagar, 0));
    const disponible = porPagar - retenido;
    const deuda = Number(rows[0]!.deuda);
    return { porPagar, retenido, disponible, deuda, liquidable: Math.max(0, disponible - Math.max(deuda, 0)) };
  }

  async saldoCuenta(cuenta: string, db: Db = this.pool): Promise<number> {
    const { rows } = await db.query<{ s: string }>(
      'SELECT coalesce(sum(importe_centavos), 0) AS s FROM movimiento_contable WHERE cuenta_id = $1',
      [cuenta],
    );
    return Number(rows[0]!.s);
  }

  /**
   * Liquidación: paga lo disponible menos la deuda de efectivo, que se compensa. Bloquea al
   * prestador para que dos liquidaciones a la vez no paguen dos veces. Con `db` va en la transacción
   * de quien llama; `creadoEn` es solo para las semillas de demostración (D-90).
   */
  async liquidar(
    o: { prestadorId: string; clave: string; creadoPor?: string; ahora?: number; creadoEn?: Date },
    db?: Db,
  ) {
    return this.enTransaccion(db, async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`liquidacion:${o.prestadorId}`]);
      const repetida = await c.query('SELECT 1 FROM asiento WHERE clave_idempotencia = $1', [`liquidacion:${o.clave}`]);
      if (repetida.rows[0]) return { pagado: 0, compensado: 0, repetida: true };
      const s = await this.saldoPrestador(o.prestadorId, o.ahora, c);
      if (s.disponible <= 0) return { pagado: 0, compensado: 0, repetida: false };
      const compensado = Math.min(Math.max(s.deuda, 0), s.disponible);
      const pagado = s.disponible - compensado;
      await this.asentar(c, {
        tipo: 'liquidacion',
        clave: `liquidacion:${o.clave}`,
        referencia: o.prestadorId,
        descripcion: 'Liquidación al prestador (descontada la deuda de efectivo)',
        creadoPor: o.creadoPor,
        creadoEn: o.creadoEn,
        lineas: [
          { cuenta: ContabilidadServicio.porPagar(o.prestadorId), importe: s.disponible },
          { cuenta: ContabilidadServicio.deuda(o.prestadorId), importe: -compensado },
          { cuenta: CUENTAS.pasarela, importe: -pagado },
        ],
      });
      return { pagado, compensado, repetida: false };
    });
  }
}
