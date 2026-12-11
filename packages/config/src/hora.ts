/**
 * Hora local de La Habana sin desfases fijos: Cuba cambia su horario por decisión del
 * Gobierno (no atrasó los relojes el 1/11/2026 y sigue en UTC-4 hasta el 7/11/2027), así que
 * siempre se usa la base de husos horarios del sistema (D-23).
 */
export const ZONA_HABANA = 'America/Havana';

const formato = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA_HABANA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Fecha (AAAA-MM-DD), hora (0-23) y minuto locales de La Habana para un instante UTC. */
export function localHabana(ms: number): { fecha: string; hora: number; minuto: number } {
  const p = Object.fromEntries(formato.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { fecha: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour), minuto: Number(p.minute) };
}

/**
 * Instante UTC de una hora local de La Habana. Si esa hora no existe (el salto de horario de
 * verano), devuelve el primer instante válido después de ella.
 */
export function instanteHabana(fecha: string, hora: number, minuto = 0): number {
  const [y, m, d] = fecha.split('-').map(Number) as [number, number, number];
  for (const desfase of [4, 5, 3, 6]) {
    const ms = Date.UTC(y, m - 1, d, hora + desfase, minuto);
    const l = localHabana(ms);
    if (l.fecha === fecha && l.hora === hora && l.minuto === minuto) return ms;
  }
  if (hora < 23) return instanteHabana(fecha, hora + 1, 0);
  throw new Error(`Hora inexistente en La Habana: ${fecha} ${hora}:${minuto}`);
}

/** Lunes = 1 … domingo = 7 (ISO). */
export function diaSemanaIso(fecha: string): number {
  const [y, m, d] = fecha.split('-').map(Number) as [number, number, number];
  const dia = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dia === 0 ? 7 : dia;
}

export function sumarDias(fecha: string, dias: number): string {
  const [y, m, d] = fecha.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10);
}
