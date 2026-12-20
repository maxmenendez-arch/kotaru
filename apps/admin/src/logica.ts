import { type Idioma, instanteHabana, localHabana, sumarDias } from '@e24/config';
import { type ClaveTexto, t } from '@e24/textos';

/**
 * Lógica pura del panel (sin React), para probarla sin navegador. El panel no decide nada:
 * la API valida roles, doble factor, precios y transiciones; aquí solo se ordena lo que se ve.
 */

/** Respuesta de /auth/verificar o /auth/entrar que importa para el acceso al panel. */
export interface RespuestaEntrada {
  requiere2fa: boolean;
  tiene2fa: boolean;
}

export type PasoAcceso = 'sin_permiso' | 'codigo_2fa' | 'configurar_2fa';

/** Tras el código de un solo uso: quien no es del personal no entra; el resto pasa por el 2FA. */
export function pasoTrasEntrar(r: RespuestaEntrada): PasoAcceso {
  if (!r.requiere2fa) return 'sin_permiso';
  return r.tiene2fa ? 'codigo_2fa' : 'configurar_2fa';
}

export const ROLES_PANEL = ['coordinador', 'verificador', 'soporte', 'finanzas', 'administrador'] as const;

/** El panel solo se muestra con una sesión de personal abierta con doble factor (lo mismo exige la API). */
export function puedeVerPanel(yo: { roles: readonly string[]; mfa: boolean } | null): boolean {
  return !!yo && yo.mfa && yo.roles.some((r) => (ROLES_PANEL as readonly string[]).includes(r));
}

/** Quién puede dar de alta por teléfono (la API lo vuelve a comprobar). */
export const puedeDarDeAlta = (roles: readonly string[]) => roles.includes('coordinador');

/** Hora de Cuba de un instante ISO, «dd/mm hh:mm». */
export function horaCuba(iso: string): string {
  const l = localHabana(Date.parse(iso));
  const [, mes, dia] = l.fecha.split('-');
  return `${dia}/${mes} ${String(l.hora).padStart(2, '0')}:${String(l.minuto).padStart(2, '0')}`;
}

/** Minutos desde ahora hasta un instante (negativos si ya pasó). */
export function minutosHasta(iso: string, ahora = Date.now()): number {
  return Math.round((Date.parse(iso) - ahora) / 60_000);
}

/** «en 2 h 5 min» / «hace 40 min», corto y en el idioma del panel. */
export function relativo(iso: string, idioma: 'es-CU' | 'en', ahora = Date.now()): string {
  const m = minutosHasta(iso, ahora);
  const abs = Math.abs(m);
  const texto = abs >= 60 ? `${Math.floor(abs / 60)} h ${abs % 60} min` : `${abs} min`;
  if (idioma === 'en') return m >= 0 ? `in ${texto}` : `${texto} ago`;
  return m >= 0 ? `en ${texto}` : `hace ${texto}`;
}

/** Cada cuánto se refresca el monitor (D-37: sondeo corto en vez de conexión abierta). */
export const SEGUNDOS_REFRESCO = 20;

export interface FormularioAlta {
  clienteId: string;
  pacienteId: string;
  motivo: string;
  servicio: string;
  /** Lo mínimo es medio día (D-112): ya no hay visitas cortas ni turnos de 8 h. */
  modalidad: 'turno_12' | 'turno_24';
  /** «AAAA-MM-DDThh:mm» en hora de Cuba (input datetime-local). */
  inicioLocal: string;
  formaPago: 'tarjeta' | 'efectivo';
  preferenciaSexo: 'mujer' | 'hombre' | 'indiferente';
  calle: string;
  numero: string;
  entreCalle1: string;
  entreCalle2: string;
  reparto: string;
  municipio: string;
  provincia: string;
  referencias: string;
}

export const altaVacia = (clienteId = '', pacienteId = ''): FormularioAlta => ({
  clienteId,
  pacienteId,
  motivo: '',
  servicio: 'cuidados_basicos_enfermeria',
  modalidad: 'turno_12',
  inicioLocal: '',
  formaPago: 'tarjeta',
  preferenciaSexo: 'indiferente',
  calle: '',
  numero: '',
  entreCalle1: '',
  entreCalle2: '',
  reparto: '',
  municipio: 'Plaza de la Revolución',
  provincia: 'La Habana',
  referencias: '',
});

/** Instante ISO de una hora local de Cuba «AAAA-MM-DDThh:mm», o null si no es válida. */
export function instanteDeCuba(local: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const hora = Number(m[2]);
  const minuto = Number(m[3]);
  if (hora > 23 || minuto > 59) return null;
  const ms = instanteHabana(m[1]!, hora, minuto);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export type ErrorAlta = 'faltaCliente' | 'faltaPaciente' | 'faltaMotivo' | 'faltaInicio' | 'faltaDireccion';

/** Cuerpo de POST /panel/solicitudes, o la lista de lo que falta para poder enviarlo. */
export function cuerpoAlta(f: FormularioAlta): { cuerpo: object } | { faltan: ErrorAlta[] } {
  const faltan: ErrorAlta[] = [];
  if (!f.clienteId) faltan.push('faltaCliente');
  if (!f.pacienteId) faltan.push('faltaPaciente');
  if (f.motivo.trim().length < 3) faltan.push('faltaMotivo');
  const inicio = instanteDeCuba(f.inicioLocal);
  if (!inicio) faltan.push('faltaInicio');
  if (!f.calle.trim() || !f.entreCalle1.trim() || !f.entreCalle2.trim() || !f.reparto.trim())
    faltan.push('faltaDireccion');
  if (faltan.length) return { faltan };
  const direccion: Record<string, unknown> = {
    calle: f.calle.trim(),
    entreCalles: [f.entreCalle1.trim(), f.entreCalle2.trim()],
    reparto: f.reparto.trim(),
    municipio: f.municipio,
    provincia: f.provincia,
  };
  if (f.numero.trim()) direccion.numero = f.numero.trim();
  if (f.referencias.trim()) direccion.referencia = f.referencias.trim();
  return {
    cuerpo: {
      clienteId: f.clienteId,
      motivo: f.motivo.trim(),
      solicitud: {
        pacienteId: f.pacienteId,
        servicio: f.servicio,
        modalidad: f.modalidad,
        inicio,
        lugar: { tipo: 'domicilio', direccion },
        preferenciaSexo: f.preferenciaSexo,
        requisitos: [],
        formaPago: f.formaPago,
      },
    },
  };
}

/** Precio en dólares con dos decimales a partir de centavos. */
export const usd = (centavos: number) => `${(centavos / 100).toFixed(2)} USD`;

export type GrupoEstado = 'activo' | 'hecho' | 'atencion' | 'cerrado';

/** Grupo de color de la etiqueta de estado de una solicitud en el panel (el texto lo dice siempre; D-94, D-104). */
export function grupoEstado(estado: string): GrupoEstado {
  if (['buscando', 'ofertada', 'asignada', 'confirmada', 'en_curso'].includes(estado)) return 'activo';
  if (['completada', 'calificada'].includes(estado)) return 'hecho';
  if (['pendiente_pago', 'sin_cobertura', 'en_disputa', 'no_presentado'].includes(estado)) return 'atencion';
  return 'cerrado';
}

/** Grupo de color de la respuesta a una oferta: pendiente, aceptada, rechazada o vencida, anulada (D-104). */
export function grupoRespuesta(respuesta: string | null): GrupoEstado {
  if (respuesta === null) return 'activo';
  if (respuesta === 'aceptada') return 'hecho';
  if (respuesta === 'anulada') return 'cerrado';
  return 'atencion';
}

/** Texto traducido de una clave del panel; si no existe, el valor tal cual (la API puede traer uno nuevo). */
const traducido = (idioma: Idioma, clave: string, valor: string) => {
  const texto = t(idioma, clave as ClaveTexto);
  return texto === clave ? valor : texto;
};

/**
 * Respuesta de una oferta en palabras del idioma del panel. La API guarda el motivo del rechazo como
 * «motivo» o «motivo: detalle»: se traduce la clave del motivo y el detalle (lo escribió el prestador)
 * se deja tal cual. Una oferta sin responder no pasa por aquí: la vista pone su texto con la hora.
 */
export function textoRespuesta(idioma: Idioma, respuesta: string, motivo: string | null): string {
  const r = traducido(idioma, `panel.respuesta.${respuesta}`, respuesta);
  if (!motivo) return r;
  const corte = motivo.indexOf(': ');
  const clave = corte === -1 ? motivo : motivo.slice(0, corte);
  const detalle = corte === -1 ? '' : motivo.slice(corte);
  return `${r} (${traducido(idioma, `panel.motivoOferta.${clave}`, clave)}${detalle})`;
}

/* ── Panel 2 (F1-33): asignación y configuración ─────────────────────────────────────────── */

/** Quién ve la explicación de la asignación (la API exige lo mismo). */
export const puedeVerAsignacion = (roles: readonly string[]) =>
  roles.includes('coordinador') || roles.includes('administrador');

/** Solo la coordinación asigna a mano (la API lo vuelve a comprobar). */
export const puedeAsignarAMano = (roles: readonly string[]) => roles.includes('coordinador');

/** Quién ve la configuración; solo la administración la cambia. */
export const puedeVerConfiguracion = (roles: readonly string[]) =>
  ['administrador', 'coordinador', 'finanzas'].some((r) => roles.includes(r));
export const puedeEditarConfiguracion = (roles: readonly string[]) => roles.includes('administrador');

/** Mismo límite que la API: un motivo de al menos 5 caracteres sin contar espacios de los extremos. */
export const MOTIVO_MINIMO = 5;
export const motivoManualValido = (motivo: string) => {
  const m = motivo.trim();
  return m.length >= MOTIVO_MINIMO && m.length <= 500;
};

export interface CandidatoOrden {
  prestadorId: string;
  horasVentana: number;
  indice: number;
  nuevoConMediana: boolean;
  turnoConsumido: boolean;
  esFavorito: boolean;
  distanciaKm: number | null;
}

export interface Evaluacion {
  evaluadoEn: string;
  modo: string;
  semilla: string | number;
  mediana: number | null;
  orden: CandidatoOrden[];
  descartes: Array<{ prestadorId: string; motivos: string[] }>;
}

export interface OfertaExplicada {
  prestadorId: string;
  orden: number;
  enviadaEn: string;
  venceEn: string;
  respuesta: string | null;
  motivo: string | null;
}

export interface TurnoExplicado {
  turnoId: string;
  inicio: string;
  fin: string;
  prestadorId: string | null;
  manual: boolean;
  escaladoEn: string | null;
  motivoEscalado: string | null;
  evaluaciones: Evaluacion[];
  ofertas: OfertaExplicada[];
  nombres: Record<string, string>;
}

/**
 * A quién se puede elegir para asignar a mano: primero el orden de la última evaluación, luego quien recibió
 * ofertas y al final los descartados (la coordinación puede saber algo que el motor no). La API comprueba
 * que esté aprobado y sin turnos solapados.
 */
export function elegiblesAMano(turno: TurnoExplicado): Array<{ id: string; nombre: string }> {
  const ultima = turno.evaluaciones.at(-1);
  const ids = [
    ...(ultima?.orden.map((c) => c.prestadorId) ?? []),
    ...turno.ofertas.map((o) => o.prestadorId),
    ...(ultima?.descartes.map((d) => d.prestadorId) ?? []),
  ];
  return [...new Set(ids)].map((id) => ({ id, nombre: turno.nombres[id] ?? id.slice(0, 8) }));
}

/** Cuerpo de la asignación manual, o lo que falta (el panel no deja enviar sin motivo). */
export function cuerpoAsignacion(
  prestadorId: string,
  motivo: string,
): { cuerpo: { prestadorId: string; motivo: string } } | { faltan: Array<'faltaPrestador' | 'faltaMotivoManual'> } {
  const faltan: Array<'faltaPrestador' | 'faltaMotivoManual'> = [];
  if (!prestadorId) faltan.push('faltaPrestador');
  if (!motivoManualValido(motivo)) faltan.push('faltaMotivoManual');
  return faltan.length ? { faltan } : { cuerpo: { prestadorId, motivo: motivo.trim() } };
}

/** Tasa escrita en el panel → valor para `moneda.tasa_cup`; vacío = sin tasa; inválida = undefined. */
export function tasaDesdeTexto(texto: string): { cupPorUsd: number | null } | undefined {
  const limpio = texto.trim().replace(',', '.');
  if (!limpio) return { cupPorUsd: null };
  if (!/^\d+(\.\d+)?$/.test(limpio)) return undefined;
  const n = Number(limpio);
  return n > 0 ? { cupPorUsd: n } : undefined;
}

/** Claves de configuración que el panel muestra como interruptor. */
export const esFlag = (clave: string) => clave.startsWith('flag.');

/** Un identificador de solicitud (uuid) pegado del historial o de la cola. */
export const esUuid = (texto: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(texto.trim());

/* ── Panel 2 (F1-33): verificación de prestadores ───────────────────────────────────────── */

/** Quién ve la cola de verificación (la API exige lo mismo en `/verificacion/*`). */
export const puedeVerVerificacion = (roles: readonly string[]) =>
  roles.includes('verificador') || roles.includes('coordinador');

/** Solo quien verifica aprueba o rechaza documentos. */
export const puedeRevisarDocumentos = (roles: readonly string[]) => roles.includes('verificador');

export type EstadoPrestador = 'entrevista' | 'aprobado' | 'rechazado' | 'suspendido' | 'baja';

/** Estados a los que cada rol puede mover a un prestador (la API lo vuelve a comprobar). */
export function estadosPermitidos(roles: readonly string[]): EstadoPrestador[] {
  const coordinacion = roles.includes('coordinador') || roles.includes('administrador');
  const verifica = roles.includes('verificador') || coordinacion;
  return [
    ...(verifica ? (['entrevista', 'aprobado', 'rechazado'] as const) : []),
    ...(coordinacion ? (['suspendido', 'baja'] as const) : []),
  ];
}

/** Mismo límite que la API: el cambio de estado siempre lleva motivo (3 a 500 caracteres). */
export const motivoEstadoValido = (motivo: string) => {
  const m = motivo.trim();
  return m.length >= 3 && m.length <= 500;
};

export interface CuerpoCambioEstado {
  estado: EstadoPrestador;
  motivo: string;
  entrevistaOk?: true;
  pruebaOk?: true;
}

/** Cuerpo del cambio de estado, o lo que falta. Las casillas marcadas se envían; sin marcar, la API conserva lo que había. */
export function cuerpoCambioEstado(
  estado: string,
  motivo: string,
  marcas: { entrevistaOk?: boolean; pruebaOk?: boolean } = {},
): { cuerpo: CuerpoCambioEstado } | { faltan: Array<'faltaEstado' | 'faltaMotivoEstado'> } {
  const faltan: Array<'faltaEstado' | 'faltaMotivoEstado'> = [];
  if (!estado) faltan.push('faltaEstado');
  if (!motivoEstadoValido(motivo)) faltan.push('faltaMotivoEstado');
  if (faltan.length) return { faltan };
  return {
    cuerpo: {
      estado: estado as EstadoPrestador,
      motivo: motivo.trim(),
      ...(marcas.entrevistaOk ? { entrevistaOk: true as const } : {}),
      ...(marcas.pruebaOk ? { pruebaOk: true as const } : {}),
    },
  };
}

/** Cuerpo de la revisión de un documento; la fecha de vencimiento es opcional pero, si se escribe, válida. */
export function cuerpoRevision(
  decision: 'aprobado' | 'rechazado',
  nota: string,
  vencimiento: string,
): { decision: 'aprobado' | 'rechazado'; nota?: string; vencimiento?: string } | undefined {
  const v = vencimiento.trim();
  if (v && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`)))) return undefined;
  const n = nota.trim().slice(0, 500);
  return { decision, ...(n ? { nota: n } : {}), ...(v ? { vencimiento: v } : {}) };
}

/**
 * Grupo de color del estado de un prestador o de un documento en Verificación (D-110): en curso (solicitud,
 * entrevista, pendiente) en azul, aprobado en verde, lo que pide atención (rechazado, suspendido) en ámbar y
 * la baja en gris. El texto del estado va siempre en la etiqueta.
 */
export function grupoVerificacion(estado: string): GrupoEstado {
  if (estado === 'aprobado') return 'hecho';
  if (['solicitud', 'entrevista', 'pendiente'].includes(estado)) return 'activo';
  if (['rechazado', 'suspendido'].includes(estado)) return 'atencion';
  return 'cerrado';
}

/**
 * Valor de la API en palabras del idioma del panel: tipo de prestador (`enfermeria`), servicio
 * (`acompanamiento_cuidado`) o tipo de documento (`carne_identidad`). Un valor sin clave sale tal cual (D-110).
 */
export const valorEnPalabras = (
  idioma: Idioma,
  grupo: 'tipoPrestador' | 'servicioPrestador' | 'tipoDocumento',
  valor: string,
) => traducido(idioma, `panel.${grupo}.${valor}`, valor);

export interface CandidatoVerificacion {
  id: string;
  nombre: string;
  tipo: string;
  estado: string;
  creadoEn: string;
  documentosPendientes: number;
}

export interface DocumentoExpediente {
  id: string;
  tipo: string;
  estado: string;
  tipoMime: string;
  tamano: number;
  vencimiento: string | null;
  borrado: boolean;
  nota: string | null;
}

export interface Expediente {
  id: string;
  nombre: string;
  tipo: string;
  estado: string;
  motivoEstado: string | null;
  municipios: string[];
  servicios: string[];
  certificaciones: string[];
  antecedentesVerificados: boolean | null;
  /** Último día para presentar los antecedentes penales (D-121); null si no hay plazo abierto. */
  antecedentesLimite?: string | null;
  codigoConductaAceptado: boolean;
  entrevistaOk: boolean | null;
  pruebaOk: boolean | null;
  documentos: DocumentoExpediente[];
}

export interface PorVencer {
  documentos: Array<{ id: string; prestadorId: string; tipo: string; vencimiento: string; nombre?: string }>;
  reverificacion: Array<{ id: string; nombre: string; reverificarAntes: string }>;
  /** Aprobados sin antecedentes verificados cuyo plazo vence pronto o ya venció (D-121). */
  antecedentes?: Array<{ id: string; nombre: string; limite: string | null; enRevision: boolean }>;
}

/**
 * Cómo va el certificado de antecedentes penales de un prestador (D-121) para el panel, con la clave de
 * texto `panel.antecedentes*`: no frena la aprobación y, sin él, la aprobación abre 90 días para presentarlo.
 * `hoy` en fecha de La Habana (AAAA-MM-DD); el último día del plazo aún vale.
 */
export function situacionAntecedentesPanel(
  p: { estado: string; antecedentesVerificados: boolean | null; limite: string | null; enRevision: boolean },
  hoy: string,
):
  | 'verificados'
  | 'antecedentesEnRevision'
  | 'antecedentesPlazo'
  | 'antecedentesVencido'
  | 'antecedentesSinVerificar'
  | 'antecedentesAlAprobar' {
  if (p.antecedentesVerificados === true) return 'verificados';
  if (p.enRevision) return 'antecedentesEnRevision';
  if (p.limite) return p.limite < hoy ? 'antecedentesVencido' : 'antecedentesPlazo';
  return p.estado === 'aprobado' || p.estado === 'suspendido' ? 'antecedentesSinVerificar' : 'antecedentesAlAprobar';
}

/* ── Panel 2 (F1-33): catálogo ───────────────────────────────────────────────────────────── */

/** Quién ve el catálogo completo; solo la administración lo cambia (la API exige lo mismo). */
export const puedeVerCatalogo = (roles: readonly string[]) =>
  roles.includes('administrador') || roles.includes('coordinador');
export const puedeEditarCatalogo = (roles: readonly string[]) => roles.includes('administrador');

export interface ServicioCatalogo {
  codigo: string;
  activo: boolean;
  categoria: 'enfermeria_basica' | 'acompanamiento_cuidado' | 'otro';
  nombre: { 'es-CU': string; en?: string };
  descripcion: { 'es-CU': string; en?: string };
  certificacionesAceptadas: string[];
  modalidades: string[];
  admiteUrgente: boolean;
  admiteEfectivo: boolean;
  baseLegal: string | null;
  autorizacionNumero: string | null;
  autorizacionVence: string | null;
}

/** Un servicio solo se puede activar con base legal registrada y autorización no vencida (como en la API). */
export function motivoNoActivable(s: ServicioCatalogo, hoy: string): 'faltaBaseLegal' | 'autorizacionVencida' | null {
  if (!s.baseLegal?.trim()) return 'faltaBaseLegal';
  if (s.autorizacionVence && s.autorizacionVence < hoy) return 'autorizacionVencida';
  return null;
}

/**
 * Cuerpo del `PUT /catalogo/:codigo` al cambiar la base legal y la autorización: se reenvía el resto tal cual.
 * Vacío = null. La base legal, si se escribe, necesita al menos 5 caracteres; la fecha, formato AAAA-MM-DD.
 */
export function cuerpoServicio(
  s: ServicioCatalogo,
  cambios: { baseLegal: string; autorizacionNumero: string; autorizacionVence: string },
): Omit<ServicioCatalogo, 'codigo' | 'activo'> | { error: 'baseLegalCorta' | 'fechaInvalida' } {
  const base = cambios.baseLegal.trim();
  const numero = cambios.autorizacionNumero.trim();
  const vence = cambios.autorizacionVence.trim();
  if (base && base.length < 5) return { error: 'baseLegalCorta' };
  if (vence && (!/^\d{4}-\d{2}-\d{2}$/.test(vence) || Number.isNaN(Date.parse(`${vence}T00:00:00Z`))))
    return { error: 'fechaInvalida' };
  const { codigo: _c, activo: _a, ...resto } = s;
  return { ...resto, baseLegal: base || null, autorizacionNumero: numero || null, autorizacionVence: vence || null };
}

/* Panel 3 (F1-34): indicadores clave. La API los calcula; aquí solo se ponen en palabras. */

export type MetaIndicador =
  | { tipo: 'minimo'; valor: number }
  | { tipo: 'maximo'; valor: number; estricta?: boolean }
  | { tipo: 'sube' }
  | { tipo: 'baja' };

export interface IndicadorClave {
  clave:
    | 'recompra60'
    | 'cobertura'
    | 'equidad'
    | 'tiempoAsignacion'
    | 'puntualidad'
    | 'noPresentados'
    | 'sustitucionATiempo'
    | 'calificacionMedia'
    | 'pagoTarjeta'
    | 'fugaEstimada';
  unidad: 'fraccion' | 'minutos' | 'nota' | 'pares';
  meta: MetaIndicador;
  valor: number | null;
  anterior?: number | null;
  numerador?: number;
  denominador?: number;
  estado: 'cumple' | 'no_cumple' | 'sin_datos';
}

export interface InformeIndicadores {
  desde: string;
  hasta: string;
  calculadoEn: string;
  indicadores: IndicadorClave[];
}

export const PERIODOS_INDICADORES = [7, 30, 60] as const;

const localeDe = (idioma: Idioma) => (idioma === 'en' ? 'en-US' : 'es-ES');

/** Un número de un indicador en su unidad: 95 %, 25 min, 4,6 o 3 (pares). null si no hay valor. */
export function cifraIndicador(idioma: Idioma, unidad: IndicadorClave['unidad'], valor: number | null): string | null {
  if (valor === null) return null;
  const numero = (n: number, decimales: number) =>
    new Intl.NumberFormat(localeDe(idioma), { maximumFractionDigits: decimales }).format(n);
  switch (unidad) {
    case 'fraccion':
      return new Intl.NumberFormat(localeDe(idioma), { style: 'percent', maximumFractionDigits: 1 }).format(valor);
    case 'minutos':
      return t(idioma, 'panel.minutos', { n: numero(valor, 1) });
    case 'nota':
      return numero(valor, 2);
    case 'pares':
      return numero(valor, 0);
  }
}

/** La meta en una frase: «Meta: 95 % o más», «Meta: menos de 30 min», «Meta: creciente (periodo anterior: 40 %)». */
export function textoMeta(idioma: Idioma, i: IndicadorClave): string {
  const cifra = (v: number | null) => cifraIndicador(idioma, i.unidad, v) ?? t(idioma, 'panel.sinAnterior');
  switch (i.meta.tipo) {
    case 'minimo':
      return t(idioma, 'panel.metaMinimo', { valor: cifra(i.meta.valor) });
    case 'maximo':
      return t(idioma, i.meta.estricta ? 'panel.metaMenosDe' : 'panel.metaMaximo', { valor: cifra(i.meta.valor) });
    case 'sube':
      return t(idioma, 'panel.metaSube', { anterior: cifra(i.anterior ?? null) });
    case 'baja':
      return t(idioma, 'panel.metaBaja', { anterior: cifra(i.anterior ?? null) });
  }
}

/** Lo que se contó: «19 de 20» en las fracciones; «Con 12 datos» en medianas y medias. Los importes no se muestran como recuento. */
export function textoBase(idioma: Idioma, i: IndicadorClave): string | null {
  if (!i.denominador || i.clave === 'pagoTarjeta') return null;
  if (i.numerador !== undefined) return t(idioma, 'panel.deTotal', { n: i.numerador, total: i.denominador });
  return t(idioma, 'panel.sobreTotal', { total: i.denominador });
}

/** Ruta de la API para los últimos `dias` días hasta `ahora`. */
export function rutaIndicadores(dias: number, ahora = Date.now()): string {
  const hasta = new Date(ahora);
  const desde = new Date(ahora - dias * 86_400_000);
  return `/panel/indicadores?desde=${encodeURIComponent(desde.toISOString())}&hasta=${encodeURIComponent(hasta.toISOString())}`;
}

export const puedeVerIndicadores = (roles: readonly string[]) =>
  ['administrador', 'coordinador', 'finanzas'].some((r) => roles.includes(r));

/* F1-42 (D-85): retención por cohortes y señales de fuga. Solo identificadores y recuentos. */

export interface RecompraCohorte {
  dias: number;
  cohorte: number;
  vuelven: number;
  valor: number | null;
}

export interface SenalFuga {
  tipo: 'par_sin_volver' | 'cancelaciones_repetidas' | 'intentos_contacto' | 'caida_disponibilidad';
  /** Null en la caída de disponibilidad, que es del prestador solo. */
  clienteId: string | null;
  prestadorId: string;
  cuenta: number;
  ultimo: string;
  horasSemana?: { disponibles: number; trabajadas: number };
}

/** Embudo de solicitudes del periodo (D-86): solo recuentos. */
export interface EmbudoSolicitudes {
  pasos: Array<{ paso: 'creada' | 'pagada' | 'asignada' | 'completada'; cuenta: number; conversion: number | null }>;
  salidas: Array<{ paso: 'cancelada' | 'sin_cobertura'; cuenta: number }>;
}

export interface InformeRetencion {
  desde: string;
  hasta: string;
  recompra: RecompraCohorte[];
  dosOMas: { clientes: number; conDosOMas: number; valor: number | null };
  senales: SenalFuga[];
  /** Ausente si la API es anterior a D-86. */
  embudo?: EmbudoSolicitudes;
}

export const TIPOS_SENAL: SenalFuga['tipo'][] = [
  'par_sin_volver',
  'cancelaciones_repetidas',
  'intentos_contacto',
  'caida_disponibilidad',
];

/* F1-42, parte 3 (D-87): acciones sobre una señal (encuesta, crédito de regreso, tarea para coordinación). */

export type TipoAccionRetencion = 'encuesta' | 'credito_regreso' | 'tarea';

export interface AccionRetencionVista {
  id: string;
  tipo: TipoAccionRetencion;
  senal: { tipo: SenalFuga['tipo']; clienteId: string | null; prestadorId: string };
  importeUsd: number | null;
  estado: 'abierta' | 'hecha' | null;
  nota: string | null;
  creadaEn: string;
  cerradaEn: string | null;
}

export interface AccionesRetencion {
  diasEntreAcciones: number;
  creditoPorDefectoUsd: number;
  creditoMaximoUsd: number;
  recientes: AccionRetencionVista[];
  tareas: AccionRetencionVista[];
}

export const RUTA_ACCIONES_RETENCION = '/panel/retencion/acciones';
export const rutaCerrarTareaRetencion = (id: string) => `/panel/retencion/tareas/${encodeURIComponent(id)}/hecha`;

/** Quién puede actuar sobre una señal: coordinación y administración (finanzas solo mira). */
export const puedeActuarRetencion = (roles: readonly string[]) =>
  ['administrador', 'coordinador'].some((r) => roles.includes(r));

/**
 * Acciones que admite una señal y si ya están hechas: la encuesta y el crédito solo con cliente y no
 * se repiten al mismo par en el plazo de la API; la tarea, mientras haya una abierta para esa señal y par.
 */
export function accionesDeSenal(
  s: Pick<SenalFuga, 'tipo' | 'clienteId' | 'prestadorId'>,
  acciones: AccionesRetencion | null,
): Array<{ tipo: TipoAccionRetencion; hecha: boolean }> {
  const tipos: TipoAccionRetencion[] = s.clienteId ? ['encuesta', 'credito_regreso', 'tarea'] : ['tarea'];
  const mismoPar = (a: AccionRetencionVista) =>
    a.senal.prestadorId === s.prestadorId && (a.senal.clienteId ?? null) === (s.clienteId ?? null);
  return tipos.map((tipo) => ({
    tipo,
    hecha:
      tipo === 'tarea'
        ? (acciones?.tareas ?? []).some((a) => mismoPar(a) && a.senal.tipo === s.tipo)
        : (acciones?.recientes ?? []).some((a) => mismoPar(a) && a.tipo === tipo),
  }));
}

/** Ruta de la API de retención para los últimos `dias` días hasta `ahora` (mismo periodo que los indicadores). */
export function rutaRetencion(dias: number, ahora = Date.now()): string {
  return rutaIndicadores(dias, ahora).replace('/panel/indicadores?', '/panel/retencion?');
}

/* Panel 3 (F1-34): incidencias y disputas, sobre la API de F1-28. */

/** Quién ve y atiende incidencias: coordinación, soporte y administración (la API lo vuelve a comprobar). */
export const puedeVerIncidencias = (roles: readonly string[]) =>
  ['administrador', 'coordinador', 'soporte'].some((r) => roles.includes(r));

export const FILTROS_INCIDENCIAS = ['abiertas', 'en_revision', 'resuelta', 'todas'] as const;
export type FiltroIncidencias = (typeof FILTROS_INCIDENCIAS)[number];

/** Ruta de la lista: «abiertas» son las abiertas y en revisión (lo que falta por cerrar). */
export function rutaIncidencias(f: FiltroIncidencias): string {
  if (f === 'abiertas') return '/incidencias?abiertas=1';
  if (f === 'todas') return '/incidencias';
  return `/incidencias?estado=${f}`;
}

export type EstadoIncidencia = 'abierta' | 'en_revision' | 'resuelta';
export const RESOLUCIONES = ['sin_accion', 'advertencia', 'reembolso', 'credito', 'suspension', 'baja'] as const;
export type Resolucion = (typeof RESOLUCIONES)[number];

export interface IncidenciaResumen {
  id: string;
  turnoId: string;
  solicitudId: string;
  tipo: string;
  gravedad: 'critica' | 'normal';
  estado: EstadoIncidencia;
  reportanteRol: 'cliente' | 'prestador' | 'coordinacion';
  suspensionPreventiva: boolean;
  responderAntes: string;
  primeraRespuestaEn: string | null;
  vencida: boolean;
  resolucion: Resolucion | null;
  resueltaEn: string | null;
  creadaEn: string;
  descripcion: string | null;
}

export interface EvidenciaIncidencia {
  id: string;
  tipo: 'bitacora' | 'checkin' | 'chat' | 'nota';
  referencia: string | null;
  nota: string | null;
  agregadaPor: string;
  creadaEn: string;
}

export interface IncidenciaDetalle extends IncidenciaResumen {
  resolucionNota: string | null;
  evidencias: EvidenciaIncidencia[];
}

/** Plazo de primera respuesta en palabras: lo que importa a la coordinación es si llega a tiempo. */
export function plazoIncidencia(
  i: Pick<IncidenciaResumen, 'responderAntes' | 'primeraRespuestaEn' | 'vencida'>,
  idioma: Idioma,
  ahora = Date.now(),
): {
  clave: 'panel.inc.respondida' | 'panel.inc.respondidaTarde' | 'panel.inc.vencida' | 'panel.inc.responderAntes';
  vars: Record<string, string>;
} {
  if (i.primeraRespuestaEn) {
    return {
      clave: i.vencida ? 'panel.inc.respondidaTarde' : 'panel.inc.respondida',
      vars: { hora: horaCuba(i.primeraRespuestaEn) },
    };
  }
  if (i.vencida) return { clave: 'panel.inc.vencida', vars: { hora: horaCuba(i.responderAntes) } };
  return {
    clave: 'panel.inc.responderAntes',
    vars: { hora: horaCuba(i.responderAntes), relativo: relativo(i.responderAntes, idioma, ahora) },
  };
}

export const NOTA_MINIMA = 3;

/** Cuerpo de `POST /incidencias/:id/resolver`, o lo que falta para enviarlo. */
export function cuerpoResolucion(
  resolucion: string,
  nota: string,
): { cuerpo: { resolucion: Resolucion; nota: string } } | { faltan: Array<'faltaResolucion' | 'faltaNota'> } {
  const faltan: Array<'faltaResolucion' | 'faltaNota'> = [];
  const r = (RESOLUCIONES as readonly string[]).includes(resolucion) ? (resolucion as Resolucion) : null;
  if (!r) faltan.push('faltaResolucion');
  if (nota.trim().length < NOTA_MINIMA) faltan.push('faltaNota');
  return r && faltan.length === 0 ? { cuerpo: { resolucion: r, nota: nota.trim() } } : { faltan };
}

/* Panel 3 (F1-34): finanzas. Reembolsos manuales con doble aprobación (F1-21) y efectivo sin confirmar (F1-22). */

/** Quién ve la pestaña: los que pueden pedir un reembolso (la API lo vuelve a comprobar). */
export const puedeVerFinanzas = (roles: readonly string[]) =>
  ['administrador', 'finanzas', 'coordinador', 'soporte'].some((r) => roles.includes(r));
/** Segunda aprobación: solo finanzas y administración, y nunca quien lo pidió. */
export const puedeAprobarReembolso = (roles: readonly string[]) =>
  ['administrador', 'finanzas'].some((r) => roles.includes(r));
/** Cobros en efectivo sin confirmar: coordinación y administración llaman al cliente. */
export const puedeVerEfectivo = (roles: readonly string[]) =>
  ['administrador', 'coordinador'].some((r) => roles.includes(r));

export const FILTROS_REEMBOLSOS = ['pendiente_aprobacion', 'ejecutado', 'rechazado', 'todos'] as const;
export type FiltroReembolsos = (typeof FILTROS_REEMBOLSOS)[number];
export type EstadoReembolso = 'pendiente_aprobacion' | 'ejecutado' | 'rechazado';

export function rutaReembolsos(f: FiltroReembolsos): string {
  return f === 'todos' ? '/reembolsos' : `/reembolsos?estado=${f}`;
}

export interface Reembolso {
  id: string;
  solicitudId: string;
  origen: 'cancelacion' | 'manual';
  importeCentavos: number;
  motivo: string | null;
  estado: EstadoReembolso;
  dobleAprobacion: boolean;
  solicitadoPor: string | null;
  aprobadoPor: string | null;
  notaResolucion: string | null;
  creadoEn: string;
  resueltoEn: string | null;
}

export interface CobroEfectivoPendiente {
  turnoId: string;
  solicitudId: string;
  moneda: string;
  importeMoneda: number;
  marcadoEn: string;
  prestador: string;
}

/** Mínimo y máximo del motivo de una discrepancia de efectivo (igual que la API). */
export const MOTIVO_EFECTIVO = { min: 3, max: 500 } as const;

/**
 * Cuerpo de `POST /turnos/:id/efectivo/respuesta` cuando la coordinación llama al cliente (F1-47):
 * conforme sin motivo; no conforme con un motivo de 3 a 500 caracteres (abre la disputa). Null si falta.
 */
export function cuerpoRespuestaEfectivo(
  conforme: boolean,
  motivo = '',
): { conforme: true } | { conforme: false; motivo: string } | null {
  if (conforme) return { conforme: true };
  const m = motivo.trim();
  if (m.length < MOTIVO_EFECTIVO.min || m.length > MOTIVO_EFECTIVO.max) return null;
  return { conforme: false, motivo: m };
}

export const rutaRespuestaEfectivo = (turnoId: string) => `/turnos/${encodeURIComponent(turnoId)}/efectivo/respuesta`;

/** Igual que la API: motivo y nota de al menos 5 letras. */
export const TEXTO_MINIMO_REEMBOLSO = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** «12», «12.5» o «12,50» → centavos; null si no es un importe positivo con hasta dos decimales. */
export function centavosDeUsd(texto: string): number | null {
  const limpio = texto.trim().replace(',', '.');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(limpio)) return null;
  const centavos = Math.round(Number(limpio) * 100);
  return centavos > 0 ? centavos : null;
}

/** Cuerpo de `POST /reembolsos`, o lo que falta para enviarlo. */
export function cuerpoReembolso(
  solicitudId: string,
  importe: string,
  motivo: string,
):
  | { cuerpo: { solicitudId: string; importeCentavos: number; motivo: string } }
  | { faltan: Array<'faltaSolicitud' | 'faltaImporte' | 'faltaMotivo'> } {
  const faltan: Array<'faltaSolicitud' | 'faltaImporte' | 'faltaMotivo'> = [];
  const id = solicitudId.trim();
  if (!UUID.test(id)) faltan.push('faltaSolicitud');
  const centavos = centavosDeUsd(importe);
  if (centavos === null) faltan.push('faltaImporte');
  if (motivo.trim().length < TEXTO_MINIMO_REEMBOLSO) faltan.push('faltaMotivo');
  return faltan.length === 0 && centavos !== null
    ? { cuerpo: { solicitudId: id.toLowerCase(), importeCentavos: centavos, motivo: motivo.trim() } }
    : { faltan };
}

/** Qué puede hacer esta persona con un reembolso: decidir, nada porque lo pidió ella, o nada. */
export function decisionReembolso(
  r: Pick<Reembolso, 'estado' | 'solicitadoPor'>,
  roles: readonly string[],
  usuarioId: string,
): 'decidir' | 'propio' | null {
  if (r.estado !== 'pendiente_aprobacion' || !puedeAprobarReembolso(roles)) return null;
  return r.solicitadoPor === usuarioId ? 'propio' : 'decidir';
}

/* Panel 3 (F1-34): conciliación diaria contra la pasarela y alertas sin ver (F1-22). */

/** Conciliación y alertas: solo finanzas y administración (la API lo vuelve a comprobar). */
export const puedeVerConciliacion = (roles: readonly string[]) =>
  ['administrador', 'finanzas'].some((r) => roles.includes(r));

export const TIPOS_DIFERENCIA = ['estado', 'importe', 'sin_asiento', 'asiento_importe', 'consulta_fallida'] as const;
export type TipoDiferencia = (typeof TIPOS_DIFERENCIA)[number];
export const TIPOS_ALERTA = ['conciliacion', 'sos', 'incidencia_critica', 'retraso_checkin'] as const;

export interface DiferenciaConciliacion {
  pagoId: string;
  tipo: TipoDiferencia;
  detalle: Record<string, unknown>;
}

export interface Conciliacion {
  id: string;
  fecha: string;
  proveedor: string;
  revisados: number;
  diferencias: number;
  estado: 'cuadra' | 'con_diferencias';
  creadoEn: string;
  detalle: DiferenciaConciliacion[];
}

export interface AlertaOperaciones {
  id: string;
  tipo: string;
  referencia: string;
  mensaje: string;
  creadaEn: string;
}

const centavos = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? usd(v) : '?');
const palabra = (v: unknown) => (typeof v === 'string' && v ? v : '?');

/**
 * Una diferencia en palabras: la clave del texto (`panel.fin.d_<tipo>`) y sus valores. Los estados
 * se dejan como los nombra el sistema (`cobrado`, `pagado`…): son los de la pasarela y del registro.
 */
export function textoDiferencia(d: Pick<DiferenciaConciliacion, 'tipo' | 'detalle'>): {
  clave: ClaveTexto;
  valores: Record<string, string>;
} {
  const x = d.detalle ?? {};
  switch (d.tipo) {
    case 'estado':
      return { clave: 'panel.fin.d_estado', valores: { nuestro: palabra(x.nuestro), pasarela: palabra(x.pasarela) } };
    case 'importe':
      return {
        clave: 'panel.fin.d_importe',
        valores: { nuestro: centavos(x.nuestro), pasarela: centavos(x.pasarela) },
      };
    case 'sin_asiento':
      return { clave: 'panel.fin.d_sin_asiento', valores: { importe: centavos(x.importe) } };
    case 'asiento_importe':
      return {
        clave: 'panel.fin.d_asiento_importe',
        valores: { nuestro: centavos(x.nuestro), libro: centavos(x.libro) },
      };
    case 'consulta_fallida':
      return { clave: 'panel.fin.d_consulta_fallida', valores: { estado: palabra(x.estado) } };
    default:
      return { clave: 'panel.fin.d_otra', valores: { tipo: palabra(d.tipo) } };
  }
}

/** Ruta para repetir la conciliación de un día (AAAA-MM-DD), o null si la fecha no vale o es futura. */
export function rutaConciliar(fecha: string, ahora = Date.now()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(`${fecha}T00:00:00Z`))) return null;
  if (fecha > localHabana(ahora).fecha) return null;
  return `/conciliaciones?fecha=${fecha}`;
}

/** Ayer en La Habana (AAAA-MM-DD): el día que concilia el worker cada mañana. */
export function ayerCuba(ahora = Date.now()): string {
  return sumarDias(localHabana(ahora).fecha, -1);
}

/** Nombre de una alerta en el idioma del panel (las de tipo desconocido, «Otra alerta»). */
export function claveAlerta(tipo: string): ClaveTexto {
  return (TIPOS_ALERTA as readonly string[]).includes(tipo)
    ? (`panel.fin.a_${tipo as (typeof TIPOS_ALERTA)[number]}` as const)
    : 'panel.fin.a_otra';
}

/* ── Panel 3 (F1-34): liquidaciones semanales (API de F1-22) ─────────────────────────────── */

/** Quién ve y ejecuta las liquidaciones (la API exige lo mismo: `ROLES_LIQUIDAN`). */
export const puedeLiquidar = (roles: readonly string[]) => ['administrador', 'finanzas'].some((r) => roles.includes(r));

/** Una fila de `GET /liquidaciones/propuesta` (importes en centavos). */
export interface FilaLiquidacion {
  prestadorId: string;
  nombre: string | null;
  porPagar: number;
  retenido: number;
  disponible: number;
  deuda: number;
  liquidable: number;
  liquidadaEstaSemana: boolean;
  /** La liquidación de esta semana, si ya se hizo (para su comprobante). */
  asientoId: string | null;
}

export interface PropuestaLiquidacion {
  /** Lunes de la semana en La Habana (AAAA-MM-DD). */
  semana: string;
  prestadores: FilaLiquidacion[];
}

/** Respuesta de `POST /liquidaciones`. */
export interface ResultadoLiquidacion {
  semana: string;
  asientoId: string | null;
  pagado: number;
  compensado: number;
  repetida: boolean;
}

/** Qué se puede hacer con una fila: liquidar (con algo que pagar), ya hecha o nada que pagar. */
export function estadoLiquidacion(f: FilaLiquidacion): 'hecha' | 'liquidable' | 'nada' {
  if (f.liquidadaEstaSemana) return 'hecha';
  return f.liquidable > 0 ? 'liquidable' : 'nada';
}

/** Rutas de los PDF (el panel los baja con sesión: un enlace directo no la llevaría). */
const idiomaPdf = (idioma: Idioma) => (idioma === 'en' ? 'en' : 'es');

export const rutaComprobante = (asientoId: string, idioma: Idioma) =>
  `/liquidaciones/${encodeURIComponent(asientoId)}/comprobante?idioma=${idiomaPdf(idioma)}`;

export const rutaCertificado = (prestadorId: string, anio: number, idioma: Idioma) =>
  `/liquidaciones/certificado?anio=${anio}&prestadorId=${encodeURIComponent(prestadorId)}&idioma=${idiomaPdf(idioma)}`;

/** Año del certificado: el de La Habana hoy; en enero, el anterior (el año que acaba de cerrarse). */
export function anioCertificado(ahora = Date.now()): number {
  const [anio, mes] = localHabana(ahora).fecha.split('-').map(Number);
  return mes === 1 ? anio! - 1 : anio!;
}

/* Panel 3 (F1-34): auditoría, solo lectura y solo administración (D-63). */

export const puedeVerAuditoria = (roles: readonly string[]) => roles.includes('administrador');

export interface EntradaAuditoria {
  id: number;
  creadoEn: string;
  actorId: string | null;
  actorRol: string | null;
  accion: string;
  entidad: string;
  entidadId: string | null;
  valorAnterior: unknown;
  valorNuevo: unknown;
  ip: string | null;
  hash: string | null;
  hashAnterior: string | null;
  integra: boolean;
}

export interface PaginaAuditoria {
  elementos: EntradaAuditoria[];
  siguiente: number | null;
}

export interface FiltrosAuditoria {
  entidad?: string;
  accion?: string;
  entidadId?: string;
  /** Día (AAAA-MM-DD, La Habana) desde el que mirar, incluido. */
  desdeDia?: string;
  /** Día (AAAA-MM-DD, La Habana) hasta el que mirar, incluido. */
  hastaDia?: string;
}

export const LIMITE_AUDITORIA = 50;

/** Inicio de un día de La Habana en ISO (con el desfase que toque ese día). */
export function inicioDiaCuba(dia: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || Number.isNaN(Date.parse(`${dia}T00:00:00Z`))) return null;
  return new Date(instanteHabana(dia, 0)).toISOString();
}

/** Ruta de `GET /auditoria` con los filtros (vacíos fuera) y el cursor de la página siguiente. «Hasta» incluye el día entero. */
export function rutaAuditoria(f: FiltrosAuditoria, antesDe?: number | null): string {
  const q = new URLSearchParams();
  if (f.entidad) q.set('entidad', f.entidad);
  if (f.accion) q.set('accion', f.accion);
  if (f.entidadId?.trim()) q.set('entidadId', f.entidadId.trim());
  const desde = f.desdeDia ? inicioDiaCuba(f.desdeDia) : null;
  if (desde) q.set('desde', desde);
  const hasta = f.hastaDia && inicioDiaCuba(f.hastaDia) ? inicioDiaCuba(sumarDias(f.hastaDia, 1)) : null;
  if (hasta) q.set('hasta', hasta);
  q.set('limite', String(LIMITE_AUDITORIA));
  if (antesDe) q.set('antesDe', String(antesDe));
  return `/auditoria?${q.toString()}`;
}

/** El rango de días tiene sentido: «hasta» no antes que «desde». */
export const diasAuditoriaValidos = (f: FiltrosAuditoria) => !f.desdeDia || !f.hastaDia || f.desdeDia <= f.hastaDia;

/** Valor guardado en una línea legible: `clave: valor` separados por «; »; los objetos anidados en JSON. */
export function textoValorAuditoria(valor: unknown): string | null {
  if (valor === null || valor === undefined) return null;
  if (typeof valor !== 'object' || Array.isArray(valor)) return JSON.stringify(valor);
  const partes = Object.entries(valor as Record<string, unknown>).map(
    ([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`,
  );
  return partes.length ? partes.join('; ') : null;
}

/** Identificador corto (los primeros 8 caracteres) para no ocupar la fila. */
export const idCorto = (id: string | null) => (id ? (id.length > 12 ? `${id.slice(0, 8)}…` : id) : null);

/* Panel 3 (F1-41, D-83): estado técnico del sistema, sobre GET /panel/sistema. */

export const puedeVerSistema = (roles: readonly string[]) =>
  ['administrador', 'coordinador', 'soporte'].some((r) => roles.includes(r));

export type CodigoAlertaSistema =
  | 'worker_sin_latido'
  | 'copia_vencida'
  | 'copia_fallida'
  | 'avisos_fallidos'
  | 'avisos_atascados'
  | 'tareas_fallidas'
  | 'errores_5xx'
  | 'cola_atascada'
  | 'redis_error'
  | 'base_error';

export interface AlertaSistema {
  codigo: CodigoAlertaSistema;
  nivel: 'critica' | 'aviso';
  valor?: number;
}

export interface EstadoSistema {
  version: string;
  entorno: string;
  hora: string;
  baseDeDatos: 'ok' | 'error';
  redis: 'ok' | 'error' | 'sin_configurar';
  ultimoLatido: string | null;
  tareas: Array<{ nombre: string; en: string; resultado: 'ok' | 'fallida' }>;
  ultimaCopia: { archivo: string; creadaEn: string; restauracion: 'ok' | 'fallida' | 'pendiente' } | null;
  ultimaCopiaOk: string | null;
  avisosFallidos24h: number;
  avisosAtascados: number;
  /** Trabajos de la cola del worker; null si Redis no responde (D-84). */
  cola?: { espera: number; activos: number; fallidos: number; retrasados: number } | null;
  api: {
    ventanaMinutos: number;
    desde: string;
    arrancadaEn: string;
    peticiones: { total: number; '2xx': number; '3xx': number; '4xx': number; '5xx': number };
    rutas: Array<{ ruta: string; peticiones: number; errores5xx: number; p50: number | null; p95: number | null }>;
    errores: Array<{ ruta: string; estado: number; en: string }>;
  };
  alertas: AlertaSistema[];
}

/** Frase de una alerta del sistema, en palabras (no solo en color). */
export function textoAlertaSistema(idioma: Idioma, a: AlertaSistema): string {
  return t(idioma, `panel.sis.alerta.${a.codigo}`, { n: a.valor ?? 0 });
}

/** Críticas primero; dentro de cada nivel, el orden de la API. */
export function ordenarAlertas(alertas: readonly AlertaSistema[]): AlertaSistema[] {
  return [...alertas.filter((a) => a.nivel === 'critica'), ...alertas.filter((a) => a.nivel !== 'critica')];
}

/** Motivo de «No presentado» (igual que la API: 5 a 500 caracteres). */
export const MOTIVO_NO_PRESENTADO = { min: 5, max: 500 } as const;

/** Cuerpo de `POST /turnos/:id/no-presentado` (F1-47) o null si el motivo no vale. */
export function cuerpoNoPresentado(motivo: string): { motivo: string } | null {
  const m = motivo.trim();
  return m.length >= MOTIVO_NO_PRESENTADO.min && m.length <= MOTIVO_NO_PRESENTADO.max ? { motivo: m } : null;
}

export const rutaNoPresentado = (turnoId: string) => `/turnos/${encodeURIComponent(turnoId)}/no-presentado`;
