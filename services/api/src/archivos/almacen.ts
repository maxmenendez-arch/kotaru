import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import type { Cifrador } from '../cripto/cifrado';

export type TipoMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
export const TAMANO_MAXIMO = 5 * 1024 * 1024;

/** El tipo real se decide por los primeros bytes, no por lo que diga el cliente. */
export function detectarTipo(b: Buffer): TipoMime | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'image/png';
  if (
    b.length >= 12 &&
    b.subarray(0, 4).toString('latin1') === 'RIFF' &&
    b.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}

/**
 * Archivos cifrados en disco (documentos de verificación, fotos). Cada archivo va cifrado con
 * su propia clave de datos y su contexto (`documento:<id>`); en la base solo quedan la ruta y la
 * huella. Nunca se sirven directamente: solo por enlace firmado de pocos minutos. D-24.
 */
export class Almacen {
  constructor(
    private readonly raiz: string,
    private readonly cifrador: Cifrador,
  ) {
    mkdirSync(raiz, { recursive: true, mode: 0o700 });
  }

  guardar(id: string, datos: Buffer): { ruta: string; sha256: string; tamano: number } {
    const ruta = join(new Date().toISOString().slice(0, 7), `${id}.e24`);
    const completa = this.completa(ruta);
    mkdirSync(dirname(completa), { recursive: true, mode: 0o700 });
    writeFileSync(completa, this.cifrador.cifrarBytes(datos, `documento:${id}`), { mode: 0o600 });
    return { ruta, sha256: createHash('sha256').update(datos).digest('hex'), tamano: datos.length };
  }

  leer(id: string, ruta: string): Buffer {
    return this.cifrador.descifrarBytes(readFileSync(this.completa(ruta), 'utf8'), `documento:${id}`);
  }

  borrar(ruta: string): void {
    rmSync(this.completa(ruta), { force: true });
  }

  private completa(ruta: string): string {
    const completa = normalize(join(this.raiz, ruta));
    if (!completa.startsWith(normalize(this.raiz))) throw new Error('Ruta fuera del almacén');
    return completa;
  }
}

/** Enlaces firmados de corta duración para ver un documento. */
export class Enlaces {
  private readonly clave: Buffer;
  constructor(secreto: string) {
    this.clave = createHmac('sha256', 'e24-enlaces').update(secreto).digest();
  }

  firmar(id: string, expiraSegundos: number): string {
    return createHmac('sha256', this.clave).update(`${id}|${expiraSegundos}`).digest('base64url');
  }

  valido(id: string, expiraSegundos: number, firma: string, ahoraSegundos = Math.floor(Date.now() / 1000)): boolean {
    if (!Number.isInteger(expiraSegundos) || expiraSegundos < ahoraSegundos) return false;
    const esperada = Buffer.from(this.firmar(id, expiraSegundos));
    const recibida = Buffer.from(firma);
    return esperada.length === recibida.length && timingSafeEqual(esperada, recibida);
  }
}

/**
 * Cabeceras para servir un documento subido desde el mismo origen (F1-39, ASVS 12.5, A-05):
 * las fotos se ven en el navegador aisladas con `sandbox` (sin scripts, sin origen, sin
 * formularios); los PDF se descargan como adjunto, porque el visor de PDF del navegador no
 * funciona aislado y así ningún contenido del archivo corre en el origen del sitio.
 */
export function cabecerasArchivo(tipoMime: string, id: string): Record<string, string> {
  const seguro = id.replace(/[^0-9A-Za-z-]/g, '').slice(0, 64) || 'documento';
  if (tipoMime === 'application/pdf') {
    return {
      'content-disposition': `attachment; filename="documento-${seguro}.pdf"`,
      'content-security-policy': "default-src 'none'; sandbox",
    };
  }
  return {
    'content-disposition': 'inline',
    'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
  };
}
