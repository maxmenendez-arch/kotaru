import { z } from 'zod';

/*
 * Lectura del registro de auditoría (F1-34, D-63). Reglas puras: filtros, enmascarado de datos
 * sensibles y resumen de la cadena de hashes. La tabla es inmutable y encadenada (migración 0001).
 */

const nombre = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{0,59}$/);

export const LIMITE_POR_DEFECTO = 50;
export const LIMITE_MAXIMO = 100;

export const filtroAuditoria = z
  .object({
    entidad: nombre.optional(),
    accion: nombre.optional(),
    entidadId: z.string().trim().min(1).max(80).optional(),
    actor: z.uuid().optional(),
    desde: z.iso.datetime({ offset: true }).optional(),
    hasta: z.iso.datetime({ offset: true }).optional(),
    /** Cursor: devuelve las entradas con id menor que este (la página siguiente). */
    antesDe: z.coerce.number().int().positive().optional(),
    limite: z.coerce.number().int().min(1).max(LIMITE_MAXIMO).optional(),
  })
  .strict();

export type FiltroAuditoria = z.infer<typeof filtroAuditoria>;

/** Claves cuyo valor nunca se devuelve en claro: contacto, identidad, salud, credenciales y direcciones. */
const CLAVE_SENSIBLE =
  /(telefono|phone|email|correo|documento|carnet|pasaporte|identidad|contrasena|password|clave_?secreta|secreto|token|otp|codigo_?verificacion|direccion|domicilio|salud|diagnostico|medicacion|alergia|tarjeta|cuenta_?bancaria|iban)/i;

export const OCULTO = '•••';

/** Copia del valor con las claves sensibles tapadas (a cualquier profundidad). Lo demás, tal cual. */
export function enmascarar(valor: unknown, profundidad = 0): unknown {
  if (valor === null || typeof valor !== 'object') return valor;
  if (profundidad > 8) return OCULTO;
  if (Array.isArray(valor)) return valor.map((v) => enmascarar(v, profundidad + 1));
  const salida: Record<string, unknown> = {};
  for (const [clave, v] of Object.entries(valor)) {
    salida[clave] =
      CLAVE_SENSIBLE.test(clave) && v !== null && v !== undefined ? OCULTO : enmascarar(v, profundidad + 1);
  }
  return salida;
}

/** La IP solo a medias: IPv4 con los dos primeros números, IPv6 con los dos primeros grupos. */
export function enmascararIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const limpia = ip.replace(/\/\d+$/, '');
  const v4 = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/i.exec(limpia);
  if (v4) return `${v4[1]}.${v4[2]}.x.x`;
  if (limpia.includes(':')) {
    const grupos = limpia.split(':').filter((g) => g !== '');
    return `${grupos.slice(0, 2).join(':')}:…`;
  }
  return OCULTO;
}

/** Comienzo del hash en hexadecimal (12 caracteres), para reconocer la entrada sin ocupar la pantalla. */
export function resumenHash(hash: Buffer | null | undefined): string | null {
  return hash ? hash.toString('hex').slice(0, 12) : null;
}

/** Rango de fechas válido (si se dan las dos, desde antes que hasta). */
export function rangoValido(f: Pick<FiltroAuditoria, 'desde' | 'hasta'>): boolean {
  if (f.desde && f.hasta) return Date.parse(f.desde) < Date.parse(f.hasta);
  return true;
}
