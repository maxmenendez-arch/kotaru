import { diaSemanaIso, instanteHabana, localHabana, sumarDias } from '@e24/config';
import type { Intervalo } from './tipos';

/** Regla semanal en hora local de La Habana. `hasta` ≤ `desde` cruza la medianoche; iguales = 24 h. */
export interface ReglaSemanal {
  /** 1 = lunes … 7 = domingo. */
  dia: number;
  desde: string;
  hasta: string;
}

export interface Excepcion extends Intervalo {
  /** `bloqueo` quita tiempo; `extra` añade (por ejemplo, una noche suelta). */
  tipo: 'bloqueo' | 'extra';
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function reglaValida(r: ReglaSemanal): boolean {
  return Number.isInteger(r.dia) && r.dia >= 1 && r.dia <= 7 && HHMM.test(r.desde) && HHMM.test(r.hasta);
}

/** Une intervalos que se solapan o se tocan. */
export function unir(intervalos: Intervalo[]): Intervalo[] {
  const o = intervalos.filter((i) => i.fin > i.inicio).sort((a, b) => a.inicio - b.inicio);
  const salida: Intervalo[] = [];
  for (const i of o) {
    const ultimo = salida[salida.length - 1];
    if (ultimo && i.inicio <= ultimo.fin) ultimo.fin = Math.max(ultimo.fin, i.fin);
    else salida.push({ ...i });
  }
  return salida;
}

/** Quita de `base` todo lo que cae en `quitar`. */
export function restar(base: Intervalo[], quitar: Intervalo[]): Intervalo[] {
  let resultado = unir(base);
  for (const q of unir(quitar)) {
    resultado = resultado.flatMap((b) => {
      if (q.fin <= b.inicio || q.inicio >= b.fin) return [b];
      const partes: Intervalo[] = [];
      if (q.inicio > b.inicio) partes.push({ inicio: b.inicio, fin: q.inicio });
      if (q.fin < b.fin) partes.push({ inicio: q.fin, fin: b.fin });
      return partes;
    });
  }
  return resultado;
}

/**
 * Ventanas de disponibilidad reales entre `desde` y `hasta` (ms UTC): reglas semanales en hora
 * local de La Habana, más los extras, menos los bloqueos. Las reglas que cruzan la medianoche
 * del domingo siguen el lunes (cambio de semana).
 */
export function expandirDisponibilidad(
  reglas: ReglaSemanal[],
  excepciones: Excepcion[],
  desde: number,
  hasta: number,
): Intervalo[] {
  const validas = reglas.filter(reglaValida);
  const base: Intervalo[] = [];
  // Empieza un día antes para recoger la regla nocturna que viene de la víspera.
  let fecha = sumarDias(localHabana(desde).fecha, -1);
  const ultima = localHabana(hasta).fecha;
  while (fecha <= ultima) {
    const dia = diaSemanaIso(fecha);
    for (const r of validas.filter((x) => x.dia === dia)) {
      const [hd, md] = r.desde.split(':').map(Number) as [number, number];
      const [hh, mh] = r.hasta.split(':').map(Number) as [number, number];
      const cruza = hh * 60 + mh <= hd * 60 + md;
      base.push({
        inicio: instanteHabana(fecha, hd, md),
        fin: instanteHabana(cruza ? sumarDias(fecha, 1) : fecha, hh, mh),
      });
    }
    fecha = sumarDias(fecha, 1);
  }
  const con = unir([...base, ...excepciones.filter((e) => e.tipo === 'extra')]);
  const sin = restar(
    con,
    excepciones.filter((e) => e.tipo === 'bloqueo'),
  );
  return sin
    .map((i) => ({ inicio: Math.max(i.inicio, desde), fin: Math.min(i.fin, hasta) }))
    .filter((i) => i.fin > i.inicio);
}
