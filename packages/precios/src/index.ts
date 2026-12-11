import { reglasPorDefecto } from '@e24/config';
import { festivosCuba } from './festivos';
import type { ReglasPrecio } from './precio';

export * from './precio';
export * from './efectivo';
export { festivosCuba } from './festivos';

/**
 * Tarifas y recargos INICIALES. Son marcadores razonables (D-21), PENDIENTES DE QUE MAX
 * FIJE LOS PRECIOS: viven en la configuración y se cambian desde el panel.
 */
export function reglasPrecioIniciales(anios: number[] = [2026, 2027, 2028]): ReglasPrecio {
  return {
    tarifas: {
      cuidados_basicos_enfermeria: { usdHoraDia: 3.5, usdHoraNoche: 4.5, horasMinimas: 2 },
      acompanamiento_cuidado: { usdHoraDia: 2.5, usdHoraNoche: 3.5, horasMinimas: 2 },
    },
    nocheDesde: 20,
    nocheHasta: 8,
    recargoUrgente: 0.25,
    recargoFestivo: 0.5,
    festivos: anios.flatMap(festivosCuba),
    descuentoPlan: { plan_7: 0.05, plan_15: 0.08, plan_30: 0.12 },
    descuentoMembresia: 0.05,
  };
}

/** Parte de lo retenido por una cancelación tardía que se lleva el prestador (D-22). */
export const FRACCION_COMPENSACION_PRESTADOR = 0.5;

export const politicaCancelacion = reglasPorDefecto.cancelacion;
