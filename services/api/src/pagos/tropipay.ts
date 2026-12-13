import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  type EnlacePago,
  type EstadoExterno,
  type NotificacionPago,
  type OperacionCobro,
  PasarelaNoDisponible,
  type ProveedorPago,
} from './proveedor';

/**
 * Adaptador de TropiPay (API v3, documentación oficial en doc.tropipay.com) detrás de
 * `ProveedorPago`. Decisión D-31:
 *
 * - Enlace de pago = «payment card» (`POST /paymentcards`), importe en centavos de USD, con
 *   `reference` = nuestro id de pago. Ese id es también nuestro `idExterno`: TropiPay lo devuelve
 *   en la notificación y en los movimientos, así un reintento que cree otro enlace sigue
 *   apuntando al mismo pago.
 * - Notificación (`urlNotification`): se acepta solo si `signaturev2` =
 *   sha256(bankOrderCode + client_id + client_secret + originalCurrencyAmount) en hex. Como esa
 *   firma no cubre `status` ni `reference`, el resultado NUNCA se toma de la notificación: con la
 *   firma válida se pregunta a TropiPay (servidor a servidor) y manda lo que diga su API.
 * - Solo informa `pagado` o `pendiente`: un enlace de TropiPay admite otro intento con otra
 *   tarjeta, así que un rechazo no cierra el pago (y nunca deja un cobro posterior sin rastro).
 * - Ningún mensaje de error lleva credenciales ni cuerpos de respuesta.
 */
export const URL_TROPIPAY = {
  sandbox: 'https://sandbox.tropipay.me',
  produccion: 'https://www.tropipay.com',
} as const;

const RUTA_API = '/api/v3';

export interface ConfigTropiPay {
  entorno: keyof typeof URL_TROPIPAY;
  clientId: string;
  clientSecret: string;
  /** Inyectable para las pruebas (respuestas grabadas, sin red). */
  fetch?: typeof fetch;
  ahora?: () => number;
  /** Tiempo máximo por petición, en ms. */
  tiempoMaximoMs?: number;
  /** Días de vigencia del enlace en TropiPay. */
  diasVigencia?: number;
}

const respuestaToken = z.object({
  access_token: z.string().min(1),
  expires_in: z.coerce.number().positive(),
});

const respuestaTarjeta = z.object({
  id: z.union([z.string().min(1), z.number()]),
  shortUrl: z.url(),
  expirationDate: z.string().nullish(),
});

const texto = z.union([z.string().min(1).max(100), z.number()]).transform(String);

const notificacionTarjeta = z.object({
  status: z.enum(['OK', 'KO']),
  data: z.looseObject({
    reference: z.string().min(1).max(100),
    bankOrderCode: texto,
    originalCurrencyAmount: z.union([z.string().min(1).max(30), z.number()]).transform(String),
    signaturev2: z.string().regex(/^[0-9a-fA-F]{64}$/),
  }),
});

const movimiento = z.looseObject({
  amount: z.coerce.number(),
  currency: z.string().nullish(),
  state: z.union([z.string(), z.number()]),
  reference: z.string().nullish(),
});
const listaMovimientos = z.union([
  z.object({ items: z.array(movimiento) }).transform((l) => l.items),
  z.object({ rows: z.array(movimiento) }).transform((l) => l.rows),
]);

type EstadoMovimiento = 'completado' | 'en_proceso' | 'fallido' | 'desconocido';

/** Estados de movimiento según la documentación (texto). Los numéricos no tienen leyenda publicada: desconocido. */
function estadoMovimiento(state: string | number): EstadoMovimiento {
  if (typeof state === 'number') return 'desconocido';
  const s = state.trim().toLowerCase();
  if (s === 'completed') return 'completado';
  if (s === 'pending' || s === 'processing') return 'en_proceso';
  if (s === 'failed' || s === 'cancelled' || s === 'canceled') return 'fallido';
  return 'desconocido';
}

/** Campos que dicen cuánto, en qué moneda y en qué estado; nada que identifique a una persona. */
const CAMPO_DE_IMPORTE =
  /amount|fee|commission|currency|state|status|charged|net|gross|rate|total|bankordercode|createdat|completedat/i;
const CAMPO_PROHIBIDO = /signature|card|pan|email|name|phone|address|document|holder|user/i;

export function camposDeImporte(datos: Record<string, unknown>): Record<string, string | number | boolean> {
  const fuera: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(datos)) {
    if (!CAMPO_DE_IMPORTE.test(k) || CAMPO_PROHIBIDO.test(k)) continue;
    if (typeof v === 'number' || typeof v === 'boolean') fuera[k] = v;
    else if (typeof v === 'string' && v.length <= 60) fuera[k] = v;
  }
  return fuera;
}

/** Firma de la notificación de un enlace de pago (signaturev2). */
export function firmaTropiPay(
  bankOrderCode: string,
  clientId: string,
  clientSecret: string,
  originalCurrencyAmount: string,
): string {
  return createHash('sha256')
    .update(bankOrderCode + clientId + clientSecret + originalCurrencyAmount)
    .digest('hex');
}

export class ProveedorPagoTropiPay implements ProveedorPago {
  readonly nombre = 'tropipay';
  readonly base: string;
  private readonly http: typeof fetch;
  private readonly ahora: () => number;
  private readonly tiempoMaximoMs: number;
  private readonly diasVigencia: number;
  private token: { valor: string; venceEn: number } | null = null;
  private pidiendoToken: Promise<string> | null = null;
  /** Reintentos seguros dentro del proceso: misma clave → mismo enlace. TropiPay no tiene clave de idempotencia. */
  private readonly enlaces = new Map<string, Promise<EnlacePago>>();

  constructor(private readonly config: ConfigTropiPay) {
    if (!config.clientId || !config.clientSecret) throw new Error('TropiPay: faltan client_id o client_secret');
    this.base = URL_TROPIPAY[config.entorno];
    this.http = config.fetch ?? fetch;
    this.ahora = config.ahora ?? Date.now;
    this.tiempoMaximoMs = config.tiempoMaximoMs ?? 15_000;
    this.diasVigencia = config.diasVigencia ?? 1;
  }

  // ——— HTTP ———

  private async llamar(metodo: 'GET' | 'POST', ruta: string, cuerpo?: object, token?: string): Promise<Response> {
    try {
      return await this.http(`${this.base}${RUTA_API}${ruta}`, {
        method: metodo,
        headers: {
          accept: 'application/json',
          ...(cuerpo ? { 'content-type': 'application/json' } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: cuerpo ? JSON.stringify(cuerpo) : undefined,
        signal: AbortSignal.timeout(this.tiempoMaximoMs),
      });
    } catch {
      throw new PasarelaNoDisponible(`TropiPay ${metodo} ${ruta.split('?')[0]}: sin respuesta`);
    }
  }

  private async obtenerToken(): Promise<string> {
    if (this.token && this.token.venceEn > this.ahora()) return this.token.valor;
    this.pidiendoToken ??= (async () => {
      try {
        const r = await this.llamar('POST', '/access/token', {
          grant_type: 'client_credentials',
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
        });
        if (!r.ok) throw new PasarelaNoDisponible(`TropiPay token: HTTP ${r.status}`);
        const t = respuestaToken.safeParse(await r.json().catch(() => null));
        if (!t.success) throw new PasarelaNoDisponible('TropiPay token: respuesta inesperada');
        // Un minuto de margen para no usar un token que vence en tránsito.
        this.token = {
          valor: t.data.access_token,
          venceEn: this.ahora() + Math.max(0, t.data.expires_in - 60) * 1000,
        };
        return t.data.access_token;
      } finally {
        this.pidiendoToken = null;
      }
    })();
    return this.pidiendoToken;
  }

  /** Petición autenticada; si el token caducó antes de tiempo (401), pide otro una sola vez. */
  private async pedir(metodo: 'GET' | 'POST', ruta: string, cuerpo?: object): Promise<unknown> {
    let r = await this.llamar(metodo, ruta, cuerpo, await this.obtenerToken());
    if (r.status === 401) {
      this.token = null;
      r = await this.llamar(metodo, ruta, cuerpo, await this.obtenerToken());
    }
    if (!r.ok) throw new PasarelaNoDisponible(`TropiPay ${metodo} ${ruta.split('?')[0]}: HTTP ${r.status}`);
    return r.json().catch(() => {
      throw new PasarelaNoDisponible(`TropiPay ${metodo} ${ruta.split('?')[0]}: respuesta no es JSON`);
    });
  }

  // ——— ProveedorPago ———

  crearEnlace(op: OperacionCobro): Promise<EnlacePago> {
    const previo = this.enlaces.get(op.claveIdempotencia);
    if (previo) return previo;
    const nuevo = this.crear(op);
    this.enlaces.set(op.claveIdempotencia, nuevo);
    nuevo.catch(() => this.enlaces.delete(op.claveIdempotencia));
    if (this.enlaces.size > 500) this.enlaces.delete(this.enlaces.keys().next().value!);
    return nuevo;
  }

  private async crear(op: OperacionCobro): Promise<EnlacePago> {
    if (op.moneda !== 'USD') throw new Error('TropiPay: solo se cobra en USD');
    if (!Number.isInteger(op.importeCentavos) || op.importeCentavos < 100)
      throw new Error('TropiPay: el importe mínimo es 1,00 USD (100 centavos)');
    const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Havana' }).format(new Date(this.ahora()));
    const respuesta = await this.pedir('POST', '/paymentcards', {
      reference: op.referencia,
      concept: op.descripcion.slice(0, 254),
      description: op.descripcion,
      amount: op.importeCentavos,
      currency: 'USD',
      singleUse: false,
      favorite: false,
      lang: 'es',
      expirationDays: this.diasVigencia,
      serviceDate: hoy,
      urlSuccess: op.urlRetorno,
      urlFailed: op.urlRetorno,
      urlNotification: op.urlNotificacion,
      directPayment: false,
    });
    const t = respuestaTarjeta.safeParse(respuesta);
    if (!t.success) throw new PasarelaNoDisponible('TropiPay paymentcards: respuesta inesperada');
    if (!t.data.shortUrl.startsWith('https://'))
      throw new PasarelaNoDisponible('TropiPay paymentcards: enlace no seguro');
    const tope = this.ahora() + this.diasVigencia * 86_400_000;
    const fin = t.data.expirationDate ? Date.parse(t.data.expirationDate) : Number.NaN;
    return {
      idExterno: op.referencia,
      url: t.data.shortUrl,
      expiraEn: new Date(Number.isFinite(fin) ? Math.min(fin, tope) : tope),
    };
  }

  async verificarNotificacion(cuerpo: unknown): Promise<NotificacionPago | null> {
    const n = notificacionTarjeta.safeParse(cuerpo);
    if (!n.success) return null;
    const d = n.data.data;
    const esperada = Buffer.from(
      firmaTropiPay(d.bankOrderCode, this.config.clientId, this.config.clientSecret, d.originalCurrencyAmount),
      'hex',
    );
    if (!timingSafeEqual(esperada, Buffer.from(d.signaturev2.toLowerCase(), 'hex'))) return null;

    // Firma válida: aun así, el resultado lo decide la API de TropiPay, no la notificación.
    const externo = await this.consultarEstado(d.reference);
    if (n.data.status === 'OK' && externo.estado !== 'pagado')
      throw new PasarelaNoDisponible('TropiPay notifica un pago que su API aún no da por completado');
    return {
      idEvento: `${d.bankOrderCode}:${n.data.status}`,
      idExterno: d.reference,
      referencia: d.reference,
      estado: externo.estado,
      importeCentavos: externo.importeCentavos,
    };
  }

  /**
   * Para comprobar la conexión con dinero real (D-113): los movimientos con nuestra referencia,
   * solo con sus campos de importe, moneda y estado (nunca nombres, correos ni datos de tarjeta).
   */
  async resumenMovimientos(referencia: string): Promise<Record<string, string | number | boolean>[]> {
    const filtro = encodeURIComponent(JSON.stringify([{ key: 'reference', op: 'eq', value: referencia }]));
    const lista = listaMovimientos.safeParse(await this.pedir('GET', `/movements/?query=${filtro}&limit=50`));
    if (!lista.success) throw new PasarelaNoDisponible('TropiPay movements: respuesta inesperada');
    return lista.data.filter((m) => m.reference === referencia).map((m) => camposDeImporte(m));
  }

  /**
   * Movimientos de la cuenta con nuestra referencia. Se filtra también aquí: la documentación
   * avisa de que un filtro mal formado devuelve la lista sin filtrar.
   */
  async consultarEstado(idExterno: string): Promise<{ estado: EstadoExterno; importeCentavos: number }> {
    const filtro = encodeURIComponent(JSON.stringify([{ key: 'reference', op: 'eq', value: idExterno }]));
    const lista = listaMovimientos.safeParse(await this.pedir('GET', `/movements/?query=${filtro}&limit=50`));
    if (!lista.success) throw new PasarelaNoDisponible('TropiPay movements: respuesta inesperada');
    const items = lista.data.filter((m) => m.reference === idExterno);
    const completado = items.find((m) => estadoMovimiento(m.state) === 'completado');
    if (completado) {
      const usd = !completado.currency || completado.currency.toUpperCase() === 'USD';
      const importe = Number.isInteger(completado.amount) && usd ? completado.amount : -1;
      return { estado: 'pagado', importeCentavos: importe };
    }
    return { estado: 'pendiente', importeCentavos: 0 };
  }
}
