/**
 * Lógica pura de la solicitud guiada (F1-30): qué falta en cada pantalla y qué se manda a la
 * API. Sin React ni red, para probarla sola. La API vuelve a validar todo: esto solo evita
 * mandar algo que seguro se rechaza y arma los cuerpos con la forma que ella espera.
 */

import { ZONA_HABANA, instanteHabana as instanteDeCuba, localHabana as localDeCuba } from '@e24/config';

export const PASOS = ['servicio', 'paciente', 'cuando', 'lugar', 'resumen'] as const;
export type Paso = (typeof PASOS)[number];

/** Lo que se puede contratar (D-112): lo mínimo es medio día. Copia de `MODALIDADES` de @e24/precios. */
export const MODALIDADES = ['turno_12', 'turno_24', 'plan_3', 'plan_7', 'plan_30'] as const;
export type Modalidad = (typeof MODALIDADES)[number];

/** Horas de cuidado cada día en un plan: 24 (precio de la lista) o 12 (en proporción). */
export const HORAS_TURNO_PLAN = [24, 12] as const;
/** Días de cada plan: «otra semana a continuación» empieza justo al acabar la anterior. */
export const DIAS_PLAN = { plan_3: 3, plan_7: 7, plan_30: 30 } as const;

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
  turnoHoras: 12 | 24;
  lugar: Lugar;
  preferenciaSexo: 'indiferente' | 'mujer' | 'hombre';
  formaPago: 'tarjeta' | 'efectivo';
  /** «Volver a pedir a [nombre]» (D-55): id del prestador que se ofrece primero; '' si nadie. */
  favoritoId: string;
  /** Su nombre de pila, solo para el resumen. */
  favoritoNombre: string;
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
    turnoHoras: 24,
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
    favoritoId: '',
    favoritoNombre: '',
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
    ...(lleno(p.favoritoId) ? { favoritoId: p.favoritoId } : {}),
  };
}

/** Lo que hace falta de `GET /solicitudes/:id` para repetir una solicitud. */
export interface SolicitudAnterior {
  servicio: string;
  pacienteId?: string;
  modalidad?: string;
  lugar?: {
    tipo: 'domicilio' | 'hospital';
    hospital?: string;
    sala?: string;
    cama?: string;
    direccion: { calle: string; numero?: string; entreCalles?: [string, string]; reparto?: string; municipio: string };
  } | null;
  turnos: readonly { inicio: string }[];
}

/**
 * «Volver a pedir a [nombre]» (D-55): el mismo servicio, modalidad, persona y lugar que la
 * solicitud anterior, con la misma hora de inicio pero mañana, y el prestador como favorito.
 * Si la persona ya no está entre las del cliente, queda sin elegir para que la escoja.
 */
export function pedidoRepetido(
  anterior: SolicitudAnterior,
  favorito: { prestadorId: string; nombre: string } | null,
  pacientesVigentes: readonly string[],
  ahora = Date.now(),
): Pedido {
  const p = pedidoNuevo(
    anterior.pacienteId && pacientesVigentes.includes(anterior.pacienteId) ? anterior.pacienteId : '',
    ahora,
  );
  p.servicio = anterior.servicio;
  if ((MODALIDADES as readonly string[]).includes(anterior.modalidad ?? ''))
    p.modalidad = anterior.modalidad as Modalidad;
  const primero = [...anterior.turnos].sort((a, b) => a.inicio.localeCompare(b.inicio))[0];
  if (primero) p.inicioLocal = `${p.inicioLocal.slice(0, 10)}T${localHabana(Date.parse(primero.inicio)).slice(11)}`;
  const l = anterior.lugar;
  if (l) {
    const d = l.direccion;
    p.lugar = {
      tipo: l.tipo,
      calle: d.calle,
      numero: d.numero ?? '',
      entre1: d.entreCalles?.[0] ?? '',
      entre2: d.entreCalles?.[1] ?? '',
      reparto: d.reparto ?? '',
      municipio: (MUNICIPIOS as readonly string[]).includes(d.municipio) ? d.municipio : '',
      hospital: l.hospital ?? '',
      sala: l.sala ?? '',
      cama: l.cama ?? '',
    };
  }
  if (favorito) {
    p.favoritoId = favorito.prestadorId;
    p.favoritoNombre = favorito.nombre;
  }
  return p;
}

const HORA = 3_600_000;

/** Inicio del plan que seguiría a este sin hueco (null si no es una semana o no tiene turnos). */
export function inicioContinuacion(anterior: Pick<SolicitudAnterior, 'modalidad' | 'turnos'>): number | null {
  if (anterior.modalidad !== 'plan_7') return null;
  const primero = Math.min(...anterior.turnos.map((x) => Date.parse(x.inicio)));
  return Number.isFinite(primero) ? primero + DIAS_PLAN.plan_7 * 24 * HORA : null;
}

/**
 * «Otra semana a continuación» (D-112): la misma semana, persona cuidada y lugar, empezando justo
 * cuando acaba la anterior (dos semanas seguidas = 14 días), con las mismas horas al día. Si
 * alguien ya la atiende, se le ofrece primero (favorito). Null si no es una semana.
 */
export function pedidoContinuacion(
  anterior: SolicitudAnterior,
  favorito: { prestadorId: string; nombre: string } | null,
  pacientesVigentes: readonly string[],
  ahora = Date.now(),
): Pedido | null {
  const inicio = inicioContinuacion(anterior);
  if (inicio === null) return null;
  const p = pedidoRepetido(anterior, favorito, pacientesVigentes, ahora);
  p.inicioLocal = localHabana(inicio);
  p.turnoHoras = anterior.turnos.length > DIAS_PLAN.plan_7 ? 24 : 12;
  return p;
}

/** Pantalla en la que empieza un pedido repetido: la primera que falte, y como mucho «cuándo». */
export function pasoParaRepetir(p: Pedido): number {
  const falta = PASOS.findIndex((x) => !pasoListo(p, x));
  const cuando = PASOS.indexOf('cuando');
  return falta === -1 ? cuando : Math.min(falta, cuando);
}

/**
 * Quienes se pueden volver a pedir desde esta solicitud: los prestadores de sus turnos
 * completados que siguen en `GET /solicitudes/prestadores-anteriores`, una vez cada uno.
 */
export function repetibles(
  turnos: readonly { estado: string; prestadorId?: string | null }[],
  anteriores: readonly { prestadorId: string; nombre: string }[],
): { prestadorId: string; nombre: string }[] {
  const ids = new Set(turnos.filter((x) => x.estado === 'completado' && x.prestadorId).map((x) => x.prestadorId));
  return anteriores.filter((a) => ids.has(a.prestadorId));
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

/** Dos iniciales para el avatar (sin foto: ahorro de datos). */
export const iniciales = (nombre: string) =>
  nombre
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((x) => x[0]?.toLocaleUpperCase() ?? '')
    .join('');

/** Grupo de color de la etiqueta de estado de una solicitud (el texto lo dice siempre; D-94). */
export function grupoEstado(estado: string): 'activo' | 'hecho' | 'atencion' | 'cerrado' {
  if (['buscando', 'ofertada', 'asignada', 'confirmada', 'en_curso'].includes(estado)) return 'activo';
  if (['completada', 'calificada'].includes(estado)) return 'hecho';
  if (['pendiente_pago', 'sin_cobertura', 'en_disputa', 'no_presentado'].includes(estado)) return 'atencion';
  return 'cerrado';
}

/** Grupo de color de la etiqueta de estado de un turno (el texto lo dice siempre; D-94). */
export function grupoEstadoTurno(estado: string): 'activo' | 'hecho' | 'atencion' | 'cerrado' {
  if (['asignado', 'confirmado', 'en_curso'].includes(estado)) return 'activo';
  if (estado === 'completado') return 'hecho';
  if (['pendiente', 'no_presentado'].includes(estado)) return 'atencion';
  return 'cerrado';
}
