/**
 * Retención de las copias de seguridad (F1-40, D-81): se guardan las de los últimos 7 días y,
 * además, la del domingo de las últimas 5 semanas. Funciones puras: fechas en AAAA-MM-DD de La Habana.
 */

export const RETENCION = { diarias: 7, semanas: 5 } as const;

const PATRON = /^e24-(\d{4}-\d{2}-\d{2})\.copia$/;

/** Nombre del archivo de la copia de un día. */
export function nombreCopia(fecha: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error('Fecha de copia inválida');
  return `e24-${fecha}.copia`;
}

/** Fecha de una copia a partir de su nombre, o null si el archivo no es una copia. */
export function fechaDeCopia(nombre: string): string | null {
  const m = PATRON.exec(nombre);
  return m ? m[1]! : null;
}

const dia = (fecha: string) => Date.parse(`${fecha}T00:00:00Z`) / 86_400_000;

/** Qué copias sobran hoy. Los archivos que no son copias no se tocan nunca. */
export function copiasABorrar(nombres: string[], hoy: string): string[] {
  const h = dia(hoy);
  return nombres.filter((n) => {
    const f = fechaDeCopia(n);
    if (!f) return false;
    const antiguedad = h - dia(f);
    if (antiguedad < RETENCION.diarias) return false;
    const domingo = new Date(`${f}T00:00:00Z`).getUTCDay() === 0;
    return !(domingo && antiguedad < RETENCION.semanas * 7);
  });
}
