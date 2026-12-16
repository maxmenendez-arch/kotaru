/**
 * Configuración por defecto de enfermera24.
 *
 * Todo lo que aquí aparece es el valor INICIAL: en producción cada regla vive en la
 * tabla `configuracion` y se cambia desde el panel, con auditoría. Ver docs/DECISIONES.md.
 */

export const marca = {
  nombre: 'enfermera24',
  dominio: 'enfermera24.com',
  empresa: 'LEHA, S.U.R.L.',
  colores: {
    primario: '#0B5D5A',
    primarioOscuro: '#073E3C',
    acento: '#B07A22',
    fondo: '#FAF8F4',
    texto: '#14242A',
    peligro: '#B3261E',
  },
  tipografia: {
    /** Figtree (texto) y Fraunces (títulos), autoalojadas en @e24/ui (licencia SIL OFL); el sistema si no cargan. */
    familia: '"Figtree", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    familiaTitulos: '"Fraunces", Georgia, "Times New Roman", serif',
    tamanoBase: '18px',
  },
} as const;

export const idiomas = ['es-CU', 'en'] as const;
export type Idioma = (typeof idiomas)[number];

export const moneda = {
  base: 'USD',
  referencia: 'CUP',
  /** La tasa USD→CUP la fija el administrador; nunca se toma de fuentes informales. */
  tasaCupInicial: null as number | null,
} as const;

export const reglasPorDefecto = {
  comision: {
    general: 0.2,
    desdeCuartoServicioMismoCliente: 0.15,
    planes: 0.12,
  },
  efectivo: {
    duracionMaximaHoras: 24,
    importeMaximoUsd: 60,
    exigeTarjeta: ['plan_3', 'plan_7', 'plan_30', 'membresia'],
    clienteNuevoRequiereLlamada: true,
    limiteDeudaPrestadorUsd: 50,
    /** USD o CUP a la tasa del día fijada por el administrador (sin tasa, solo USD). */
    monedas: ['USD', 'CUP'] as ('USD' | 'CUP')[],
    /** Pérdida del efectivo tras un no presentado o una cancelación tardía sin pagar. */
    pierdeTrasIncumplimiento: true,
  },
  asignacion: {
    modoEquidad: 'igualdad_horas' as 'igualdad_horas' | 'proporcional_disponibilidad',
    ventanaDias: 30,
    maxOfertas: 5,
    tiempoLimiteUrgenteMin: 10,
    tiempoLimiteProgramadoMin: 60,
    escalarSiFaltanHoras: 2,
    rechazosSinMotivoParaRevision: 3,
    calificacionMinima: 4.0,
    serviciosAntesDeExigirCalificacion: 5,
    descansoMinimoHorasTrasTurnoLargo: 8,
    umbralTurnoLargoHoras: 12,
  },
  operacion: {
    confirmacionPreviaHoras: 3,
    recordatoriosHoras: [24, 3],
    alertaRetrasoCheckInMin: 15,
    sustitucionGarantizadaHoras: 3,
    retencionSaldoHoras: 48,
    publicarCalificacionTrasDias: 7,
    direccionVisibleHorasTrasServicio: 24,
  },
  cancelacion: [
    { masDeHoras: 24, cargo: 0 },
    { masDeHoras: 3, cargo: 0.5 },
    { masDeHoras: 0, cargo: 1 },
  ],
} as const;

export const emergencias = {
  /** Verificar antes del lanzamiento (pendiente). */
  ambulancia: '104',
  bomberos: '105',
  policia: '106',
} as const;

export * from './hora';

/**
 * Condiciones médicas que se pueden marcar en la ficha del paciente (D-116). Las anota la familia
 * como información para quien cuida; la plataforma no diagnostica. Lo demás va en «Otras condiciones».
 */
export const CONDICIONES_MEDICAS = [
  'hipertension',
  'diabetes',
  'cardiopatia',
  'ictus',
  'demencia',
  'parkinson',
  'epoc_asma',
  'insuficiencia_renal',
  'cancer',
  'artrosis_osteoporosis',
  'fractura_cirugia',
  'escaras',
  'incontinencia',
  'sonda_ostomia',
  'depresion_ansiedad',
  'epilepsia',
  'vision_reducida',
  'audicion_reducida',
] as const;
export type CondicionMedica = (typeof CONDICIONES_MEDICAS)[number];
