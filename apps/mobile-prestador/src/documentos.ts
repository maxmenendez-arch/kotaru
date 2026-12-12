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
 * carné y selfie aprobados, antecedentes verificados, título (enfermería) o certificado de cuidadores o
 * título (cuidado) y el código de conducta. La entrevista y la prueba las marca el verificador y no se ven aquí.
 */
export function requisitosPendientes(p: PerfilPropio): Array<TipoDocumento | 'codigo_conducta'> {
  const aprobados = new Set(p.documentos.filter((d) => !d.borrado && d.estado === 'aprobado').map((d) => d.tipo));
  const faltan: Array<TipoDocumento | 'codigo_conducta'> = [];
  if (!aprobados.has('carne_identidad')) faltan.push('carne_identidad');
  if (!aprobados.has('selfie')) faltan.push('selfie');
  if (p.antecedentesVerificados !== true) faltan.push('antecedentes_penales');
  if (p.tipo === 'enfermeria' && !p.certificaciones.includes('titulo_enfermeria')) faltan.push('titulo_enfermeria');
  if (p.tipo === 'cuidado' && !p.certificaciones.some((c) => c === 'escuela_cuidadores' || c === 'titulo_enfermeria'))
    faltan.push('certificado_cuidadores');
  if (!p.codigoConductaAceptado) faltan.push('codigo_conducta');
  return faltan;
}

export type Aviso =
  | { clave: 'vencidos' | 'porVencer'; n: number }
  | { clave: 'reverificarVencida' | 'reverificarPronto'; fecha: string }
  | { clave: 'requisitos'; faltan: Array<TipoDocumento | 'codigo_conducta'> };

/**
 * Avisos de arriba de la pestaña: documentos vencidos y por vencer, la reverificación anual si pasó o
 * llega en 30 días y, mientras el prestador aún no está aprobado, los requisitos que faltan.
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
