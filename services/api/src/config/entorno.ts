import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

/**
 * Variables de entorno de la API y el worker. Se validan al arrancar: si falta algo
 * obligatorio, el proceso no arranca (mejor caer al inicio que fallar con un cliente).
 * Los secretos llegan solo por entorno; nunca se escriben en el código ni en el repo.
 */
/** Docker pasa `${VAR:-}` como texto vacío: vacío cuenta como no definido. */
const vacioEsNada = <T extends z.ZodType>(t: T) => z.preprocess((v) => (v === '' ? undefined : v), t);

const esquema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  E24_ENTORNO: z.enum(['desarrollo', 'pruebas', 'piloto', 'produccion']).default('desarrollo'),
  PUERTO: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url().optional(),
  /** Clave (hex, 32 bytes) del cifrado por campo de datos de salud. Obligatoria fuera de desarrollo. */
  E24_CLAVE_DATOS: z
    .string()
    .regex(/^[0-9a-f]{64}$/i, 'E24_CLAVE_DATOS debe ser hex de 64 caracteres')
    .optional(),
  /** Claves maestras anteriores (hex, separadas por comas): solo para leer durante una rotación. */
  E24_CLAVES_DATOS_ANTERIORES: z.string().optional(),
  /** Secreto para firmar tokens de acceso. Obligatorio fuera de desarrollo. */
  E24_SECRETO_JWT: z.string().min(32).optional(),
  E24_MIGRACIONES_DIR: z.string().optional(),
  /** Carpeta de archivos cifrados (documentos de verificación). D-24. */
  E24_ARCHIVOS_DIR: z.string().optional(),
  /** Copias de seguridad (F1-40): carpeta y base desechable para la prueba de restauración. */
  E24_COPIAS_DIR: z.string().optional(),
  E24_COPIAS_BASE_PRUEBA: z
    .string()
    .regex(/^[a-z_][a-z0-9_]{0,62}$/)
    .optional(),
  /** Dirección pública del sitio (enlaces de vuelta y de notificación de la pasarela). */
  E24_URL_PUBLICA: z.string().url().default('https://enfermera24.com'),
  /** Pasarela de pago. La simulada está prohibida en producción (D-29); TropiPay, D-31. */
  E24_PAGOS_PROVEEDOR: vacioEsNada(z.enum(['simulado', 'tropipay']).default('simulado')),
  /** Entorno de TropiPay: «produccion» (dinero real) solo con E24_ENTORNO=produccion. */
  E24_TROPIPAY_ENTORNO: vacioEsNada(z.enum(['sandbox', 'produccion']).default('sandbox')),
  /** Credenciales de TropiPay: solo por entorno (hPanel), nunca en el repo. */
  E24_TROPIPAY_CLIENT_ID: vacioEsNada(z.string().min(8).max(200).optional()),
  E24_TROPIPAY_CLIENT_SECRET: vacioEsNada(z.string().min(8).max(500).optional()),
  /**
   * Prueba de cobro real (D-113): fuera de producción, la administración puede pagar de 1 a 5 USD
   * con estas credenciales para comprobar la conexión con TropiPay. Los pagos del sitio siguen simulados.
   */
  E24_TROPIPAY_PRUEBA_REAL: vacioEsNada(z.enum(['si', 'no']).default('no')),
});

export type Entorno = z.infer<typeof esquema> & { version: string };

export function leerEntorno(fuente: NodeJS.ProcessEnv = process.env): Entorno {
  const resultado = esquema.safeParse(fuente);
  if (!resultado.success) {
    const detalle = resultado.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Entorno inválido: ${detalle}`);
  }
  const datos = resultado.data;
  if (datos.E24_ENTORNO === 'piloto' || datos.E24_ENTORNO === 'produccion') {
    const faltan = (['E24_CLAVE_DATOS', 'E24_SECRETO_JWT', 'REDIS_URL'] as const).filter((k) => !datos[k]);
    if (faltan.length) throw new Error(`Entorno inválido: faltan ${faltan.join(', ')} en ${datos.E24_ENTORNO}`);
  }
  if (datos.E24_ENTORNO === 'produccion' && datos.E24_PAGOS_PROVEEDOR === 'simulado')
    throw new Error('Entorno inválido: la pasarela simulada no se puede usar en producción');
  if (datos.E24_PAGOS_PROVEEDOR === 'tropipay') {
    const faltan = (['E24_TROPIPAY_CLIENT_ID', 'E24_TROPIPAY_CLIENT_SECRET'] as const).filter((k) => !datos[k]);
    if (faltan.length) throw new Error(`Entorno inválido: faltan ${faltan.join(', ')} para TropiPay`);
  }
  const pruebaReal = datos.E24_TROPIPAY_PRUEBA_REAL === 'si';
  if (pruebaReal) {
    if (datos.E24_ENTORNO === 'produccion')
      throw new Error('Entorno inválido: la prueba de cobro real es solo para la vista previa');
    if (datos.E24_PAGOS_PROVEEDOR !== 'simulado')
      throw new Error('Entorno inválido: con la prueba de cobro real, los pagos del sitio siguen simulados');
    const faltan = (['E24_TROPIPAY_CLIENT_ID', 'E24_TROPIPAY_CLIENT_SECRET'] as const).filter((k) => !datos[k]);
    if (faltan.length) throw new Error(`Entorno inválido: faltan ${faltan.join(', ')} para la prueba de cobro real`);
  }
  if (datos.E24_TROPIPAY_ENTORNO === 'produccion' && datos.E24_ENTORNO !== 'produccion' && !pruebaReal)
    throw new Error('Entorno inválido: TropiPay de producción (dinero real) solo con E24_ENTORNO=produccion');
  return { ...datos, version: leerVersion() };
}

/** La versión la escribe el empaquetador en VERSION, junto al código desplegado. */
export function leerVersion(): string {
  for (const ruta of [
    join(__dirname, 'VERSION'),
    join(__dirname, '..', 'VERSION'),
    join(__dirname, '..', '..', 'VERSION'),
  ]) {
    if (existsSync(ruta)) return readFileSync(ruta, 'utf8').trim();
  }
  return 'desarrollo';
}
