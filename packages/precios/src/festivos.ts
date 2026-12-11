/**
 * Días feriados de Cuba usados para el recargo de festivo. Lista de referencia
 * (PENDIENTE DE VERIFICAR antes del lanzamiento y editable desde la configuración):
 * 1 y 2 de enero, Viernes Santo, 1 de mayo, 25, 26 y 27 de julio, 10 de octubre,
 * 25 y 31 de diciembre.
 */

/** Domingo de Pascua (algoritmo anónimo gregoriano). Devuelve [mes 1-12, día]. */
function pascua(anio: number): [number, number] {
  const a = anio % 19;
  const b = Math.floor(anio / 100);
  const c = anio % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return [mes, dia];
}

const fecha = (anio: number, mes: number, dia: number) =>
  `${anio}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;

export function festivosCuba(anio: number): string[] {
  const [mesPascua, diaPascua] = pascua(anio);
  const viernesSanto = new Date(Date.UTC(anio, mesPascua - 1, diaPascua - 2));
  return [
    fecha(anio, 1, 1),
    fecha(anio, 1, 2),
    fecha(anio, viernesSanto.getUTCMonth() + 1, viernesSanto.getUTCDate()),
    fecha(anio, 5, 1),
    fecha(anio, 7, 25),
    fecha(anio, 7, 26),
    fecha(anio, 7, 27),
    fecha(anio, 10, 10),
    fecha(anio, 12, 25),
    fecha(anio, 12, 31),
  ].sort();
}
