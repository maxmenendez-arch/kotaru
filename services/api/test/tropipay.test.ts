import { NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { leerEntorno } from '../src/config/entorno';
import { PagosServicio } from '../src/pagos/pagos.servicio';
import { PasarelaNoDisponible } from '../src/pagos/proveedor';
import { firmaTropiPay, ProveedorPagoTropiPay } from '../src/pagos/tropipay';

/** Respuestas grabadas (sintéticas, con la forma de la documentación oficial): ninguna prueba sale a la red. */
const g = JSON.parse(readFileSync(join(__dirname, 'grabaciones', 'tropipay.json'), 'utf8'));
const cred = g.credenciales as { clientId: string; clientSecret: string };
const REF = '3f1c2b9a-7d4e-4c1a-9b2f-6e5d4c3b2a10';
const conRef = <T>(x: T): T => JSON.parse(JSON.stringify(x).replaceAll('REFERENCIA', REF));

interface Llamada {
  metodo: string;
  url: string;
  cuerpo: Record<string, unknown> | null;
  auth: string | null;
}

/** fetch falso: cada ruta responde con lo que diga `rutas`; anota cada llamada. */
function pasarela(rutas: Record<string, (n: number) => { status?: number; json?: unknown }>) {
  const llamadas: Llamada[] = [];
  const cuenta: Record<string, number> = {};
  const falso = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const metodo = init?.method ?? 'GET';
    const clave = `${metodo} ${u.pathname}`;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    llamadas.push({
      metodo,
      url: String(url),
      cuerpo: init?.body ? JSON.parse(String(init.body)) : null,
      auth: headers.authorization ?? null,
    });
    cuenta[clave] = (cuenta[clave] ?? 0) + 1;
    const r = rutas[clave];
    if (!r) return new Response('no existe', { status: 404 });
    const { status = 200, json } = r(cuenta[clave]!);
    return new Response(JSON.stringify(json ?? {}), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { falso, llamadas };
}

const base = {
  'POST /api/v3/access/token': () => ({ json: g.token }),
  'POST /api/v3/paymentcards': () => ({ json: conRef(g.paymentcard) }),
  'GET /api/v3/movements/': () => ({ json: conRef(g.movimientosCompletado) }),
};

function crear(rutas: Parameters<typeof pasarela>[0] = base, ahora = () => Date.parse('2026-12-11T05:00:00Z')) {
  const p = pasarela(rutas);
  const tp = new ProveedorPagoTropiPay({ entorno: 'sandbox', ...cred, fetch: p.falso, ahora });
  return { tp, llamadas: p.llamadas };
}

const operacion = {
  referencia: REF,
  importeCentavos: 2450,
  moneda: 'USD' as const,
  descripcion: 'enfermera24 · solicitud 1a2b3c4d',
  urlRetorno: `https://enfermera24.com/app/pago/${REF}`,
  urlNotificacion: 'https://enfermera24.com/api/v1/pagos/notificacion/tropipay',
  claveIdempotencia: `cobro:${REF}:1`,
};

describe('TropiPay: firma de la notificación', () => {
  it('signaturev2 = sha256(bankOrderCode + client_id + client_secret + originalCurrencyAmount)', () => {
    expect(firmaTropiPay('ORD-7Q2K9X', cred.clientId, cred.clientSecret, '2450')).toBe(
      g.notificacionOk.data.signaturev2,
    );
  });

  it('acepta la notificación firmada y confirma con la API antes de dar el pago por bueno', async () => {
    const { tp, llamadas } = crear();
    const n = await tp.verificarNotificacion(conRef(g.notificacionOk));
    expect(n).toEqual({
      idEvento: 'ORD-7Q2K9X:OK',
      idExterno: REF,
      referencia: REF,
      estado: 'pagado',
      importeCentavos: 2450,
    });
    const consulta = llamadas.find((l) => l.url.includes('/movements/'))!;
    expect(decodeURIComponent(new URL(consulta.url).searchParams.get('query')!)).toBe(
      JSON.stringify([{ key: 'reference', op: 'eq', value: REF }]),
    );
    expect(consulta.auth).toBe('Bearer tok_sintetico_1');
  });

  it('rechaza una firma inválida sin consultar a la pasarela', async () => {
    const { tp, llamadas } = crear();
    const falsa = conRef(g.notificacionOk);
    falsa.data.signaturev2 = firmaTropiPay('ORD-7Q2K9X', cred.clientId, 'otro-secreto', '2450');
    expect(await tp.verificarNotificacion(falsa)).toBeNull();
    // Cambiar el importe invalida la firma.
    const otroImporte = conRef(g.notificacionOk);
    otroImporte.data.originalCurrencyAmount = '1';
    expect(await tp.verificarNotificacion(otroImporte)).toBeNull();
    expect(llamadas).toHaveLength(0);
  });

  it('rechaza cuerpos sin firma o mal formados', async () => {
    const { tp, llamadas } = crear();
    const sinFirma = conRef(g.notificacionOk);
    delete sinFirma.data.signaturev2;
    for (const cuerpo of [null, 'texto', {}, { status: 'OK' }, sinFirma, { ...conRef(g.notificacionOk), status: 'X' }])
      expect(await tp.verificarNotificacion(cuerpo)).toBeNull();
    expect(llamadas).toHaveLength(0);
  });

  it('un «OK» que la API aún no confirma no paga: 503 para que TropiPay reintente', async () => {
    const { tp } = crear({ ...base, 'GET /api/v3/movements/': () => ({ json: conRef(g.movimientosEnProceso) }) });
    await expect(tp.verificarNotificacion(conRef(g.notificacionOk))).rejects.toBeInstanceOf(PasarelaNoDisponible);
  });

  it('cambiar «KO» por «OK» en una notificación firmada no sirve: manda la API', async () => {
    const { tp } = crear({ ...base, 'GET /api/v3/movements/': () => ({ json: { items: [] } }) });
    await expect(tp.verificarNotificacion(conRef(g.notificacionOk))).rejects.toBeInstanceOf(PasarelaNoDisponible);
    const ko = { ...conRef(g.notificacionOk), status: 'KO' };
    // Un rechazo no cierra el pago: el enlace admite otra tarjeta.
    expect(await tp.verificarNotificacion(ko)).toMatchObject({ idEvento: 'ORD-7Q2K9X:KO', estado: 'pendiente' });
  });
});

describe('TropiPay: enlace de pago', () => {
  it('crea el enlace en la sandbox con importe en centavos de USD y nuestra referencia', async () => {
    const { tp, llamadas } = crear();
    const e = await tp.crearEnlace(operacion);
    expect(e.idExterno).toBe(REF);
    expect(e.url).toBe(g.paymentcard.shortUrl);
    expect(e.expiraEn.toISOString()).toBe('2026-12-12T05:00:00.000Z');
    const [token, tarjeta] = llamadas;
    expect(token!.url).toBe('https://sandbox.tropipay.me/api/v3/access/token');
    expect(token!.cuerpo).toEqual({
      grant_type: 'client_credentials',
      client_id: cred.clientId,
      client_secret: cred.clientSecret,
    });
    expect(tarjeta!.url).toBe('https://sandbox.tropipay.me/api/v3/paymentcards');
    expect(tarjeta!.auth).toBe('Bearer tok_sintetico_1');
    expect(tarjeta!.cuerpo).toMatchObject({
      reference: REF,
      amount: 2450,
      currency: 'USD',
      singleUse: false,
      urlNotification: operacion.urlNotificacion,
      urlSuccess: operacion.urlRetorno,
      urlFailed: operacion.urlRetorno,
      serviceDate: '2026-12-11',
    });
  });

  it('reintentar con la misma clave no crea otro enlace y el token se reutiliza', async () => {
    const { tp, llamadas } = crear();
    const [a, b] = await Promise.all([tp.crearEnlace(operacion), tp.crearEnlace(operacion)]);
    expect(a).toBe(b);
    await tp.crearEnlace({ ...operacion, claveIdempotencia: `cobro:${REF}:2` });
    expect(llamadas.filter((l) => l.url.endsWith('/paymentcards'))).toHaveLength(2);
    expect(llamadas.filter((l) => l.url.endsWith('/access/token'))).toHaveLength(1);
  });

  it('pide un token nuevo una sola vez si el actual caduca antes de tiempo (401)', async () => {
    const { tp, llamadas } = crear({
      ...base,
      'POST /api/v3/paymentcards': (n) => (n === 1 ? { status: 401 } : { json: conRef(g.paymentcard) }),
    });
    await tp.crearEnlace(operacion);
    expect(llamadas.filter((l) => l.url.endsWith('/access/token'))).toHaveLength(2);
  });

  it('el token vence un minuto antes de lo que dice TropiPay', async () => {
    let ahora = Date.parse('2026-12-11T05:00:00Z');
    const { tp, llamadas } = crear(base, () => ahora);
    await tp.consultarEstado(REF);
    ahora += (86_400 - 61) * 1000;
    await tp.consultarEstado(REF);
    expect(llamadas.filter((l) => l.url.endsWith('/access/token'))).toHaveLength(1);
    ahora += 2000;
    await tp.consultarEstado(REF);
    expect(llamadas.filter((l) => l.url.endsWith('/access/token'))).toHaveLength(2);
  });

  it('rechaza importes por debajo del mínimo sin llamar a TropiPay', async () => {
    const { tp, llamadas } = crear();
    await expect(tp.crearEnlace({ ...operacion, importeCentavos: 99 })).rejects.toThrow(/mínimo/);
    expect(llamadas).toHaveLength(0);
  });

  it('un error de la pasarela no filtra credenciales y permite reintentar', async () => {
    const { tp } = crear({
      ...base,
      'POST /api/v3/paymentcards': (n) => (n === 1 ? { status: 500 } : { json: conRef(g.paymentcard) }),
    });
    const error = await tp.crearEnlace(operacion).catch((e: Error) => e);
    expect(error).toBeInstanceOf(PasarelaNoDisponible);
    expect(String((error as Error).message)).not.toContain(cred.clientSecret);
    expect((await tp.crearEnlace(operacion)).idExterno).toBe(REF);
  });

  it('sin red: PasarelaNoDisponible', async () => {
    const tp = new ProveedorPagoTropiPay({
      entorno: 'sandbox',
      ...cred,
      fetch: (async () => {
        throw new TypeError('fetch failed');
      }) as typeof fetch,
    });
    await expect(tp.consultarEstado(REF)).rejects.toBeInstanceOf(PasarelaNoDisponible);
  });
});

describe('TropiPay: consulta de estado', () => {
  it('solo cuenta movimientos con nuestra referencia (aunque la API ignore el filtro)', async () => {
    const { tp } = crear({ ...base, 'GET /api/v3/movements/': () => ({ json: g.movimientosSinFiltrar }) });
    expect(await tp.consultarEstado(REF)).toEqual({ estado: 'pendiente', importeCentavos: 0 });
  });

  it('un estado numérico sin leyenda publicada no se da por pagado', async () => {
    const { tp } = crear({ ...base, 'GET /api/v3/movements/': () => ({ json: conRef(g.movimientosEstadoNumerico) }) });
    expect((await tp.consultarEstado(REF)).estado).toBe('pendiente');
  });

  it('un cobro en otra moneda no cuadra con el importe del pago', async () => {
    const otra = conRef(g.movimientosCompletado);
    otra.items[0].currency = 'EUR';
    const { tp } = crear({ ...base, 'GET /api/v3/movements/': () => ({ json: otra }) });
    expect(await tp.consultarEstado(REF)).toEqual({ estado: 'pagado', importeCentavos: -1 });
  });

  it('respuesta inesperada: PasarelaNoDisponible, nunca «pagado»', async () => {
    const { tp } = crear({ ...base, 'GET /api/v3/movements/': () => ({ json: { cosa: 1 } }) });
    await expect(tp.consultarEstado(REF)).rejects.toBeInstanceOf(PasarelaNoDisponible);
  });
});

describe('TropiPay: el servicio de pagos', () => {
  /** Sin base de datos: si algo llegara a tocarla, la prueba falla. */
  const sinBase = new Proxy({}, { get: () => () => Promise.reject(new Error('no debía tocar la base')) });
  const servicio = (tp: ProveedorPagoTropiPay) =>
    new PagosServicio(sinBase as never, {} as never, tp, {} as never, {} as never, {} as never);

  it('firma inválida → 401 sin tocar la base ni la pasarela', async () => {
    const { tp, llamadas } = crear();
    const falsa = conRef(g.notificacionOk);
    falsa.data.signaturev2 = '0'.repeat(64);
    await expect(servicio(tp).recibirNotificacion('tropipay', falsa, {})).rejects.toBeInstanceOf(UnauthorizedException);
    expect(llamadas).toHaveLength(0);
  });

  it('firma válida sin confirmación de la API → 503 (TropiPay reintenta) sin tocar la base', async () => {
    const { tp } = crear({ ...base, 'GET /api/v3/movements/': () => ({ json: { items: [] } }) });
    await expect(servicio(tp).recibirNotificacion('tropipay', conRef(g.notificacionOk), {})).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('la notificación de otra pasarela no se acepta', async () => {
    const { tp } = crear();
    await expect(servicio(tp).recibirNotificacion('simulado', conRef(g.notificacionOk), {})).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('TropiPay: entorno', () => {
  const minimo = {
    DATABASE_URL: 'postgres://x@localhost/x',
    E24_CLAVE_DATOS: 'a'.repeat(64),
    E24_SECRETO_JWT: 'b'.repeat(48),
    REDIS_URL: 'redis://localhost',
  };

  it('exige las credenciales y usa la sandbox por defecto', () => {
    expect(() => leerEntorno({ ...minimo, E24_ENTORNO: 'piloto', E24_PAGOS_PROVEEDOR: 'tropipay' })).toThrow(
      /E24_TROPIPAY_CLIENT_ID, E24_TROPIPAY_CLIENT_SECRET/,
    );
    const e = leerEntorno({
      ...minimo,
      E24_ENTORNO: 'piloto',
      E24_PAGOS_PROVEEDOR: 'tropipay',
      E24_TROPIPAY_CLIENT_ID: cred.clientId,
      E24_TROPIPAY_CLIENT_SECRET: cred.clientSecret,
    });
    expect(e.E24_TROPIPAY_ENTORNO).toBe('sandbox');
  });

  it('variables vacías (compose con ${VAR:-}) cuentan como no puestas', () => {
    const e = leerEntorno({
      ...minimo,
      E24_ENTORNO: 'piloto',
      E24_PAGOS_PROVEEDOR: '',
      E24_TROPIPAY_ENTORNO: '',
      E24_TROPIPAY_CLIENT_ID: '',
      E24_TROPIPAY_CLIENT_SECRET: '',
    });
    expect(e.E24_PAGOS_PROVEEDOR).toBe('simulado');
    expect(e.E24_TROPIPAY_CLIENT_ID).toBeUndefined();
  });

  it('TropiPay de producción (dinero real) solo en producción', () => {
    expect(() =>
      leerEntorno({
        ...minimo,
        E24_ENTORNO: 'piloto',
        E24_PAGOS_PROVEEDOR: 'tropipay',
        E24_TROPIPAY_ENTORNO: 'produccion',
        E24_TROPIPAY_CLIENT_ID: cred.clientId,
        E24_TROPIPAY_CLIENT_SECRET: cred.clientSecret,
      }),
    ).toThrow(/dinero real/);
  });

  it('el error de entorno no muestra el valor de las credenciales', () => {
    const error = (() => {
      try {
        leerEntorno({ ...minimo, E24_TROPIPAY_CLIENT_SECRET: 'corto' });
      } catch (e) {
        return String(e);
      }
      return '';
    })();
    expect(error).toMatch(/E24_TROPIPAY_CLIENT_SECRET/);
    expect(error).not.toContain('corto');
  });

  it('el adaptador de producción apunta a www.tropipay.com', () => {
    expect(new ProveedorPagoTropiPay({ entorno: 'produccion', ...cred }).base).toBe('https://www.tropipay.com');
  });
});
