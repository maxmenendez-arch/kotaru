import { mediana } from './utiles';

export interface EntradaEquidad {
  prestadorId: string;
  horas: number;
  /** Horas que declaró disponibles en el periodo (para comparar en modo proporcional). */
  horasDisponibles?: number;
}

export interface AlertaEquidad {
  prestadorId: string;
  horas: number;
  /** Cuánto queda por debajo de la media, en tanto por uno (0,35 = 35 %). */
  porDebajoDeLaMedia: number;
}

export interface InformeEquidad {
  prestadores: number;
  media: number;
  mediana: number;
  minimo: number;
  maximo: number;
  /** (máximo − mínimo) / máximo: el indicador «Equidad» de la especificación (meta ≤ 0,15). D-16. */
  diferencia: number;
  /** (máximo − mínimo) / media, más exigente; se informa como referencia. */
  diferenciaSobreMedia: number;
  alertas: AlertaEquidad[];
}

/**
 * Informe mensual de equidad entre prestadores elegibles: reparto de horas y alerta cuando
 * alguien queda más de `umbralAlerta` por debajo de la media (por defecto 30 %).
 * En modo proporcional se compara la tasa horas / horas disponibles.
 */
export function informeEquidad(
  entradas: EntradaEquidad[],
  opciones: { umbralAlerta?: number; proporcional?: boolean } = {},
): InformeEquidad {
  const umbral = opciones.umbralAlerta ?? 0.3;
  const valor = (e: EntradaEquidad) =>
    opciones.proporcional ? (e.horasDisponibles && e.horasDisponibles > 0 ? e.horas / e.horasDisponibles : 0) : e.horas;
  const valores = entradas.map(valor);
  if (!valores.length) {
    return {
      prestadores: 0,
      media: 0,
      mediana: 0,
      minimo: 0,
      maximo: 0,
      diferencia: 0,
      diferenciaSobreMedia: 0,
      alertas: [],
    };
  }
  const media = valores.reduce((a, b) => a + b, 0) / valores.length;
  const minimo = Math.min(...valores);
  const maximo = Math.max(...valores);
  const alertas = entradas
    .map((e) => ({
      prestadorId: e.prestadorId,
      horas: e.horas,
      porDebajoDeLaMedia: media > 0 ? (media - valor(e)) / media : 0,
    }))
    .filter((a) => a.porDebajoDeLaMedia > umbral)
    .sort((a, b) => b.porDebajoDeLaMedia - a.porDebajoDeLaMedia);
  return {
    prestadores: entradas.length,
    media,
    mediana: mediana(valores),
    minimo,
    maximo,
    diferencia: maximo > 0 ? (maximo - minimo) / maximo : 0,
    diferenciaSobreMedia: media > 0 ? (maximo - minimo) / media : 0,
    alertas,
  };
}
