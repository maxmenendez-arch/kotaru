import { z } from 'zod';

/**
 * Indicadores clave de la especificación (sección «Indicadores clave»), con su meta inicial
 * propuesta. Las definiciones exactas que usa el cálculo están en D-58.
 */
export const CLAVES_INDICADOR = [
  'recompra60',
  'cobertura',
  'equidad',
  'tiempoAsignacion',
  'puntualidad',
  'noPresentados',
  'sustitucionATiempo',
  'calificacionMedia',
  'pagoTarjeta',
  'fugaEstimada',
] as const;
export type ClaveIndicador = (typeof CLAVES_INDICADOR)[number];

export type Unidad = 'fraccion' | 'minutos' | 'nota' | 'pares';

/** «minimo»: cumple si valor ≥ meta; «maximo»: cumple si valor ≤ meta (o < meta si `estricta`); «sube» y «baja»: frente al periodo anterior. */
export type Meta =
  | { tipo: 'minimo'; valor: number }
  | { tipo: 'maximo'; valor: number; estricta?: boolean }
  | { tipo: 'sube' }
  | { tipo: 'baja' };

export const METAS: Record<ClaveIndicador, { unidad: Unidad; meta: Meta }> = {
  recompra60: { unidad: 'fraccion', meta: { tipo: 'minimo', valor: 0.4 } },
  cobertura: { unidad: 'fraccion', meta: { tipo: 'minimo', valor: 0.95 } },
  equidad: { unidad: 'fraccion', meta: { tipo: 'maximo', valor: 0.15 } },
  tiempoAsignacion: { unidad: 'minutos', meta: { tipo: 'maximo', valor: 30, estricta: true } },
  puntualidad: { unidad: 'fraccion', meta: { tipo: 'minimo', valor: 0.95 } },
  noPresentados: { unidad: 'fraccion', meta: { tipo: 'maximo', valor: 0.02, estricta: true } },
  sustitucionATiempo: { unidad: 'fraccion', meta: { tipo: 'minimo', valor: 0.9 } },
  calificacionMedia: { unidad: 'nota', meta: { tipo: 'minimo', valor: 4.6 } },
  pagoTarjeta: { unidad: 'fraccion', meta: { tipo: 'sube' } },
  fugaEstimada: { unidad: 'pares', meta: { tipo: 'baja' } },
};

export type EstadoIndicador = 'cumple' | 'no_cumple' | 'sin_datos';

export interface Indicador {
  clave: ClaveIndicador;
  unidad: Unidad;
  meta: Meta;
  /** null cuando no hay datos suficientes en el periodo. */
  valor: number | null;
  /** Solo en las metas de tendencia: el valor del periodo anterior de la misma duración. */
  anterior?: number | null;
  /** Lo que se contó, para que la cifra se pueda revisar (por ejemplo 19 de 20 solicitudes). */
  numerador?: number;
  denominador?: number;
  estado: EstadoIndicador;
}

/** Compara un valor con su meta. En las tendencias, sin periodo anterior no se puede decir. */
export function evaluar(meta: Meta, valor: number | null, anterior?: number | null): EstadoIndicador {
  if (valor === null) return 'sin_datos';
  switch (meta.tipo) {
    case 'minimo':
      return valor >= meta.valor - 1e-9 ? 'cumple' : 'no_cumple';
    case 'maximo':
      if (meta.estricta) return valor < meta.valor ? 'cumple' : 'no_cumple';
      return valor <= meta.valor + 1e-9 ? 'cumple' : 'no_cumple';
    case 'sube':
      if (anterior === null || anterior === undefined) return 'sin_datos';
      return valor > anterior ? 'cumple' : 'no_cumple';
    case 'baja':
      if (anterior === null || anterior === undefined) return 'sin_datos';
      // Sin fugas en los dos periodos también cumple: no puede bajar de cero.
      return valor < anterior || (valor === 0 && anterior === 0) ? 'cumple' : 'no_cumple';
  }
}

/** Un indicador ya calculado, con su meta y su estado. */
export function indicador(
  clave: ClaveIndicador,
  valor: number | null,
  extra: { numerador?: number; denominador?: number; anterior?: number | null } = {},
): Indicador {
  const { unidad, meta } = METAS[clave];
  const base: Indicador = { clave, unidad, meta, valor, estado: evaluar(meta, valor, extra.anterior) };
  if (extra.numerador !== undefined) base.numerador = extra.numerador;
  if (extra.denominador !== undefined) base.denominador = extra.denominador;
  if (meta.tipo === 'sube' || meta.tipo === 'baja') base.anterior = extra.anterior ?? null;
  return base;
}

/** Fracción o null si no hay nada que contar. */
export function fraccion(numerador: number, denominador: number): number | null {
  return denominador > 0 ? numerador / denominador : null;
}

export function mediana(valores: number[]): number | null {
  if (!valores.length) return null;
  const orden = [...valores].sort((a, b) => a - b);
  const medio = Math.floor(orden.length / 2);
  return orden.length % 2 ? orden[medio]! : (orden[medio - 1]! + orden[medio]!) / 2;
}

const DIA = 86_400_000;
/** La disponibilidad declarada solo se expande hasta 62 días: es el periodo más largo del panel. */
export const DIAS_MAXIMOS = 62;
export const DIAS_POR_DEFECTO = 30;

export const periodoIndicadores = z
  .object({ desde: z.iso.datetime({ offset: true }).optional(), hasta: z.iso.datetime({ offset: true }).optional() })
  .strict();

/** Periodo pedido o, por defecto, los últimos 30 días hasta ahora. Entre 1 hora y 62 días. */
export function resolverPeriodo(
  consulta: z.infer<typeof periodoIndicadores>,
  ahora = Date.now(),
): { desde: number; hasta: number } | null {
  const hasta = consulta.hasta ? Date.parse(consulta.hasta) : ahora;
  const desde = consulta.desde ? Date.parse(consulta.desde) : hasta - DIAS_POR_DEFECTO * DIA;
  if (!(hasta > desde) || hasta - desde < 3_600_000 || hasta - desde > DIAS_MAXIMOS * DIA) return null;
  return { desde, hasta };
}
