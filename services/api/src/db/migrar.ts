import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool } from 'pg';

/** Candado consultivo de Postgres para que dos procesos no migren a la vez. */
const CANDADO_MIGRACIONES = 724_724;

export interface ResultadoMigracion {
  aplicadas: string[];
  yaEstaban: number;
}

/** Busca la carpeta de migraciones tanto en desarrollo (src/..) como en el paquete desplegado. */
export function carpetaMigraciones(preferida?: string): string {
  const candidatas = [
    preferida,
    join(__dirname, 'migraciones'),
    join(__dirname, '..', 'migraciones'),
    join(__dirname, '..', '..', 'migraciones'),
  ];
  for (const c of candidatas) if (c && existsSync(c)) return c;
  throw new Error('No encuentro la carpeta de migraciones');
}

/**
 * Aplica, en orden, los archivos NNNN_nombre.sql que falten. Cada migración va en su
 * propia transacción. Una migración ya aplicada es inmutable: si su contenido cambió,
 * se detiene (hay que escribir una migración nueva, nunca editar una vieja).
 */
export async function migrar(pool: Pool, carpeta: string): Promise<ResultadoMigracion> {
  const cliente = await pool.connect();
  try {
    await cliente.query('SELECT pg_advisory_lock($1)', [CANDADO_MIGRACIONES]);
    await cliente.query(`CREATE TABLE IF NOT EXISTS esquema_migraciones (
      nombre text PRIMARY KEY,
      sha256 text NOT NULL,
      aplicada_en timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await cliente.query<{ nombre: string; sha256: string }>(
      'SELECT nombre, sha256 FROM esquema_migraciones',
    );
    const previas = new Map(rows.map((r) => [r.nombre, r.sha256]));
    const archivos = readdirSync(carpeta)
      .filter((f) => /^\d{4}_[\w-]+\.sql$/.test(f))
      .sort();
    const aplicadas: string[] = [];
    for (const archivo of archivos) {
      const sql = readFileSync(join(carpeta, archivo), 'utf8');
      const huella = createHash('sha256').update(sql).digest('hex');
      const previa = previas.get(archivo);
      if (previa) {
        if (previa !== huella)
          throw new Error(`La migración ${archivo} cambió después de aplicarse; crea una nueva en su lugar`);
        continue;
      }
      await cliente.query('BEGIN');
      try {
        await cliente.query(sql);
        await cliente.query('INSERT INTO esquema_migraciones (nombre, sha256) VALUES ($1, $2)', [archivo, huella]);
        await cliente.query('COMMIT');
        aplicadas.push(archivo);
      } catch (error) {
        await cliente.query('ROLLBACK');
        throw new Error(`Falló la migración ${archivo}: ${(error as Error).message}`, { cause: error });
      }
    }
    return { aplicadas, yaEstaban: previas.size };
  } finally {
    await cliente.query('SELECT pg_advisory_unlock($1)', [CANDADO_MIGRACIONES]).catch(() => undefined);
    cliente.release();
  }
}
