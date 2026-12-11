import { reglasPorDefecto } from '@e24/config';
import { reglasPrecioIniciales } from '@e24/precios';
import { z } from 'zod';

/**
 * Claves de configuración editables desde el panel, cada una con su esquema y su valor
 * inicial (los de la especificación, en @e24/config). Una clave que no esté aquí no se
 * puede crear desde la API: así nadie guarda configuración que el código no entiende.
 */

const fraccion = z.number().min(0).max(1);
const positivo = z.number().positive();
const horas = z
  .number()
  .min(0)
  .max(24 * 30);

export const ESQUEMAS = {
  comision: z.object({ general: fraccion, desdeCuartoServicioMismoCliente: fraccion, planes: fraccion }),
  efectivo: z.object({
    duracionMaximaHoras: horas,
    importeMaximoUsd: positivo,
    exigeTarjeta: z.array(z.string().min(1)),
    clienteNuevoRequiereLlamada: z.boolean(),
    limiteDeudaPrestadorUsd: positivo,
    monedas: z.array(z.enum(['USD', 'CUP'])).min(1),
    pierdeTrasIncumplimiento: z.boolean(),
  }),
  asignacion: z.object({
    modoEquidad: z.enum(['igualdad_horas', 'proporcional_disponibilidad']),
    ventanaDias: z.number().int().min(7).max(90),
    maxOfertas: z.number().int().min(1).max(20),
    tiempoLimiteUrgenteMin: z.number().int().min(1).max(120),
    tiempoLimiteProgramadoMin: z
      .number()
      .int()
      .min(1)
      .max(24 * 60),
    escalarSiFaltanHoras: horas,
    rechazosSinMotivoParaRevision: z.number().int().min(1),
    calificacionMinima: z.number().min(1).max(5),
    serviciosAntesDeExigirCalificacion: z.number().int().min(0),
    descansoMinimoHorasTrasTurnoLargo: horas,
    umbralTurnoLargoHoras: horas,
    maxHorasSemana: z.number().min(1).max(168),
    cicloHoras: horas,
  }),
  operacion: z.object({
    confirmacionPreviaHoras: horas,
    recordatoriosHoras: z.array(horas),
    alertaRetrasoCheckInMin: z.number().int().min(1),
    sustitucionGarantizadaHoras: horas,
    retencionSaldoHoras: horas,
    publicarCalificacionTrasDias: z.number().int().min(0),
    direccionVisibleHorasTrasServicio: horas,
  }),
  cancelacion: z
    .array(z.object({ masDeHoras: horas, cargo: fraccion }))
    .min(1)
    .refine((t) => t.every((x, i) => i === 0 || (x.masDeHoras < t[i - 1]!.masDeHoras && x.cargo >= t[i - 1]!.cargo)), {
      message: 'Los tramos van de más a menos antelación con cargo creciente',
    }),
  /** Tarifas y recargos (D-21: marcadores hasta que Max fije los precios). */
  precios: z.object({
    tarifas: z.record(
      z.string().regex(/^[a-z][a-z0-9_]{2,59}$/),
      z.object({ usdHoraDia: positivo, usdHoraNoche: positivo, horasMinimas: z.number().min(0).max(24) }),
    ),
    nocheDesde: z.number().int().min(0).max(23),
    nocheHasta: z.number().int().min(0).max(23),
    recargoUrgente: fraccion,
    recargoFestivo: fraccion,
    festivos: z.array(z.iso.date()),
    descuentoPlan: z.object({ plan_7: fraccion, plan_15: fraccion, plan_30: fraccion }),
    descuentoMembresia: fraccion,
    fraccionCompensacionPrestador: fraccion,
    /** Con menos de estas horas de antelación el servicio es urgente (lleva recargo). */
    horasParaUrgente: z.number().min(0).max(72),
  }),
  /** Reembolsos manuales: por encima de este importe hace falta una segunda persona (D-42). */
  reembolsos: z.object({ umbralDobleAprobacionUsd: z.number().min(0).max(10_000) }),
  /** Sustituciones (F1-24, D-45): compensación al cliente por causa (fracción del precio del turno) y puntos de penalización. */
  sustitucion: z.object({
    compensacionCliente: z.object({
      no_presentado: fraccion,
      sin_confirmacion: fraccion,
      cancelacion_prestador: fraccion,
    }),
    puntosPenalizacion: z.object({
      no_presentado: z.number().int().min(1).max(100),
      sin_confirmacion: z.number().int().min(1).max(100),
      cancelacion_prestador: z.number().int().min(1).max(100),
    }),
    margenConfirmacionMin: z.number().int().min(0).max(720),
  }),
  /** La tasa la fija el administrador; nunca se toma de fuentes informales (D-09). Null = no se muestra el CUP. */
  'moneda.tasa_cup': z.object({ cupPorUsd: positivo.nullable() }),
  'flag.efectivo': z.boolean(),
  'flag.idioma_en': z.boolean(),
  'flag.registro_prestadores': z.boolean(),
} as const;

export type ClaveConfiguracion = keyof typeof ESQUEMAS;
export type ValorConfiguracion<K extends ClaveConfiguracion> = z.infer<(typeof ESQUEMAS)[K]>;

export const VALORES_INICIALES: { [K in ClaveConfiguracion]: ValorConfiguracion<K> } = {
  comision: { ...reglasPorDefecto.comision },
  efectivo: {
    ...reglasPorDefecto.efectivo,
    exigeTarjeta: [...reglasPorDefecto.efectivo.exigeTarjeta],
    monedas: [...reglasPorDefecto.efectivo.monedas],
  },
  asignacion: { ...reglasPorDefecto.asignacion, maxHorasSemana: 60, cicloHoras: 24 },
  operacion: { ...reglasPorDefecto.operacion, recordatoriosHoras: [...reglasPorDefecto.operacion.recordatoriosHoras] },
  cancelacion: reglasPorDefecto.cancelacion.map((t) => ({ ...t })),
  precios: { ...reglasPrecioIniciales(), fraccionCompensacionPrestador: 0.5, horasParaUrgente: 6 },
  reembolsos: { umbralDobleAprobacionUsd: 30 },
  // MARCADOR (D-45): compensación y puntos pendientes de decisión del cliente; se cambian desde el panel.
  sustitucion: {
    compensacionCliente: { no_presentado: 0.2, sin_confirmacion: 0.1, cancelacion_prestador: 0.1 },
    puntosPenalizacion: { no_presentado: 3, sin_confirmacion: 1, cancelacion_prestador: 2 },
    margenConfirmacionMin: 30,
  },
  'moneda.tasa_cup': { cupPorUsd: null },
  'flag.efectivo': true,
  'flag.idioma_en': true,
  'flag.registro_prestadores': true,
};

/** Lo que cualquiera puede leer (la web lo necesita antes de que el cliente entre). */
export const CLAVES_PUBLICAS: ClaveConfiguracion[] = [
  'moneda.tasa_cup',
  'flag.efectivo',
  'flag.idioma_en',
  'flag.registro_prestadores',
];

export const esClave = (c: string): c is ClaveConfiguracion => c in ESQUEMAS;
