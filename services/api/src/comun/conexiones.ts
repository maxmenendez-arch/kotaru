import { registro as registroEstructurado } from './registro';
/**
 * Errores de las conexiones de fondo (F1-39, D-73). `pg.Pool` y `ioredis` emiten el evento
 * `error` cuando se cae una conexión ociosa (por ejemplo, al reiniciar el proyecto Postgres
 * corta las conexiones con «terminating connection due to administrator command»). Sin un
 * oyente, Node lo trata como error no manejado y el proceso se cae. Aquí se registra en una
 * línea, sin la URL de conexión (lleva la contraseña), y el pool abre otra conexión cuando
 * haga falta. Para no llenar el registro si Redis no responde, como mucho una línea por
 * origen cada `intervaloMs`, con las que se callaron.
 */

interface Emisor {
  on(evento: 'error', oyente: (error: Error) => void): unknown;
}

interface Registro {
  warn(mensaje: string): void;
}

/** Mensaje de error sin URL de conexión ni saltos de línea, recortado. */
export function mensajeSeguro(error: unknown): string {
  const crudo = error instanceof Error ? error.message : String(error);
  return crudo
    .replace(/\b(postgres(?:ql)?|rediss?):\/\/\S*/gi, '$1://…')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

/** Devuelve una función que registra como mucho una vez por intervalo y cuenta las calladas. */
export function registroEspaciado(
  registro: Registro,
  intervaloMs: number,
  ahora: () => number = Date.now,
): (mensaje: string) => void {
  let ultimo = Number.NEGATIVE_INFINITY;
  let callados = 0;
  return (mensaje) => {
    const t = ahora();
    if (t - ultimo < intervaloMs) {
      callados++;
      return;
    }
    ultimo = t;
    registro.warn(callados ? `${mensaje} (y ${callados} más sin registrar)` : mensaje);
    callados = 0;
  };
}

export function vigilarConexiones(
  proceso: string,
  conexiones: { pool: Emisor; redis?: Emisor },
  registro: Registro = registroEstructurado(proceso),
  intervaloMs = 60_000,
): void {
  const pg = registroEspaciado(registro, intervaloMs);
  conexiones.pool.on('error', (error) =>
    pg(`${proceso}: se perdió una conexión de Postgres (${mensajeSeguro(error)}); se abrirá otra al usarla`),
  );
  if (conexiones.redis) {
    const rd = registroEspaciado(registro, intervaloMs);
    conexiones.redis.on('error', (error) => rd(`${proceso}: error de Redis (${mensajeSeguro(error)}); reintentando`));
  }
}
