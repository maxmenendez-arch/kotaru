import { describe, expect, it } from 'vitest';
import { ErrorApi } from './api';
import {
  ColaSincronizacion,
  ESPERA_MAXIMA,
  claveEstado,
  colaEnMemoria,
  esPasajero,
  esperaReintento,
  type Enviar,
} from './sincronizacion';

const MIN = 60_000;
const HORA = 60 * MIN;
const T0 = Date.parse('2026-12-11T12:00:00Z'); // 08:00 en La Habana
const TURNO = '7a1f0c5e-0000-4000-8000-000000000001';

/**
 * Servidor de mentira con las mismas reglas de idempotencia que la API: check-in y check-out una vez
 * por clave y por turno, bitácora una vez por `idLocal`. `red` apaga la red; `perderRespuesta` hace
 * que la API procese la petición pero la respuesta no llegue (el caso más traicionero).
 */
function servidor() {
  const s = {
    red: true,
    perderRespuesta: false,
    errores500: 0,
    llamadas: 0,
    checkin: new Map<string, { clave: string; registradoEn: string }>(),
    checkout: new Map<string, { clave: string; registradoEn: string }>(),
    bitacora: new Map<string, { turnoId: string; registradoEn: string; datos: unknown }>(),
    claves: [] as string[],
    efectivo: new Map<string, string>(),
    /** Error que devuelve `POST /turnos/:id/efectivo` (una vez). */
    falloEfectivo: null as ErrorApi | null,
  };
  const enviar: Enviar = async (metodo, ruta, cuerpo, cabeceras) => {
    s.llamadas += 1;
    if (!s.red) throw new ErrorApi(0, 'sin_conexion');
    if (s.errores500 > 0) {
      s.errores500 -= 1;
      throw new ErrorApi(503, 'no_disponible');
    }
    expect(metodo).toBe('POST');
    const c = cuerpo as Record<string, unknown>;
    let respuesta: unknown;
    if (ruta === '/prestadores/yo/bitacora') {
      const entradas = c.entradas as Array<Record<string, unknown>>;
      expect(entradas.length).toBeLessThanOrEqual(100);
      respuesta = {
        resultados: entradas.map((e) => {
          const id = String(e.idLocal);
          if ((e.datos as { texto?: string }).texto === 'mala')
            return { idLocal: id, estado: 'rechazada', error: 'datos_invalidos' };
          if (!s.checkin.has(String(e.turnoId)))
            return { idLocal: id, estado: 'rechazada', error: 'turno_no_en_curso' };
          const ya = s.bitacora.has(id);
          if (!ya)
            s.bitacora.set(id, { turnoId: String(e.turnoId), registradoEn: String(e.registradoEn), datos: e.datos });
          return { idLocal: id, estado: ya ? 'duplicada' : 'creada', id: `srv-${id}` };
        }),
      };
    } else if (/^\/turnos\/[^/]+\/efectivo$/.test(ruta)) {
      const turno = ruta.split('/')[2]!;
      if (s.falloEfectivo) {
        const e = s.falloEfectivo;
        s.falloEfectivo = null;
        throw e;
      }
      if (!s.checkout.has(turno)) throw new ErrorApi(409, 'turno_no_iniciado');
      const previa = s.efectivo.get(turno);
      if (previa && previa !== c.moneda) throw new ErrorApi(409, 'cobro_ya_marcado');
      s.efectivo.set(turno, String(c.moneda));
      respuesta = { estado: 'marcado' };
    } else {
      expect(c).not.toHaveProperty('moneda');
      const m = /^\/prestadores\/yo\/turnos\/([^/]+)\/(checkin|checkout)$/.exec(ruta);
      expect(m).not.toBeNull();
      const clave = cabeceras?.['Idempotency-Key'];
      expect(clave).toBeTruthy();
      s.claves.push(String(clave));
      const [, turno, tipo] = m!;
      if (tipo === 'checkout' && !s.checkin.has(turno!)) throw new ErrorApi(409, 'turno_no_en_curso');
      const mapa = tipo === 'checkin' ? s.checkin : s.checkout;
      if (!mapa.has(turno!)) mapa.set(turno!, { clave: String(clave), registradoEn: String(c.registradoEn) });
      respuesta = { estado: tipo === 'checkin' ? 'en_curso' : 'completado' };
    }
    if (s.perderRespuesta) {
      s.perderRespuesta = false;
      throw new ErrorApi(0, 'sin_conexion');
    }
    return respuesta;
  };
  return { s, enviar };
}

const ids = () => {
  let n = 0;
  return () => `loc-${String(++n).padStart(6, '0')}`;
};

describe('cola sin conexión del prestador', () => {
  it('espera más en cada fallo, con tope de 15 minutos, y distingue fallos pasajeros de rechazos', () => {
    expect([1, 2, 3, 4].map(esperaReintento)).toEqual([15_000, 30_000, 60_000, 120_000]);
    expect(esperaReintento(0)).toBe(0);
    expect(esperaReintento(50)).toBe(ESPERA_MAXIMA);
    expect(esPasajero(new ErrorApi(0, 'sin_conexion'))).toBe(true);
    expect(esPasajero(new ErrorApi(503, 'x'))).toBe(true);
    expect(esPasajero(new ErrorApi(429, 'x'))).toBe(true);
    expect(esPasajero(new ErrorApi(401, 'no_autenticado'))).toBe(true);
    expect(esPasajero(new TypeError('fetch failed'))).toBe(true);
    expect(esPasajero(new ErrorApi(409, 'turno_no_en_curso'))).toBe(false);
    expect(esPasajero(new ErrorApi(400, 'datos_invalidos'))).toBe(false);
  });

  it('criterio: 72 h sin red simulada sin perder datos, sin duplicados y con la hora del teléfono', async () => {
    const almacen = colaEnMemoria();
    const { s, enviar } = servidor();
    s.red = false;
    let cola = new ColaSincronizacion(almacen, ids());
    let ahora = T0;

    // Un turno de 8 h sin red: check-in, una entrada de bitácora cada 20 min y check-out.
    await cola.registrar('checkin', TURNO, { codigo: '4821' }, ahora);
    const horas: string[] = [];
    for (let k = 1; k <= 24; k++) {
      ahora = T0 + k * 20 * MIN;
      horas.push(new Date(ahora).toISOString());
      await cola.registrar('bitacora', TURNO, { tipo: 'nota', datos: { texto: `nota ${k}` } }, ahora);
    }
    ahora = T0 + 8 * HORA;
    await cola.registrar('checkout', TURNO, { resumen: 'Turno sin novedades', cobradoEfectivo: false }, ahora);

    // 72 h sin red: la app lo intenta cada 5 minutos y se reinicia cada 6 h (la cola vive en el almacén).
    let rondasConLlamada = 0;
    for (; ahora <= T0 + 72 * HORA; ahora += 5 * MIN) {
      if ((ahora - T0) % (6 * HORA) === 0) cola = new ColaSincronizacion(almacen, ids());
      const antes = s.llamadas;
      const r = await cola.sincronizar(enviar, ahora);
      if (s.llamadas > antes) rondasConLlamada += 1;
      expect(r.enviadas).toBe(0);
      expect(r.cortada).toBe(true);
    }
    const resumen = await cola.resumen();
    expect(resumen).toEqual({ pendientes: 26, enviadas: 0, rechazadas: 0, masAntigua: T0 });
    // Con la espera creciente no se gasta batería: como mucho una llamada cada 15 min (más los reinicios).
    expect(rondasConLlamada).toBeLessThanOrEqual((72 * 60) / 15 + 13);
    expect(s.checkin.size + s.checkout.size + s.bitacora.size).toBe(0);

    // Vuelve la red: la primera respuesta se pierde (la API sí lo guardó) y luego un 503 pasajero.
    s.red = true;
    s.perderRespuesta = true;
    let r = await cola.sincronizar(enviar, ahora, true);
    expect(r.cortada).toBe(true);
    s.errores500 = 1;
    r = await cola.sincronizar(enviar, ahora + MIN, true);
    expect(r.cortada).toBe(true);
    for (let k = 0; k < 10 && (await cola.resumen()).pendientes > 0; k++) {
      ahora += ESPERA_MAXIMA;
      await cola.sincronizar(enviar, ahora);
    }

    // Todo llegó una sola vez, en orden y con la hora en que ocurrió en el teléfono.
    expect(await cola.resumen()).toMatchObject({ pendientes: 0, enviadas: 26, rechazadas: 0, masAntigua: null });
    expect(s.checkin.get(TURNO)?.registradoEn).toBe(new Date(T0).toISOString());
    expect(s.checkout.get(TURNO)?.registradoEn).toBe(new Date(T0 + 8 * HORA).toISOString());
    expect(s.bitacora.size).toBe(24);
    expect([...s.bitacora.values()].map((e) => e.registradoEn)).toEqual(horas);
    expect([...s.bitacora.values()].map((e) => (e.datos as { texto: string }).texto)).toEqual(
      Array.from({ length: 24 }, (_, k) => `nota ${k + 1}`),
    );
    // El check-in se reenvió con la misma clave (la respuesta perdida) y la API no lo duplicó.
    expect(new Set(s.claves.filter((c) => c === s.checkin.get(TURNO)?.clave)).size).toBe(1);
    expect(s.claves.filter((c) => c === s.checkin.get(TURNO)?.clave).length).toBeGreaterThanOrEqual(2);
    const ops = await cola.operaciones();
    expect(ops.map((o) => claveEstado(o))).toEqual(Array(26).fill('prestador.sync.enviado'));
  });

  it('envía la bitácora en lotes de 100 como mucho y separa los rechazos sin parar lo demás', async () => {
    const almacen = colaEnMemoria();
    const { s, enviar } = servidor();
    const cola = new ColaSincronizacion(almacen, ids());
    await cola.registrar('checkin', TURNO, { codigo: '1234' }, T0);
    for (let k = 0; k < 230; k++)
      await cola.registrar(
        'bitacora',
        TURNO,
        { tipo: 'nota', datos: { texto: k === 5 ? 'mala' : `n${k}` } },
        T0 + k * 1000,
      );
    const llamadas = s.llamadas;
    const r = await cola.sincronizar(enviar, T0 + HORA);
    expect(s.llamadas - llamadas).toBe(4); // check-in + 3 lotes (100, 100, 30)
    expect(r).toMatchObject({ enviadas: 230, rechazadas: 1, cortada: false, proximoIntentoEn: null });
    const mala = (await cola.operaciones()).find((o) => o.estado === 'rechazada');
    expect(mala).toMatchObject({ tipo: 'bitacora', error: 'datos_invalidos' });
    expect(claveEstado(mala!)).toBe('prestador.sync.rechazado');
    // El rechazo queda guardado (no se pierde) y no se reenvía.
    const otra = await cola.sincronizar(enviar, T0 + 2 * HORA, true);
    expect(otra).toMatchObject({ enviadas: 0, rechazadas: 0 });
  });

  it('un check-out que la API rechaza queda «rechazado» con el motivo; nunca dos rondas a la vez', async () => {
    const { s, enviar } = servidor();
    const cola = new ColaSincronizacion(colaEnMemoria(), ids());
    await cola.registrar('checkout', TURNO, { resumen: 'Sin check-in' }, T0);
    const [a, b] = await Promise.all([cola.sincronizar(enviar, T0), cola.sincronizar(enviar, T0)]);
    expect(a).toBe(b);
    expect(s.llamadas).toBe(1);
    const [op] = await cola.operaciones();
    expect(op).toMatchObject({ estado: 'rechazada', error: 'turno_no_en_curso', intentos: 1 });
  });

  it('borrado local al cerrar sesión: con pendientes pide confirmación', async () => {
    const { s, enviar } = servidor();
    s.red = false;
    const cola = new ColaSincronizacion(colaEnMemoria(), ids());
    await cola.registrar('checkin', TURNO, { codigo: '1234' }, T0);
    await cola.sincronizar(enviar, T0);
    expect(await cola.borrarAlCerrarSesion()).toBe(false);
    expect((await cola.resumen()).pendientes).toBe(1);
    expect(await cola.borrarAlCerrarSesion(true)).toBe(true);
    expect(await cola.operaciones()).toEqual([]);
    // Sin pendientes, borra sin preguntar.
    s.red = true;
    await cola.registrar('checkin', TURNO, { codigo: '1234' }, T0);
    await cola.sincronizar(enviar, T0, true);
    expect(await cola.borrarAlCerrarSesion()).toBe(true);
    expect(await cola.operaciones()).toEqual([]);
  });

  it('cada entrada de bitácora lleva su idLocal, su turno y la hora del teléfono', async () => {
    const cola = new ColaSincronizacion(colaEnMemoria(), ids());
    const id = await cola.registrar('bitacora', TURNO, { tipo: 'nota', datos: { texto: 'hola' } }, T0);
    const [op] = await cola.operaciones();
    expect(op!.cuerpo).toEqual({
      tipo: 'nota',
      datos: { texto: 'hola' },
      idLocal: id,
      turnoId: TURNO,
      registradoEn: new Date(T0).toISOString(),
    });
    expect(claveEstado(op!)).toBe('prestador.sync.pendiente');
  });
  it('F1-46: el check-out en efectivo crea el cobro tras el check-out, sin duplicar y con reintentos', async () => {
    const { s, enviar } = servidor();
    const cola = new ColaSincronizacion(colaEnMemoria(), ids());
    await cola.registrar('checkin', TURNO, { codigo: '4821' }, T0);
    await cola.registrar('checkout', TURNO, { resumen: 'Bien', cobradoEfectivo: true, moneda: 'CUP' }, T0 + HORA);
    // El cobro falla por la red después de que el check-out llegó: todo queda pendiente.
    s.falloEfectivo = new ErrorApi(0, 'sin_conexion');
    const r1 = await cola.sincronizar(enviar, T0 + HORA);
    expect(r1.cortada).toBe(true);
    expect(s.checkout.has(TURNO)).toBe(true);
    expect(s.efectivo.size).toBe(0);
    // Reintento: el check-out se reenvía con la misma clave (no duplica) y el cobro se crea en CUP.
    const r2 = await cola.sincronizar(enviar, T0 + 2 * HORA, true);
    expect(r2).toMatchObject({ enviadas: 1, cortada: false });
    expect(s.efectivo.get(TURNO)).toBe('CUP');
    const [, checkout] = await cola.operaciones();
    expect(checkout).toMatchObject({ estado: 'enviada' });
    expect(checkout!.error).toBeUndefined();
    // Se envió dos veces con la misma clave y el servidor guarda un solo check-out.
    expect(s.claves.filter((k) => k === checkout!.id)).toHaveLength(2);
    expect(s.checkout.get(TURNO)!.clave).toBe(checkout!.id);
  });

  it('F1-46: sin efectivo no hay cobro; un rechazo del cobro queda anotado sin deshacer el check-out', async () => {
    const otro = '7a1f0c5e-0000-4000-8000-000000000002';
    const { s, enviar } = servidor();
    const cola = new ColaSincronizacion(colaEnMemoria(), ids());
    await cola.registrar('checkin', TURNO, { codigo: '4821' }, T0);
    await cola.registrar('checkout', TURNO, { resumen: 'Bien', cobradoEfectivo: false }, T0 + HORA);
    await cola.registrar('checkin', otro, { codigo: '1234' }, T0);
    await cola.registrar('checkout', otro, { resumen: 'Bien', cobradoEfectivo: true, moneda: 'USD' }, T0 + HORA);
    s.falloEfectivo = new ErrorApi(422, 'turno_no_es_efectivo');
    const r = await cola.sincronizar(enviar, T0 + HORA);
    expect(r).toMatchObject({ enviadas: 4, rechazadas: 0, cortada: false });
    expect(s.efectivo.size).toBe(0);
    const ops = await cola.operaciones();
    expect(ops.map((o) => o.estado)).toEqual(['enviada', 'enviada', 'enviada', 'enviada']);
    expect(ops[3]!.error).toBe('turno_no_es_efectivo');
    expect(s.checkout.has(otro)).toBe(true);
  });
});
