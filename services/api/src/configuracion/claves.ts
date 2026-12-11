import { reglasPorDefecto } from '@e24/config';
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
  efectivo: { ...reglasPorDefecto.efectivo, exigeTarjeta: [...reglasPorDefecto.efectivo.exigeTarjeta] },
  asignacion: { ...reglasPorDefecto.asignacion, maxHorasSemana: 60, cicloHoras: 24 },
  operacion: { ...reglasPorDefecto.operacion, recordatoriosHoras: [...reglasPorDefecto.operacion.recordatoriosHoras] },
  cancelacion: reglasPorDefecto.cancelacion.map((t) => ({ ...t })),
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
