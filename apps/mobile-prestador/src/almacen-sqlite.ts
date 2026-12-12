/**
 * Almacén de la cola sin conexión en SQLite (D-64). Se escribe contra el mínimo de la API de
 * `expo-sqlite` (`SQLiteDatabase`: `execAsync`, `runAsync`, `getAllAsync`) para no atar este archivo
 * al módulo nativo: en el teléfono se le pasa `await SQLite.openDatabaseAsync('e24-cola.db')`; en las
 * pruebas, `node:sqlite` con el mismo SQL. Cada `guardar` va en una transacción: o se guarda todo el
 * lote o nada, así un apagón a mitad no deja una operación a medias.
 */
import type { AlmacenCola, EstadoOperacion, Operacion, TipoOperacion } from './sincronizacion';

type Valor = string | number | null;

export interface BaseSqlite {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: Valor[]): Promise<unknown>;
  getAllAsync<T>(sql: string, ...params: Valor[]): Promise<T[]>;
}

interface Fila {
  id: string;
  orden: number;
  tipo: string;
  turno_id: string;
  cuerpo: string;
  creada_en: number;
  estado: string;
  intentos: number;
  enviada_en: number | null;
  error: string | null;
}

export const ESQUEMA_COLA = `
CREATE TABLE IF NOT EXISTS cola_operacion (
  id TEXT PRIMARY KEY NOT NULL,
  orden INTEGER NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('checkin', 'checkout', 'bitacora')),
  turno_id TEXT NOT NULL,
  cuerpo TEXT NOT NULL,
  creada_en INTEGER NOT NULL,
  estado TEXT NOT NULL CHECK (estado IN ('pendiente', 'enviada', 'rechazada')),
  intentos INTEGER NOT NULL DEFAULT 0,
  enviada_en INTEGER,
  error TEXT
);
CREATE INDEX IF NOT EXISTS cola_operacion_estado ON cola_operacion (estado, orden);
`;

const deFila = (f: Fila): Operacion => ({
  id: f.id,
  orden: f.orden,
  tipo: f.tipo as TipoOperacion,
  turnoId: f.turno_id,
  cuerpo: JSON.parse(f.cuerpo) as Record<string, unknown>,
  creadaEn: f.creada_en,
  estado: f.estado as EstadoOperacion,
  intentos: f.intentos,
  ...(f.enviada_en !== null ? { enviadaEn: f.enviada_en } : {}),
  ...(f.error !== null ? { error: f.error } : {}),
});

export async function almacenSqlite(db: BaseSqlite): Promise<AlmacenCola> {
  await db.execAsync(ESQUEMA_COLA);
  return {
    leer: async () => (await db.getAllAsync<Fila>('SELECT * FROM cola_operacion ORDER BY orden')).map(deFila),
    guardar: async (ops) => {
      if (!ops.length) return;
      await db.execAsync('BEGIN IMMEDIATE');
      try {
        for (const o of ops)
          await db.runAsync(
            `INSERT INTO cola_operacion (id, orden, tipo, turno_id, cuerpo, creada_en, estado, intentos, enviada_en, error)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (id) DO UPDATE SET estado = excluded.estado, intentos = excluded.intentos,
               enviada_en = excluded.enviada_en, error = excluded.error`,
            o.id,
            o.orden,
            o.tipo,
            o.turnoId,
            JSON.stringify(o.cuerpo),
            o.creadaEn,
            o.estado,
            o.intentos,
            o.enviadaEn ?? null,
            o.error ?? null,
          );
        await db.execAsync('COMMIT');
      } catch (e) {
        await db.execAsync('ROLLBACK');
        throw e;
      }
    },
    vaciar: async () => {
      await db.execAsync('DELETE FROM cola_operacion; VACUUM;');
    },
  };
}
