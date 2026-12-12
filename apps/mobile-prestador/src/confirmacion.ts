/**
 * Confirmar y dejar un turno desde la agenda (F1-46, D-92). Mismas reglas que la API
 * (`SustitucionServicio.confirmar` y `cancelarPorPrestador`): se confirma un turno `asignado` que no
 * terminó; se deja uno `asignado` o `confirmado` que aún no empezó. Las dos van directas a la API, sin
 * la cola sin conexión: dejar un turno activa la sustitución en ese momento y confirmar uno que la
 * coordinación ya sustituyó daría un 409 tarde; sin red, la app lo dice y la prestadora llama.
 */
import type { Api } from './api';

/** Motivos que acepta la API; enfermedad y emergencia no penalizan (especificación § Sustituciones). */
export const MOTIVOS_CANCELACION = ['enfermedad', 'emergencia', 'conflicto', 'personal', 'otro'] as const;
export type MotivoCancelacion = (typeof MOTIVOS_CANCELACION)[number];

export const penalizaCancelacion = (m: MotivoCancelacion) => m !== 'enfermedad' && m !== 'emergencia';

/** Por defecto la API pide confirmar hasta 3 h antes (`operacion.confirmacionPreviaHoras`). */
export const CONFIRMACION_PREVIA_MS = 3 * 60 * 60 * 1000;

interface TurnoMinimo {
  inicio: string;
  fin: string;
  estado: string;
}

export const puedeConfirmar = (t: TurnoMinimo, ahora: number) => t.estado === 'asignado' && Date.parse(t.fin) > ahora;

export const puedeDejar = (t: TurnoMinimo, ahora: number) =>
  (t.estado === 'asignado' || t.estado === 'confirmado') && Date.parse(t.inicio) > ahora;

/** Hasta cuándo hay que confirmar (ISO); `null` si no hace falta. */
export const confirmarAntesDe = (t: TurnoMinimo, ahora: number): string | null =>
  puedeConfirmar(t, ahora) ? new Date(Date.parse(t.inicio) - CONFIRMACION_PREVIA_MS).toISOString() : null;

/** El detalle opcional: hasta 300 caracteres, como la API. */
export const detalleCancelacionValido = (d: string) => d.trim().length <= 300;

export const confirmarTurno = (api: Pick<Api, 'pedir'>, turnoId: string) =>
  api.pedir<{ estado: string }>('POST', `/prestadores/yo/turnos/${encodeURIComponent(turnoId)}/confirmar`);

export const dejarTurno = (api: Pick<Api, 'pedir'>, turnoId: string, motivo: MotivoCancelacion, detalle = '') =>
  api.pedir<unknown>('POST', `/prestadores/yo/turnos/${encodeURIComponent(turnoId)}/cancelar`, {
    motivo,
    ...(detalle.trim() ? { detalle: detalle.trim() } : {}),
  });
