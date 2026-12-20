/**
 * Tipos del motor de asignación. Todas las fechas son milisegundos desde 1970 (UTC),
 * para que el motor sea puro, rápido en simulación y fácil de serializar en
 * `registro_asignacion`.
 */

export type Sexo = 'mujer' | 'hombre';
export type PreferenciaSexo = Sexo | 'indiferente';

export interface Intervalo {
  inicio: number;
  fin: number;
}

export interface Coordenadas {
  lat: number;
  lon: number;
}

export interface Prestador {
  id: string;
  activo: boolean;
  verificado: boolean;
  /** Fecha de caducidad del primer documento que vence; null si falta alguno obligatorio. */
  documentosVigentesHasta: number | null;
  /**
   * Terminó su plazo para presentar el certificado de antecedentes penales sin haber presentado uno
   * (D-121): deja de recibir ofertas nuevas hasta presentarlo. Se calcula al evaluar; ausente = no.
   */
  antecedentesSinPresentar?: boolean;
  sexo: Sexo;
  /** Códigos de servicio del catálogo que está habilitado a prestar. */
  servicios: string[];
  /** Certificaciones verificadas (por ejemplo `titulo_enfermeria`, `escuela_cuidadores`). */
  certificaciones: string[];
  municipios: string[];
  ubicacion?: Coordenadas | null;
  distanciaMaximaKm?: number | null;
  /** Capacidades que puede acreditar: `demencia`, `encamados`, `pediatria`, `movilizar_peso`, `no_fumador`, `idioma_en`... */
  capacidades: string[];
  calificacionMedia: number | null;
  serviciosCompletados: number;
  enPeriodoPrueba: boolean;
  /** Fecha de alta en la plataforma: los nuevos entran con la mediana de horas del grupo. */
  fechaAlta: number;
  deudaEfectivoUsd: number;
  incidenciaGraveAbierta: boolean;
  /** Clientes que pidieron no volver a recibirlo. */
  bloqueadoPorClientes: string[];
  /** Ventanas en las que declaró estar disponible (ya expandidas desde su regla semanal y excepciones). */
  disponibilidad: Intervalo[];
  /** Turnos ya asignados (pasados y futuros): sirven para solapes, descanso, máximo semanal y horas. */
  turnos: Intervalo[];
  ultimaAsignacion: number | null;
  /** Último rechazo o vencimiento de una oferta: consume su turno en el ciclo. */
  ultimoRechazo: number | null;
  /** Horas que declaró disponibles en la ventana de equidad (solo para el modo proporcional). */
  horasDisponiblesVentana?: number;
}

export interface Solicitud {
  id: string;
  clienteId: string;
  servicio: string;
  /** Certificaciones que acepta el servicio (basta una). Vacío = no exige ninguna. */
  certificacionesAceptadas: string[];
  municipio: string;
  ubicacion?: Coordenadas | null;
  intervalo: Intervalo;
  preferenciaSexo: PreferenciaSexo;
  requisitosObligatorios: string[];
  favoritoId?: string | null;
  /** Prestadores que este cliente excluyó (además de `bloqueadoPorClientes`). */
  excluidos?: string[];
  urgente: boolean;
  /** Si se paga en efectivo, aplica el límite de deuda de comisión del prestador. */
  efectivo: boolean;
}

export type ModoEquidad = 'igualdad_horas' | 'proporcional_disponibilidad';

export interface ReglasAsignacion {
  modoEquidad: ModoEquidad;
  ventanaDias: number;
  calificacionMinima: number;
  serviciosAntesDeExigirCalificacion: number;
  descansoMinimoHorasTrasTurnoLargo: number;
  umbralTurnoLargoHoras: number;
  maxHorasSemana: number;
  limiteDeudaEfectivoUsd: number;
  /** Cuánto dura como máximo la penalización de turno por un rechazo (si antes no recibe trabajo). */
  cicloHoras: number;
}

export type MotivoDescarte =
  | 'cuenta_inactiva'
  | 'sin_verificar'
  | 'documentos_vencidos'
  | 'antecedentes_sin_presentar'
  | 'servicio_no_habilitado'
  | 'sin_certificacion'
  | 'sexo_no_coincide'
  | 'fuera_de_zona'
  | 'no_disponible'
  | 'solapa_turno'
  | 'sin_descanso'
  | 'supera_maximo_semanal'
  | 'no_cumple_requisitos'
  | 'bloqueado_por_cliente'
  | 'incidencia_grave'
  | 'calificacion_baja'
  | 'deuda_efectivo';

export interface Descarte {
  prestadorId: string;
  motivos: MotivoDescarte[];
}

export interface IndiceCandidato {
  prestadorId: string;
  /** Horas asignadas en la ventana (sin ajustar). */
  horasVentana: number;
  /** Valor que ordena: horas (ajustadas a la mediana si es nuevo) o horas/disponibles en modo proporcional. */
  indice: number;
  nuevoConMediana: boolean;
  turnoConsumido: boolean;
  esFavorito: boolean;
  ultimaAsignacion: number | null;
  distanciaKm: number | null;
  sorteo: number;
}

export interface ResultadoAsignacion {
  solicitudId: string;
  evaluadoEn: number;
  modo: ModoEquidad;
  semilla: string;
  medianaHorasGrupo: number;
  /** En el orden en que se ofrecerá el trabajo, de uno en uno. */
  orden: IndiceCandidato[];
  descartes: Descarte[];
}
