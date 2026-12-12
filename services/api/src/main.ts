import 'reflect-metadata';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { crearAplicacion } from './aplicacion';
import { vigilarConexiones } from './comun/conexiones';
import { ConfiguracionServicio } from './configuracion/configuracion.servicio';
import { leerEntorno } from './config/entorno';
import { carpetaMigraciones, migrar } from './db/migrar';

async function arrancar(): Promise<void> {
  const entorno = leerEntorno();
  const pool = new Pool({ connectionString: entorno.DATABASE_URL, max: 10, idleTimeoutMillis: 30_000 });
  const redis = entorno.REDIS_URL
    ? new Redis(entorno.REDIS_URL, { lazyConnect: false, maxRetriesPerRequest: 3 })
    : undefined;
  vigilarConexiones('API', { pool, redis });

  // Las migraciones se aplican antes de aceptar tráfico, con candado para que no corran dos a la vez.
  const resultado = await migrar(pool, carpetaMigraciones(entorno.E24_MIGRACIONES_DIR));
  console.log(`migraciones: ${resultado.aplicadas.length} nuevas, ${resultado.yaEstaban} previas`);

  const app = await crearAplicacion(entorno, pool, redis);
  const sembradas = await app.get(ConfiguracionServicio).sembrar();
  if (sembradas) console.log(`configuración: ${sembradas} claves nuevas con su valor inicial`);
  await app.listen(entorno.PUERTO, '0.0.0.0');
  console.log(`API ${entorno.version} (${entorno.E24_ENTORNO}) escuchando en :${entorno.PUERTO}`);
}

arrancar().catch((error: unknown) => {
  console.error('No pude arrancar la API:', error instanceof Error ? error.message : error);
  process.exit(1);
});
