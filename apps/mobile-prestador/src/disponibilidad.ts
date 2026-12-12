import { instanteHabana, localHabana } from '@e24/config';

/**
 * Disponibilidad del prestador en la app (F1-37, D-66): la semana tipo y las excepciones de
 * `GET/PUT /prestadores/yo/disponibilidad` y `POST/DELETE …/excepciones`. Solo forma y comprobaciones
 * para la pantalla; la API valida otra vez y el motor de asignación aplica el descanso y el máximo semanal.
 */

/** Franja de la semana tipo en hora de La Habana. 1 = lunes … 7 = domingo. `hasta` ≤ `desde` cruza la medianoche. */
export interface Franja {
  dia: number;
  desde: string;
  hasta: string;
}

export interface Excepcion {
  id: string;
  tipo: 'bloqueo' | 'extra';
  inicio: string;
  fin: string;
  motivo?: string | null;
}

export interface ResumenDisponibilidad {
  reglas: Franja[];
  excepciones: Excepcion[];
  ventanas: Array<{ inicio: string; fin: string }>;
}

/** Lo mismo que acepta `PUT /prestadores/yo/disponibilidad`. */
export const MAX_FRANJAS = 28;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const SEMANA_MIN = 7 * 24 * 60;

export type ProblemaSemana = 'hora' | 'dia' | 'demasiadas' | 'solape';

export function horaValida(hora: string): boolean {
  return HHMM.test(hora);
}

function minutos(hora: string): number {
  const [h, m] = hora.split(':').map(Number) as [number, number];
  return h * 60 + m;
}

/** Duración en minutos: si `hasta` ≤ `desde` sigue al día siguiente; iguales = 24 h (como la API). */
export function duracionMinutos(f: Franja): number {
  const d = minutos(f.desde);
  const h = minutos(f.hasta);
  return h > d ? h - d : 24 * 60 - d + h;
}

export function cruzaMedianoche(f: Franja): boolean {
  return minutos(f.hasta) <= minutos(f.desde);
}

/** Intervalos de la franja en minutos desde el lunes a las 00:00 (el domingo de noche sigue el lunes). */
function enSemana(f: Franja): Array<[number, number]> {
  const inicio = (f.dia - 1) * 24 * 60 + minutos(f.desde);
  const fin = inicio + duracionMinutos(f);
  return fin <= SEMANA_MIN
    ? [[inicio, fin]]
    : [
        [inicio, SEMANA_MIN],
        [0, fin - SEMANA_MIN],
      ];
}

/** Problemas de la semana, cada uno una vez y en orden fijo (vacío si se puede guardar). */
export function problemasSemana(franjas: Franja[]): ProblemaSemana[] {
  const p = new Set<ProblemaSemana>();
  if (franjas.length > MAX_FRANJAS) p.add('demasiadas');
  const validas: Franja[] = [];
  for (const f of franjas) {
    if (!Number.isInteger(f.dia) || f.dia < 1 || f.dia > 7) p.add('dia');
    else if (!horaValida(f.desde) || !horaValida(f.hasta)) p.add('hora');
    else validas.push(f);
  }
  const tramos = validas.flatMap(enSemana).sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < tramos.length; i++) {
    if (tramos[i]![0] < tramos[i - 1]![1]) p.add('solape');
  }
  return (['dia', 'hora', 'demasiadas', 'solape'] as const).filter((x) => p.has(x));
}

/** Horas por semana de la semana tipo (sin contar dos veces lo que se solape). */
export function horasSemana(franjas: Franja[]): number {
  const tramos = franjas
    .filter((f) => Number.isInteger(f.dia) && f.dia >= 1 && f.dia <= 7 && horaValida(f.desde) && horaValida(f.hasta))
    .flatMap(enSemana)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let hastaAhora = -1;
  for (const [i, f] of tramos) {
    if (f <= hastaAhora) continue;
    total += f - Math.max(i, hastaAhora);
    hastaAhora = f;
  }
  return Math.round((total / 60) * 10) / 10;
}

/** Orden de la pantalla: por día y hora de inicio. */
export function ordenarFranjas(franjas: Franja[]): Franja[] {
  return [...franjas].sort((a, b) => a.dia - b.dia || minutos(a.desde) - minutos(b.desde));
}

/** Cuerpo de `PUT /prestadores/yo/disponibilidad` (sustituye la semana entera). */
export function cuerpoSemana(franjas: Franja[]): { reglas: Franja[] } {
  return { reglas: ordenarFranjas(franjas).map(({ dia, desde, hasta }) => ({ dia, desde, hasta })) };
}

/** Fecha «AAAA-MM-DD» y hora «HH:MM» de La Habana a ISO (lo que pide la API para las excepciones). */
export function instanteIso(fecha: string, hora: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !horaValida(hora)) return null;
  const [y, m, d] = fecha.split('-').map(Number) as [number, number, number];
  const comprobada = new Date(Date.UTC(y, m - 1, d));
  if (comprobada.getUTCFullYear() !== y || comprobada.getUTCMonth() !== m - 1 || comprobada.getUTCDate() !== d) {
    return null;
  }
  const [h, mi] = hora.split(':').map(Number) as [number, number];
  return new Date(instanteHabana(fecha, h, mi)).toISOString();
}

export type ProblemaExcepcion = 'fecha' | 'orden' | 'pasado' | 'motivo';

/**
 * Comprueba una excepción antes de enviarla: fechas válidas, fin después del inicio y que no haya
 * terminado ya. Un bloqueo (enfermedad, viaje…) quita tiempo; un extra lo añade.
 */
export function excepcionNueva(
  datos: {
    tipo: 'bloqueo' | 'extra';
    fechaInicio: string;
    horaInicio: string;
    fechaFin: string;
    horaFin: string;
    motivo?: string;
  },
  ahora = Date.now(),
):
  | { cuerpo: { tipo: 'bloqueo' | 'extra'; inicio: string; fin: string; motivo?: string } }
  | { problema: ProblemaExcepcion } {
  const inicio = instanteIso(datos.fechaInicio, datos.horaInicio);
  const fin = instanteIso(datos.fechaFin, datos.horaFin);
  if (!inicio || !fin) return { problema: 'fecha' };
  if (Date.parse(fin) <= Date.parse(inicio)) return { problema: 'orden' };
  if (Date.parse(fin) <= ahora) return { problema: 'pasado' };
  const motivo = datos.motivo?.trim();
  if (motivo && motivo.length > 200) return { problema: 'motivo' };
  return { cuerpo: { tipo: datos.tipo, inicio, fin, ...(motivo ? { motivo } : {}) } };
}

/** Día y hora de La Habana de un instante, para mostrarlo (sin depender del huso del teléfono). */
export function fechaHoraHabana(iso: string): { fecha: string; hora: string } {
  const l = localHabana(Date.parse(iso));
  return { fecha: l.fecha, hora: `${String(l.hora).padStart(2, '0')}:${String(l.minuto).padStart(2, '0')}` };
}

/** Excepciones que siguen vigentes, de la más próxima a la más lejana. */
export function excepcionesVigentes(excepciones: Excepcion[], ahora = Date.now()): Excepcion[] {
  return excepciones
    .filter((e) => Date.parse(e.fin) > ahora)
    .sort((a, b) => Date.parse(a.inicio) - Date.parse(b.inicio));
}

/** Clave del nombre del día en `prestador.disp.dias` (1 = lunes … 7 = domingo). */
export const DIAS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'] as const;
export function claveDia(dia: number): `prestador.disp.dias.${(typeof DIAS)[number]}` | null {
  const nombre = DIAS[dia - 1];
  return Number.isInteger(dia) && nombre ? `prestador.disp.dias.${nombre}` : null;
}

/** Clave y variables del texto de una franja («Lunes, de 08:00 a 14:00» o «… del día siguiente»). */
export function textoFranja(f: Franja): {
  clave: 'prestador.disp.franja' | 'prestador.disp.franjaNoche';
  dia: ReturnType<typeof claveDia>;
  desde: string;
  hasta: string;
} {
  const noche = cruzaMedianoche(f);
  return {
    clave: noche ? 'prestador.disp.franjaNoche' : 'prestador.disp.franja',
    dia: claveDia(f.dia),
    desde: f.desde,
    hasta: f.hasta,
  };
}

/** Hora escrita a mano («8:00», «8.00», «0800», « 08:00 ») a «HH:MM»; null si no es una hora. */
export function normalizarHora(texto: string): string | null {
  const m = /^\s*(\d{1,2})\s*[:.h]?\s*(\d{2})\s*$/.exec(texto);
  if (!m) return null;
  const hora = `${m[1]!.padStart(2, '0')}:${m[2]}`;
  return horaValida(hora) ? hora : null;
}

/** Franja del formulario «Añadir horario» o null si falta el día o una hora no vale. */
export function franjaNueva(dia: number | null, desde: string, hasta: string): Franja | null {
  const d = normalizarHora(desde);
  const h = normalizarHora(hasta);
  if (dia === null || !claveDia(dia) || !d || !h) return null;
  return { dia, desde: d, hasta: h };
}

/** Semana tal como llega de la API, ordenada y solo con lo que usa la pantalla. */
export function semanaDeApi(reglas: Franja[] | undefined): Franja[] {
  return ordenarFranjas((reglas ?? []).map(({ dia, desde, hasta }) => ({ dia, desde, hasta })));
}

/** ¿Cambió la semana respecto de la guardada? (el orden no cuenta). */
export function semanaCambiada(guardada: Franja[], actual: Franja[]): boolean {
  const clave = (s: Franja[]) => JSON.stringify(cuerpoSemana(s).reglas);
  return clave(guardada) !== clave(actual);
}

/** Clave y variables del texto de un día suelto («No puedo: del 2027-03-01 a las 08:00 al …»). */
export function textoExcepcion(e: Excepcion): {
  clave: 'prestador.disp.excepcionTexto';
  tipo: 'prestador.disp.bloqueo' | 'prestador.disp.extra';
  fechaInicio: string;
  horaInicio: string;
  fechaFin: string;
  horaFin: string;
} {
  const i = fechaHoraHabana(e.inicio);
  const f = fechaHoraHabana(e.fin);
  return {
    clave: 'prestador.disp.excepcionTexto',
    tipo: e.tipo === 'extra' ? 'prestador.disp.extra' : 'prestador.disp.bloqueo',
    fechaInicio: i.fecha,
    horaInicio: i.hora,
    fechaFin: f.fecha,
    horaFin: f.hora,
  };
}
