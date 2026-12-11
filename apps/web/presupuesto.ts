import { gzipSync } from 'node:zlib';
import type { Plugin } from 'vite';

/** Presupuesto de la primera carga: 300 KB comprimidos (D-07). */
export const PRESUPUESTO_KB = 300;

export interface Pieza {
  tipo: 'chunk' | 'asset';
  nombre: string;
  contenido: string | Uint8Array;
  esEntrada?: boolean;
  importaciones?: readonly string[];
  cssImportado?: readonly string[];
}

/**
 * Lo que baja la primera visita: el HTML, los fragmentos de entrada, lo que importan de forma
 * estática (recursivo) y su CSS. Los fragmentos con `import()` (prototipo, web app) no cuentan.
 */
export function primeraCarga(piezas: readonly Pieza[]): Pieza[] {
  const porNombre = new Map(piezas.map((p) => [p.nombre, p]));
  const incluidas = new Set<string>();
  const pila = piezas.filter((p) => p.tipo === 'chunk' && p.esEntrada).map((p) => p.nombre);
  while (pila.length) {
    const n = pila.pop()!;
    if (incluidas.has(n)) continue;
    incluidas.add(n);
    const p = porNombre.get(n);
    for (const i of p?.importaciones ?? []) pila.push(i);
    for (const c of p?.cssImportado ?? []) incluidas.add(c);
  }
  for (const p of piezas) if (p.tipo === 'asset' && p.nombre.endsWith('.html')) incluidas.add(p.nombre);
  return piezas.filter((p) => incluidas.has(p.nombre));
}

export function kbComprimidos(piezas: readonly Pieza[]): number {
  const bytes = piezas.reduce((s, p) => s + gzipSync(p.contenido).length, 0);
  return Math.round((bytes / 1024) * 10) / 10;
}

/** Lanza un error (y el build falla) si la primera carga se pasa del presupuesto. */
export function comprobarPresupuesto(piezas: readonly Pieza[], limiteKb = PRESUPUESTO_KB): number {
  const inicial = primeraCarga(piezas);
  const kb = kbComprimidos(inicial);
  if (kb > limiteKb)
    throw new Error(
      `Presupuesto superado: la primera carga pesa ${kb} KB comprimidos (límite ${limiteKb} KB). ` +
        `Piezas: ${inicial.map((p) => p.nombre).join(', ')}`,
    );
  return kb;
}

/** Plugin de Vite: mide la primera carga en cada build y lo detiene si se pasa. */
export function presupuesto(limiteKb = PRESUPUESTO_KB): Plugin {
  return {
    name: 'e24-presupuesto',
    apply: 'build',
    generateBundle(_opciones, bundle) {
      const piezas: Pieza[] = Object.values(bundle).map((s) =>
        s.type === 'chunk'
          ? {
              tipo: 'chunk',
              nombre: s.fileName,
              contenido: s.code,
              esEntrada: s.isEntry,
              importaciones: s.imports,
              cssImportado: [...(s.viteMetadata?.importedCss ?? [])],
            }
          : { tipo: 'asset', nombre: s.fileName, contenido: s.source },
      );
      const kb = comprobarPresupuesto(piezas, limiteKb);
      this.info(`primera carga: ${kb} KB comprimidos (límite ${limiteKb} KB)`);
    },
  };
}
