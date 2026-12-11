/**
 * Lógica pura de la solicitud guiada (F1-30): qué falta en cada pantalla y qué se manda a la
 * API. Sin React ni red, para probarla sola. La API vuelve a validar todo: esto solo evita
 * mandar algo que seguro se rechaza y arma los cuerpos con la forma que ella espera.
 */

import { ZONA_HABANA, instanteHabana as instanteDeCuba, localHabana as localDeCuba } from '@e24/config';

export const PASOS = ['servicio', 'paciente', 'cuando', 'lugar', 'resumen'] as const;
export type Paso = (typeof PASOS)[number];

export const MODALIDADES = ['visita', 'turno_8', 'turno_12', 'turno_24', 'plan_7', 'plan_15', 'plan_30'] as const;
export type Modalidad = (typeof MODALIDADES)[number];

export const DURACIONES_VISITA = [1, 1.5, 2, 3] as const;
export const HORAS_TURNO_PLAN = [8, 12, 24] as const;

/** Piloto en La Habana (D-11): la API rechaza con `zona_sin_servicio` lo que no esté activo. */
export const PROVINCIA_PILOTO = 'La Habana';
/** Copia de `MUNICIPIOS_LA_HABANA` de @e24/esquemas: importarlo traería zod al fragmento de la app. */
export const MUNICIPIOS = [
  'Playa',
  'Plaza de la Revolución',
  'Centro Habana',
  'La Habana Vieja',
  'Regla',
  'La Habana del Este',
  'Guanabacoa',
  'San Miguel del Padrón',
  'Diez de Octubre',
  'Cerro',
  'Marianao',
  'La Lisa',
  'Boyeros',
  'Arroyo Naranjo',
  'Cotorro',
] as const;

export interface Lugar {
  tipo: 'domicilio' | 'hospital';
  calle: string;
  numero: string;
  entre1: string;
  entre2: string;
  reparto: string;
  municipio: string;
  hospital: string;
  sala: string;
  cama: string;
}

export interface Pedido {
  servicio: string;
  pacienteId: string;
  modalidad: Modalidad | '';
  /** «AAAA-MM-DDTHH:mm» en hora de La Habana, tal como lo da `<input type="datetime-local">`. */
  inicioLocal: string;
  duracionHoras: number;
  turnoHoras: 8 | 12 | 24;
  lugar: Lugar;
  preferenciaSexo: 'indiferente' | 'mujer' | 'hombre';
  formaPago: 'tarjeta' | 'efectivo';
}

/** Fecha y hora de La Habana para un instante, en el formato de `datetime-local` (D-23). */
export function localHabana(instante: number): string {
  const l = localDeCuba(instante);
  return `${l.fecha}T${String(l.hora).padStart(2, '0')}:${String(l.minuto).padStart(2, '0')}`;
}

/**
 * «2026-12-12T08:00» (hora de Cuba) → instante ISO en UTC, con la base de husos horarios del
 * sistema (Cuba cambia su horario por decreto: D-23). Null si no es una fecha válida.
 */
export function instanteHabana(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const [a, mes, d, h, min] = m.slice(1).map(Number) as [number, number, number, number, number];
  const comoUtc = new Date(Date.UTC(a, mes - 1, d, h, min));
  if (comoUtc.getUTCDate() !== d || comoUtc.getUTCMonth() !== mes - 1 || h > 23 || min > 59) return null;
  try {
    return new Date(instanteDeCuba(local.slice(0, 10), h, min)).toISOString();
  } catch {
    return null;
  }
}

/** Propuesta inicial: mañana a las 8:00 de La Habana (lo más pedido en el prototipo). */
export function inicioPropuesto(ahora = Date.now()): string {
  return `${localHabana(ahora + 24 * 3_600_000).slice(0, 10)}T08:00`;
}

export function pedidoNuevo(pacienteId = '', ahora = Date.now()): Pedido {
  return {
    servicio: '',
    pacienteId,
    modalidad: '',
    inicioLocal: inicioPropuesto(ahora),
    duracionHoras: 2,
    turnoHoras: 12,
    lugar: {
      tipo: 'domicilio',
      calle: '',
      numero: '',
      entre1: '',
      entre2: '',
      reparto: '',
      municipio: '',
      hospital: '',
      sala: '',
      cama: '',
    },
    preferenciaSexo: 'indiferente',
    formaPago: 'tarjeta',
  };
}

const lleno = (s: string) => s.trim().length > 0;

/** ¿Se puede pasar de esta pantalla? */
export function pasoListo(p: Pedido, paso: Paso): boolean {
  switch (paso) {
    case 'servicio':
      return lleno(p.servicio);
    case 'paciente':
      return lleno(p.pacienteId);
    case 'cuando':
      return p.modalidad !== '' && instanteHabana(p.inicioLocal) !== null;
    case 'lugar': {
      const l = p.lugar;
      const direccion = lleno(l.calle) && (MUNICIPIOS as readonly string[]).includes(l.municipio);
      const entre = lleno(l.entre1) === lleno(l.entre2);
      if (l.tipo === 'hospital') return direccion && entre && lleno(l.hospital) && lleno(l.sala) && lleno(l.cama);
      return direccion && entre;
    }
    case 'resumen':
      return PASOS.slice(0, 4).every((x) => pasoListo(p, x));
  }
}

/** Cuerpo para `POST /solicitudes/cotizar` y `/solicitudes/formas-pago` (null si aún falta algo). */
export function cuerpoCotizacion(p: Pedido) {
  const inicio = instanteHabana(p.inicioLocal);
  if (!lleno(p.servicio) || p.modalidad === '' || !inicio) return null;
  return {
    servicio: p.servicio,
    modalidad: p.modalidad,
    inicio,
    ...(p.modalidad === 'visita' ? { duracionHoras: p.duracionHoras } : {}),
    ...(p.modalidad.startsWith('plan_') ? { turnoHoras: p.turnoHoras } : {}),
  };
}

const opcional = (s: string) => (lleno(s) ? s.trim() : undefined);

/** Cuerpo para `POST /solicitudes`. */
export function cuerpoSolicitud(p: Pedido) {
  const cotizacion = cuerpoCotizacion(p);
  if (!cotizacion || !pasoListo(p, 'resumen')) return null;
  const l = p.lugar;
  const direccion = {
    calle: l.calle.trim(),
    ...(opcional(l.numero) ? { numero: opcional(l.numero) } : {}),
    ...(lleno(l.entre1) && lleno(l.entre2) ? { entreCalles: [l.entre1.trim(), l.entre2.trim()] } : {}),
    ...(opcional(l.reparto) ? { reparto: opcional(l.reparto) } : {}),
    municipio: l.municipio,
    provincia: PROVINCIA_PILOTO,
  };
  return {
    ...cotizacion,
    pacienteId: p.pacienteId,
    lugar:
      l.tipo === 'hospital'
        ? {
            tipo: 'hospital' as const,
            hospital: l.hospital.trim(),
            sala: l.sala.trim(),
            cama: l.cama.trim(),
            direccion,
          }
        : { tipo: 'domicilio' as const, direccion },
    preferenciaSexo: p.preferenciaSexo,
    requisitos: [],
    formaPago: p.formaPago,
  };
}

/** Línea de una dirección como la diría un cubano (sin provincia: el piloto es La Habana). */
export function textoLugar(l: Lugar): string {
  let calle = l.calle.trim();
  if (lleno(l.numero)) calle += ` No. ${l.numero.trim()}`;
  if (lleno(l.entre1) && lleno(l.entre2)) calle += ` e/ ${l.entre1.trim()} y ${l.entre2.trim()}`;
  const casa = [calle, opcional(l.reparto), l.municipio].filter(Boolean).join(', ');
  return l.tipo === 'hospital' ? `${l.hospital.trim()}, sala ${l.sala.trim()}, cama ${l.cama.trim()} (${casa})` : casa;
}

export interface TramoCancelacion {
  masDeHoras: number;
  cargo: number;
}

export type LineaPolitica =
  | { clave: 'pedir.politicaSinCargo' | 'pedir.politicaCargo'; vars: { horas: number; porcentaje: number } }
  | { clave: 'pedir.politicaUltimo'; vars: { horas: number; porcentaje: number } }
  | { clave: 'pedir.politicaUnica'; vars: { porcentaje: number } };

/**
 * La política de cancelación en frases cortas, de más a menos antelación. El último tramo
 * cubre lo que queda por debajo del anterior (incluido después del inicio), como calcularCancelacion.
 */
export function lineasPolitica(tramos: readonly TramoCancelacion[]): LineaPolitica[] {
  const orden = [...tramos].sort((a, b) => b.masDeHoras - a.masDeHoras);
  const pct = (c: number) => Math.round(c * 100);
  if (orden.length === 1) return [{ clave: 'pedir.politicaUnica', vars: { porcentaje: pct(orden[0]!.cargo) } }];
  return orden.map((t, i) =>
    i === orden.length - 1
      ? { clave: 'pedir.politicaUltimo', vars: { horas: orden[i - 1]!.masDeHoras, porcentaje: pct(t.cargo) } }
      : {
          clave: t.cargo === 0 ? 'pedir.politicaSinCargo' : 'pedir.politicaCargo',
          vars: { horas: t.masDeHoras, porcentaje: pct(t.cargo) },
        },
  );
}

/** 5400 → «54,00» (es) o «54.00» (en). */
export function importe(centavos: number, idioma: string): string {
  return new Intl.NumberFormat(idioma === 'en' ? 'en-US' : 'es-ES', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: true,
  }).format(centavos / 100);
}

/** «sábado, 12 de diciembre, 8:00» en hora de La Habana. */
export function fechaHabana(iso: string, idioma: string): string {
  return new Intl.DateTimeFormat(idioma === 'en' ? 'en-US' : 'es-ES', {
    timeZone: ZONA_HABANA,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

/** Del retorno de la pasarela: «/app/pago/<id>» → id del pago. */
export function pagoDeRuta(ruta: string): string | null {
  const m = /^\/app\/pago\/([0-9a-f-]{36})\/?$/i.exec(ruta);
  return m ? m[1]!.toLowerCase() : null;
}
