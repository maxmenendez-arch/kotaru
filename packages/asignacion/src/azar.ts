/**
 * Sorteo reproducible: con la misma semilla sale siempre el mismo número para el mismo
 * prestador. La semilla se guarda en `registro_asignacion` para poder repetir el desempate.
 */

/** Hash de 32 bits (FNV-1a) de una cadena. */
function fnv1a(texto: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Generador mulberry32: pequeño, rápido y suficiente para desempatar. */
function mulberry32(semilla: number): () => number {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Número en [0, 1) que depende solo de la semilla y del prestador (no del orden de la lista). */
export function sorteo(semilla: string, prestadorId: string): number {
  return mulberry32(fnv1a(`${semilla}|${prestadorId}`))();
}

/** Semilla nueva, legible y registrable. */
export function nuevaSemilla(solicitudId: string, ahora: number, aleatorio: () => number = Math.random): string {
  return `${solicitudId}:${ahora}:${Math.floor(aleatorio() * 1e9).toString(36)}`;
}

/** Generador reproducible a partir de una semilla de texto (para simulaciones y pruebas). */
export function generador(semilla: string): () => number {
  return mulberry32(fnv1a(semilla));
}
