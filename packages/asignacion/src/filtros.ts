import type { Intervalo, MotivoDescarte, Prestador, ReglasAsignacion, Solicitud } from './tipos';
import { DIA, HORA, cubre, distanciaKm, horas, horasDentro, solapan } from './utiles';

/**
 * Paso 1 del motor: filtros obligatorios. Devuelve TODOS los motivos por los que el
 * prestador queda fuera (lista vacía = pasa). Así la explicación de la asignación dice
 * exactamente por qué no se le ofreció el trabajo.
 */
export function evaluarFiltros(p: Prestador, s: Solicitud, reglas: ReglasAsignacion): MotivoDescarte[] {
  const motivos: MotivoDescarte[] = [];
  const { intervalo } = s;

  // 1. Cuenta activa, verificada y con documentos vigentes durante todo el servicio.
  if (!p.activo) motivos.push('cuenta_inactiva');
  if (!p.verificado) motivos.push('sin_verificar');
  if (p.documentosVigentesHasta === null || p.documentosVigentesHasta < intervalo.fin)
    motivos.push('documentos_vencidos');
  // Plazo de 90 días del certificado de antecedentes penales vencido sin presentarlo (D-121).
  if (p.antecedentesSinPresentar) motivos.push('antecedentes_sin_presentar');

  // 2. Habilitado para el servicio y con la certificación que exige.
  if (!p.servicios.includes(s.servicio)) motivos.push('servicio_no_habilitado');
  if (s.certificacionesAceptadas.length && !s.certificacionesAceptadas.some((c) => p.certificaciones.includes(c))) {
    motivos.push('sin_certificacion');
  }

  // 3. Sexo coincidente con la preferencia del cliente, salvo «indiferente».
  if (s.preferenciaSexo !== 'indiferente' && p.sexo !== s.preferenciaSexo) motivos.push('sexo_no_coincide');

  // 4. Cubre el municipio o está dentro de su distancia máxima.
  const enMunicipio = p.municipios.includes(s.municipio);
  const cerca =
    !!p.ubicacion &&
    !!s.ubicacion &&
    typeof p.distanciaMaximaKm === 'number' &&
    distanciaKm(p.ubicacion, s.ubicacion) <= p.distanciaMaximaKm;
  if (!enMunicipio && !cerca) motivos.push('fuera_de_zona');

  // 5. Disponible en todo el intervalo, sin solapes, con descanso y sin superar el máximo semanal.
  if (!cubre(p.disponibilidad, intervalo)) motivos.push('no_disponible');
  motivos.push(...conflictosDeHorario(p.turnos, intervalo, reglas));

  // 6. Requisitos extra que el cliente marcó como obligatorios.
  if (!s.requisitosObligatorios.every((r) => p.capacidades.includes(r))) motivos.push('no_cumple_requisitos');

  // 7. No bloqueado por ese cliente ni con una incidencia grave abierta.
  if (p.bloqueadoPorClientes.includes(s.clienteId) || (s.excluidos ?? []).includes(p.id))
    motivos.push('bloqueado_por_cliente');
  if (p.incidenciaGraveAbierta) motivos.push('incidencia_grave');

  // 8. Calificación mínima: suelo de calidad, nunca prioridad. Exentos los nuevos en prueba
  //    y quien aún no llega al número de servicios a partir del cual se exige.
  const exigible = !p.enPeriodoPrueba && p.serviciosCompletados >= reglas.serviciosAntesDeExigirCalificacion;
  if (exigible && p.calificacionMedia !== null && p.calificacionMedia < reglas.calificacionMinima)
    motivos.push('calificacion_baja');

  // 9. Deuda de comisiones en efectivo: con la deuda en el límite deja de recibir servicios
  //    en efectivo hasta saldarla (los de tarjeta siguen y le sirven para saldarla). D-14.
  if (s.efectivo && p.deudaEfectivoUsd >= reglas.limiteDeudaEfectivoUsd) motivos.push('deuda_efectivo');

  return motivos;
}

/**
 * Conflictos de horario de un intervalo con los turnos que la persona ya tiene: solape, falta de
 * descanso tras un turno largo y máximo semanal (en cualquier ventana de 7 días que lo contenga).
 * Se usa al filtrar candidatos y otra vez al ACEPTAR, con los turnos frescos de la base.
 */
export function conflictosDeHorario(
  turnos: readonly Intervalo[],
  intervalo: Intervalo,
  reglas: Pick<ReglasAsignacion, 'umbralTurnoLargoHoras' | 'descansoMinimoHorasTrasTurnoLargo' | 'maxHorasSemana'>,
): Array<Extract<MotivoDescarte, 'solapa_turno' | 'sin_descanso' | 'supera_maximo_semanal'>> {
  const motivos: Array<Extract<MotivoDescarte, 'solapa_turno' | 'sin_descanso' | 'supera_maximo_semanal'>> = [];
  const largo = (h: number) => h >= reglas.umbralTurnoLargoHoras;
  const descanso = reglas.descansoMinimoHorasTrasTurnoLargo * HORA;
  let solapa = false;
  let sinDescanso = false;
  for (const t of turnos) {
    if (solapan(t, intervalo)) solapa = true;
    else if (t.fin <= intervalo.inicio && largo(horas(t)) && intervalo.inicio - t.fin < descanso) sinDescanso = true;
    else if (t.inicio >= intervalo.fin && largo(horas(intervalo)) && t.inicio - intervalo.fin < descanso)
      sinDescanso = true;
  }
  if (solapa) motivos.push('solapa_turno');
  if (sinDescanso) motivos.push('sin_descanso');
  const semana = 7 * DIA;
  const nuevas = horas(intervalo);
  const ventanas: Array<[number, number]> = [
    [intervalo.fin - semana, intervalo.fin],
    [intervalo.inicio, intervalo.inicio + semana],
  ];
  const supera = ventanas.some(([desde, hasta]) => {
    const previas = turnos.reduce((suma, t) => suma + horasDentro(t, desde, hasta), 0);
    return previas + nuevas > reglas.maxHorasSemana;
  });
  if (supera) motivos.push('supera_maximo_semanal');
  return motivos;
}
