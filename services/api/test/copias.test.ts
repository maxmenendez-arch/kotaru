import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { comprobar, CopiasServicio, errorSeguro, restaurar, urlConBase } from '../src/copias/copias.servicio';
import { copiasABorrar, fechaDeCopia, nombreCopia } from '../src/copias/retencion';
import { type Cifrador, contextoCampo } from '../src/cripto/cifrado';
import { CIFRADOR } from '../src/db/tokens';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;

describe('copias: retención y nombres', () => {
  it('nombre por día y solo esos archivos cuentan como copias', () => {
    expect(nombreCopia('2026-12-12')).toBe('e24-2026-12-12.copia');
    expect(() => nombreCopia('12/12/2026')).toThrow();
    expect(fechaDeCopia('e24-2026-12-12.copia')).toBe('2026-12-12');
    expect(fechaDeCopia('.e24-2026-12-12.copia.tmp')).toBeNull();
    expect(fechaDeCopia('notas.txt')).toBeNull();
  });

  it('guarda los últimos 7 días y los domingos de las últimas 5 semanas', () => {
    // 2026-12-12 es sábado; 06/12, 29/11, 22/11, 15/11, 08/11 y 01/11 son domingos.
    const dias = Array.from({ length: 45 }, (_, i) =>
      new Date(Date.UTC(2026, 11, 12) - i * 86_400_000).toISOString().slice(0, 10),
    );
    const nombres = [...dias.map(nombreCopia), 'notas.txt', '.e24-2026-12-12.copia.tmp'];
    const borrar = copiasABorrar(nombres, '2026-12-12');
    const quedan = nombres.filter((n) => !borrar.includes(n)).map((n) => fechaDeCopia(n) ?? n);
    expect(quedan).toEqual([
      '2026-12-12',
      '2026-12-11',
      '2026-12-10',
      '2026-12-09',
      '2026-12-08',
      '2026-12-07',
      '2026-12-06',
      '2026-11-29',
      '2026-11-22',
      '2026-11-15',
      '2026-11-08',
      'notas.txt',
      '.e24-2026-12-12.copia.tmp',
    ]);
  });

  it('los errores se resumen sin valores de filas ni URL de conexión', () => {
    const pg = Object.assign(new Error('invalid input syntax for type uuid: "Caridad"'), { code: '22P02' });
    expect(errorSeguro(pg)).toBe('error 22P02 de Postgres');
    expect(errorSeguro(new Error('connect fallo postgres://e24:secreta@db:5432/e24'))).toBe('connect fallo <url>');
    expect(urlConBase('postgres://e24:x@db:5432/e24', 'e24_restauracion')).toBe(
      'postgres://e24:x@db:5432/e24_restauracion',
    );
  });
});

describe.skipIf(!url)('copias de seguridad con prueba de restauración (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  let copias: CopiasServicio;
  let cifrador: Cifrador;
  const dir = mkdtempSync(join(tmpdir(), 'e24-copias-prueba-'));
  const ids: Record<string, string> = {};
  let token = '';

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({
      NODE_ENV: 'test',
      DATABASE_URL: url!,
      E24_SECRETO_JWT: 'c'.repeat(48),
      E24_COPIAS_DIR: dir,
      E24_COPIAS_BASE_PRUEBA: 'e24_restauracion_pruebas',
    });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    copias = app.get(CopiasServicio);
    cifrador = app.get<Cifrador>(CIFRADOR);

    // Datos con tipos delicados: numeric, bytea (hash de la sesión), arrays, jsonb, timestamptz y cifrado.
    const u = await pool.query<{ id: string }>(
      `INSERT INTO usuario (roles, telefono) VALUES ('{cliente}', '+5351234567') RETURNING id`,
    );
    ids.ana = u.rows[0]!.id;
    await pool.query('INSERT INTO cliente (usuario_id, creditos_usd) VALUES ($1, 12.34)', [ids.ana]);
    token = (await app.get(SesionesServicio).abrir(ids.ana!, ['cliente'])).acceso;
    const p = await app.inject({
      method: 'POST',
      url: '/api/v1/pacientes',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        nombre: 'Caridad Pérez',
        anioNacimiento: 1940,
        sexo: 'mujer',
        salud: { movilidad: 'encamado', alergias: 'Penicilina' },
        consentimiento: { otorgadoPor: 'Ana Pérez', parentesco: 'hija' },
      },
    });
    expect(p.statusCode).toBe(201);
    ids.paciente = p.json().id;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('la copia diaria se cifra, se restaura en una base aparte y se comprueba tabla por tabla', async () => {
    const r = await copias.copiaDiaria('2026-12-12');
    expect(r).toMatchObject({ archivo: 'e24-2026-12-12.copia', restauracion: 'ok', borradas: [] });
    expect(r.error).toBeUndefined();
    expect(r.tablas).toBeGreaterThan(30);
    expect(r.filas).toBeGreaterThan(20); // provincias, municipios, catálogo y cuentas sembrados

    const ruta = join(dir, 'e24-2026-12-12.copia');
    expect(statSync(ruta).mode & 0o777).toBe(0o600);
    const contenido = readFileSync(ruta, 'utf8');
    expect(contenido.startsWith('e24c1.')).toBe(true);
    expect(contenido).not.toContain('Caridad');
    expect(readdirSync(dir)).toEqual(['e24-2026-12-12.copia']); // sin temporales

    const fila = (await pool.query(`SELECT * FROM copia_seguridad WHERE archivo = 'e24-2026-12-12.copia'`)).rows[0];
    expect(fila).toMatchObject({ restauracion: 'ok', error: null, destino: 'vps' });
    expect(fila.sha256).toMatch(/^[0-9a-f]{64}$/);
    // La base de prueba se borra al terminar.
    const base = await pool.query(`SELECT 1 FROM pg_database WHERE datname = 'e24_restauracion_pruebas'`);
    expect(base.rowCount).toBe(0);
  });

  it('los valores vuelven exactos (numeric, bytea, cifrados) y una diferencia se detecta', async () => {
    const copia = copias.leer('e24-2026-12-12.copia');
    expect(copia.cabecera.migraciones).toContain('0029_copias.sql');
    await pool.query('DROP DATABASE IF EXISTS e24_restauracion_manual WITH (FORCE)');
    await pool.query('CREATE DATABASE e24_restauracion_manual');
    const destino = new Pool({ connectionString: urlConBase(url!, 'e24_restauracion_manual') });
    try {
      await restaurar(destino, copia, join(__dirname, '..', 'migraciones'));
      expect(await comprobar(destino, copia)).toEqual([]);
      const c = (await destino.query('SELECT creditos_usd FROM cliente WHERE usuario_id = $1', [ids.ana])).rows[0];
      expect(c.creditos_usd).toBe('12.34');
      const [original, restaurada] = await Promise.all(
        [pool, destino].map(
          async (db) => (await db.query('SELECT hash FROM sesion_renovacion')).rows[0].hash as Buffer,
        ),
      );
      expect(restaurada!.equals(original!)).toBe(true);
      const pac = (await destino.query('SELECT salud_cifrada, nombre FROM paciente WHERE id = $1', [ids.paciente]))
        .rows[0];
      expect(pac.nombre).toBe('Caridad Pérez');
      expect(cifrador.descifrarJson(pac.salud_cifrada, contextoCampo('paciente', ids.paciente!, 'salud'))).toEqual({
        movilidad: 'encamado',
        alergias: 'Penicilina',
      });
      // La secuencia sigue donde estaba: una fila nueva no choca con las restauradas.
      await destino.query(`INSERT INTO auditoria (accion, entidad) VALUES ('prueba', 'copia')`);
      await destino.query(`UPDATE paciente SET nombre = 'Otra Persona' WHERE id = $1`, [ids.paciente]);
      const dif = await comprobar(destino, copia);
      expect(dif.some((d) => d.startsWith('paciente: 1 de 1 filas, huella distinta'))).toBe(true);
      expect(dif.some((d) => d.startsWith('auditoria:'))).toBe(true);
    } finally {
      await destino.end();
      await pool.query('DROP DATABASE IF EXISTS e24_restauracion_manual WITH (FORCE)');
    }
  });

  it('la retención borra los archivos y los marca en el registro; con otra clave no se lee', async () => {
    writeFileSync(join(dir, 'e24-2026-11-01.copia'), 'e24c1.x');
    writeFileSync(join(dir, 'notas.txt'), 'no es una copia');
    await pool.query(
      `INSERT INTO copia_seguridad (archivo, version, bytes, sha256, tablas, filas, restauracion)
       VALUES ('e24-2026-11-01.copia', 'vieja', 7, $1, 1, 1, 'ok')`,
      ['a'.repeat(64)],
    );
    expect(await copias.aplicarRetencion('2026-12-12')).toEqual(['e24-2026-11-01.copia']);
    expect(existsSync(join(dir, 'e24-2026-11-01.copia'))).toBe(false);
    expect(existsSync(join(dir, 'notas.txt'))).toBe(true);
    const f = (await pool.query(`SELECT borrada_en FROM copia_seguridad WHERE archivo = 'e24-2026-11-01.copia'`))
      .rows[0];
    expect(f.borrada_en).not.toBeNull();

    // Una copia leída con otro contexto (otro nombre de archivo) no se descifra: no se puede cambiar de día.
    writeFileSync(join(dir, 'e24-2026-12-11.copia'), readFileSync(join(dir, 'e24-2026-12-12.copia'), 'utf8'));
    expect(() => copias.leer('e24-2026-12-11.copia')).toThrow();
  });
});
