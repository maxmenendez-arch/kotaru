/** Une nombres de clase, saltando los vacíos. */
export function clases(...nombres: Array<string | false | null | undefined>): string {
  return nombres.filter(Boolean).join(' ');
}
