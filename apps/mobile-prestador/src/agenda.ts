import { localHabana, sumarDias } from '@e24/config';

/** Un turno de la agenda del prestador (lo que devuelva la API; la dirección solo si aceptó). */
export interface TurnoAgenda {
  id: string;
  inicio: string;
  fin: string;
  servicio: string;
  /** Nombre del servicio en cada idioma del catálogo ({"es-CU": …, "en": …}). */
  servicioNombre?: Record<string, string> | null;
  estado: string;
  municipio?: string;
  direccion?: string | null;
  /** Para ver su ficha de salud durante el turno (D-116). */
  pacienteId?: string;
}

export interface DiaAgenda {
  fecha: string;
  /** 'hoy' | 'manana' | la fecha AAAA-MM-DD */
  etiqueta: 'hoy' | 'manana' | string;
  turnos: (TurnoAgenda & { desde: string; hasta: string })[];
}

const hhmm = (ms: number) => {
  const l = localHabana(ms);
  return `${String(l.hora).padStart(2, '0')}:${String(l.minuto).padStart(2, '0')}`;
};

/**
 * Agrupa por día de La Habana (D-23), en orden, sin los turnos ya terminados ni cancelados. Los de
 * `mantener` siguen aunque haya pasado su fin (check-in hecho y check-out pendiente, D-65).
 */
export function agruparAgenda(
  turnos: readonly TurnoAgenda[],
  ahora: number,
  mantener: ReadonlySet<string> = new Set(),
): DiaAgenda[] {
  const hoy = localHabana(ahora).fecha;
  const manana = sumarDias(hoy, 1);
  const dias = new Map<string, DiaAgenda>();
  const vigentes = turnos
    .filter((t) => (Date.parse(t.fin) > ahora || mantener.has(t.id)) && t.estado !== 'cancelado')
    .sort((a, b) => Date.parse(a.inicio) - Date.parse(b.inicio));
  for (const t of vigentes) {
    const ini = Date.parse(t.inicio);
    const fecha = localHabana(ini).fecha;
    const dia = dias.get(fecha) ?? {
      fecha,
      etiqueta: fecha === hoy ? 'hoy' : fecha === manana ? 'manana' : fecha,
      turnos: [],
    };
    dia.turnos.push({ ...t, desde: hhmm(ini), hasta: hhmm(Date.parse(t.fin)) });
    dias.set(fecha, dia);
  }
  return [...dias.values()];
}

/** Nombre del servicio en el idioma de la app; si la API no lo trae, el código. */
export function nombreServicio(t: Pick<TurnoAgenda, 'servicio' | 'servicioNombre'>, idioma: string): string {
  const n = t.servicioNombre;
  return (idioma.startsWith('en') ? n?.en : undefined) ?? n?.['es-CU'] ?? t.servicio;
}
