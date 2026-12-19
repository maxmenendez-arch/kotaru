/**
 * «Quiero trabajar con enfermera24» (D-119): lo que se pide a quien quiere cuidar y cómo se arma
 * `POST /prestadores/solicitud`. La API vuelve a validarlo todo; esto evita enviar algo que seguro
 * se rechaza. Sin React ni red, para probarlo solo.
 */

/** Copia de `MUNICIPIOS_LA_HABANA` de @e24/esquemas (piloto en La Habana, D-11): importarla traería zod. */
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

export const CAPACIDADES = ['demencia', 'encamados', 'pediatria', 'movilizar_peso', 'no_fumador', 'idioma_en'] as const;
export type Capacidad = (typeof CAPACIDADES)[number];

export type TipoPrestador = 'enfermeria' | 'cuidado';

export interface Referencia {
  nombre: string;
  telefono: string;
  relacion: string;
}

export interface FormularioAlta {
  nombre: string;
  sexo: '' | 'mujer' | 'hombre';
  tipo: '' | TipoPrestador;
  municipios: string[];
  servicios: string[];
  capacidades: Capacidad[];
  figuraLegal: string;
  /** La especificación pide dos referencias laborales. */
  referencias: [Referencia, Referencia];
}

export const formularioAltaVacio = (): FormularioAlta => ({
  nombre: '',
  sexo: '',
  tipo: '',
  municipios: [],
  servicios: [],
  capacidades: [],
  figuraLegal: '',
  referencias: [
    { nombre: '', telefono: '', relacion: '' },
    { nombre: '', telefono: '', relacion: '' },
  ],
});

/** Servicios que tiene sentido marcar de entrada según el tipo: el cuidado no da cuidados de enfermería. */
export function serviciosPorTipo(
  tipo: TipoPrestador,
  catalogo: readonly { codigo: string; categoria?: string }[],
): string[] {
  return catalogo.filter((s) => tipo === 'enfermeria' || s.categoria !== 'enfermeria_basica').map((s) => s.codigo);
}

export const alternar = <T>(lista: readonly T[], x: T): T[] =>
  lista.includes(x) ? lista.filter((y) => y !== x) : [...lista, x];

const telefonoValido = (t: string) => /^\+?[\d\s-]{6,30}$/.test(t.trim()) && t.replace(/\D/g, '').length >= 6;
const referenciaCompleta = (r: Referencia) =>
  r.nombre.trim().length >= 2 && telefonoValido(r.telefono) && r.relacion.trim().length >= 2;

export type FaltaAlta = 'nombre' | 'sexo' | 'tipo' | 'municipios' | 'servicios' | 'referencias';

/** Lo que falta, en el orden del formulario (vacío = se puede enviar). */
export function faltaEnAlta(f: FormularioAlta): FaltaAlta[] {
  const faltan: FaltaAlta[] = [];
  if (f.nombre.trim().length < 2) faltan.push('nombre');
  if (!f.sexo) faltan.push('sexo');
  if (!f.tipo) faltan.push('tipo');
  if (!f.municipios.length) faltan.push('municipios');
  if (!f.servicios.length) faltan.push('servicios');
  if (!f.referencias.every(referenciaCompleta)) faltan.push('referencias');
  return faltan;
}

/** Cuerpo de `POST /prestadores/solicitud` (null si falta algo). */
export function cuerpoAlta(f: FormularioAlta) {
  if (faltaEnAlta(f).length) return null;
  return {
    nombre: f.nombre.trim(),
    sexo: f.sexo,
    tipo: f.tipo,
    municipios: MUNICIPIOS.filter((m) => f.municipios.includes(m)),
    servicios: [...new Set(f.servicios)],
    capacidades: CAPACIDADES.filter((c) => f.capacidades.includes(c)),
    ...(f.figuraLegal.trim() ? { figuraLegal: f.figuraLegal.trim().slice(0, 120) } : {}),
    referencias: f.referencias.map((r) => ({
      nombre: r.nombre.trim(),
      telefono: r.telefono.trim(),
      relacion: r.relacion.trim(),
    })),
  };
}

/** En qué punto está quien pidió trabajar (lo que enseña «Mi solicitud»). */
export type FasePrestador = 'sin_solicitud' | 'candidata' | 'aprobada' | 'cerrada';

export function faseDe(perfil: { estado: string } | null): FasePrestador {
  if (!perfil) return 'sin_solicitud';
  if (perfil.estado === 'aprobado') return 'aprobada';
  if (perfil.estado === 'solicitud' || perfil.estado === 'entrevista') return 'candidata';
  return 'cerrada';
}
