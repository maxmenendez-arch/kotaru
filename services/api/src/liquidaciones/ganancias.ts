import { instanteHabana, localHabana } from '@e24/config';

/** Mes (AAAA-MM) de La Habana del instante. */
export function mesHabana(ahora: number): string {
  return localHabana(ahora).fecha.slice(0, 7);
}

/** Mes siguiente (AAAA-MM). */
export function mesSiguiente(mes: string): string {
  const [y, m] = mes.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** Instantes UTC [desde, hasta) del mes en hora de La Habana. */
export function rangoMes(mes: string): { desde: Date; hasta: Date } {
  return {
    desde: new Date(instanteHabana(`${mes}-01`, 0)),
    hasta: new Date(instanteHabana(`${mesSiguiente(mes)}-01`, 0)),
  };
}

/** Por debajo de este número de prestadores activos en el mes no se da la media (D-69). */
export const MINIMO_MEDIA_RED = 3;

/**
 * Media de minutos trabajados en el mes por los prestadores activos (aprobados con al menos
 * un turno completado en el mes). Con menos de {@link MINIMO_MEDIA_RED} no se da: con dos, el
 * prestador podría deducir las horas del otro (D-69).
 */
export function mediaRed(minutosPorPrestador: readonly number[]): number | null {
  const activos = minutosPorPrestador.filter((m) => m > 0);
  if (activos.length < MINIMO_MEDIA_RED) return null;
  return Math.round(activos.reduce((a, b) => a + b, 0) / activos.length);
}

/** Semana (lunes AAAA-MM-DD) de una liquidación, sacada de su clave `liquidacion:<semana>:<prestador>`. */
export function semanaDeClave(clave: string): string | null {
  const m = /^liquidacion:(\d{4}-\d{2}-\d{2}):/.exec(clave);
  return m ? m[1]! : null;
}
