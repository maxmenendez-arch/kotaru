import { instanteHabana } from '@e24/config';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/db/migrar';
import { type Mensaje, type Notificador, NotificadorSimulado } from '../src/notificaciones/notificador';
import {
  MAX_INTENTOS,
  NotificacionesServicio,
  canalesDe,
  esperaReintento,
  fechaCorta,
  renderizar,
} from '../src/notificaciones/notificaciones.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;

describe('notificaciones: reglas puras', () => {
  it('los eventos críticos salen por push y SMS; el resto solo por push', () => {
    for (const e of ['asignacion', 'cambio', 'cancelacion', 'emergencia'] as const)
      expect(canalesDe(e)).toEqual(['push', 'sms']);
    expect(canalesDe('aviso')).toEqual(['push']);
  });

  it('espera creciente entre reintentos, con tope', () => {
    expect([1, 2, 3, 4, 5].map(esperaReintento)).toEqual([15_000, 30_000, 60_000, 120_000, 240_000]);
    expect(esperaReintento(20)).toBe(600_000);
    // Los primeros reintentos caben dentro del objetivo de 2 minutos.
    expect(esperaReintento(1) + esperaReintento(2) + esperaReintento(3)).toBeLessThan(120_000);
  });

  it('plantillas en los dos idiomas con hora de La Habana', () => {
    const fecha = fechaCorta(instanteHabana('2026-12-12', 9));
    expect(fecha).toBe('12/12 09:00');
    expect(renderizar('cancelacion', 'es-CU', { fecha })).toBe(
      'enfermera24: se canceló el servicio del 12/12 09:00. Revise la app.',
    );
    expect(renderizar('cancelacion', 'en', { fecha })).toBe(
      'enfermera24: the service on 12/12 09:00 was cancelled. Check the app.',
    );
    expect(renderizar('asignacionCliente', 'en', { prestador: 'Ana', fecha })).toContain('Ana will provide');
  });
});

/** Proveedor de prueba: falla los primeros `fallos[canal]` envíos de ese canal. */
class NotificadorConFallos implements Notificador {
  readonly nombre = 'prueba';
  readonly enviados: Mensaje[] = [];
  constructor(private readonly fallos: Partial<Record<Mensaje['canal'], number>>) {}
  async enviar(m: Mensaje) {
    if ((this.fallos[m.canal] ?? 0) > 0) {
      this.fallos[m.canal]!--;
      throw new Error(`pasarela caída para ${m.destino}`);
    }
    this.enviados.push(m);
    return { id: `p-${this.enviados.length}` };
  }
}

describe.skipIf(!url)('notificaciones: outbox, dos canales y reintentos (con Postgres)', () => {
  let pool: Pool;
  let usuario: string;
  let sinTelefono: string;
  const T0 = Date.UTC(2026, 11, 11, 12, 0);

  beforeAll(async () => {
    pool = new Pool({ connectionString: url, max: 5 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    usuario = (
      await pool.query<{ id: string }>(
        `INSERT INTO usuario (roles, telefono, email, idioma) VALUES ('{prestador}', '+5355512345', 'ana@demo.enfermera24.com', 'en') RETURNING id`,
      )
    ).rows[0]!.id;
    sinTelefono = (
      await pool.query<{ id: string }>(
        `INSERT INTO usuario (roles, email) VALUES ('{cliente}', 'luis@demo.enfermera24.com') RETURNING id`,
      )
    ).rows[0]!.id;
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('criterio: un evento crítico sale por dos canales (push y SMS), en el idioma del usuario', async () => {
    const simulado = new NotificadorSimulado(true);
    const n = new NotificacionesServicio(pool, simulado);
    await n.registrarDispositivo(usuario, 'token-push-de-prueba-1', 'android');
    await n.encolar(
      pool,
      {
        clave: 'cancelacion:s1',
        evento: 'cancelacion',
        usuarioId: usuario,
        plantilla: 'cancelacion',
        datos: { fecha: '12/12 09:00' },
        referencia: 's1',
      },
      T0,
    );
    // Repetir el mismo aviso no duplica.
    await n.encolar(
      pool,
      {
        clave: 'cancelacion:s1',
        evento: 'cancelacion',
        usuarioId: usuario,
        plantilla: 'cancelacion',
        datos: { fecha: '12/12 09:00' },
        referencia: 's1',
      },
      T0,
    );
    const r = await n.procesar(T0 + 5_000);
    expect(r).toEqual({ enviadas: 2, reintentos: 0, fallidas: 0, sinDestino: 0 });
    expect(simulado.enviados.map((m) => [m.canal, m.destino]).sort()).toEqual([
      ['push', 'token-push-de-prueba-1'],
      ['sms', '+5355512345'],
    ]);
    expect(simulado.enviados[0]!.texto).toBe('enfermera24: the service on 12/12 09:00 was cancelled. Check the app.');
    const entregas = await n.entregas('s1');
    expect(entregas.map((e) => [e.canal, e.estado, e.intentos])).toEqual([
      ['push', 'enviada', 1],
      ['sms', 'enviada', 1],
    ]);
    const m = await n.metricas(new Date(T0 - 1000), new Date(T0 + 60_000));
    expect(m).toMatchObject({ avisos: 1, aTiempo: 1, sinEntregar: 0, porcentajeATiempo: 100, objetivoCumplido: true });
    // Nada más que entregar.
    expect(await n.procesar(T0 + 10_000)).toEqual({ enviadas: 0, reintentos: 0, fallidas: 0, sinDestino: 0 });
  });

  it('criterio: reintentos con espera creciente; si un canal falla, el otro ya entregó', async () => {
    const proveedor = new NotificadorConFallos({ sms: 2 });
    const n = new NotificacionesServicio(pool, proveedor);
    await n.encolar(
      pool,
      {
        clave: 'asignacion:s2:p',
        evento: 'asignacion',
        usuarioId: usuario,
        plantilla: 'asignacionPrestador',
        datos: { fecha: '13/12 08:00', municipio: 'Plaza de la Revolución' },
        referencia: 's2',
      },
      T0,
    );
    expect(await n.procesar(T0)).toEqual({ enviadas: 1, reintentos: 1, fallidas: 0, sinDestino: 0 });
    let sms = (await n.entregas('s2')).find((e) => e.canal === 'sms')!;
    expect(sms).toMatchObject({ estado: 'pendiente', intentos: 1 });
    // El error guardado no lleva el teléfono completo.
    expect(sms.ultimoError).not.toContain('+5355512345');
    expect(sms.ultimoError).toContain('+53••••2345');
    // Antes de la espera (15 s) no se reintenta.
    expect(await n.procesar(T0 + 10_000)).toEqual({ enviadas: 0, reintentos: 0, fallidas: 0, sinDestino: 0 });
    // Segundo intento a los 15 s: vuelve a fallar; el tercero espera 30 s más.
    expect(await n.procesar(T0 + 15_000)).toEqual({ enviadas: 0, reintentos: 1, fallidas: 0, sinDestino: 0 });
    expect(await n.procesar(T0 + 40_000)).toEqual({ enviadas: 0, reintentos: 0, fallidas: 0, sinDestino: 0 });
    expect(await n.procesar(T0 + 45_000)).toEqual({ enviadas: 1, reintentos: 0, fallidas: 0, sinDestino: 0 });
    sms = (await n.entregas('s2')).find((e) => e.canal === 'sms')!;
    expect(sms).toMatchObject({ estado: 'enviada', intentos: 3, ultimoError: null });
    expect(proveedor.enviados.find((x) => x.canal === 'sms')!.texto).toContain('Plaza de la Revolución');
  });

  it('tras agotar los reintentos la fila queda fallida; sin teléfono, sin_destino; las métricas lo cuentan', async () => {
    const proveedor = new NotificadorConFallos({ sms: 100, push: 100 });
    const n = new NotificacionesServicio(pool, proveedor);
    const T1 = T0 + 3_600_000;
    await n.encolar(
      pool,
      {
        clave: 'emergencia:s3',
        evento: 'emergencia',
        usuarioId: usuario,
        plantilla: 'emergencia',
        datos: { fecha: '13/12 08:00' },
        referencia: 's3',
      },
      T1,
    );
    let ahora = T1;
    let fallidas = 0;
    for (let i = 0; i < MAX_INTENTOS; i++) {
      const r = await n.procesar(ahora);
      fallidas += r.fallidas;
      ahora += esperaReintento(i + 1);
    }
    expect(fallidas).toBe(2);
    const filas = await n.entregas('s3');
    expect(filas.map((e) => [e.canal, e.estado, e.intentos])).toEqual([
      ['push', 'fallida', MAX_INTENTOS],
      ['sms', 'fallida', MAX_INTENTOS],
    ]);
    expect(await n.procesar(ahora + 3_600_000)).toEqual({ enviadas: 0, reintentos: 0, fallidas: 0, sinDestino: 0 });

    // Cliente sin teléfono ni dispositivo: no hay a dónde mandar, y se registra.
    await n.encolar(
      pool,
      {
        clave: 'cancelacion:s4',
        evento: 'cancelacion',
        usuarioId: sinTelefono,
        plantilla: 'cancelacion',
        datos: { fecha: '13/12 08:00' },
        referencia: 's4',
      },
      T1,
    );
    expect((await n.procesar(T1 + 1000)).sinDestino).toBe(2);

    const m = await n.metricas(new Date(T1 - 1000), new Date(T1 + 86_400_000));
    expect(m).toMatchObject({ avisos: 2, aTiempo: 0, sinEntregar: 2, porcentajeATiempo: 0, objetivoCumplido: false });
  });

  it('el outbox es transaccional: si el cambio se deshace, el aviso también', async () => {
    const n = new NotificacionesServicio(pool, new NotificadorSimulado(true));
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await n.encolar(c, {
        clave: 'cambio:s5',
        evento: 'cambio',
        usuarioId: usuario,
        plantilla: 'cambio',
        datos: { fecha: '13/12 08:00' },
        referencia: 's5',
      });
      await c.query('ROLLBACK');
    } finally {
      c.release();
    }
    expect(await n.entregas('s5')).toEqual([]);
  });
});
