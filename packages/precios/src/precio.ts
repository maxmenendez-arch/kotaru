/**
 * Precio cerrado de un servicio, calculado igual en la API (que manda) y en la web (precio
 * al instante). Todo se calcula en centavos enteros para no arrastrar errores de coma flotante.
 * Las horas de día y de noche se cuentan en hora de La Habana (con su horario de verano).
 */

export type Plan = 'plan_7' | 'plan_15' | 'plan_30';

export interface Tarifa {
  usdHoraDia: number;
  usdHoraNoche: number;
  /** Horas mínimas que se cobran por turno (una visita de 1 h puede cobrarse como 2). */
  horasMinimas: number;
}

export interface ReglasPrecio {
  tarifas: Record<string, Tarifa>;
  /** Franja de noche en hora local: desde las 20:00 hasta las 08:00 por defecto. */
  nocheDesde: number;
  nocheHasta: number;
  recargoUrgente: number;
  recargoFestivo: number;
  festivos: string[];
  descuentoPlan: Record<Plan, number>;
  descuentoMembresia: number;
}

export interface Intervalo {
  inicio: number;
  fin: number;
}

export interface PeticionPrecio {
  servicio: string;
  /** Un turno para un servicio suelto; varios para un plan. */
  turnos: Intervalo[];
  urgente: boolean;
  plan?: Plan | null;
  membresia: boolean;
  /** CUP por USD fijado por el administrador; null = no se muestra referencia en CUP. */
  tasaCup: number | null;
}

export interface LineaPrecio {
  concepto:
    | 'horas_dia'
    | 'horas_noche'
    | 'minimo'
    | 'recargo_festivo'
    | 'recargo_urgente'
    | 'descuento_plan'
    | 'descuento_membresia';
  horas?: number;
  centavos: number;
}

export interface Precio {
  moneda: 'USD';
  totalCentavos: number;
  totalUsd: number;
  referenciaCup: number | null;
  horas: number;
  horasNoche: number;
  horasFestivo: number;
  lineas: LineaPrecio[];
}

export class ErrorPrecio extends Error {}

const PASO_MS = 15 * 60_000;
const formato = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Havana',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
});

/** Fecha local (AAAA-MM-DD) y hora local (0-23) en La Habana. */
export function localHabana(ms: number): { fecha: string; hora: number } {
  const p = Object.fromEntries(formato.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { fecha: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour) };
}

/**
 * Instante (ms UTC) de una fecha y hora LOCALES de La Habana. No supone el desfase: Cuba
 * cambia de horario por decisión del Gobierno (por ejemplo, mantuvo UTC-4 desde noviembre de
 * 2026 hasta noviembre de 2027), así que se usa la base de husos horarios del sistema.
 */
export function instanteHabana(fecha: string, hora: number, minuto = 0): number {
  const [y, m, d] = fecha.split('-').map(Number) as [number, number, number];
  for (const desfase of [4, 5, 3, 6]) {
    const ms = Date.UTC(y, m - 1, d, hora + desfase, minuto);
    const local = localHabana(ms);
    if (local.fecha === fecha && local.hora === hora) return ms;
  }
  throw new ErrorPrecio(`Hora inexistente en La Habana: ${fecha} ${hora}:${minuto}`);
}

const esNoche = (hora: number, r: ReglasPrecio) =>
  r.nocheDesde > r.nocheHasta
    ? hora >= r.nocheDesde || hora < r.nocheHasta
    : hora >= r.nocheDesde && hora < r.nocheHasta;

const redondear = (x: number) => Math.round(x);

export function calcularPrecio(p: PeticionPrecio, r: ReglasPrecio): Precio {
  const tarifa = r.tarifas[p.servicio];
  if (!tarifa) throw new ErrorPrecio(`Sin tarifa para el servicio ${p.servicio}`);
  if (!p.turnos.length) throw new ErrorPrecio('Sin turnos');
  if (p.plan && p.turnos.length < 2) throw new ErrorPrecio('Un plan tiene varios turnos');
  const festivos = new Set(r.festivos);
  const centDia = Math.round(tarifa.usdHoraDia * 100);
  const centNoche = Math.round(tarifa.usdHoraNoche * 100);

  let cuartosDia = 0;
  let cuartosNoche = 0;
  let cuartosFestivo = 0;
  let centavosFestivo = 0;
  let centavosMinimo = 0;
  const cache = new Map<number, { fecha: string; hora: number }>();
  for (const t of p.turnos) {
    if (!(t.fin > t.inicio) || (t.fin - t.inicio) % PASO_MS !== 0) {
      throw new ErrorPrecio('Cada turno debe durar un múltiplo de 15 minutos');
    }
    let cuartosTurno = 0;
    for (let ms = t.inicio; ms < t.fin; ms += PASO_MS) {
      const claveHora = Math.floor(ms / 3_600_000);
      let local = cache.get(claveHora);
      if (!local) cache.set(claveHora, (local = localHabana(ms)));
      const noche = esNoche(local.hora, r);
      if (noche) cuartosNoche++;
      else cuartosDia++;
      if (festivos.has(local.fecha)) {
        cuartosFestivo++;
        centavosFestivo += ((noche ? centNoche : centDia) / 4) * r.recargoFestivo;
      }
      cuartosTurno++;
    }
    // Mínimo por turno: se cobra la diferencia a tarifa de día.
    const faltan = tarifa.horasMinimas * 4 - cuartosTurno;
    if (faltan > 0) centavosMinimo += (faltan * centDia) / 4;
  }

  const lineas: LineaPrecio[] = [];
  const base = (cuartosDia * centDia) / 4 + (cuartosNoche * centNoche) / 4;
  if (cuartosDia)
    lineas.push({ concepto: 'horas_dia', horas: cuartosDia / 4, centavos: redondear((cuartosDia * centDia) / 4) });
  if (cuartosNoche)
    lineas.push({
      concepto: 'horas_noche',
      horas: cuartosNoche / 4,
      centavos: redondear((cuartosNoche * centNoche) / 4),
    });
  if (centavosMinimo) lineas.push({ concepto: 'minimo', centavos: redondear(centavosMinimo) });
  if (centavosFestivo)
    lineas.push({ concepto: 'recargo_festivo', horas: cuartosFestivo / 4, centavos: redondear(centavosFestivo) });
  let subtotal = base + centavosMinimo + centavosFestivo;
  if (p.urgente) {
    const recargo = subtotal * r.recargoUrgente;
    lineas.push({ concepto: 'recargo_urgente', centavos: redondear(recargo) });
    subtotal += recargo;
  }
  if (p.plan) {
    const descuento = subtotal * r.descuentoPlan[p.plan];
    lineas.push({ concepto: 'descuento_plan', centavos: -redondear(descuento) });
    subtotal -= descuento;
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
    horas: (cuartosDia + cuartosNoche) / 4,
    horasNoche: cuartosNoche / 4,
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
