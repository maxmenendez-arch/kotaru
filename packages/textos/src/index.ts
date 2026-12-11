import { type Idioma, idiomas, marca } from '@e24/config';
import { en } from './en';
import { es, type Textos } from './es';

export { en, es, type Textos };

export const catalogos: Record<Idioma, Textos> = { 'es-CU': es, en };

/** Todas las rutas «grupo.clave» que existen, como tipo: t('panel.titulo') se comprueba al compilar. */
type Rutas<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Rutas<T[K], `${P}${K}.`>;
}[keyof T & string];
export type ClaveTexto = Rutas<Textos>;

/** Variables siempre disponibles: el nombre comercial sale de la configuración, nunca escrito a mano. */
const VARIABLES_BASE = { marca: marca.nombre, empresa: marca.empresa };

export function t(idioma: Idioma, clave: ClaveTexto, variables: Record<string, string | number> = {}): string {
  const buscar = (cat: Textos) =>
    clave.split('.').reduce<unknown>((nodo, parte) => (nodo as Record<string, unknown> | undefined)?.[parte], cat);
  const texto = buscar(catalogos[idioma]) ?? buscar(es);
  if (typeof texto !== 'string') return clave;
  const vars: Record<string, string | number> = { ...VARIABLES_BASE, ...variables };
  return texto.replace(/\{(\w+)\}/g, (todo, nombre: string) => (nombre in vars ? String(vars[nombre]) : todo));
}

/** Idioma preferido de un navegador (o de una cabecera Accept-Language): inglés si lo pide, si no español de Cuba. */
export function idiomaPreferido(preferencias: readonly string[] | string | undefined): Idioma {
  const lista = typeof preferencias === 'string' ? preferencias.split(',') : (preferencias ?? []);
  for (const p of lista) {
    const codigo = p.split(';')[0]!.trim().toLowerCase();
    if (codigo.startsWith('es')) return 'es-CU';
    if (codigo.startsWith('en')) return 'en';
  }
  return idiomas[0];
}

/** Mensaje para un código de error de la API (`{ error: 'codigo_invalido' }`). */
export function textoError(idioma: Idioma, codigo: string | undefined): string {
  const claves = Object.keys(es.errores);
  const clave = codigo && claves.includes(codigo) ? codigo : 'desconocido';
  return t(idioma, `errores.${clave}` as ClaveTexto);
}
