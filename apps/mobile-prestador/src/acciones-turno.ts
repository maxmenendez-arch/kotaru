/**
 * Qué puede registrar la prestadora en cada turno de la agenda (F1-36, D-65), contando lo que ya está
 * guardado en el teléfono y aún no ha llegado a la API. Mismas ventanas que la API (F1-25): el
 * check-in desde 2 h antes del inicio hasta el fin; el check-out tras el check-in. Lo rechazado por la
 * API no cuenta (lo resuelve la coordinación) y se puede volver a intentar.
 */
import type { Operacion } from './sincronizacion';

export const ANTELACION_CHECKIN_MS = 2 * 60 * 60 * 1000;

export type AccionTurno = 'checkin' | 'checkout' | null;

interface TurnoMinimo {
  id: string;
  inicio: string;
  fin: string;
  estado: string;
}

const vivas = (ops: readonly Operacion[], turnoId: string) =>
  ops.filter((o) => o.turnoId === turnoId && o.estado !== 'rechazada');

export function accionTurno(t: TurnoMinimo, ops: readonly Operacion[], ahora: number): AccionTurno {
  const propias = vivas(ops, t.id);
  if (propias.some((o) => o.tipo === 'checkout')) return null;
  if (t.estado === 'en_curso' || propias.some((o) => o.tipo === 'checkin')) return 'checkout';
  if (t.estado !== 'asignado' && t.estado !== 'confirmado') return null;
  const inicio = Date.parse(t.inicio);
  return ahora >= inicio - ANTELACION_CHECKIN_MS && ahora < Date.parse(t.fin) ? 'checkin' : null;
}

/**
 * Turnos que la agenda debe seguir mostrando aunque ya haya pasado su fin: los que tienen el check-in
 * hecho (en la API o en el teléfono) y les falta el check-out.
 */
export function turnosPorCerrar(turnos: readonly TurnoMinimo[], ops: readonly Operacion[]): Set<string> {
  const ids = new Set<string>();
  for (const t of turnos) {
    const propias = vivas(ops, t.id);
    if (propias.some((o) => o.tipo === 'checkout')) continue;
    if (t.estado === 'en_curso' || propias.some((o) => o.tipo === 'checkin')) ids.add(t.id);
  }
  return ids;
}

/** El código de check-in: exactamente 4 dígitos (la API lo comprueba al sincronizar). */
export const codigoCheckinValido = (c: string) => /^[0-9]{4}$/.test(c.trim());

/** El resumen del check-out: entre 3 y 2000 caracteres sin contar espacios de los extremos. */
export const resumenCheckoutValido = (r: string) => r.trim().length >= 3 && r.trim().length <= 2000;
