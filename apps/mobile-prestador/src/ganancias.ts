import { localHabana, type Idioma } from '@e24/config';

/**
 * Ganancias y pagos del prestador en la app (F1-37, D-70): lo que devuelve
 * `GET /prestadores/yo/ganancias?mes=AAAA-MM` (D-69). Solo forma y textos para la pantalla; los
 * importes, el saldo y la media de la red los calcula la API.
 */

export interface SaldoPrestador {
  porPagar: number;
  retenido: number;
  disponible: number;
  deuda: number;
  liquidable: number;
}

export interface LiquidacionPropia {
  asientoId: string;
  semana: string | null;
  fecha: string;
  pagado: number;
  compensado: number;
}

export interface GananciasMes {
  mes: string;
  saldo: SaldoPrestador;
  ingresos: { servicios: number; propinas: number; cancelaciones: number; total: number };
  pagado: number;
  liquidaciones: LiquidacionPropia[];
  horas: { minutos: number; turnos: number; mediaRedMinutos: number | null };
}

const MES = /^20\d{2}-(0[1-9]|1[0-2])$/;

/** Mes (AAAA-MM) de La Habana del instante, sin depender del huso del teléfono. */
export function mesHabana(ahora = Date.now()): string {
  return localHabana(ahora).fecha.slice(0, 7);
}

export function esMes(mes: string): boolean {
  return MES.test(mes);
}

/** Mes anterior o siguiente (AAAA-MM). */
export function moverMes(mes: string, pasos: -1 | 1): string {
  const [y, m] = mes.split('-').map(Number) as [number, number];
  const total = y * 12 + (m - 1) + pasos;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** Se puede ir al mes siguiente solo hasta el actual de La Habana (el futuro no tiene ganancias). */
export function haySiguiente(mes: string, ahora = Date.now()): boolean {
  return mes < mesHabana(ahora);
}

/** La API solo acepta meses desde 2000 (`20AA-MM`): no se baja de enero de 2000. */
export function hayAnterior(mes: string): boolean {
  return mes > '2000-01';
}

export const rutaGanancias = (mes: string) => `/prestadores/yo/ganancias?mes=${encodeURIComponent(mes)}`;

/** Comprobante PDF de una liquidación: la misma ruta que usa el panel, en el idioma de la app. */
export const rutaComprobante = (asientoId: string, idioma: Idioma) =>
  `/liquidaciones/${encodeURIComponent(asientoId)}/comprobante?idioma=${idioma.startsWith('en') ? 'en' : 'es'}`;

export const archivoComprobante = (asientoId: string) => `comprobante-${asientoId.slice(0, 8)}.pdf`;

/** Importe en dólares desde centavos: «12.50 USD»; negativo con su signo. */
export function usd(centavos: number): string {
  const signo = centavos < 0 ? '-' : '';
  return `${signo}${(Math.abs(centavos) / 100).toFixed(2)} USD`;
}

/** Minutos en horas legibles: «7 h 30 min», «8 h», «45 min» (igual en los dos idiomas). */
export function textoHoras(minutos: number): string {
  const m = Math.max(0, Math.round(minutos));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r} min`;
  return r === 0 ? `${h} h` : `${h} h ${r} min`;
}

/** Diferencia que se considera «como la media» (D-70): media hora arriba o abajo. */
export const TOLERANCIA_MEDIA_MIN = 30;

export type ComparacionMedia =
  { clave: 'sinMedia' } | { clave: 'comoMedia' } | { clave: 'porEncima' | 'porDebajo'; diferencia: number };

/** Horas propias frente a la media de la red (sin media con menos de 3 activos, D-69). */
export function compararConMedia(minutos: number, media: number | null): ComparacionMedia {
  if (media === null) return { clave: 'sinMedia' };
  const d = Math.round(minutos - media);
  if (Math.abs(d) <= TOLERANCIA_MEDIA_MIN) return { clave: 'comoMedia' };
  return d > 0 ? { clave: 'porEncima', diferencia: d } : { clave: 'porDebajo', diferencia: -d };
}

const MESES: Record<'es' | 'en', readonly string[]> = {
  es: [
    'enero',
    'febrero',
    'marzo',
    'abril',
    'mayo',
    'junio',
    'julio',
    'agosto',
    'septiembre',
    'octubre',
    'noviembre',
    'diciembre',
  ],
  en: [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ],
};

/** «diciembre de 2026» o «December 2026», sin depender de Intl (Hermes en Android puede no traerlo entero). */
export function nombreMes(mes: string, idioma: Idioma): string {
  const [y, m] = mes.split('-').map(Number) as [number, number];
  if (idioma.startsWith('en')) return `${MESES.en[m - 1]} ${y}`;
  return `${MESES.es[m - 1]} de ${y}`;
}

/** Fecha (AAAA-MM-DD) de La Habana de un instante ISO de la API. */
export function fechaHabana(iso: string): string {
  return localHabana(Date.parse(iso)).fecha;
}

/** Liquidaciones de la más reciente a la más antigua (la API ya las da así; se asegura). */
export function liquidacionesEnOrden(ls: readonly LiquidacionPropia[]): LiquidacionPropia[] {
  return [...ls].sort((a, b) => Date.parse(b.fecha) - Date.parse(a.fecha));
}
