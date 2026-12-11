/**
 * Máquina de estados de una solicitud (explícita y sin atajos): cada cambio debe estar en esta
 * tabla y queda registrado con actor y motivo en `transicion_solicitud`.
 *
 * Camino normal: borrador → pendiente_pago → buscando → ofertada → asignada → confirmada →
 * en_curso → completada → calificada.
 * Desvíos: cancelada_cliente, cancelada_plataforma, no_presentado (dispara sustitución),
 * sin_cobertura, en_disputa, reembolsada.
 */

export const ESTADOS = [
  'borrador',
  'pendiente_pago',
  'buscando',
  'ofertada',
  'asignada',
  'confirmada',
  'en_curso',
  'completada',
  'calificada',
  'cancelada_cliente',
  'cancelada_plataforma',
  'no_presentado',
  'sin_cobertura',
  'en_disputa',
  'reembolsada',
] as const;
export type EstadoSolicitud = (typeof ESTADOS)[number];

/** Quién puede provocar cada transición. `sistema` = la propia API (pagos, motor, relojes). */
export type Actor = 'cliente' | 'prestador' | 'coordinador' | 'sistema';

type Tabla = Partial<Record<EstadoSolicitud, Partial<Record<EstadoSolicitud, Actor[]>>>>;

const CANCELAR: Partial<Record<EstadoSolicitud, Actor[]>> = {
  cancelada_cliente: ['cliente', 'coordinador'],
  cancelada_plataforma: ['coordinador', 'sistema'],
};

export const TRANSICIONES: Tabla = {
  borrador: { pendiente_pago: ['cliente', 'coordinador'], cancelada_cliente: ['cliente'] },
  pendiente_pago: { buscando: ['sistema', 'coordinador'], ...CANCELAR },
  buscando: {
    ofertada: ['sistema'],
    asignada: ['coordinador'],
    sin_cobertura: ['sistema', 'coordinador'],
    ...CANCELAR,
  },
  ofertada: {
    asignada: ['prestador', 'sistema', 'coordinador'],
    buscando: ['sistema', 'prestador'],
    sin_cobertura: ['sistema', 'coordinador'],
    ...CANCELAR,
  },
  asignada: {
    confirmada: ['prestador'],
    // Check-in de un turno aceptado dentro del plazo de confirmación, antes de que el worker lo confirme (D-46).
    en_curso: ['prestador', 'coordinador'],
    buscando: ['sistema', 'coordinador'],
    no_presentado: ['sistema', 'coordinador'],
    ...CANCELAR,
  },
  confirmada: {
    en_curso: ['prestador', 'coordinador'],
    buscando: ['sistema', 'coordinador'],
    no_presentado: ['sistema', 'coordinador'],
    ...CANCELAR,
  },
  no_presentado: {
    buscando: ['sistema', 'coordinador'],
    sin_cobertura: ['sistema', 'coordinador'],
    reembolsada: ['sistema', 'coordinador'],
  },
  en_curso: {
    completada: ['prestador', 'cliente', 'coordinador'],
    en_disputa: ['cliente', 'prestador', 'coordinador'],
  },
  completada: { calificada: ['sistema'], en_disputa: ['cliente', 'prestador', 'coordinador'] },
  calificada: { en_disputa: ['cliente', 'prestador', 'coordinador'] },
  sin_cobertura: { reembolsada: ['sistema', 'coordinador'] },
  cancelada_cliente: { reembolsada: ['sistema', 'coordinador'] },
  cancelada_plataforma: { reembolsada: ['sistema', 'coordinador'] },
  en_disputa: { completada: ['coordinador'], calificada: ['coordinador'], reembolsada: ['coordinador'] },
};

export function puedeTransitar(de: EstadoSolicitud, a: EstadoSolicitud, actor: Actor): boolean {
  return TRANSICIONES[de]?.[a]?.includes(actor) ?? false;
}

export const ESTADOS_FINALES: EstadoSolicitud[] = ['reembolsada'];
export const ESTADOS_ACTIVOS: EstadoSolicitud[] = [
  'pendiente_pago',
  'buscando',
  'ofertada',
  'asignada',
  'confirmada',
  'en_curso',
];
