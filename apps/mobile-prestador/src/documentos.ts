import { localHabana, type Idioma } from '@e24/config';

/**
 * Documentos del prestador en la app (F1-37, D-68): lo que devuelve `GET /prestadores/yo`. Solo forma y
 * avisos para la pantalla; la verificación y los requisitos los decide la API (mismas reglas que
 * `cambiarEstado` al aprobar) y el aviso de vencimientos del personal sigue en `porVencer`.
 */

export const TIPOS_DOCUMENTO = [
  'carne_identidad',
  'selfie',
  'titulo_enfermeria',
  'certificado_cuidadores',
  'antecedentes_penales',
  'otro',
] as const;
export type TipoDocumento = (typeof TIPOS_DOCUMENTO)[number];

export interface DocumentoPropio {
  id: string;
  tipo: TipoDocumento;
  estado: 'pendiente' | 'aprobado' | 'rechazado';
  tipoMime: string | null;
  tamano: number | null;
  vencimiento: string | null;
  borrado: boolean;
  nota: string | null;
}

export interface PerfilPropio {
  nombre: string;
  tipo: 'enfermeria' | 'cuidado';
  estado: string;
  certificaciones: string[];
  antecedentesVerificados: boolean | null;
  /** Último día para presentar el certificado de antecedentes penales (D-121); null si no hay plazo abierto. */
  antecedentesLimite?: string | null;
  codigoConductaAceptado: boolean;
  reverificarAntes: string | null;
  documentos: DocumentoPropio[];
}

/** Lo que la pantalla dice de cada documento, de lo más urgente a lo menos. */
export const SITUACIONES = ['vencido', 'rechazado', 'vencePronto', 'pendiente', 'aprobado'] as const;
export type Situacion = (typeof SITUACIONES)[number];

/** Días que se avisa antes de un vencimiento (igual que el aviso del personal). */
export const DIAS_AVISO = 30;

/** Fecha de hoy en La Habana (AAAA-MM-DD), sin depender del huso del teléfono. */
export function hoyHabana(ahora = Date.now()): string {
  return localHabana(ahora).fecha;
}

/** Días de `desde` a `hasta` (AAAA-MM-DD); negativo si `hasta` ya pasó. */
export function diasEntre(desde: string, hasta: string): number {
  return Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000);
}

/** Situación de un documento: vence el día que dice (ese día aún vale), avisa 30 días antes. */
export function situacionDocumento(d: DocumentoPropio, hoy: string): Situacion {
  if (d.estado === 'rechazado') return 'rechazado';
  if (d.vencimiento) {
    const dias = diasEntre(hoy, d.vencimiento);
    if (dias < 0) return 'vencido';
    if (dias <= DIAS_AVISO) return 'vencePronto';
  }
  return d.estado;
}

export interface DocumentoEnPantalla extends DocumentoPropio {
  situacion: Situacion;
  /** Días que faltan para el vencimiento (negativo si venció); null sin fecha. */
  dias: number | null;
}

/** Documentos que se muestran: sin los borrados, de lo más urgente a lo menos y, a igualdad, en el orden de subida. */
export function documentosEnPantalla(docs: DocumentoPropio[] | undefined, hoy: string): DocumentoEnPantalla[] {
  return (docs ?? [])
    .filter((d) => !d.borrado)
    .map((d, i) => ({
      d: { ...d, situacion: situacionDocumento(d, hoy), dias: d.vencimiento ? diasEntre(hoy, d.vencimiento) : null },
      i,
    }))
    .sort((a, b) => SITUACIONES.indexOf(a.d.situacion) - SITUACIONES.indexOf(b.d.situacion) || a.i - b.i)
    .map((x) => x.d);
}

/**
 * Requisitos que aún faltan para la aprobación, con las mismas reglas que la API (`faltan_requisitos`):
 * carné y selfie aprobados, título (enfermería) o certificado de cuidadores o título (cuidado) y el código
 * de conducta. La entrevista y la prueba las marca el verificador y no se ven aquí. Los antecedentes
 * penales no frenan la aprobación (D-121): van aparte, en `situacionAntecedentes`.
 */
export function requisitosPendientes(p: PerfilPropio): Array<TipoDocumento | 'codigo_conducta'> {
  const aprobados = new Set(p.documentos.filter((d) => !d.borrado && d.estado === 'aprobado').map((d) => d.tipo));
  const faltan: Array<TipoDocumento | 'codigo_conducta'> = [];
  if (!aprobados.has('carne_identidad')) faltan.push('carne_identidad');
  if (!aprobados.has('selfie')) faltan.push('selfie');
  if (p.tipo === 'enfermeria' && !p.certificaciones.includes('titulo_enfermeria')) faltan.push('titulo_enfermeria');
  if (p.tipo === 'cuidado' && !p.certificaciones.some((c) => c === 'escuela_cuidadores' || c === 'titulo_enfermeria'))
    faltan.push('certificado_cuidadores');
  if (!p.codigoConductaAceptado) faltan.push('codigo_conducta');
  return faltan;
}

/** Días que tiene para presentar el certificado de antecedentes penales desde su aprobación (D-121, igual que la API). */
export const PLAZO_ANTECEDENTES_DIAS = 90;

/**
 * Certificado de antecedentes penales (D-121): no hace falta para empezar. Al aprobarla sin él, la API abre
 * un plazo de 90 días (`antecedentesLimite`, ese día aún vale); si termina sin uno presentado, deja de recibir
 * ofertas nuevas hasta presentarlo. Uno subido y aún sin revisar cuenta como presentado.
 */
export type Antecedentes =
  | { clave: 'verificados' | 'enRevision' | 'alAprobar' | 'sinVerificar' }
  | { clave: 'plazo'; fecha: string; dias: number }
  | { clave: 'vencido'; fecha: string };

export function situacionAntecedentes(p: PerfilPropio, hoy: string): Antecedentes {
  if (p.antecedentesVerificados === true) return { clave: 'verificados' };
  if (p.documentos.some((d) => d.tipo === 'antecedentes_penales' && d.estado === 'pendiente' && !d.borrado))
    return { clave: 'enRevision' };
  if (p.antecedentesLimite) {
    const dias = diasEntre(hoy, p.antecedentesLimite);
    return dias < 0
      ? { clave: 'vencido', fecha: p.antecedentesLimite }
      : { clave: 'plazo', fecha: p.antecedentesLimite, dias };
  }
  // Aprobada sin plazo abierto: se lo rechazaron después de verificarlo; sin uno válido no hay ofertas nuevas.
  return p.estado === 'aprobado' || p.estado === 'suspendido' ? { clave: 'sinVerificar' } : { clave: 'alAprobar' };
}

export type Aviso =
  | { clave: 'vencidos' | 'porVencer'; n: number }
  | { clave: 'reverificarVencida' | 'reverificarPronto'; fecha: string }
  | { clave: 'requisitos'; faltan: Array<TipoDocumento | 'codigo_conducta'> }
  | { clave: 'antecedentesPlazo'; fecha: string; n: number }
  | { clave: 'antecedentesVencido' | 'antecedentesHoy' | 'antecedentesManana'; fecha: string }
  | { clave: 'antecedentesEnRevision' | 'antecedentesAlAprobar' | 'antecedentesSinVerificar' };

/** Avisos que se pintan en rojo: sin ellos no llegan ofertas nuevas. */
export const AVISOS_GRAVES: ReadonlySet<Aviso['clave']> = new Set([
  'vencidos',
  'reverificarVencida',
  'antecedentesVencido',
  'antecedentesSinVerificar',
]);

/** Aviso del certificado de antecedentes penales para la pestaña «Documentos»; null si ya está verificado. */
export function avisoAntecedentes(p: PerfilPropio, hoy: string): Aviso | null {
  const a = situacionAntecedentes(p, hoy);
  switch (a.clave) {
    case 'verificados':
      return null;
    case 'enRevision':
      return { clave: 'antecedentesEnRevision' };
    case 'alAprobar':
      return p.estado === 'solicitud' || p.estado === 'entrevista' ? { clave: 'antecedentesAlAprobar' } : null;
    case 'sinVerificar':
      return { clave: 'antecedentesSinVerificar' };
    case 'vencido':
      return { clave: 'antecedentesVencido', fecha: a.fecha };
    case 'plazo':
      if (a.dias === 0) return { clave: 'antecedentesHoy', fecha: a.fecha };
      if (a.dias === 1) return { clave: 'antecedentesManana', fecha: a.fecha };
      return { clave: 'antecedentesPlazo', fecha: a.fecha, n: a.dias };
  }
}

/**
 * El mismo aviso, para el aviso de arriba de «Ofertas» y «Agenda» de quien ya trabaja: solo si el plazo vence
 * en 30 días o menos, ya venció o el certificado no es válido.
 */
export function avisoAntecedentesUrgente(p: PerfilPropio, hoy: string): Aviso | null {
  const a = avisoAntecedentes(p, hoy);
  if (!a || a.clave === 'antecedentesEnRevision' || a.clave === 'antecedentesAlAprobar') return null;
  if (a.clave === 'antecedentesPlazo' && a.n > DIAS_AVISO) return null;
  return a;
}

/**
 * Avisos de arriba de la pestaña: documentos vencidos y por vencer, la reverificación anual si pasó o
 * llega en 30 días, mientras el prestador aún no está aprobado los requisitos que faltan y, al final, el
 * certificado de antecedentes penales (D-121).
 */
export function avisosDocumentos(p: PerfilPropio, hoy: string): Aviso[] {
  const docs = documentosEnPantalla(p.documentos, hoy);
  const avisos: Aviso[] = [];
  const vencidos = docs.filter((d) => d.situacion === 'vencido').length;
  const porVencer = docs.filter((d) => d.situacion === 'vencePronto').length;
  if (vencidos) avisos.push({ clave: 'vencidos', n: vencidos });
  if (porVencer) avisos.push({ clave: 'porVencer', n: porVencer });
  if (p.reverificarAntes) {
    const dias = diasEntre(hoy, p.reverificarAntes);
    if (dias < 0) avisos.push({ clave: 'reverificarVencida', fecha: p.reverificarAntes });
    else if (dias <= DIAS_AVISO) avisos.push({ clave: 'reverificarPronto', fecha: p.reverificarAntes });
  }
  if (p.estado === 'solicitud' || p.estado === 'entrevista') {
    const faltan = requisitosPendientes(p);
    if (faltan.length) avisos.push({ clave: 'requisitos', faltan });
  }
  const antecedentes = avisoAntecedentes(p, hoy);
  if (antecedentes) avisos.push(antecedentes);
  return avisos;
}

/** Lo que acepta `POST /prestadores/yo/documentos` (mismo límite que el almacén de la API). */
export const TIPOS_MIME = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;
export const TAMANO_MAXIMO = 5 * 1024 * 1024;

export type ProblemaSubida = 'tipo' | 'archivo' | 'formato' | 'tamano' | 'fecha' | 'pasado';

/** Comprueba la subida antes de enviarla; la API valida otra vez (tipo, fecha, tamaño y contenido real). */
export function problemaSubida(
  tipo: TipoDocumento | null,
  vencimiento: string,
  archivo: { tamano: number | null; mime: string | null } | null,
  hoy: string,
): ProblemaSubida | null {
  if (!tipo || !TIPOS_DOCUMENTO.includes(tipo)) return 'tipo';
  if (!archivo) return 'archivo';
  if (!archivo.mime || !(TIPOS_MIME as readonly string[]).includes(archivo.mime)) return 'formato';
  if (archivo.tamano !== null && (archivo.tamano <= 0 || archivo.tamano > TAMANO_MAXIMO)) return 'tamano';
  const v = vencimiento.trim();
  if (v) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) return 'fecha';
    if (new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) return 'fecha';
    if (diasEntre(hoy, v) < 0) return 'pasado';
  }
  return null;
}

/** Ruta de la subida: el tipo y, si hay, el vencimiento van en la consulta. */
export function rutaSubida(tipo: TipoDocumento, vencimiento: string): string {
  const v = vencimiento.trim();
  return `/prestadores/yo/documentos?tipo=${encodeURIComponent(tipo)}${v ? `&vencimiento=${encodeURIComponent(v)}` : ''}`;
}

/** Tamaño legible (KB o MB, con coma decimal en español). */
export function textoTamano(bytes: number | null, idioma: Idioma): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return '';
  const coma = (x: string) => (idioma === 'en' ? x : x.replace('.', ','));
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  return `${coma((bytes / 1_000_000).toFixed(1))} MB`;
}
