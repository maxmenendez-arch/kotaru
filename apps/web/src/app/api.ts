/**
 * Cliente mínimo de la API para la web app. El token de acceso (15 min) vive solo en memoria;
 * el de renovación, en el almacenamiento del navegador para no pedir un código cada vez.
 * La app no decide nada: todo lo valida la API.
 */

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

const CLAVE_RENOVACION = 'e24.renovacion';

/** El almacenamiento puede fallar (modo privado, datos borrados): nunca rompe la app. */
export const almacen = {
  leer(clave: string): string | null {
    try {
      return window.localStorage.getItem(clave);
    } catch {
      return null;
    }
  },
  escribir(clave: string, valor: string | null) {
    try {
      if (valor === null) window.localStorage.removeItem(clave);
      else window.localStorage.setItem(clave, valor);
    } catch {
      /* sin almacenamiento: la sesión dura lo que la pestaña */
    }
  },
};

type Fetch = typeof fetch;

export class Api {
  private sesion: Sesion | null = null;
  private renovando: Promise<boolean> | null = null;

  constructor(
    private readonly base = '/api/v1',
    private readonly http: Fetch = (...a) => fetch(...a),
  ) {
    const renovacion = almacen.leer(CLAVE_RENOVACION);
    if (renovacion) this.sesion = { acceso: '', renovacion };
  }

  get conSesion() {
    return this.sesion !== null;
  }

  abrir(s: Sesion) {
    this.sesion = s;
    almacen.escribir(CLAVE_RENOVACION, s.renovacion);
  }

  cerrarLocal() {
    this.sesion = null;
    almacen.escribir(CLAVE_RENOVACION, null);
  }

  private async bruto(metodo: string, ruta: string, cuerpo?: unknown, token?: string) {
    let r: Response;
    try {
      r = await this.http(`${this.base}${ruta}`, {
        method: metodo,
        headers: {
          ...(cuerpo !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
      });
    } catch {
      throw new ErrorApi(0, 'sin_conexion');
    }
    return r;
  }

  private async leer<T>(r: Response): Promise<T> {
    if (r.status === 204) return undefined as T;
    const datos = (await r.json().catch(() => ({}))) as { error?: string };
    if (!r.ok) throw new ErrorApi(r.status, datos.error ?? 'desconocido', datos);
    return datos as T;
  }

  /** Renueva el acceso con la renovación rotativa; si falla, la sesión se cierra. */
  private renovar(): Promise<boolean> {
    this.renovando ??= (async () => {
      try {
        if (!this.sesion) return false;
        const r = await this.bruto('POST', '/auth/renovar', { renovacion: this.sesion.renovacion });
        if (!r.ok) {
          if (r.status === 401 || r.status === 403) this.cerrarLocal();
          return false;
        }
        this.abrir((await r.json()) as Sesion);
        return true;
      } finally {
        this.renovando = null;
      }
    })();
    return this.renovando;
  }

  /** Petición pública (sin sesión). */
  publica<T>(metodo: string, ruta: string, cuerpo?: unknown): Promise<T> {
    return this.bruto(metodo, ruta, cuerpo).then((r) => this.leer<T>(r));
  }

  /** Petición con sesión: renueva una vez si el acceso venció. */
  async pedir<T>(metodo: string, ruta: string, cuerpo?: unknown): Promise<T> {
    if (!this.sesion) throw new ErrorApi(401, 'no_autenticado');
    if (!this.sesion.acceso && !(await this.renovar())) throw new ErrorApi(401, 'no_autenticado');
    let r = await this.bruto(metodo, ruta, cuerpo, this.sesion?.acceso);
    if (r.status === 401 && (await this.renovar())) r = await this.bruto(metodo, ruta, cuerpo, this.sesion?.acceso);
    return this.leer<T>(r);
  }

  /**
   * Descarga con sesión (un PDF, por ejemplo): un enlace directo no llevaría el token, así que se pide
   * con `fetch` y se devuelve el `Blob` para abrirlo con un enlace de objeto.
   */
  async descargar(ruta: string): Promise<Blob> {
    if (!this.sesion) throw new ErrorApi(401, 'no_autenticado');
    if (!this.sesion.acceso && !(await this.renovar())) throw new ErrorApi(401, 'no_autenticado');
    let r = await this.bruto('GET', ruta, undefined, this.sesion?.acceso);
    if (r.status === 401 && (await this.renovar())) r = await this.bruto('GET', ruta, undefined, this.sesion?.acceso);
    if (!r.ok) return this.leer<never>(r);
    try {
      return await r.blob();
    } catch {
      throw new ErrorApi(0, 'sin_conexion');
    }
  }

  async salir() {
    const s = this.sesion;
    this.cerrarLocal();
    if (s) await this.bruto('POST', '/auth/salir', { renovacion: s.renovacion }).catch(() => undefined);
  }
}
