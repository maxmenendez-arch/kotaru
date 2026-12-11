import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * Cifrado por campo para datos de salud, documentos y notas (sobre: «envelope encryption»).
 *
 * - Cada valor se cifra con su propia clave de datos (AES-256-GCM, 32 bytes al azar).
 * - Esa clave se guarda envuelta (cifrada) con la clave maestra E24_CLAVE_DATOS.
 * - El «contexto» (por ejemplo `paciente:<id>:alergias`) va como dato asociado: un valor
 *   cifrado no se puede copiar a otra fila u otro campo sin que el descifrado falle.
 * - Rotar la clave maestra no exige descifrar los datos: basta con reenvolver la clave de
 *   datos (`reenvolver`). Las claves anteriores se aceptan para leer mientras se rota.
 *
 * Formato (texto, cabe en una columna `text`):
 *   e24c1.<id de clave maestra>.<b64url(iv|etiqueta|clave envuelta)>.<b64url(iv|etiqueta|cifrado)>
 */

const PREFIJO = 'e24c1';
const IV = 12;
const ETIQUETA = 16;

export class ErrorCifrado extends Error {}

interface ClaveMaestra {
  id: string;
  clave: Buffer;
}

function claveDesdeHex(hex: string): ClaveMaestra {
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new ErrorCifrado('La clave maestra debe ser hex de 64 caracteres');
  const clave = Buffer.from(hex, 'hex');
  return { id: createHash('sha256').update(clave).digest('hex').slice(0, 8), clave };
}

function sellar(clave: Buffer, datos: Buffer, asociado: string): Buffer {
  const iv = randomBytes(IV);
  const c = createCipheriv('aes-256-gcm', clave, iv);
  c.setAAD(Buffer.from(asociado, 'utf8'));
  const cifrado = Buffer.concat([c.update(datos), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), cifrado]);
}

function abrir(clave: Buffer, sobre: Buffer, asociado: string): Buffer {
  if (sobre.length < IV + ETIQUETA) throw new ErrorCifrado('Valor cifrado demasiado corto');
  const d = createDecipheriv('aes-256-gcm', clave, sobre.subarray(0, IV));
  d.setAAD(Buffer.from(asociado, 'utf8'));
  d.setAuthTag(sobre.subarray(IV, IV + ETIQUETA));
  try {
    return Buffer.concat([d.update(sobre.subarray(IV + ETIQUETA)), d.final()]);
  } catch (error) {
    throw new ErrorCifrado('No se pudo descifrar: clave, contexto o datos alterados', { cause: error });
  }
}

export class Cifrador {
  private readonly actual: ClaveMaestra;
  private readonly anillo: Map<string, ClaveMaestra>;

  /** @param claveActualHex clave maestra vigente; @param anterioresHex claves que solo sirven para leer durante una rotación. */
  constructor(claveActualHex: string, anterioresHex: string[] = []) {
    this.actual = claveDesdeHex(claveActualHex);
    this.anillo = new Map([this.actual, ...anterioresHex.map(claveDesdeHex)].map((k) => [k.id, k]));
  }

  get idClaveActual(): string {
    return this.actual.id;
  }

  cifrar(texto: string, contexto: string): string {
    return this.cifrarBytes(Buffer.from(texto, 'utf8'), contexto);
  }

  /** Igual que `cifrar`, para archivos (documentos, fotos). */
  cifrarBytes(datos: Buffer, contexto: string): string {
    const claveDatos = randomBytes(32);
    const envuelta = sellar(this.actual.clave, claveDatos, `${PREFIJO}|${this.actual.id}|${contexto}`);
    const cifrado = sellar(claveDatos, datos, contexto);
    claveDatos.fill(0);
    return [PREFIJO, this.actual.id, envuelta.toString('base64url'), cifrado.toString('base64url')].join('.');
  }

  descifrar(valor: string, contexto: string): string {
    return this.descifrarBytes(valor, contexto).toString('utf8');
  }

  descifrarBytes(valor: string, contexto: string): Buffer {
    const { claveDatos } = this.desenvolver(valor, contexto);
    try {
      return abrir(claveDatos, Buffer.from(valor.split('.')[3]!, 'base64url'), contexto);
    } finally {
      claveDatos.fill(0);
    }
  }

  cifrarJson(valor: unknown, contexto: string): string {
    return this.cifrar(JSON.stringify(valor), contexto);
  }

  descifrarJson<T>(valor: string, contexto: string): T {
    return JSON.parse(this.descifrar(valor, contexto)) as T;
  }

  /** ¿Está cifrado con una clave maestra que no es la vigente? */
  necesitaReenvolver(valor: string): boolean {
    return valor.split('.')[1] !== this.actual.id;
  }

  /** Rotación: envuelve la clave de datos con la clave maestra vigente sin tocar el dato cifrado. */
  reenvolver(valor: string, contexto: string): string {
    if (!this.necesitaReenvolver(valor)) return valor;
    const { claveDatos } = this.desenvolver(valor, contexto);
    const envuelta = sellar(this.actual.clave, claveDatos, `${PREFIJO}|${this.actual.id}|${contexto}`);
    claveDatos.fill(0);
    return [PREFIJO, this.actual.id, envuelta.toString('base64url'), valor.split('.')[3]].join('.');
  }

  private desenvolver(valor: string, contexto: string): { claveDatos: Buffer } {
    const partes = valor.split('.');
    if (partes.length !== 4 || partes[0] !== PREFIJO) throw new ErrorCifrado('No es un valor cifrado de enfermera24');
    const [, idClave, envuelta] = partes as [string, string, string, string];
    const maestra = this.anillo.get(idClave);
    if (!maestra) throw new ErrorCifrado(`Falta la clave maestra ${idClave} en el anillo`);
    return {
      claveDatos: abrir(maestra.clave, Buffer.from(envuelta, 'base64url'), `${PREFIJO}|${idClave}|${contexto}`),
    };
  }
}

/** Contexto estándar: `<entidad>:<id>:<campo>`. */
export const contextoCampo = (entidad: string, id: string, campo: string): string => `${entidad}:${id}:${campo}`;
