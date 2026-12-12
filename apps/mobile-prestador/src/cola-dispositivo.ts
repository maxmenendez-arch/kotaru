/**
 * La cola sin conexión en el teléfono (D-64, D-65): SQLite cifrada con SQLCipher y la clave en
 * Keystore/Keychain. En el simulador web, `cola-dispositivo.web.ts` (solo memoria, como la sesión).
 */
import { getRandomBytes } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import { abrirColaCifrada, type ColaAbierta } from './cola-cifrada';

export function abrirColaDelDispositivo(): Promise<ColaAbierta> {
  return abrirColaCifrada({
    almacenSeguro: {
      leer: (c) => SecureStore.getItemAsync(c),
      escribir: (c, v) => (v === null ? SecureStore.deleteItemAsync(c) : SecureStore.setItemAsync(c, v)),
    },
    aleatorio: (n) => getRandomBytes(n),
    abrir: (nombre) => SQLite.openDatabaseAsync(nombre),
    borrar: (nombre) => SQLite.deleteDatabaseAsync(nombre),
  });
}
