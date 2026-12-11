import { z } from 'zod';

/**
 * Teléfonos cubanos (+53) y extranjeros en formato E.164. Se aceptan espacios, guiones,
 * puntos, paréntesis y el prefijo 00; se guardan normalizados (`+5351234567`).
 * En Cuba se aceptan 8 dígitos tras el +53 (móviles y fijos con su prefijo de zona).
 */
export function normalizarTelefono(entrada: string): string | null {
  let t = entrada.trim().replace(/[\s\-().]/g, '');
  if (t.startsWith('00')) t = `+${t.slice(2)}`;
  // Un móvil cubano escrito sin prefijo de país (8 dígitos empezando por 5 o 6).
  if (/^[56]\d{7}$/.test(t)) t = `+53${t}`;
  if (!/^\+[1-9]\d{6,14}$/.test(t)) return null;
  if (t.startsWith('+53') && !/^\+53\d{8}$/.test(t)) return null;
  return t;
}

export const telefono = z.string().transform((valor, ctx) => {
  const normal = normalizarTelefono(valor);
  if (!normal) {
    ctx.addIssue({ code: 'custom', message: 'Teléfono no válido' });
    return z.NEVER;
  }
  return normal;
});

export const esCubano = (e164: string): boolean => e164.startsWith('+53');
