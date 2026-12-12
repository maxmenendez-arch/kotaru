import { EventEmitter } from 'node:events';
import { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { mensajeSeguro, registroEspaciado, vigilarConexiones } from '../src/comun/conexiones';

const registro = () => {
  const lineas: string[] = [];
  return { lineas, warn: (m: string) => void lineas.push(m) };
};

describe('errores de las conexiones de fondo (F1-39)', () => {
  it('el mensaje no lleva la URL de conexión (ni su contraseña) ni saltos de línea', () => {
    const m = mensajeSeguro(
      new Error('connect ECONNREFUSED postgres://e24:secreto123@db:5432/e24\nmás\tdetalle redis://:otra@redis:6379'),
    );
    expect(m).not.toContain('secreto123');
    expect(m).not.toContain('otra@');
    expect(m).toContain('postgres://…');
    expect(m).toContain('redis://…');
    expect(m).not.toMatch(/[\n\t]/);
    expect(mensajeSeguro('x'.repeat(500))).toHaveLength(200);
    expect(mensajeSeguro(42)).toBe('42');
  });

  it('registra como mucho una línea por intervalo y cuenta las calladas', () => {
    const r = registro();
    let t = 0;
    const avisar = registroEspaciado(r, 60_000, () => t);
    avisar('uno');
    t = 1_000;
    avisar('dos');
    avisar('tres');
    t = 61_000;
    avisar('cuatro');
    t = 200_000;
    avisar('cinco');
    expect(r.lineas).toEqual(['uno', 'cuatro (y 2 más sin registrar)', 'cinco']);
  });

  it('con oyente, un error del pool o de Redis no tira el proceso y se registra sin secretos', () => {
    const r = registro();
    const pool = new EventEmitter();
    const redis = new EventEmitter();
    vigilarConexiones('worker', { pool, redis }, r);
    // Sin oyente, `emit('error')` lanzaría la excepción (así se caía el worker al reiniciar).
    expect(() => pool.emit('error', new Error('terminating connection due to administrator command'))).not.toThrow();
    expect(() => redis.emit('error', new Error('connect ECONNREFUSED redis://:clave@redis:6379'))).not.toThrow();
    expect(r.lineas).toEqual([
      'worker: se perdió una conexión de Postgres (terminating connection due to administrator command); se abrirá otra al usarla',
      'worker: error de Redis (connect ECONNREFUSED redis://…); reintentando',
    ]);
    expect(() => new EventEmitter().emit('error', new Error('sin oyente'))).toThrow('sin oyente');
  });

  const url = process.env.DATABASE_URL_PRUEBAS;
  it.skipIf(!url)('con Postgres: si cortan una conexión ociosa, se registra y el pool sigue respondiendo', async () => {
    const r = registro();
    const pool = new Pool({ connectionString: url, max: 2 });
    vigilarConexiones('api', { pool }, r);
    try {
      const cliente = await pool.connect();
      const { rows } = await cliente.query<{ pid: number }>('select pg_backend_pid() as pid');
      cliente.release(); // queda ociosa en el pool
      const otra = new Pool({ connectionString: url, max: 1 });
      await otra.query('select pg_terminate_backend($1)', [rows[0]!.pid]);
      await otra.end();
      for (let i = 0; i < 50 && r.lineas.length === 0; i++) await new Promise((s) => setTimeout(s, 20));
      expect(r.lineas).toHaveLength(1);
      expect(r.lineas[0]!).toMatch(/^api: se perdió una conexión de Postgres \(.+\); se abrirá otra al usarla$/);
      const { rows: ok } = await pool.query<{ uno: number }>('select 1 as uno');
      expect(ok[0]!.uno).toBe(1);
    } finally {
      await pool.end();
    }
  });
});
