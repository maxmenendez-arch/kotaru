/**
 * Comisión de la plataforma y reglas del pago en efectivo: funciones puras que usan la API
 * (que decide) y la web (que explica). Los valores vienen de la configuración editable
 * (`comision` y `efectivo`), nunca escritos aquí.
 */

export interface ReglasComision {
  general: number;
  desdeCuartoServicioMismoCliente: number;
  planes: number;
}

export type MotivoComision = 'general' | 'fidelidad' | 'plan';

/** Servicios completados con el mismo cliente a partir de los cuales baja la comisión (el cuarto). */
export const SERVICIOS_PARA_FIDELIDAD = 3;

/**
 * Comisión decreciente por fidelidad (D-34): plan → `planes`; si el prestador ya completó 3 o
 * más servicios (turnos) con ese cliente dentro de la plataforma → `desdeCuartoServicioMismoCliente`;
 * si no → `general`. Siempre la menor que corresponda.
 */
export function tasaComision(
  r: ReglasComision,
  o: { esPlan: boolean; serviciosPreviosMismoCliente: number },
): { tasa: number; motivo: MotivoComision } {
  const opciones: { tasa: number; motivo: MotivoComision }[] = [{ tasa: r.general, motivo: 'general' }];
  if (o.serviciosPreviosMismoCliente >= SERVICIOS_PARA_FIDELIDAD)
    opciones.push({ tasa: r.desdeCuartoServicioMismoCliente, motivo: 'fidelidad' });
  if (o.esPlan) opciones.push({ tasa: r.planes, motivo: 'plan' });
  return opciones.reduce((a, b) => (b.tasa < a.tasa ? b : a));
}

/** Comisión en centavos enteros (redondeo al centavo más cercano). */
export function comisionCentavos(brutoCentavos: number, tasa: number): number {
  if (!Number.isSafeInteger(brutoCentavos) || brutoCentavos < 0) throw new RangeError('bruto inválido');
  if (tasa < 0 || tasa > 1) throw new RangeError('tasa inválida');
  return Math.round(brutoCentavos * tasa);
}

/**
 * Parte del precio de una solicitud que corresponde a cada turno: a partes iguales en centavos,
 * y los centavos que sobran a los primeros turnos. La suma siempre es el total.
 */
export function repartirEntreTurnos(totalCentavos: number, turnos: number): number[] {
  if (turnos < 1) return [];
  const base = Math.floor(totalCentavos / turnos);
  const resto = totalCentavos - base * turnos;
  return Array.from({ length: turnos }, (_, i) => base + (i < resto ? 1 : 0));
}

export type MonedaEfectivo = 'USD' | 'CUP';

export interface ReglasEfectivo {
  duracionMaximaHoras: number;
  importeMaximoUsd: number;
  exigeTarjeta: string[];
  clienteNuevoRequiereLlamada: boolean;
  limiteDeudaPrestadorUsd: number;
  monedas: MonedaEfectivo[];
  pierdeTrasIncumplimiento: boolean;
}

export type MotivoSinEfectivo =
  | 'efectivo_desactivado'
  | 'servicio_solo_tarjeta'
  | 'plan_exige_tarjeta'
  | 'duracion_excede_efectivo'
  | 'importe_excede_efectivo'
  | 'efectivo_perdido'
  | 'sin_moneda_efectivo';

export interface PeticionEfectivo {
  flagEfectivo: boolean;
  servicioAdmiteEfectivo: boolean;
  modalidad: string;
  horas: number;
  totalCentavos: number;
  /** CUP por USD fijado por el administrador; sin tasa no se ofrece efectivo en CUP. */
  tasaCup: number | null;
  /** null = no se sabe (cotización sin sesión): se informa que puede pedir llamada. */
  clienteNuevo: boolean | null;
  /** El cliente tuvo un no presentado o una cancelación tardía sin pagar (pérdida del efectivo). */
  incumplimiento: boolean;
}

export interface ImporteEfectivo {
  moneda: MonedaEfectivo;
  importe: number;
}

export type OpcionEfectivo =
  | { disponible: false; motivo: MotivoSinEfectivo; variables: Record<string, number> }
  | { disponible: true; requiereLlamada: boolean | null; importes: ImporteEfectivo[] };

/** Importe a cobrar en mano en cada moneda permitida (CUP redondeado al peso). */
export function importesEfectivo(totalCentavos: number, monedas: MonedaEfectivo[], tasaCup: number | null) {
  const importes: ImporteEfectivo[] = [];
  for (const m of monedas) {
    if (m === 'USD') importes.push({ moneda: 'USD', importe: totalCentavos / 100 });
    else if (tasaCup && tasaCup > 0)
      importes.push({ moneda: 'CUP', importe: Math.round((totalCentavos * tasaCup) / 100) });
  }
  return importes;
}

/**
 * ¿Se puede ofrecer el efectivo? Si no, el motivo (para explicarlo en una línea) y las cifras
 * que el texto necesita. El orden de las comprobaciones es el de la explicación más útil.
 */
export function evaluarEfectivo(r: ReglasEfectivo, p: PeticionEfectivo): OpcionEfectivo {
  const no = (motivo: MotivoSinEfectivo, variables: Record<string, number> = {}): OpcionEfectivo => ({
    disponible: false,
    motivo,
    variables,
  });
  if (!p.flagEfectivo) return no('efectivo_desactivado');
  if (!p.servicioAdmiteEfectivo) return no('servicio_solo_tarjeta');
  if (r.exigeTarjeta.includes(p.modalidad)) return no('plan_exige_tarjeta');
  if (p.horas > r.duracionMaximaHoras) return no('duracion_excede_efectivo', { horas: r.duracionMaximaHoras });
  if (p.totalCentavos > Math.round(r.importeMaximoUsd * 100))
    return no('importe_excede_efectivo', { importeMaximoUsd: r.importeMaximoUsd });
  if (r.pierdeTrasIncumplimiento && p.incumplimiento) return no('efectivo_perdido');
  const importes = importesEfectivo(p.totalCentavos, r.monedas, p.tasaCup);
  if (importes.length === 0) return no('sin_moneda_efectivo');
  const requiereLlamada = p.clienteNuevo === null ? null : r.clienteNuevoRequiereLlamada && p.clienteNuevo;
  return { disponible: true, requiereLlamada, importes };
}
