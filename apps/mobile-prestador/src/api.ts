/**
 * Cliente de la API para la app del prestador. El acceso (15 min) vive solo en memoria; la
 * renovación rotativa, en el almacén seguro del teléfono (Keystore/Keychain). La app no decide
 * nada: todo lo valida la API.
 */
import { CLAVE_RENOVACION, type AlmacenSeguro } from './sesion';

export interface Sesion {
  acceso: string;
  renovacion: string;
}

export class ErrorApi extends Error {
  constructor(
    readonly estado: number,
    readonly codigo: string,
    /** El cuerpo del error tal cual (por ejemplo, los `motivos` de un 409 de la baja). */
    readonly detalle: Record<string, unknown> = {},
  ) {
    super(codigo);
  }
}

type Fetch = typeof fetch;

/** Cuerpo binario (documentos y fotos, sin multipart): se envía tal cual con su tipo (D-68). */
export class CuerpoBinario {
  constructor(
    readonly datos: Blob | ArrayBuffer | Uint8Array,
    readonly tipo: string,
  ) {}
}

export class Api {
  private sesion: Sesion | null = null;
  private renovando: Promise<boolean> | null = null;

  constructor(
    private readonly almacen: AlmacenSeguro,
    private readonly base: string,
    private readonly http: Fetch = (...a) => fetch(...a),
  ) {}

  /** Recupera la sesión guardada al abrir la app. */
  async cargar(): Promise<boolean> {
    const renovacion = await this.almacen.leer(CLAVE_RENOVACION);
    if (renovacion) this.sesion = { acceso: '', renovacion };
    return this.sesion !== null;
  }

  get conSesion() {
    return this.sesion !== null;
  }

  async abrir(s: Sesion) {
    this.sesion = s;
    await this.almacen.escribir(CLAVE_RENOVACION, s.renovacion);
  }

  async cerrarLocal() {
    this.sesion = null;
    await this.almacen.escribir(CLAVE_RENOVACION, null);
  }

  private async bruto(
    metodo: string,
    ruta: string,
    cuerpo?: unknown,
    token?: string,
    cabeceras: Record<string, string> = {},
  ) {
    try {
      return await this.http(`${this.base}${ruta}`, {
        method: metodo,
        headers: {
          ...(cuerpo instanceof CuerpoBinario
            ? { 'content-type': cuerpo.tipo }
            : cuerpo !== undefined
              ? { 'content-type': 'application/json' }
              : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...cabeceras,
        },
        body:
          cuerpo instanceof CuerpoBinario
            ? (cuerpo.datos as BodyInit)
            : cuerpo !== undefined
              ? JSON.stringify(cuerpo)
              : undefined,
      });
    } catch {
      throw new ErrorApi(0, 'sin_conexion');
    }
  }

  private async leer<T>(r: Response): Promise<T> {
    if (r.status === 204) return undefined as T;
    const datos = (await r.json().catch(() => ({}))) as { error?: string };
    if (!r.ok) throw new ErrorApi(r.status, datos.error ?? 'desconocido', datos);
    return datos as T;
  }

  private renovar(): Promise<boolean> {
    this.renovando ??= (async () => {
      try {
        if (!this.sesion) return false;
        const r = await this.bruto('POST', '/auth/renovar', { renovacion: this.sesion.renovacion });
        if (!r.ok) {
          if (r.status === 401 || r.status === 403) await this.cerrarLocal();
          return false;
        }
        await this.abrir((await r.json()) as Sesion);
        return true;
      } finally {
        this.renovando = null;
      }
    })();
    return this.renovando;
  }

  publica<T>(metodo: string, ruta: string, cuerpo?: unknown): Promise<T> {
    return this.bruto(metodo, ruta, cuerpo).then((r) => this.leer<T>(r));
  }

  /** Petición con sesión: renueva una vez si el acceso venció. `cabeceras` lleva p. ej. `Idempotency-Key`. */
  async pedir<T>(metodo: string, ruta: string, cuerpo?: unknown, cabeceras?: Record<string, string>): Promise<T> {
    if (!this.sesion) throw new ErrorApi(401, 'no_autenticado');
    if (!this.sesion.acceso && !(await this.renovar())) throw new ErrorApi(401, 'no_autenticado');
    let r = await this.bruto(metodo, ruta, cuerpo, this.sesion?.acceso, cabeceras);
    if (r.status === 401 && (await this.renovar()))
      r = await this.bruto(metodo, ruta, cuerpo, this.sesion?.acceso, cabeceras);
    return this.leer<T>(r);
  }

  /** Archivo con sesión (p. ej. el comprobante en PDF): renueva una vez si el acceso venció (D-70). */
  async descargar(ruta: string): Promise<ArrayBuffer> {
    if (!this.sesion) throw new ErrorApi(401, 'no_autenticado');
    if (!this.sesion.acceso && !(await this.renovar())) throw new ErrorApi(401, 'no_autenticado');
    let r = await this.bruto('GET', ruta, undefined, this.sesion?.acceso);
    if (r.status === 401 && (await this.renovar())) r = await this.bruto('GET', ruta, undefined, this.sesion?.acceso);
    if (!r.ok) return this.leer<never>(r);
    try {
      return await r.arrayBuffer();
    } catch {
      throw new ErrorApi(0, 'sin_conexion');
    }
  }

  async salir() {
    const s = this.sesion;
    await this.cerrarLocal();
    if (s) await this.bruto('POST', '/auth/salir', { renovacion: s.renovacion }).catch(() => undefined);
  }
}
