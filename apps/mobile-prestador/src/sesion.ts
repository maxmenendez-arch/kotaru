/**
 * Dónde se guarda el token de renovación. En Android e iOS, `expo-secure-store` (Keystore y
 * Keychain); en el simulador web no hay almacén seguro, así que la sesión vive solo en memoria
 * (nunca en localStorage). La app no guarda el token de acceso (15 min) fuera de memoria.
 */
export interface AlmacenSeguro {
  leer(clave: string): Promise<string | null>;
  escribir(clave: string, valor: string | null): Promise<void>;
}

export const CLAVE_RENOVACION = 'e24.prestador.renovacion';

export function almacenEnMemoria(): AlmacenSeguro {
  const datos = new Map<string, string>();
  return {
    leer: async (c) => datos.get(c) ?? null,
    escribir: async (c, v) => {
      if (v === null) datos.delete(c);
      else datos.set(c, v);
    },
  };
}

/** Un almacén que falla (dispositivo sin Keystore, datos borrados) nunca rompe la app. */
export function almacenTolerante(base: AlmacenSeguro): AlmacenSeguro {
  return {
    leer: async (c) => {
      try {
        return await base.leer(c);
      } catch {
        return null;
      }
    },
    escribir: async (c, v) => {
      try {
        await base.escribir(c, v);
      } catch {
        /* sin almacén: la sesión dura lo que la app abierta */
      }
    },
  };
}
