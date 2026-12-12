import {
  type ArgumentMetadata,
  type ArgumentsHost,
  BadRequestException,
  Catch,
  Injectable,
  type PipeTransform,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';

/**
 * Identificadores de la API: los de las tablas son UUID o `bigserial` (enteros positivos).
 * Se aceptan los dos en mayúsculas o minúsculas; nada más pasa a la base de datos.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ENTERO = /^[1-9][0-9]{0,17}$/;

/** Parámetros de ruta que son identificadores internos: `id` y los que acaban en `Id` (`solicitudId`). */
export function esParametroDeId(nombre: string | undefined): boolean {
  return nombre === 'id' || (nombre !== undefined && /^[a-z][a-zA-Z]*Id$/.test(nombre));
}

export function idValido(valor: unknown): boolean {
  return typeof valor === 'string' && (UUID.test(valor) || ENTERO.test(valor));
}

/**
 * Tubería global (F1-38): un `:id` mal formado responde 400 antes de llegar al servicio, en vez de un 500
 * de Postgres. No repite el valor recibido, igual que `validar`.
 */
@Injectable()
export class TuberiaIdentificadores implements PipeTransform {
  transform(valor: unknown, meta: ArgumentMetadata): unknown {
    if (meta.type === 'param' && esParametroDeId(meta.data) && !idValido(valor)) {
      throw new BadRequestException({
        error: 'datos_invalidos',
        campos: [{ campo: meta.data, problema: 'identificador_invalido' }],
      });
    }
    return valor;
  }
}

/**
 * Errores de Postgres que solo pueden venir de una entrada mal formada (texto que no es un UUID, un número
 * o una fecha válida, o un número fuera de rango). Se responden como 400; los demás siguen como 500.
 */
const CODIGOS_ENTRADA = new Set(['22P02', '22003', '22007', '22008']);

export function esErrorDeEntrada(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  const { code, severity } = e as { code?: unknown; severity?: unknown };
  return typeof code === 'string' && typeof severity === 'string' && CODIGOS_ENTRADA.has(code);
}

/** Filtro global: convierte esos errores en 400 sin el mensaje de Postgres (que repite el valor recibido). */
@Catch()
export class FiltroErroresDeEntrada extends BaseExceptionFilter {
  override catch(error: unknown, host: ArgumentsHost): void {
    if (!esErrorDeEntrada(error)) return super.catch(error, host);
    super.catch(new BadRequestException({ error: 'datos_invalidos', campos: [] }), host);
  }
}

/** Cabeceras de seguridad de todas las respuestas de la API; las que ya puso la ruta se respetan. */
export const CABECERAS_API: Readonly<Record<string, string>> = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
};

interface RespuestaFastify {
  hasHeader(nombre: string): boolean;
  header(nombre: string, valor: string): unknown;
}

export function ponerCabeceras(respuesta: RespuestaFastify): void {
  for (const [nombre, valor] of Object.entries(CABECERAS_API)) {
    if (!respuesta.hasHeader(nombre)) respuesta.header(nombre, valor);
  }
}
