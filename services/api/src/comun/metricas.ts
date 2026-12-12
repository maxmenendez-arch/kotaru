/**
 * Métricas básicas de la API en memoria (F1-41, D-83). Se alimentan del mismo gancho
 * `onResponse` que el registro de acceso: método, ruta declarada (nunca la URL real),
 * estado y milisegundos. Nada de datos personales, IP ni cuerpos. Ventana deslizante de
 * una hora en cubos de un minuto; al reiniciar la API se empieza de cero (es lo esperado:
 * para el histórico está el registro de Docker).
 */

const MINUTO = 60_000;
/** Minutos que se guardan: la última hora. */
export const VENTANA_MINUTOS = 60;
/** Muestras de latencia por ruta y minuto como mucho (acota la memoria con picos de tráfico). */
const MUESTRAS_MAXIMAS = 200;
/** Errores 5xx recientes que se recuerdan. */
const ERRORES_RECIENTES = 20;
/** Rutas que se devuelven en el resumen, las más pedidas primero. */
const RUTAS_RESUMEN = 15;

export type Clase = '2xx' | '3xx' | '4xx' | '5xx';

interface Cubo {
  minuto: number;
  clases: Record<Clase, number>;
  rutas: Map<string, { ms: number[]; peticiones: number; errores: number }>;
}

export interface ErrorReciente {
  ruta: string;
  estado: number;
  en: string;
}

export interface RutaResumen {
  ruta: string;
  peticiones: number;
  errores5xx: number;
  p50: number | null;
  p95: number | null;
}

export interface ResumenMetricas {
  ventanaMinutos: number;
  desde: string;
  arrancadaEn: string;
  peticiones: Record<Clase, number> & { total: number };
  rutas: RutaResumen[];
  errores: ErrorReciente[];
}

export function clase(estado: number): Clase {
  if (estado >= 500) return '5xx';
  if (estado >= 400) return '4xx';
  if (estado >= 300) return '3xx';
  return '2xx';
}

/** Percentil por el método del rango más cercano; `null` sin muestras. */
export function percentil(valores: number[], p: number): number | null {
  if (!valores.length) return null;
  const orden = [...valores].sort((a, b) => a - b);
  const i = Math.min(orden.length - 1, Math.max(0, Math.ceil((p / 100) * orden.length) - 1));
  return orden[i]!;
}

export class Metricas {
  private readonly cubos = new Map<number, Cubo>();
  private readonly errores: ErrorReciente[] = [];

  constructor(private readonly arrancadaEn = Date.now()) {}

  registrar(metodo: string, ruta: string, estado: number, ms: number, ahora = Date.now()): void {
    const minuto = Math.floor(ahora / MINUTO);
    let cubo = this.cubos.get(minuto);
    if (!cubo) {
      cubo = { minuto, clases: { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 }, rutas: new Map() };
      this.cubos.set(minuto, cubo);
      this.podar(minuto);
    }
    const c = clase(estado);
    cubo.clases[c] += 1;
    const clave = `${metodo} ${ruta}`;
    let r = cubo.rutas.get(clave);
    if (!r) {
      r = { ms: [], peticiones: 0, errores: 0 };
      cubo.rutas.set(clave, r);
    }
    r.peticiones += 1;
    if (r.ms.length < MUESTRAS_MAXIMAS) r.ms.push(Math.max(0, Math.round(ms)));
    if (c === '5xx') {
      r.errores += 1;
      this.errores.push({ ruta: clave, estado, en: new Date(ahora).toISOString() });
      if (this.errores.length > ERRORES_RECIENTES) this.errores.splice(0, this.errores.length - ERRORES_RECIENTES);
    }
  }

  resumen(ahora = Date.now()): ResumenMetricas {
    const minuto = Math.floor(ahora / MINUTO);
    const primero = minuto - VENTANA_MINUTOS + 1;
    this.podar(minuto);
    const peticiones = { total: 0, '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 };
    const rutas = new Map<string, { ms: number[]; peticiones: number; errores: number }>();
    for (const cubo of this.cubos.values()) {
      if (cubo.minuto < primero || cubo.minuto > minuto) continue;
      for (const c of Object.keys(cubo.clases) as Clase[]) {
        peticiones[c] += cubo.clases[c];
        peticiones.total += cubo.clases[c];
      }
      for (const [clave, r] of cubo.rutas) {
        const acumulado = rutas.get(clave) ?? { ms: [], peticiones: 0, errores: 0 };
        acumulado.ms.push(...r.ms);
        acumulado.peticiones += r.peticiones;
        acumulado.errores += r.errores;
        rutas.set(clave, acumulado);
      }
    }
    const desde = primero * MINUTO;
    return {
      ventanaMinutos: VENTANA_MINUTOS,
      desde: new Date(desde).toISOString(),
      arrancadaEn: new Date(this.arrancadaEn).toISOString(),
      peticiones,
      rutas: [...rutas.entries()]
        .map(([ruta, r]) => ({
          ruta,
          peticiones: r.peticiones,
          errores5xx: r.errores,
          p50: percentil(r.ms, 50),
          p95: percentil(r.ms, 95),
        }))
        .sort((a, b) => b.peticiones - a.peticiones || a.ruta.localeCompare(b.ruta))
        .slice(0, RUTAS_RESUMEN),
      errores: this.errores.filter((e) => Date.parse(e.en) >= desde).reverse(),
    };
  }

  private podar(minuto: number): void {
    for (const m of this.cubos.keys()) if (m <= minuto - VENTANA_MINUTOS) this.cubos.delete(m);
  }
}

/** Las de la API en marcha: un solo proceso, una sola instancia. */
export const metricasApi = new Metricas();
