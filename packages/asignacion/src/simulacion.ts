import { generador } from './azar';
import { informeEquidad, type InformeEquidad } from './equidad';
import { asignar } from './motor';
import type { Intervalo, Prestador, ReglasAsignacion, Solicitud } from './tipos';
import { DIA, HORA } from './utiles';

export interface OpcionesSimulacion {
  solicitudes: number;
  prestadores: number;
  dias: number;
  /** Probabilidad de que un prestador acepte una oferta. */
  probabilidadAceptar: number;
  semilla: string;
  reglas?: Partial<ReglasAsignacion>;
  maxOfertas?: number;
}

export interface ResultadoSimulacion {
  asignadas: number;
  escaladasACoordinador: number;
  ofertasEnviadas: number;
  /** Equidad de las horas que cada uno recibió (aceptadas). */
  informe: InformeEquidad;
  /** Equidad de las horas que se le ofrecieron a cada uno (aceptadas o rechazadas). */
  informeOfrecidas: InformeEquidad;
  horasPorPrestador: Record<string, number>;
}

const MUNICIPIOS_HABANA = [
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
];

/** Duraciones de la mezcla de servicios: visitas, turnos de 8, 12 y 24 h. */
function duracionHoras(azar: () => number): number {
  const r = azar();
  if (r < 0.4) return 1 + Math.floor(azar() * 3);
  if (r < 0.65) return 8;
  if (r < 0.9) return 12;
  return 24;
}

/**
 * Simulación de equidad de la especificación: N solicitudes y M prestadores con IGUAL
 * disponibilidad (todos disponibles todo el periodo, en todos los municipios, con todas
 * las capacidades). Las preferencias de sexo están equilibradas. Cada solicitud se ofrece
 * de una en una siguiendo el orden del motor; el rechazo consume el turno.
 */
export function simularEquidad(o: OpcionesSimulacion): ResultadoSimulacion {
  const azar = generador(o.semilla);
  const origen = Date.UTC(2027, 0, 1);
  const fin = origen + o.dias * DIA;
  const prestadores: Prestador[] = Array.from({ length: o.prestadores }, (_, i) => ({
    id: `p${String(i + 1).padStart(3, '0')}`,
    activo: true,
    verificado: true,
    documentosVigentesHasta: fin + 365 * DIA,
    sexo: i % 2 ? 'hombre' : 'mujer',
    servicios: ['cuidados_basicos_enfermeria', 'acompanamiento_cuidado'],
    certificaciones: ['titulo_enfermeria'],
    municipios: MUNICIPIOS_HABANA,
    capacidades: ['demencia', 'encamados', 'movilizar_peso', 'no_fumador'],
    calificacionMedia: 4.8,
    serviciosCompletados: 40,
    enPeriodoPrueba: false,
    fechaAlta: origen - 365 * DIA,
    deudaEfectivoUsd: 0,
    incidenciaGraveAbierta: false,
    bloqueadoPorClientes: [],
    disponibilidad: [{ inicio: origen - DIA, fin: fin + 2 * DIA }],
    turnos: [],
    ultimaAsignacion: null,
    ultimoRechazo: null,
  }));

  const solicitudes: Solicitud[] = Array.from({ length: o.solicitudes }, (_, i) => {
    const inicio = origen + Math.floor(azar() * (o.dias * 24)) * HORA;
    const intervalo: Intervalo = { inicio, fin: inicio + duracionHoras(azar) * HORA };
    const r = azar();
    const preferenciaSexo: Solicitud['preferenciaSexo'] = r < 0.7 ? 'indiferente' : r < 0.85 ? 'mujer' : 'hombre';
    return {
      id: `s${i + 1}`,
      clienteId: `c${1 + Math.floor(azar() * 300)}`,
      servicio: azar() < 0.5 ? 'cuidados_basicos_enfermeria' : 'acompanamiento_cuidado',
      certificacionesAceptadas: [],
      municipio: MUNICIPIOS_HABANA[Math.floor(azar() * MUNICIPIOS_HABANA.length)]!,
      intervalo,
      preferenciaSexo,
      requisitosObligatorios: [],
      urgente: false,
      efectivo: false,
    };
  }).sort((a, b) => a.intervalo.inicio - b.intervalo.inicio);

  const porId = new Map(prestadores.map((p) => [p.id, p]));
  const maxOfertas = o.maxOfertas ?? 5;
  let asignadas = 0;
  let escaladas = 0;
  let ofertas = 0;
  const ofrecidas = new Map(prestadores.map((p) => [p.id, 0]));

  for (const s of solicitudes) {
    // Se piden con un día de antelación; cada oferta ocupa unos minutos del reloj.
    let ahora = s.intervalo.inicio - DIA;
    const resultado = asignar(prestadores, s, { ahora, reglas: o.reglas, semilla: `${o.semilla}:${s.id}` });
    let aceptada = false;
    for (const candidato of resultado.orden.slice(0, maxOfertas)) {
      ofertas++;
      const p = porId.get(candidato.prestadorId)!;
      ofrecidas.set(p.id, ofrecidas.get(p.id)! + (s.intervalo.fin - s.intervalo.inicio) / HORA);
      if (azar() < o.probabilidadAceptar) {
        p.turnos.push(s.intervalo);
        p.ultimaAsignacion = ahora;
        asignadas++;
        aceptada = true;
        break;
      }
      p.ultimoRechazo = ahora;
      ahora += 60_000;
    }
    if (!aceptada) escaladas++;
  }

  const horasPorPrestador = Object.fromEntries(
    prestadores.map((p) => [p.id, p.turnos.reduce((suma, t) => suma + (t.fin - t.inicio) / HORA, 0)]),
  );
  return {
    asignadas,
    escaladasACoordinador: escaladas,
    ofertasEnviadas: ofertas,
    informe: informeEquidad(Object.entries(horasPorPrestador).map(([prestadorId, horas]) => ({ prestadorId, horas }))),
    informeOfrecidas: informeEquidad([...ofrecidas].map(([prestadorId, horas]) => ({ prestadorId, horas }))),
    horasPorPrestador,
  };
}
