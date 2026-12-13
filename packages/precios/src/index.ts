import { reglasPorDefecto } from '@e24/config';
import { festivosCuba } from './festivos';
import type { ReglasPrecio, Tarifa } from './precio';

export * from './precio';
export * from './efectivo';
export { festivosCuba } from './festivos';

/**
 * Precios en USD de cada modalidad (D-112, fijados por Max el 13/12/2026). Acompañamiento y
 * cuidado: los de su lista. Enfermería: un 20 % más (el día completo, redondeado a 22). Los
 * planes son con 24 h al día; con 12 h, en proporción. Viven en la configuración («precios») y
 * se cambian desde el panel.
 */
export const TARIFAS_INICIALES: Record<string, Tarifa> = {
  acompanamiento_cuidado: { turno_12: 10, turno_24: 18, plan_3: 50, plan_7: 110, plan_30: 400 },
  cuidados_basicos_enfermeria: { turno_12: 12, turno_24: 22, plan_3: 60, plan_7: 132, plan_30: 480 },
};

export function reglasPrecioIniciales(anios: number[] = [2026, 2027, 2028]): ReglasPrecio {
  return {
    tarifas: structuredClone(TARIFAS_INICIALES),
    recargoUrgente: 0.25,
    recargoFestivo: 0.5,
    festivos: anios.flatMap(festivosCuba),
    // D-112: sin descuento por membresía.
    descuentoMembresia: 0,
  };
}

/** Parte de lo retenido por una cancelación tardía que se lleva el prestador (D-22). */
export const FRACCION_COMPENSACION_PRESTADOR = 0.5;

export const politicaCancelacion = reglasPorDefecto.cancelacion;
