import type { Coordenadas, Intervalo } from './tipos';

export const HORA = 3_600_000;
export const DIA = 24 * HORA;

export const horas = (i: Intervalo): number => (i.fin - i.inicio) / HORA;

export const solapan = (a: Intervalo, b: Intervalo): boolean => a.inicio < b.fin && b.inicio < a.fin;

/** Horas de `i` que caen dentro de [desde, hasta). */
export function horasDentro(i: Intervalo, desde: number, hasta: number): number {
  const ini = Math.max(i.inicio, desde);
  const fin = Math.min(i.fin, hasta);
  return fin > ini ? (fin - ini) / HORA : 0;
}

/** ¿Las ventanas de disponibilidad (unidas) cubren el intervalo entero, sin huecos? */
export function cubre(ventanas: Intervalo[], objetivo: Intervalo): boolean {
  const ordenadas = ventanas
    .filter((v) => v.fin > objetivo.inicio && v.inicio < objetivo.fin)
    .sort((a, b) => a.inicio - b.inicio);
  let cubiertoHasta = objetivo.inicio;
  for (const v of ordenadas) {
    if (v.inicio > cubiertoHasta) return false;
    cubiertoHasta = Math.max(cubiertoHasta, v.fin);
    if (cubiertoHasta >= objetivo.fin) return true;
  }
  return cubiertoHasta >= objetivo.fin;
}

/** Distancia en kilómetros (fórmula del haversine). */
export function distanciaKm(a: Coordenadas, b: Coordenadas): number {
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export function mediana(valores: number[]): number {
  if (!valores.length) return 0;
  const o = [...valores].sort((a, b) => a - b);
  const m = Math.floor(o.length / 2);
  return o.length % 2 ? o[m]! : (o[m - 1]! + o[m]!) / 2;
}
