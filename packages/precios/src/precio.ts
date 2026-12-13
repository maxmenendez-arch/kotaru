import { localHabana as localHabanaCompleta } from '@e24/config';

/**
 * Precio cerrado de un servicio, calculado igual en la API (que manda) y en la web (precio
 * al instante). Precios por modalidad (D-112, fijados por Max el 13/12/2026): medio día (12 h,
 * de día o de noche), día completo (24 h) y planes de 3, 7 y 30 días con 24 h de cuidado al día.
 * Un plan con 12 h al día cuesta en proporción, como el medio día frente al día completo.
 * Todo se calcula en centavos enteros. Los festivos se cuentan en hora de La Habana.
 */

export const PLANES = ['plan_3', 'plan_7', 'plan_30'] as const;
export type Plan = (typeof PLANES)[number];
/** Lo que se puede contratar. Lo mínimo es medio día (D-112). */
export const MODALIDADES = ['turno_12', 'turno_24', ...PLANES] as const;
export type Modalidad = (typeof MODALIDADES)[number];
export const DIAS_PLAN: Record<Plan, number> = { plan_3: 3, plan_7: 7, plan_30: 30 };
export const HORAS_TURNO: Record<'turno_12' | 'turno_24', number> = { turno_12: 12, turno_24: 24 };
/** Horas de cuidado cada día en un plan. */
export const HORAS_DIA_PLAN = [12, 24] as const;
export type HorasDiaPlan = (typeof HORAS_DIA_PLAN)[number];

export const esPlan = (m: string): m is Plan => (PLANES as readonly string[]).includes(m);
export const esModalidad = (m: string): m is Modalidad => (MODALIDADES as readonly string[]).includes(m);

/** Precio en USD de cada modalidad de un servicio; los planes, con 24 h al día. */
export type Tarifa = Record<Modalidad, number>;

export interface ReglasPrecio {
  tarifas: Record<string, Tarifa>;
  recargoUrgente: number;
  recargoFestivo: number;
  festivos: string[];
  descuentoMembresia: number;
}

export interface Intervalo {
  inicio: number;
  fin: number;
}

export interface PeticionPrecio {
  servicio: string;
  modalidad: Modalidad;
  /** Un turno para medio día o día completo; varios para un plan. */
  turnos: Intervalo[];
  /** Solo planes: horas de cuidado cada día (24 si no se dice). */
  horasDia?: HorasDiaPlan;
  urgente: boolean;
  membresia: boolean;
  /** CUP por USD fijado por el administrador; null = no se muestra referencia en CUP. */
  tasaCup: number | null;
}

export interface LineaPrecio {
  concepto: 'tarifa' | 'recargo_festivo' | 'recargo_urgente' | 'descuento_membresia';
  /** Solo en la línea «tarifa»: qué se contrató. */
  modalidad?: Modalidad;
  horasDia?: HorasDiaPlan;
  horas?: number;
  centavos: number;
}

export interface Precio {
  moneda: 'USD';
  totalCentavos: number;
  totalUsd: number;
  referenciaCup: number | null;
  horas: number;
  horasFestivo: number;
  lineas: LineaPrecio[];
}

export class ErrorPrecio extends Error {}

const PASO_MS = 15 * 60_000;
const HORA_MS = 3_600_000;

export { instanteHabana } from '@e24/config';

/** Fecha local (AAAA-MM-DD) y hora local (0-23) en La Habana. */
export function localHabana(ms: number): { fecha: string; hora: number } {
  const l = localHabanaCompleta(ms);
  return { fecha: l.fecha, hora: l.hora };
}

const redondear = (x: number) => Math.round(x);

/** Horas que suman los turnos de cada modalidad. */
export function horasDeModalidad(modalidad: Modalidad, horasDia: HorasDiaPlan = 24): number {
  return esPlan(modalidad) ? DIAS_PLAN[modalidad] * horasDia : HORAS_TURNO[modalidad];
}

/** Precio sin recargos, en centavos: el de la lista o, en un plan de 12 h al día, su proporción. */
export function precioBaseCentavos(tarifa: Tarifa, modalidad: Modalidad, horasDia: HorasDiaPlan = 24): number {
  const base = Math.round(tarifa[modalidad] * 100);
  if (!esPlan(modalidad) || horasDia === 24) return base;
  return redondear((base * tarifa.turno_12) / tarifa.turno_24);
}

export function calcularPrecio(p: PeticionPrecio, r: ReglasPrecio): Precio {
  const tarifa = r.tarifas[p.servicio];
  if (!tarifa) throw new ErrorPrecio(`Sin tarifa para el servicio ${p.servicio}`);
  if (!esModalidad(p.modalidad)) throw new ErrorPrecio(`Modalidad no disponible: ${p.modalidad}`);
  if (!p.turnos.length) throw new ErrorPrecio('Sin turnos');
  const horasDia = esPlan(p.modalidad) ? (p.horasDia ?? 24) : undefined;
  const festivos = new Set(r.festivos);

  let cuartos = 0;
  let cuartosFestivo = 0;
  const cache = new Map<number, { fecha: string; hora: number }>();
  for (const t of p.turnos) {
    if (!(t.fin > t.inicio) || (t.fin - t.inicio) % PASO_MS !== 0) {
      throw new ErrorPrecio('Cada turno debe durar un múltiplo de 15 minutos');
    }
    for (let ms = t.inicio; ms < t.fin; ms += PASO_MS) {
      const claveHora = Math.floor(ms / HORA_MS);
      let local = cache.get(claveHora);
      if (!local) cache.set(claveHora, (local = localHabana(ms)));
      if (festivos.has(local.fecha)) cuartosFestivo++;
      cuartos++;
    }
  }
  if (cuartos !== horasDeModalidad(p.modalidad, horasDia) * 4) {
    throw new ErrorPrecio('Los turnos no suman las horas de la modalidad');
  }

  const base = precioBaseCentavos(tarifa, p.modalidad, horasDia);
  const lineas: LineaPrecio[] = [
    {
      concepto: 'tarifa',
      modalidad: p.modalidad,
      ...(horasDia ? { horasDia } : {}),
      horas: cuartos / 4,
      centavos: base,
    },
  ];
  let subtotal = base;
  if (cuartosFestivo) {
    // Recargo solo sobre la parte del servicio que cae en festivo.
    const recargo = (base * r.recargoFestivo * cuartosFestivo) / cuartos;
    if (redondear(recargo)) {
      lineas.push({ concepto: 'recargo_festivo', horas: cuartosFestivo / 4, centavos: redondear(recargo) });
      subtotal += recargo;
    }
  }
  if (p.urgente && r.recargoUrgente > 0) {
    const recargo = subtotal * r.recargoUrgente;
    lineas.push({ concepto: 'recargo_urgente', centavos: redondear(recargo) });
    subtotal += recargo;
  }
  if (p.membresia && r.descuentoMembresia > 0) {
    const descuento = subtotal * r.descuentoMembresia;
    lineas.push({ concepto: 'descuento_membresia', centavos: -redondear(descuento) });
  }
  // El total es la suma de las líneas ya redondeadas: lo que se ve en el resumen cuadra siempre.
  const totalCentavos = lineas.reduce((s, l) => s + l.centavos, 0);
  return {
    moneda: 'USD',
    totalCentavos,
    totalUsd: totalCentavos / 100,
    referenciaCup: p.tasaCup ? Math.round((totalCentavos / 100) * p.tasaCup) : null,
    horas: cuartos / 4,
    horasFestivo: cuartosFestivo / 4,
    lineas,
  };
}

export interface TramoCancelacion {
  masDeHoras: number;
  cargo: number;
}

export interface Cancelacion {
  cargoCentavos: number;
  reembolsoCentavos: number;
  /** Parte de lo retenido que compensa al prestador por la cancelación tardía. */
  compensacionPrestadorCentavos: number;
  tramo: TramoCancelacion;
}

/**
 * Política de cancelación: por defecto gratis con más de 24 h, 50 % entre 24 y 3 h, 100 %
 * con menos de 3 h (incluido después del inicio). `fraccionPrestador` de lo retenido es
 * para el prestador; el resto, para la plataforma.
 */
export function calcularCancelacion(
  pagadoCentavos: number,
  horasAntesDelInicio: number,
  politica: TramoCancelacion[],
  fraccionPrestador: number,
): Cancelacion {
  const tramos = [...politica].sort((a, b) => b.masDeHoras - a.masDeHoras);
  const tramo = tramos.find((t) => horasAntesDelInicio > t.masDeHoras) ?? tramos[tramos.length - 1]!;
  const cargoCentavos = Math.round(pagadoCentavos * tramo.cargo);
  return {
    cargoCentavos,
    reembolsoCentavos: pagadoCentavos - cargoCentavos,
    compensacionPrestadorCentavos: Math.round(cargoCentavos * fraccionPrestador),
    tramo,
  };
}
