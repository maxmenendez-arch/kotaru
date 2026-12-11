import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * TOTP (RFC 6238): códigos de 6 dígitos que cambian cada 30 s, compatibles con Google
 * Authenticator, Aegis, FreeOTP, etc. Se acepta un paso de desfase hacia cada lado (relojes
 * de teléfonos sin hora de red, frecuente con apagones) y nunca dos veces el mismo paso.
 */

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const PASO_SEGUNDOS = 30;
export const DESFASE_PASOS = 1;

export function base32(datos: Buffer): string {
  let bits = 0;
  let valor = 0;
  let salida = '';
  for (const byte of datos) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      salida += ALFABETO[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) salida += ALFABETO[(valor << (5 - bits)) & 31];
  return salida;
}

export function desdeBase32(texto: string): Buffer {
  const limpio = texto.replace(/[\s=]/g, '').toUpperCase();
  let bits = 0;
  let valor = 0;
  const bytes: number[] = [];
  for (const c of limpio) {
    const i = ALFABETO.indexOf(c);
    if (i < 0) throw new Error('base32 inválido');
    valor = (valor << 5) | i;
    bits += 5;
    if (bits >= 8) {
      bytes.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export const nuevoSecretoTotp = (): string => base32(randomBytes(20));

export function codigoTotp(secretoBase32: string, paso: number): string {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(paso));
  const h = createHmac('sha1', desdeBase32(secretoBase32)).update(contador).digest();
  const desplazamiento = h[h.length - 1]! & 0x0f;
  const binario = h.readUInt32BE(desplazamiento) & 0x7fffffff;
  return String(binario % 1_000_000).padStart(6, '0');
}

export const pasoActual = (ahoraMs = Date.now()): number => Math.floor(ahoraMs / 1000 / PASO_SEGUNDOS);

/** Devuelve el paso que coincide (para guardarlo y no aceptarlo otra vez) o null. */
export function verificarTotp(
  secretoBase32: string,
  codigo: string,
  ultimoPasoUsado: number,
  ahoraMs = Date.now(),
): number | null {
  if (!/^\d{6}$/.test(codigo)) return null;
  const actual = pasoActual(ahoraMs);
  for (let d = -DESFASE_PASOS; d <= DESFASE_PASOS; d++) {
    const paso = actual + d;
    if (paso <= ultimoPasoUsado) continue;
    if (timingSafeEqual(Buffer.from(codigoTotp(secretoBase32, paso)), Buffer.from(codigo))) return paso;
  }
  return null;
}

export function uriOtpauth(secretoBase32: string, cuenta: string, emisor: string): string {
  const etiqueta = encodeURIComponent(`${emisor}:${cuenta}`);
  return `otpauth://totp/${etiqueta}?secret=${secretoBase32}&issuer=${encodeURIComponent(emisor)}&algorithm=SHA1&digits=6&period=${PASO_SEGUNDOS}`;
}
