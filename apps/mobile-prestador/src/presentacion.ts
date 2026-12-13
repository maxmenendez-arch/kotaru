/**
 * Ayudas de presentación de la app del prestador (diseño premium 3, F1-49, D-107). Sin lógica de
 * negocio: solo cómo se dicen las fechas y de qué color va la etiqueta de cada estado.
 */

/**
 * Fecha AAAA-MM-DD en palabras: «martes 22 de diciembre» en español y «Tuesday, December 22» en
 * inglés. Se forma con el día de la semana y el mes por separado (sin `formatToParts`) para que
 * funcione igual en Hermes y en la web.
 */
export function fechaEnPalabras(fecha: string, idioma: string): string {
  const [a, m, d] = fecha.split('-').map(Number);
  if (!a || !m || !d) return fecha;
  // Mediodía UTC: el día no cambia por la zona horaria.
  const dia = new Date(Date.UTC(a, m - 1, d, 12));
  const formato = (o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(idioma, { timeZone: 'UTC', ...o }).format(dia);
  if (idioma.startsWith('en')) return `${formato({ weekday: 'long' })}, ${formato({ month: 'long' })} ${d}`;
  return `${formato({ weekday: 'long' })} ${d} de ${formato({ month: 'long' })}`;
}

/** La primera letra en mayúscula (para usar la fecha como título). */
export const conMayuscula = (s: string) => (s ? s.charAt(0).toLocaleUpperCase() + s.slice(1) : s);

export type GrupoEstado = 'atencion' | 'exito' | 'activo' | 'neutro';

/**
 * Color de la etiqueta del estado de un turno (los de la tabla `turno`): por confirmar en ámbar,
 * confirmado en verde, en curso en petróleo y el resto en gris. El texto siempre va con la etiqueta.
 */
export function grupoEstadoTurno(estado: string): GrupoEstado {
  if (estado === 'asignado') return 'atencion';
  if (estado === 'confirmado') return 'exito';
  if (estado === 'en_curso') return 'activo';
  return 'neutro';
}

export const ESTADOS_TURNO = [
  'pendiente',
  'asignado',
  'confirmado',
  'en_curso',
  'completado',
  'no_presentado',
  'cancelado',
] as const;
export type EstadoTurno = (typeof ESTADOS_TURNO)[number];

/** Si la API trae un estado que la app no conoce, la tarjeta sale sin etiqueta. */
export const esEstadoTurno = (s: string): s is EstadoTurno => (ESTADOS_TURNO as readonly string[]).includes(s);

/** Etiqueta con el color de peligro además de los cuatro grupos de estado (D-108). */
export type GrupoEtiqueta = GrupoEstado | 'peligro';

/**
 * Color de la etiqueta de un documento (D-108): aprobado en verde, en revisión en petróleo, vence
 * pronto en ámbar, y vencido o rechazado en rojo. Lo que no se conoce, en gris.
 */
export function grupoDocumento(situacion: string): GrupoEtiqueta {
  if (situacion === 'aprobado') return 'exito';
  if (situacion === 'pendiente') return 'activo';
  if (situacion === 'vencePronto') return 'atencion';
  if (situacion === 'vencido' || situacion === 'rechazado') return 'peligro';
  return 'neutro';
}

const SEXOS = ['mujer', 'hombre', 'otro'] as const;
export type SexoPaciente = (typeof SEXOS)[number];

/**
 * Clave de `prestador.sexo.*` para el sexo del paciente que manda la API en español (D-108): así en
 * inglés sale «female» y no «mujer». Si la API trae otra cosa, `null` (se muestra tal cual).
 */
export const claveSexo = (s: string | null | undefined): SexoPaciente | null =>
  s && (SEXOS as readonly string[]).includes(s) ? (s as SexoPaciente) : null;

/**
 * Color de la etiqueta de un día suelto de la disponibilidad (D-109): «No puedo» en ámbar (quita
 * horas) y «Puedo además» en verde (suma horas). El texto siempre va con la etiqueta.
 */
export const grupoExcepcion = (tipo: string): GrupoEtiqueta =>
  tipo === 'extra' ? 'exito' : tipo === 'bloqueo' ? 'atencion' : 'neutro';
