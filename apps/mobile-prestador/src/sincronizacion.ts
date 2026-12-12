/**
 * Cola de sincronización sin conexión (F1-36, D-64). El check-in, el check-out y las entradas de la
 * bitácora se guardan primero en el teléfono y se envían cuando hay red. Cada operación lleva un
 * identificador propio que es su clave de idempotencia (`Idempotency-Key` o `idLocal`): el mismo en
 * cada reintento, así que reenviar nunca duplica. La hora del teléfono viaja en `registradoEn`.
 *
 * El almacén es una interfaz: en el teléfono, SQLite (`expo-sqlite`); en las pruebas, memoria. Nada se
 * borra al enviarse sin la respuesta de la API, y nada se pierde por un fallo de red: solo un rechazo
 * de la API (4xx que no sea de sesión ni de espera) marca la operación como `rechazada`, y sigue
 * guardada para que la vean la prestadora y la coordinación.
 */
import { ErrorApi } from './api';

export type TipoOperacion = 'checkin' | 'checkout' | 'bitacora';
export type EstadoOperacion = 'pendiente' | 'enviada' | 'rechazada';

export interface Operacion {
  /** Clave de idempotencia: la misma en cada reintento. */
  id: string;
  /** Orden en que se registró en el teléfono: se envía en ese orden. */
  orden: number;
  tipo: TipoOperacion;
  turnoId: string;
  /** Cuerpo para la API, ya con `registradoEn` (hora del teléfono). */
  cuerpo: Record<string, unknown>;
  creadaEn: number;
  estado: EstadoOperacion;
  intentos: number;
  enviadaEn?: number;
  error?: string;
}

/** Dónde vive la cola. `guardar` inserta o reemplaza por `id`. */
export interface AlmacenCola {
  leer(): Promise<Operacion[]>;
  guardar(ops: Operacion[]): Promise<void>;
  vaciar(): Promise<void>;
}

export function colaEnMemoria(): AlmacenCola {
  const filas = new Map<string, Operacion>();
  return {
    leer: async () => [...filas.values()].map((o) => structuredClone(o)),
    guardar: async (ops) => {
      for (const o of ops) filas.set(o.id, structuredClone(o));
    },
    vaciar: async () => filas.clear(),
  };
}

/** Lo que la cola necesita de la API: `Api.pedir` encaja tal cual. */
export type Enviar = (
  metodo: string,
  ruta: string,
  cuerpo?: unknown,
  cabeceras?: Record<string, string>,
) => Promise<unknown>;

/** Monedas del cobro en efectivo que acepta la API (`POST /turnos/:id/efectivo`). */
export const MONEDAS_EFECTIVO = ['USD', 'CUP'] as const;
export type MonedaEfectivo = (typeof MONEDAS_EFECTIVO)[number];
const esMoneda = (m: unknown): m is MonedaEfectivo => m === 'USD' || m === 'CUP';

/** Lote máximo de la bitácora que acepta la API (`loteBitacora`). */
export const LOTE_BITACORA = 100;
const SEG = 1000;
/** Primera espera tras un fallo de red y tope de la espera (crece al doble en cada intento). */
export const ESPERA_INICIAL = 15 * SEG;
export const ESPERA_MAXIMA = 15 * 60 * SEG;

/** Espera antes del intento siguiente: 15 s, 30 s, 1 min… hasta 15 min. */
export function esperaReintento(intentos: number): number {
  if (intentos <= 0) return 0;
  return Math.min(ESPERA_MAXIMA, ESPERA_INICIAL * 2 ** Math.min(intentos - 1, 20));
}

/** Fallos pasajeros: sin red, sesión vencida, espera o error del servidor. Se reintenta. */
export function esPasajero(e: unknown): boolean {
  if (!(e instanceof ErrorApi)) return true;
  return (
    e.estado === 0 || e.estado === 401 || e.estado === 408 || e.estado === 425 || e.estado === 429 || e.estado >= 500
  );
}

export interface Resumen {
  pendientes: number;
  enviadas: number;
  rechazadas: number;
  /** Hora del teléfono de la operación pendiente más antigua (para «sin enviar desde…»). */
  masAntigua: number | null;
}

export function resumir(ops: Operacion[]): Resumen {
  const pend = ops.filter((o) => o.estado === 'pendiente');
  return {
    pendientes: pend.length,
    enviadas: ops.filter((o) => o.estado === 'enviada').length,
    rechazadas: ops.filter((o) => o.estado === 'rechazada').length,
    masAntigua: pend.length ? Math.min(...pend.map((o) => o.creadaEn)) : null,
  };
}

/** Estado en palabras de una operación (claves de `@e24/textos`: `prestador.sync.*`). */
export function claveEstado(
  o: Operacion,
): 'prestador.sync.pendiente' | 'prestador.sync.enviado' | 'prestador.sync.rechazado' {
  if (o.estado === 'enviada') return 'prestador.sync.enviado';
  if (o.estado === 'rechazada') return 'prestador.sync.rechazado';
  return 'prestador.sync.pendiente';
}

export interface ResultadoRonda {
  enviadas: number;
  rechazadas: number;
  /** true si se paró por un fallo pasajero (queda algo pendiente). */
  cortada: boolean;
  /** Cuándo conviene volver a intentarlo (null: nada pendiente). */
  proximoIntentoEn: number | null;
}

type ResultadoBitacora = { idLocal: string; estado: 'creada' | 'duplicada' | 'rechazada'; error?: string };

export class ColaSincronizacion {
  private proximoIntentoEn = 0;
  private enCurso: Promise<ResultadoRonda> | null = null;

  constructor(
    private readonly almacen: AlmacenCola,
    private readonly nuevoId: () => string,
  ) {}

  /** Registra una operación en el teléfono (sin red o con ella) y devuelve su id. */
  async registrar(tipo: TipoOperacion, turnoId: string, datos: Record<string, unknown>, ahora: number) {
    const ops = await this.almacen.leer();
    const orden = ops.reduce((m, o) => Math.max(m, o.orden), 0) + 1;
    const id = this.nuevoId();
    const cuerpo: Record<string, unknown> = { ...datos, registradoEn: new Date(ahora).toISOString() };
    if (tipo === 'bitacora') Object.assign(cuerpo, { idLocal: id, turnoId });
    await this.almacen.guardar([
      { id, orden, tipo, turnoId, cuerpo, creadaEn: ahora, estado: 'pendiente', intentos: 0 },
    ]);
    return id;
  }

  async operaciones() {
    return (await this.almacen.leer()).sort((a, b) => a.orden - b.orden);
  }

  async resumen() {
    return resumir(await this.almacen.leer());
  }

  /**
   * Una ronda de envío, en el orden en que se registró. Un fallo pasajero para la ronda (lo demás
   * espera, para no adelantar un check-out a su check-in) y fija la espera del siguiente intento;
   * `forzar` la salta (vuelve la red o la prestadora pulsa «Enviar ahora»). Nunca dos rondas a la vez.
   */
  sincronizar(enviar: Enviar, ahora: number, forzar = false): Promise<ResultadoRonda> {
    this.enCurso ??= this.ronda(enviar, ahora, forzar).finally(() => {
      this.enCurso = null;
    });
    return this.enCurso;
  }

  private async ronda(enviar: Enviar, ahora: number, forzar: boolean): Promise<ResultadoRonda> {
    const pendientes = (await this.operaciones()).filter((o) => o.estado === 'pendiente');
    const res: ResultadoRonda = { enviadas: 0, rechazadas: 0, cortada: false, proximoIntentoEn: null };
    if (!pendientes.length) return res;
    if (!forzar && ahora < this.proximoIntentoEn)
      return { ...res, cortada: true, proximoIntentoEn: this.proximoIntentoEn };

    let i = 0;
    while (i < pendientes.length) {
      const op = pendientes[i]!;
      // Las entradas de bitácora seguidas van juntas, hasta 100 por lote.
      let fin = i + 1;
      if (op.tipo === 'bitacora')
        while (fin < pendientes.length && fin - i < LOTE_BITACORA && pendientes[fin]!.tipo === 'bitacora') fin += 1;
      const grupo = pendientes.slice(i, fin);
      try {
        if (op.tipo === 'bitacora') {
          const r = (await enviar('POST', '/prestadores/yo/bitacora', {
            entradas: grupo.map((o) => o.cuerpo),
          })) as { resultados?: ResultadoBitacora[] };
          const porId = new Map((r?.resultados ?? []).map((x) => [x.idLocal, x]));
          for (const o of grupo) {
            const x = porId.get(o.id);
            if (!x) continue; // sin respuesta para esta entrada: sigue pendiente
            this.marcar(o, x.estado === 'rechazada' ? 'rechazada' : 'enviada', ahora, x.error);
          }
        } else {
          // `moneda` es solo del teléfono: la API del check-out no la lleva (F1-46, D-92).
          const { moneda, ...cuerpo } = op.cuerpo;
          await enviar('POST', `/prestadores/yo/turnos/${op.turnoId}/${op.tipo}`, cuerpo, {
            'Idempotency-Key': op.id,
          });
          // Cobrado en efectivo: tras el check-out se crea el cobro pendiente de respuesta del cliente.
          // Repetirlo no duplica (misma moneda). Un fallo pasajero deja el check-out pendiente y se
          // reenvía todo con la misma clave; un rechazo queda anotado sin deshacer el check-out.
          let error: string | undefined;
          if (op.tipo === 'checkout' && op.cuerpo.cobradoEfectivo === true && esMoneda(moneda))
            try {
              await enviar('POST', `/turnos/${op.turnoId}/efectivo`, { moneda });
            } catch (e) {
              if (esPasajero(e)) throw e;
              error = e instanceof ErrorApi ? e.codigo : 'desconocido';
            }
          this.marcar(op, 'enviada', ahora, error);
        }
      } catch (e) {
        if (esPasajero(e)) {
          for (const o of grupo) o.intentos += 1;
          await this.almacen.guardar(grupo);
          this.proximoIntentoEn = ahora + esperaReintento(op.intentos);
          res.cortada = true;
          res.proximoIntentoEn = this.proximoIntentoEn;
          return res;
        }
        for (const o of grupo) this.marcar(o, 'rechazada', ahora, e instanceof ErrorApi ? e.codigo : 'desconocido');
      }
      await this.almacen.guardar(grupo);
      for (const o of grupo) {
        if (o.estado === 'enviada') res.enviadas += 1;
        if (o.estado === 'rechazada') res.rechazadas += 1;
      }
      i += grupo.length;
    }
    this.proximoIntentoEn = 0;
    const quedan = (await this.almacen.leer()).some((o) => o.estado === 'pendiente');
    if (quedan) {
      res.cortada = true;
      res.proximoIntentoEn = ahora + ESPERA_INICIAL;
    }
    return res;
  }

  private marcar(o: Operacion, estado: EstadoOperacion, ahora: number, error?: string) {
    o.intentos += 1;
    o.estado = estado;
    if (estado === 'enviada') o.enviadaEn = ahora;
    if (error) o.error = error;
  }

  /**
   * Borrado local al cerrar sesión. Con algo pendiente no borra salvo `aunConPendientes` (la app pide
   * confirmación antes: «tienes N registros sin enviar»). Devuelve si borró.
   */
  async borrarAlCerrarSesion(aunConPendientes = false) {
    const { pendientes } = await this.resumen();
    if (pendientes > 0 && !aunConPendientes) return false;
    await this.almacen.vaciar();
    this.proximoIntentoEn = 0;
    return true;
  }
}
