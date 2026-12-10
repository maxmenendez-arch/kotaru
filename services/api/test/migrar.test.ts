import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/db/migrar';

/**
 * Necesita un Postgres de pruebas: `pnpm pg:local` lo arranca y exporta DATABASE_URL_PRUEBAS.
 * Sin él, la prueba se salta (y la pasada nocturna lo anota como fallo de entorno).
 */
const url = process.env.DATABASE_URL_PRUEBAS;
const carpeta = join(__dirname, '..', 'migraciones');

describe.skipIf(!url)('migraciones', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  });

  afterAll(async () => {
    await pool.end();
  });

  it('aplica todo la primera vez y nada la segunda', async () => {
    const primera = await migrar(pool, carpeta);
    expect(primera.aplicadas).toContain('0001_base.sql');
    const segunda = await migrar(pool, carpeta);
    expect(segunda.aplicadas).toEqual([]);
  });

  it('encadena la auditoría y no deja modificarla', async () => {
    await pool.query(`INSERT INTO auditoria (accion, entidad, entidad_id) VALUES ('crear', 'prueba', '1')`);
    await pool.query(`INSERT INTO auditoria (accion, entidad, entidad_id) VALUES ('cambiar', 'prueba', '1')`);
    const { rows } = await pool.query<{ hash: Buffer; hash_anterior: Buffer | null }>(
      'SELECT hash, hash_anterior FROM auditoria ORDER BY id',
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]!.hash_anterior).toBeNull();
    expect(rows[1]!.hash_anterior?.equals(rows[0]!.hash)).toBe(true);
    await expect(pool.query(`UPDATE auditoria SET accion = 'otra'`)).rejects.toThrow(/solo inserción/);
    await expect(pool.query('DELETE FROM auditoria')).rejects.toThrow(/solo inserción/);
  });
});
