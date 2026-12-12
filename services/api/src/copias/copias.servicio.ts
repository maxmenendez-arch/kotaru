import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { Pool, type PoolClient } from 'pg';
import { hoyEnLaHabana } from '../catalogo/catalogo.servicio';
import type { Entorno } from '../config/entorno';
import type { Cifrador } from '../cripto/cifrado';
import { carpetaMigraciones, migrar } from '../db/migrar';
import { CIFRADOR, ENTORNO, PG_POOL } from '../db/tokens';
import { copiasABorrar, nombreCopia } from './retencion';

/**
 * Copias de seguridad de la base (F1-40, D-81), sin pg_dump: la imagen del worker no lo trae y el
 * compose del VPS no admite otro servicio. El esquema son las migraciones (van en el paquete), así
 * que la copia guarda la lista de migraciones aplicadas y los datos de cada tabla como JSONB, leídos
 * en una sola instantánea (REPEATABLE READ). El archivo va comprimido y cifrado con la clave de datos
 * (AES-256-GCM, contexto `copia:<archivo>`) y se escribe de forma atómica con permisos 0600.
 *
 * Restaurar = base vacía + migraciones + datos (con `session_replication_role = replica` para cargar
 * en cualquier orden) + secuencias. La prueba automática restaura cada copia en una base aparte y
 * compara, tabla por tabla, el número de filas y una huella SHA-256 del contenido ordenado.
 *
 * Formato (tras descifrar y descomprimir): una primera línea JSON con la cabecera y después una línea
 * por tabla, `nombre<TAB>[filas en JSON]`. El JSON de cada tabla se pasa tal cual a Postgres, sin
 * pasar por números de JavaScript (los `numeric` no pierden precisión).
 */

export const FORMATO_COPIA = 'enfermera24.copia.v1';
/** Tablas que no se copian como datos: las migraciones las rellena `migrar` al restaurar. */
const SIN_DATOS = new Set(['esquema_migraciones']);

export interface CabeceraCopia {
  formato: typeof FORMATO_COPIA;
  creadaEn: string;
  version: string;
  migraciones: string[];
  secuencias: Record<string, string>;
  tablas: Record<string, { filas: number; sha256: string }>;
}

export interface Copia {
  cabecera: CabeceraCopia;
  datos: Map<string, string>;
}

export interface ResultadoCopia {
  archivo: string;
  bytes: number;
  tablas: number;
  filas: number;
  restauracion: 'ok' | 'fallida';
  error?: string;
  borradas: string[];
}

type Db = Pool | PoolClient;

const ident = (nombre: string) => `"${nombre.replace(/"/g, '""')}"`;
const sha256 = (texto: string) => createHash('sha256').update(texto, 'utf8').digest('hex');
/** JSON de una tabla, ordenado por su propio texto: el mismo en la base original y en la restaurada. */
const sqlTabla = (t: string) =>
  `SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text), '[]'::jsonb)::text AS j FROM ${ident(t)} x`;

/** Tablas propias del esquema public (no las de extensiones como PostGIS, ni particiones). */
async function tablasPropias(db: Db): Promise<string[]> {
  const { rows } = await db.query<{ t: string }>(
    `SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
        AND NOT EXISTS (SELECT 1 FROM pg_depend d
                         WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
      ORDER BY c.relname`,
  );
  return rows.map((r) => r.t);
}

/** Vuelca la base que se le pase (en una instantánea) a la estructura de una copia. */
export async function volcar(pool: Pool, version: string): Promise<Copia> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const migraciones = (
      await c.query<{ nombre: string }>('SELECT nombre FROM esquema_migraciones ORDER BY nombre')
    ).rows.map((r) => r.nombre);
    const secuencias: Record<string, string> = {};
    for (const s of (
      await c.query<{ nombre: string; valor: string | null }>(
        `SELECT sequencename AS nombre, last_value::text AS valor FROM pg_sequences WHERE schemaname = 'public'`,
      )
    ).rows)
      if (s.valor !== null) secuencias[s.nombre] = s.valor;
    const datos = new Map<string, string>();
    const tablas: CabeceraCopia['tablas'] = {};
    for (const t of await tablasPropias(c)) {
      if (SIN_DATOS.has(t)) continue;
      const j = (await c.query<{ j: string }>(sqlTabla(t))).rows[0]!.j;
      const filas = (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${ident(t)}`)).rows[0]!.n;
      datos.set(t, j);
      tablas[t] = { filas, sha256: sha256(j) };
    }
    await c.query('COMMIT');
    return {
      cabecera: {
        formato: FORMATO_COPIA,
        creadaEn: new Date().toISOString(),
        version,
        migraciones,
        secuencias,
        tablas,
      },
      datos,
    };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

export function serializar(copia: Copia): Buffer {
  const lineas = [JSON.stringify(copia.cabecera)];
  for (const [t, j] of copia.datos) lineas.push(`${t}\t${j}`);
  return gzipSync(Buffer.from(lineas.join('\n'), 'utf8'));
}

export function deserializar(comprimido: Buffer): Copia {
  const texto = gunzipSync(comprimido).toString('utf8');
  const lineas = texto.split('\n');
  const cabecera = JSON.parse(lineas[0]!) as CabeceraCopia;
  if (cabecera.formato !== FORMATO_COPIA) throw new Error('Formato de copia desconocido');
  const datos = new Map<string, string>();
  for (const l of lineas.slice(1)) {
    const i = l.indexOf('\t');
    if (i <= 0) throw new Error('Línea de copia mal formada');
    datos.set(l.slice(0, i), l.slice(i + 1));
  }
  return { cabecera, datos };
}

/**
 * Restaura una copia en una base VACÍA (la de la prueba o una nueva tras un desastre): aplica las
 * migraciones del paquete, vacía lo que sembraron y carga los datos en una transacción.
 * Exige que las migraciones de la copia sean las mismas que las del paquete o un prefijo.
 */
export async function restaurar(destino: Pool, copia: Copia, carpeta = carpetaMigraciones()): Promise<void> {
  await migrar(destino, carpeta);
  const aplicadas = (
    await destino.query<{ nombre: string }>('SELECT nombre FROM esquema_migraciones ORDER BY nombre')
  ).rows.map((r) => r.nombre);
  const faltan = copia.cabecera.migraciones.filter((m) => !aplicadas.includes(m));
  if (faltan.length) throw new Error(`La copia tiene migraciones que este paquete no trae: ${faltan.join(', ')}`);
  const existentes = new Set(await tablasPropias(destino));
  const tablas = [...copia.datos.keys()].filter((t) => existentes.has(t));
  const c = await destino.connect();
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL session_replication_role = replica');
    if (tablas.length) await c.query(`TRUNCATE ${tablas.map(ident).join(', ')} CASCADE`);
    for (const t of tablas) {
      const j = copia.datos.get(t)!;
      if (j === '[]') continue;
      // Solo las columnas que trae la copia y existen aquí: las nuevas toman su valor por defecto.
      const { rows } = await c.query<{ col: string }>(
        `SELECT a.attname AS col FROM pg_attribute a
          WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
            AND a.attname IN (SELECT DISTINCT jsonb_object_keys(e) FROM jsonb_array_elements($2::jsonb) e)
          ORDER BY a.attnum`,
        [ident(t), j],
      );
      const cols = rows.map((r) => ident(r.col)).join(', ');
      await c
        .query(
          `INSERT INTO ${ident(t)} (${cols}) SELECT ${cols} FROM jsonb_populate_recordset(NULL::${ident(t)}, $1::jsonb)`,
          [j],
        )
        .catch((e: unknown) => {
          // Solo la tabla y el código de Postgres: el mensaje y el detalle pueden llevar datos de la fila.
          throw new Error(`tabla ${t}: error ${(e as { code?: string }).code ?? 'desconocido'} al cargar`);
        });
    }
    for (const [s, valor] of Object.entries(copia.cabecera.secuencias))
      await c.query('SELECT setval($1::regclass, $2::bigint, true)', [ident(s), valor]);
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/** Compara la base restaurada con la cabecera: mismas filas y misma huella en cada tabla. */
export async function comprobar(destino: Pool, copia: Copia): Promise<string[]> {
  const diferencias: string[] = [];
  for (const [t, esperado] of Object.entries(copia.cabecera.tablas)) {
    const j = (await destino.query<{ j: string }>(sqlTabla(t))).rows[0]!.j;
    const n = (await destino.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${ident(t)}`)).rows[0]!.n;
    if (n !== esperado.filas || sha256(j) !== esperado.sha256)
      diferencias.push(
        `${t}: ${n} de ${esperado.filas} filas${sha256(j) !== esperado.sha256 ? ', huella distinta' : ''}`,
      );
  }
  return diferencias;
}

/** Un error de Postgres se resume en su código (su mensaje puede llevar valores); los demás, su mensaje sin URL. */
export function errorSeguro(e: unknown): string {
  const codigo = (e as { code?: unknown })?.code;
  if (typeof codigo === 'string' && /^[0-9A-Z]{5}$/.test(codigo)) return `error ${codigo} de Postgres`;
  const mensaje = e instanceof Error ? e.message : String(e);
  return mensaje
    .replace(/[a-z]+:\/\/\S+/gi, '<url>')
    .replace(/\s+/g, ' ')
    .slice(0, 300);
}

/** Misma URL de conexión con otra base. */
export function urlConBase(url: string, base: string): string {
  const u = new URL(url);
  u.pathname = `/${base}`;
  return u.toString();
}

@Injectable()
export class CopiasServicio {
  readonly dir: string;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CIFRADOR) private readonly cifrador: Cifrador,
    @Inject(ENTORNO) private readonly entorno: Entorno,
  ) {
    this.dir =
      entorno.E24_COPIAS_DIR ??
      (entorno.E24_ENTORNO === 'piloto' || entorno.E24_ENTORNO === 'produccion'
        ? '/opt/e24/copias'
        : join(tmpdir(), 'e24-copias'));
  }

  /** Base desechable para la prueba de restauración (en el mismo servidor de Postgres). */
  get basePrueba(): string {
    return this.entorno.E24_COPIAS_BASE_PRUEBA ?? 'e24_restauracion';
  }

  /** Escribe la copia cifrada (primero a un temporal y luego se renombra) y la registra. */
  async crear(fecha = hoyEnLaHabana()): Promise<{ archivo: string; copia: Copia; bytes: number }> {
    const archivo = nombreCopia(fecha);
    const copia = await volcar(this.pool, this.entorno.version);
    const cifrado = this.cifrador.cifrarBytes(serializar(copia), `copia:${archivo}`);
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const temporal = join(this.dir, `.${archivo}.tmp`);
    writeFileSync(temporal, cifrado, { mode: 0o600 });
    renameSync(temporal, join(this.dir, archivo));
    const bytes = Buffer.byteLength(cifrado);
    const filas = Object.values(copia.cabecera.tablas).reduce((s, t) => s + t.filas, 0);
    await this.pool.query(
      `INSERT INTO copia_seguridad (archivo, version, bytes, sha256, tablas, filas)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (archivo) DO UPDATE SET creada_en = now(), version = excluded.version, bytes = excluded.bytes,
         sha256 = excluded.sha256, tablas = excluded.tablas, filas = excluded.filas, restauracion = 'pendiente',
         restaurada_en = NULL, error = NULL, borrada_en = NULL`,
      [archivo, this.entorno.version, bytes, sha256(cifrado), Object.keys(copia.cabecera.tablas).length, filas],
    );
    return { archivo, copia, bytes };
  }

  /** Lee y descifra una copia del directorio. */
  leer(archivo: string): Copia {
    return deserializar(
      this.cifrador.descifrarBytes(readFileSync(join(this.dir, archivo), 'utf8'), `copia:${archivo}`),
    );
  }

  /** Restaura la copia en la base de prueba, la compara y la borra. Devuelve las diferencias (vacío = ok). */
  async probarRestauracion(archivo: string): Promise<string[]> {
    const copia = this.leer(archivo);
    const base = this.basePrueba;
    await this.pool.query(`DROP DATABASE IF EXISTS ${ident(base)} WITH (FORCE)`);
    await this.pool.query(`CREATE DATABASE ${ident(base)}`);
    const destino = new Pool({ connectionString: urlConBase(this.entorno.DATABASE_URL, base), max: 2 });
    try {
      await restaurar(destino, copia);
      return await comprobar(destino, copia);
    } finally {
      await destino.end().catch(() => undefined);
      await this.pool.query(`DROP DATABASE IF EXISTS ${ident(base)} WITH (FORCE)`).catch(() => undefined);
    }
  }

  /** Borra las copias que ya no se guardan (archivo y marca en el registro). */
  async aplicarRetencion(hoy = hoyEnLaHabana()): Promise<string[]> {
    let nombres: string[];
    try {
      nombres = readdirSync(this.dir).filter((n) => statSync(join(this.dir, n)).isFile());
    } catch {
      return [];
    }
    const sobran = copiasABorrar(nombres, hoy);
    for (const n of sobran) rmSync(join(this.dir, n), { force: true });
    if (sobran.length)
      await this.pool.query('UPDATE copia_seguridad SET borrada_en = now() WHERE archivo = ANY($1::text[])', [sobran]);
    return sobran;
  }

  /** La tarea diaria del worker: copia, prueba de restauración y retención. */
  async copiaDiaria(fecha = hoyEnLaHabana()): Promise<ResultadoCopia> {
    const { archivo, copia, bytes } = await this.crear(fecha);
    let diferencias: string[];
    try {
      diferencias = await this.probarRestauracion(archivo);
    } catch (e) {
      diferencias = [`no se pudo restaurar: ${errorSeguro(e)}`];
    }
    const ok = diferencias.length === 0;
    const error = ok ? undefined : diferencias.join('; ').slice(0, 1000);
    await this.pool.query(
      `UPDATE copia_seguridad SET restauracion = $2, restaurada_en = now(), error = $3 WHERE archivo = $1`,
      [archivo, ok ? 'ok' : 'fallida', error ?? null],
    );
    const borradas = await this.aplicarRetencion(fecha);
    return {
      archivo,
      bytes,
      tablas: Object.keys(copia.cabecera.tablas).length,
      filas: Object.values(copia.cabecera.tablas).reduce((s, t) => s + t.filas, 0),
      restauracion: ok ? 'ok' : 'fallida',
      ...(error ? { error } : {}),
      borradas,
    };
  }
}
