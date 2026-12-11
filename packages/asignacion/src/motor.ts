import { reglasPorDefecto } from '@e24/config';
import { nuevaSemilla, sorteo } from './azar';
import { evaluarFiltros } from './filtros';
import type { Descarte, IndiceCandidato, Prestador, ReglasAsignacion, ResultadoAsignacion, Solicitud } from './tipos';
import { DIA, HORA, distanciaKm, horas, mediana } from './utiles';

export const reglasAsignacionPorDefecto: ReglasAsignacion = {
  modoEquidad: reglasPorDefecto.asignacion.modoEquidad,
  ventanaDias: reglasPorDefecto.asignacion.ventanaDias,
  calificacionMinima: reglasPorDefecto.asignacion.calificacionMinima,
  serviciosAntesDeExigirCalificacion: reglasPorDefecto.asignacion.serviciosAntesDeExigirCalificacion,
  descansoMinimoHorasTrasTurnoLargo: reglasPorDefecto.asignacion.descansoMinimoHorasTrasTurnoLargo,
  umbralTurnoLargoHoras: reglasPorDefecto.asignacion.umbralTurnoLargoHoras,
  maxHorasSemana: 60,
  limiteDeudaEfectivoUsd: reglasPorDefecto.efectivo.limiteDeudaPrestadorUsd,
  cicloHoras: 24,
};

/** Dos índices a menos de esto se consideran empate (evita ruido de coma flotante). */
const EPSILON = 1e-9;

export interface OpcionesAsignacion {
  ahora: number;
  reglas?: Partial<ReglasAsignacion>;
  /** Para reproducir una asignación pasada; si falta se genera y queda en el resultado. */
  semilla?: string;
}

/**
 * Horas asignadas que cuentan para el turno justo: todos los turnos que empiezan desde
 * hace `ventanaDias` en adelante, incluidos los ya asignados para el futuro. Se cuentan
 * horas, no trabajos: un turno de 24 h no pesa igual que una visita de 1 h. D-15.
 */
export function horasAsignadasVentana(p: Prestador, ahora: number, ventanaDias: number): number {
  const desde = ahora - ventanaDias * DIA;
  return p.turnos.reduce((suma, t) => (t.inicio >= desde ? suma + horas(t) : suma), 0);
}

/**
 * Motor de asignación justa (pasos 1 y 2 de la especificación).
 * 1. Filtra: cada descarte con sus motivos.
 * 2. Ordena: favorito primero; después quien no consumió su turno por rechazar; luego
 *    menos horas (o menos horas por hora disponible en modo proporcional), más tiempo desde
 *    la última asignación, menor distancia y sorteo con semilla registrada.
 * El paso 3 (ofertas de una en una con tiempo límite) vive en la API.
 */
export function asignar(
  prestadores: Prestador[],
  solicitud: Solicitud,
  opciones: OpcionesAsignacion,
): ResultadoAsignacion {
  const reglas: ReglasAsignacion = { ...reglasAsignacionPorDefecto, ...opciones.reglas };
  const { ahora } = opciones;
  const semilla = opciones.semilla ?? nuevaSemilla(solicitud.id, ahora);

  const descartes: Descarte[] = [];
  const candidatos: Prestador[] = [];
  for (const p of prestadores) {
    const motivos = evaluarFiltros(p, solicitud, reglas);
    if (motivos.length) descartes.push({ prestadorId: p.id, motivos });
    else candidatos.push(p);
  }

  const inicioVentana = ahora - reglas.ventanaDias * DIA;
  const esNuevo = (p: Prestador) => p.fechaAlta > inicioVentana;
  const bruto = (p: Prestador, h: number): number => {
    if (reglas.modoEquidad === 'igualdad_horas') return h;
    const disponibles = p.horasDisponiblesVentana ?? 0;
    return disponibles > 0 ? h / disponibles : Number.POSITIVE_INFINITY;
  };

  const horasDe = new Map(candidatos.map((p) => [p.id, horasAsignadasVentana(p, ahora, reglas.ventanaDias)]));
  const veteranos = candidatos.filter((p) => !esNuevo(p)).map((p) => bruto(p, horasDe.get(p.id)!));
  const medianaGrupo = mediana(veteranos.filter(Number.isFinite));

  const indices: IndiceCandidato[] = candidatos.map((p) => {
    const horasVentana = horasDe.get(p.id)!;
    const valor = bruto(p, horasVentana);
    // Un prestador nuevo entra con la mediana del grupo, no con cero, para que no acapare al llegar.
    const nuevoConMediana = esNuevo(p) && valor < medianaGrupo;
    return {
      prestadorId: p.id,
      horasVentana,
      indice: nuevoConMediana ? medianaGrupo : valor,
      nuevoConMediana,
      turnoConsumido:
        p.ultimoRechazo !== null &&
        p.ultimoRechazo > (p.ultimaAsignacion ?? Number.NEGATIVE_INFINITY) &&
        ahora - p.ultimoRechazo < reglas.cicloHoras * HORA,
      esFavorito: !!solicitud.favoritoId && solicitud.favoritoId === p.id,
      ultimaAsignacion: p.ultimaAsignacion,
      distanciaKm: p.ubicacion && solicitud.ubicacion ? distanciaKm(p.ubicacion, solicitud.ubicacion) : null,
      sorteo: sorteo(semilla, p.id),
    };
  });

  indices.sort((a, b) => {
    if (a.esFavorito !== b.esFavorito) return a.esFavorito ? -1 : 1;
    if (a.turnoConsumido !== b.turnoConsumido) return a.turnoConsumido ? 1 : -1;
    if (Math.abs(a.indice - b.indice) > EPSILON) return a.indice < b.indice ? -1 : 1;
    const ua = a.ultimaAsignacion ?? Number.NEGATIVE_INFINITY;
    const ub = b.ultimaAsignacion ?? Number.NEGATIVE_INFINITY;
    if (ua !== ub) return ua - ub;
    const da = a.distanciaKm ?? Number.POSITIVE_INFINITY;
    const db = b.distanciaKm ?? Number.POSITIVE_INFINITY;
    if (da !== db) return da - db;
    return a.sorteo - b.sorteo;
  });

  return {
    solicitudId: solicitud.id,
    evaluadoEn: ahora,
    modo: reglas.modoEquidad,
    semilla,
    medianaHorasGrupo: medianaGrupo,
    orden: indices,
    descartes,
  };
}
