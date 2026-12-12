/**
 * Base cifrada de la cola sin conexión (F1-36, D-65). La especificación pide «datos sin conexión
 * cifrados»: en el teléfono, la cola vive en SQLite con SQLCipher (`useSQLCipher` en el plugin de
 * `expo-sqlite`) y la clave es aleatoria (32 bytes), propia de cada instalación y guardada en
 * Keystore/Keychain con `expo-secure-store`. Nunca se guarda nada sin cifrar: si no hay dónde guardar
 * la clave, la cola vive solo en memoria mientras la app está abierta y la pantalla lo dice.
 *
 * Este archivo no importa módulos nativos: recibe cómo abrir y borrar la base, el almacén seguro y la
 * fuente de bytes aleatorios, para probarlo con `node:sqlite`.
 */
import type { BaseSqlite } from './almacen-sqlite';
import { almacenSqlite } from './almacen-sqlite';
import type { AlmacenSeguro } from './sesion';
import { colaEnMemoria, type AlmacenCola } from './sincronizacion';

export const CLAVE_CIFRADO_COLA = 'e24.prestador.cola.clave';
export const NOMBRE_BASE_COLA = 'e24-cola.db';
const BYTES_CLAVE = 32;
const FORMA_CLAVE = /^[0-9a-f]{64}$/;

/** 32 bytes aleatorios en hexadecimal (64 caracteres en minúscula). */
export function claveAleatoria(aleatorio: (n: number) => Uint8Array): string {
  const b = aleatorio(BYTES_CLAVE);
  if (b.length !== BYTES_CLAVE) throw new Error('fuente aleatoria corta');
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** `PRAGMA key` con la clave en bruto (sin derivación): solo acepta 64 caracteres hexadecimales. */
export function pragmaClave(clave: string): string {
  if (!FORMA_CLAVE.test(clave)) throw new Error('clave de cifrado inválida');
  return `PRAGMA key = "x'${clave}'";`;
}

/**
 * La clave de esta instalación: la guardada si tiene la forma correcta; si no, una nueva. Devuelve
 * `null` si el almacén seguro no la conserva (se comprueba leyéndola otra vez): con una clave que no
 * sobrevive al reinicio, la base de mañana sería ilegible.
 */
export async function obtenerClaveCola(
  almacen: AlmacenSeguro,
  aleatorio: (n: number) => Uint8Array,
): Promise<string | null> {
  try {
    const guardada = await almacen.leer(CLAVE_CIFRADO_COLA);
    if (guardada && FORMA_CLAVE.test(guardada)) return guardada;
    const nueva = claveAleatoria(aleatorio);
    await almacen.escribir(CLAVE_CIFRADO_COLA, nueva);
    return (await almacen.leer(CLAVE_CIFRADO_COLA)) === nueva ? nueva : null;
  } catch {
    return null;
  }
}

export type BaseCerrable = BaseSqlite & { closeAsync?(): Promise<void> };

export interface DependenciasCola {
  almacenSeguro: AlmacenSeguro;
  aleatorio: (n: number) => Uint8Array;
  abrir(nombre: string): Promise<BaseCerrable>;
  borrar(nombre: string): Promise<void>;
}

export type MotivoSinCifrar = 'sin_clave' | 'base_ilegible';

export interface ColaAbierta {
  almacen: AlmacenCola;
  /** true: SQLite cifrada en el teléfono. false: solo memoria (se pierde al cerrar la app). */
  persistente: boolean;
  /** La base anterior no se pudo leer con la clave guardada y se empezó una vacía. */
  reiniciada: boolean;
  motivo?: MotivoSinCifrar;
}

async function abrirConClave(deps: DependenciasCola, clave: string): Promise<BaseCerrable> {
  const db = await deps.abrir(NOMBRE_BASE_COLA);
  try {
    await db.execAsync(pragmaClave(clave));
    // Con una clave que no es la suya, SQLCipher falla aquí («file is not a database»).
    await db.getAllAsync('SELECT count(*) AS n FROM sqlite_master');
    return db;
  } catch (e) {
    await db.closeAsync?.().catch(() => undefined);
    throw e;
  }
}

/**
 * Abre la cola del teléfono. Si la base existe pero no se puede leer con la clave guardada (la clave
 * se perdió al restaurar el teléfono, por ejemplo), lo que contiene ya es ilegible para siempre: se
 * borra y se empieza una base vacía, y la app lo avisa. Si ni así se puede, la cola vive en memoria.
 */
export async function abrirColaCifrada(deps: DependenciasCola): Promise<ColaAbierta> {
  const clave = await obtenerClaveCola(deps.almacenSeguro, deps.aleatorio);
  if (!clave) return { almacen: colaEnMemoria(), persistente: false, reiniciada: false, motivo: 'sin_clave' };
  try {
    return { almacen: await almacenSqlite(await abrirConClave(deps, clave)), persistente: true, reiniciada: false };
  } catch {
    try {
      await deps.borrar(NOMBRE_BASE_COLA);
      return { almacen: await almacenSqlite(await abrirConClave(deps, clave)), persistente: true, reiniciada: true };
    } catch {
      return { almacen: colaEnMemoria(), persistente: false, reiniciada: false, motivo: 'base_ilegible' };
    }
  }
}
