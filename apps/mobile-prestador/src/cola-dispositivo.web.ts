/**
 * Simulador web: sin almacén seguro ni SQLCipher, la cola vive solo en memoria (como la sesión, D-40).
 * Nunca en localStorage ni IndexedDB sin cifrar.
 */
import type { ColaAbierta } from './cola-cifrada';
import { colaEnMemoria } from './sincronizacion';

export async function abrirColaDelDispositivo(): Promise<ColaAbierta> {
  return { almacen: colaEnMemoria(), persistente: false, reiniciada: false };
}
