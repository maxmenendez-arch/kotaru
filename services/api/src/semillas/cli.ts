import 'reflect-metadata';
import { Pool } from 'pg';
import { crearCifrador } from '../app.module';
import { leerEntorno } from '../config/entorno';
import { carpetaMigraciones, migrar } from '../db/migrar';
import { sembrarDemostracion } from './semillas.servicio';

/**
 * `pnpm semillas` (F1-43, D-88): aplica las migraciones y carga el entorno de demostración con datos
 * sintéticos de La Habana en la base de `DATABASE_URL`. Si ya está sembrada no hace nada. Nunca en
 * producción. Para que el panel muestre los campos cifrados hay que usar la misma `E24_CLAVE_DATOS`
 * que la API; sin ella (en desarrollo) se usa una clave efímera y esos campos no se podrán leer.
 */
async function principal(): Promise<number> {
  const entorno = leerEntorno();
  const pool = new Pool({ connectionString: entorno.DATABASE_URL, max: 2 });
  try {
    await migrar(pool, carpetaMigraciones(entorno.E24_MIGRACIONES_DIR));
    const r = await sembrarDemostracion(pool, crearCifrador(entorno), { entorno: entorno.E24_ENTORNO });
    if (r.yaSembrado) {
      console.log('semillas: la base ya tiene el entorno de demostración; no se cambia nada');
      return 0;
    }
    console.log(
      `semillas: ${r.personal} de personal, ${r.prestadores} prestadores, ${r.clientes} clientes, ${r.pacientes} pacientes, ` +
        `${r.solicitudes} solicitudes (${Object.entries(r.porEstado)
          .map(([e, n]) => `${e} ${n}`)
          .join(', ')}), ` +
        `${r.calificaciones} calificaciones, ${r.pagos} pagos con tarjeta (${r.reembolsos} devueltos), ` +
        `${r.cobrosEfectivo} cobros en efectivo, ${r.liquidaciones} liquidaciones, ${r.asientos} asientos, ` +
        `${r.bitacora} entradas de bitácora, ${r.mensajesChat} mensajes de chat, ${r.observadores} familiares observadores`,
    );
    return 0;
  } catch (error) {
    console.error(`semillas: ${error instanceof Error ? error.message : 'error'}`);
    return 1;
  } finally {
    await pool.end();
  }
}

void principal().then((codigo) => process.exit(codigo));
