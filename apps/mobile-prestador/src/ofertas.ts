/**
 * Ofertas del prestador: la API decide quién recibe qué y hasta cuándo (`venceEn`); aquí solo
 * se muestra la cuenta atrás. Al llegar a cero la oferta desaparece de la lista.
 */
export interface Oferta {
  id: string;
  solicitudId: string;
  venceEn: string;
  inicio: string;
  fin: string;
  servicio: string;
  modalidad: string;
  municipio: string;
  urgente: boolean;
  requisitos?: unknown;
  sexoPaciente: string | null;
  edadPaciente: number | null;
}

export interface CuentaAtras {
  segundos: number;
  texto: string;
  vencida: boolean;
  /** Menos de 2 minutos: se resalta. */
  apurada: boolean;
}

const dos = (n: number) => String(n).padStart(2, '0');

export function cuentaAtras(venceEn: string, ahora: number): CuentaAtras {
  const segundos = Math.max(0, Math.floor((Date.parse(venceEn) - ahora) / 1000));
  const h = Math.floor(segundos / 3600);
  const m = Math.floor((segundos % 3600) / 60);
  const s = segundos % 60;
  const texto = h > 0 ? `${h}:${dos(m)}:${dos(s)}` : `${dos(m)}:${dos(s)}`;
  return { segundos, texto, vencida: segundos === 0, apurada: segundos > 0 && segundos < 120 };
}

/** Vigentes, las que vencen antes primero (urgentes delante si vencen a la vez). */
export function ofertasVigentes(ofertas: readonly Oferta[], ahora: number): Oferta[] {
  return ofertas
    .filter((o) => Date.parse(o.venceEn) > ahora)
    .sort((a, b) => Date.parse(a.venceEn) - Date.parse(b.venceEn) || Number(b.urgente) - Number(a.urgente));
}

export const MOTIVOS_RECHAZO = [
  'enfermedad',
  'emergencia',
  'otro_trabajo',
  'distancia',
  'horario',
  'personal',
] as const;
export type MotivoRechazo = (typeof MOTIVOS_RECHAZO)[number];
