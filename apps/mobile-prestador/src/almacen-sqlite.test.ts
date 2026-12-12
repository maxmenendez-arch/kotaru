import { describe, expect, it } from 'vitest';
import { almacenSqlite, type BaseSqlite } from './almacen-sqlite';
import { ColaSincronizacion, type Enviar } from './sincronizacion';

type Sentencia = { run(...p: unknown[]): unknown; all(...p: unknown[]): unknown[] };
type BaseNode = { exec(sql: string): void; prepare(sql: string): Sentencia; close(): void };

/** `node:sqlite` con la forma de `expo-sqlite` (el mismo SQL que corre en el teléfono). */
async function baseDePrueba(ruta = ':memory:'): Promise<BaseSqlite & { cerrar(): void }> {
  const modulo = 'node:sqlite';
  const { DatabaseSync } = (await import(/* @vite-ignore */ modulo)) as { DatabaseSync: new (r: string) => BaseNode };
  const db = new DatabaseSync(ruta);
  return {
    execAsync: async (sql) => db.exec(sql),
    runAsync: async (sql, ...p) => db.prepare(sql).run(...p),
    getAllAsync: async <T>(sql: string, ...p: Array<string | number | null>) =>
      db
        .prepare(sql)
        .all(...p)
        .map((f) => ({ ...(f as object) }) as T),
    cerrar: () => db.close(),
  };
}

const T0 = Date.parse('2026-12-11T12:00:00Z');
const TURNO = '7a1f0c5e-0000-4000-8000-000000000002';

describe('almacén SQLite de la cola', () => {
  it('guarda, actualiza por id sin tocar el contenido y sobrevive a cerrar y abrir la base', async () => {
    const ruta = `/tmp/e24-cola-${process.pid}-${Date.now()}.db`;
    let db = await baseDePrueba(ruta);
    let n = 0;
    const cola = new ColaSincronizacion(await almacenSqlite(db), () => `loc-${++n}`);
    await cola.registrar('checkin', TURNO, { codigo: '4821', ubicacion: { lat: 23.1, lon: -82.4 } }, T0);
    await cola.registrar('bitacora', TURNO, { tipo: 'nota', datos: { texto: 'ñandú y tildes: sí' } }, T0 + 1000);
    const sinRed: Enviar = async () => {
      throw Object.assign(new Error('x'), {});
    };
    await cola.sincronizar(sinRed, T0 + 2000);
    db.cerrar();

    // La app se cerró (o se apagó el teléfono): al abrir, la cola sigue ahí, en orden.
    db = await baseDePrueba(ruta);
    const almacen = await almacenSqlite(db);
    const ops = await almacen.leer();
    expect(ops.map((o) => [o.id, o.tipo, o.estado, o.intentos])).toEqual([
      ['loc-1', 'checkin', 'pendiente', 1],
      ['loc-2', 'bitacora', 'pendiente', 0],
    ]);
    expect(ops[0]!.cuerpo).toEqual({
      codigo: '4821',
      ubicacion: { lat: 23.1, lon: -82.4 },
      registradoEn: new Date(T0).toISOString(),
    });
    expect((ops[1]!.cuerpo.datos as { texto: string }).texto).toBe('ñandú y tildes: sí');

    // Actualizar el estado no cambia lo registrado.
    await almacen.guardar([{ ...ops[0]!, estado: 'enviada', enviadaEn: T0 + 5000, cuerpo: { otro: 1 } }]);
    const [a] = await almacen.leer();
    expect(a).toMatchObject({ estado: 'enviada', enviadaEn: T0 + 5000, cuerpo: { codigo: '4821' } });
    expect(a).not.toHaveProperty('error');

    // Cerrar sesión borra todo del teléfono.
    await almacen.vaciar();
    expect(await almacen.leer()).toEqual([]);
    db.cerrar();
  });

  it('un lote que falla a mitad no deja nada a medias', async () => {
    const db = await baseDePrueba();
    const almacen = await almacenSqlite(db);
    const buena = {
      id: 'a',
      orden: 1,
      tipo: 'checkin' as const,
      turnoId: TURNO,
      cuerpo: {},
      creadaEn: T0,
      estado: 'pendiente' as const,
      intentos: 0,
    };
    const mala = { ...buena, id: 'b', orden: 2, estado: 'otro' as unknown as 'pendiente' };
    await expect(almacen.guardar([buena, mala])).rejects.toThrow();
    expect(await almacen.leer()).toEqual([]);
    await almacen.guardar([buena]);
    expect((await almacen.leer()).length).toBe(1);
    db.cerrar();
  });
});
