import { describe, expect, it } from 'vitest';
import {
  abrirColaCifrada,
  CLAVE_CIFRADO_COLA,
  claveAleatoria,
  NOMBRE_BASE_COLA,
  obtenerClaveCola,
  pragmaClave,
  type BaseCerrable,
  type DependenciasCola,
} from './cola-cifrada';
import { almacenEnMemoria, almacenTolerante, type AlmacenSeguro } from './sesion';
import { ColaSincronizacion } from './sincronizacion';

type Sentencia = { run(...p: unknown[]): unknown; all(...p: unknown[]): unknown[] };
type BaseNode = { exec(sql: string): void; prepare(sql: string): Sentencia; close(): void };

const T0 = Date.parse('2026-12-12T12:00:00Z');
const TURNO = '7a1f0c5e-0000-4000-8000-000000000002';

let semilla = 0;
const aleatorio = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + ++semilla) % 256);

/**
 * Un SQLCipher de juguete sobre `node:sqlite`: cada archivo recuerda la clave con la que se creó y
 * leerlo con otra falla como en el teléfono («file is not a database»). El cifrado real lo pone
 * SQLCipher en el teléfono; aquí se prueba qué hace la app con la clave.
 */
async function sqlcipherDePrueba() {
  const modulo = 'node:sqlite';
  const { DatabaseSync } = (await import(/* @vite-ignore */ modulo)) as { DatabaseSync: new (r: string) => BaseNode };
  const dir = `/tmp/e24-cifrada-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const fs = 'node:fs';
  const { mkdirSync, rmSync, existsSync } = (await import(/* @vite-ignore */ fs)) as {
    mkdirSync(r: string, o: { recursive: boolean }): void;
    rmSync(r: string, o: { recursive?: boolean; force: boolean }): void;
    existsSync(r: string): boolean;
  };
  mkdirSync(dir, { recursive: true });
  const claves = new Map<string, string>();
  const abiertas = new Set<BaseNode>();
  let aperturas = 0;
  const abrir = async (nombre: string): Promise<BaseCerrable> => {
    aperturas += 1;
    const db = new DatabaseSync(`${dir}/${nombre}`);
    abiertas.add(db);
    let clave: string | null = null;
    const comprobar = () => {
      const delArchivo = claves.get(nombre);
      if (delArchivo === undefined && clave) claves.set(nombre, clave);
      else if (delArchivo !== clave) throw new Error('file is not a database');
    };
    return {
      execAsync: async (sql) => {
        const m = /^PRAGMA key = "x'([0-9a-f]+)'";$/.exec(sql);
        if (m) clave = m[1]!;
        else {
          comprobar();
          db.exec(sql);
        }
      },
      runAsync: async (sql, ...p) => {
        comprobar();
        return db.prepare(sql).run(...p);
      },
      getAllAsync: async <T>(sql: string, ...p: Array<string | number | null>) => {
        comprobar();
        return db
          .prepare(sql)
          .all(...p)
          .map((f) => ({ ...(f as object) }) as T);
      },
      closeAsync: async () => {
        abiertas.delete(db);
        db.close();
      },
    };
  };
  const borrar = async (nombre: string) => {
    for (const db of abiertas) db.close();
    abiertas.clear();
    claves.delete(nombre);
    rmSync(`${dir}/${nombre}`, { force: true });
  };
  return {
    abrir,
    borrar,
    claves,
    existe: (nombre: string) => existsSync(`${dir}/${nombre}`),
    aperturas: () => aperturas,
    limpiar: () => rmSync(dir, { recursive: true, force: true }),
  };
}

describe('clave de cifrado de la cola', () => {
  it('genera 32 bytes en hexadecimal y el PRAGMA solo acepta esa forma', () => {
    const c = claveAleatoria(() => new Uint8Array(32).fill(171));
    expect(c).toBe('ab'.repeat(32));
    expect(pragmaClave(c)).toBe(`PRAGMA key = "x'${'ab'.repeat(32)}'";`);
    expect(() => claveAleatoria(() => new Uint8Array(16))).toThrow();
    expect(() => pragmaClave('ab'.repeat(31))).toThrow();
    expect(() => pragmaClave(`${'ab'.repeat(31)}"'`)).toThrow();
    expect(() => pragmaClave('AB'.repeat(32))).toThrow();
  });

  it('guarda la clave en el almacén seguro, la reutiliza y reemplaza una dañada', async () => {
    const seguro = almacenEnMemoria();
    const a = await obtenerClaveCola(seguro, aleatorio);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await seguro.leer(CLAVE_CIFRADO_COLA)).toBe(a);
    expect(await obtenerClaveCola(seguro, aleatorio)).toBe(a);
    await seguro.escribir(CLAVE_CIFRADO_COLA, 'no-es-una-clave');
    const b = await obtenerClaveCola(seguro, aleatorio);
    expect(b).toMatch(/^[0-9a-f]{64}$/);
    expect(b).not.toBe(a);
  });

  it('sin almacén seguro que conserve la clave devuelve null (nunca una clave que se pierde)', async () => {
    const roto: AlmacenSeguro = {
      leer: async () => {
        throw new Error('sin Keystore');
      },
      escribir: async () => {
        throw new Error('sin Keystore');
      },
    };
    expect(await obtenerClaveCola(roto, aleatorio)).toBeNull();
    // El almacén tolerante se traga el fallo al escribir: se nota al volver a leer.
    expect(await obtenerClaveCola(almacenTolerante(roto), aleatorio)).toBeNull();
    const olvidadizo: AlmacenSeguro = { leer: async () => null, escribir: async () => undefined };
    expect(await obtenerClaveCola(olvidadizo, aleatorio)).toBeNull();
  });
});

describe('abrir la cola cifrada', () => {
  it('abre con la clave guardada y lo registrado sobrevive a cerrar la app', async () => {
    const sc = await sqlcipherDePrueba();
    const deps: DependenciasCola = { almacenSeguro: almacenEnMemoria(), aleatorio, abrir: sc.abrir, borrar: sc.borrar };
    const a = await abrirColaCifrada(deps);
    expect(a).toMatchObject({ persistente: true, reiniciada: false });
    const cola = new ColaSincronizacion(a.almacen, () => 'loc-1');
    await cola.registrar('checkin', TURNO, { codigo: '4821' }, T0);
    expect(sc.claves.get(NOMBRE_BASE_COLA)).toBe(await deps.almacenSeguro.leer(CLAVE_CIFRADO_COLA));

    const b = await abrirColaCifrada(deps); // la app se cerró y se volvió a abrir
    expect(b).toMatchObject({ persistente: true, reiniciada: false });
    const ops = await b.almacen.leer();
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ id: 'loc-1', tipo: 'checkin', estado: 'pendiente' });
    sc.limpiar();
  });

  it('con la clave perdida, la base ilegible se borra y empieza vacía, avisando', async () => {
    const sc = await sqlcipherDePrueba();
    const seguro = almacenEnMemoria();
    const deps: DependenciasCola = { almacenSeguro: seguro, aleatorio, abrir: sc.abrir, borrar: sc.borrar };
    const a = await abrirColaCifrada(deps);
    await new ColaSincronizacion(a.almacen, () => 'loc-1').registrar('checkin', TURNO, { codigo: '4821' }, T0);
    await seguro.escribir(CLAVE_CIFRADO_COLA, null); // teléfono restaurado sin el Keystore

    const b = await abrirColaCifrada(deps);
    expect(b).toMatchObject({ persistente: true, reiniciada: true });
    expect(await b.almacen.leer()).toEqual([]);
    expect(sc.claves.get(NOMBRE_BASE_COLA)).toBe(await seguro.leer(CLAVE_CIFRADO_COLA));
    sc.limpiar();
  });

  it('sin clave o sin poder abrir la base, la cola vive en memoria y nunca sin cifrar', async () => {
    const sc = await sqlcipherDePrueba();
    const olvidadizo: AlmacenSeguro = { leer: async () => null, escribir: async () => undefined };
    const a = await abrirColaCifrada({ almacenSeguro: olvidadizo, aleatorio, abrir: sc.abrir, borrar: sc.borrar });
    expect(a).toMatchObject({ persistente: false, motivo: 'sin_clave' });
    expect(sc.aperturas()).toBe(0);
    expect(sc.existe(NOMBRE_BASE_COLA)).toBe(false);

    const b = await abrirColaCifrada({
      almacenSeguro: almacenEnMemoria(),
      aleatorio,
      abrir: async () => {
        throw new Error('sin espacio');
      },
      borrar: sc.borrar,
    });
    expect(b).toMatchObject({ persistente: false, motivo: 'base_ilegible' });
    await new ColaSincronizacion(b.almacen, () => 'loc-1').registrar('checkout', TURNO, {}, T0);
    expect(await b.almacen.leer()).toHaveLength(1);
    sc.limpiar();
  });
});
