import 'reflect-metadata';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { crearAplicacion } from './aplicacion';
import { vigilarConexiones } from './comun/conexiones';
import { registro } from './comun/registro';
import { ConfiguracionServicio } from './configuracion/configuracion.servicio';
import { AdministradorInicialServicio } from './identidad/administrador-inicial.servicio';
import { leerEntorno } from './config/entorno';
import { carpetaMigraciones, migrar } from './db/migrar';

const log = registro('API');

async function arrancar(): Promise<void> {
  const entorno = leerEntorno();
  const pool = new Pool({ connectionString: entorno.DATABASE_URL, max: 10, idleTimeoutMillis: 30_000 });
  const redis = entorno.REDIS_URL
    ? new Redis(entorno.REDIS_URL, { lazyConnect: false, maxRetriesPerRequest: 3 })
    : undefined;
  vigilarConexiones('API', { pool, redis });

  // Las migraciones se aplican antes de aceptar tráfico, con candado para que no corran dos a la vez.
  const resultado = await migrar(pool, carpetaMigraciones(entorno.E24_MIGRACIONES_DIR));
  log.info(`migraciones: ${resultado.aplicadas.length} nuevas, ${resultado.yaEstaban} previas`);

  const app = await crearAplicacion(entorno, pool, redis);
  const sembradas = await app.get(ConfiguracionServicio).sembrar();
  if (sembradas) log.info(`configuración: ${sembradas} claves nuevas con su valor inicial`);
  // Sin ninguna cuenta de administración, un código de un solo uso en este registro (D-96, docs/DESPLIEGUE.md).
  const codigoAdmin = await app.get(AdministradorInicialServicio).preparar();
  if (codigoAdmin)
    log.aviso(
      `ALTA DE ADMINISTRADOR: no hay ninguna cuenta de administración. Código de un solo uso (vale 24 h): ${codigoAdmin} . En el panel, entra con tu cuenta y escríbelo en «Tengo un código de alta de administrador».`,
    );
  await app.listen(entorno.PUERTO, '0.0.0.0');
  log.info(`API ${entorno.version} (${entorno.E24_ENTORNO}) escuchando en :${entorno.PUERTO}`);
}

arrancar().catch((error: unknown) => {
  log.error(`No pude arrancar la API: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
