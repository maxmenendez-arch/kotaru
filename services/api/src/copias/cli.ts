import 'reflect-metadata';
import { Pool } from 'pg';
import { crearCifrador } from '../app.module';
import { leerEntorno } from '../config/entorno';
import { carpetaMigraciones } from '../db/migrar';
import { comprobar, CopiasServicio, errorSeguro, restaurar, urlConBase } from './copias.servicio';

/**
 * Herramienta de copias para quien tenga acceso al VPS (F1-40, D-81). Dentro del contenedor del worker:
 *
 *   node /opt/e24/actual/api/copias.js lista
 *   node /opt/e24/actual/api/copias.js probar e24-AAAA-MM-DD.copia
 *   node /opt/e24/actual/api/copias.js restaurar e24-AAAA-MM-DD.copia <base_nueva>
 *
 * «restaurar» crea una base NUEVA en el mismo Postgres y carga ahí la copia; nunca toca la base en
 * uso. Cambiar la aplicación a la base restaurada es un paso aparte (ver docs/DESPLIEGUE.md).
 */
async function principal(args: string[]): Promise<number> {
  const [orden, archivo, base] = args;
  const entorno = leerEntorno();
  const pool = new Pool({ connectionString: entorno.DATABASE_URL, max: 2 });
  const copias = new CopiasServicio(pool, crearCifrador(entorno), entorno);
  try {
    if (orden === 'lista') {
      const { rows } = await pool.query(
        `SELECT archivo, creada_en, version, bytes, filas, restauracion, borrada_en
           FROM copia_seguridad ORDER BY creada_en DESC LIMIT 60`,
      );
      for (const r of rows)
        console.log(
          `${r.archivo}  ${new Date(r.creada_en).toISOString()}  ${r.version}  ${r.bytes} B  ${r.filas} filas  ` +
            `restauración ${r.restauracion}${r.borrada_en ? '  (borrada)' : ''}`,
        );
      return 0;
    }
    if (orden === 'probar' && archivo) {
      const dif = await copias.probarRestauracion(archivo);
      console.log(dif.length ? `FALLA: ${dif.join('; ')}` : `ok: ${archivo} se restaura igual que el original`);
      return dif.length ? 1 : 0;
    }
    if (orden === 'restaurar' && archivo && base && /^[a-z_][a-z0-9_]{0,62}$/.test(base)) {
      const actual = new URL(entorno.DATABASE_URL).pathname.slice(1);
      if (base === actual) throw new Error('No restauro encima de la base en uso: elija otro nombre');
      const existe = await pool.query('SELECT 1 FROM pg_database WHERE datname = $1', [base]);
      if (existe.rowCount) throw new Error(`La base ${base} ya existe: elija otro nombre o bórrela antes`);
      await pool.query(`CREATE DATABASE "${base}"`);
      const destino = new Pool({ connectionString: urlConBase(entorno.DATABASE_URL, base), max: 2 });
      try {
        const copia = copias.leer(archivo);
        await restaurar(destino, copia, carpetaMigraciones());
        const dif = await comprobar(destino, copia);
        console.log(
          dif.length ? `restaurada con diferencias: ${dif.join('; ')}` : `ok: ${archivo} restaurada en ${base}`,
        );
        return dif.length ? 1 : 0;
      } finally {
        await destino.end();
      }
    }
    console.error('uso: copias.js lista | probar <archivo> | restaurar <archivo> <base_nueva>');
    return 2;
  } finally {
    await pool.end();
  }
}

principal(process.argv.slice(2)).then(
  (codigo) => process.exit(codigo),
  (e: unknown) => {
    console.error(`copias: ${errorSeguro(e)}`);
    process.exit(1);
  },
);
