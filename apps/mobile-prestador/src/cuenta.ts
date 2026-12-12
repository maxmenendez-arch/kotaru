import { ErrorApi } from './api';

/**
 * «Mi cuenta» del prestador (A-11, D-78, D-79, D-80): descargar los datos propios (`GET /yo/datos`)
 * y darse de baja (`POST /yo/baja`). Solo forma y comprobaciones para la pantalla; lo que impide la
 * baja lo decide la API (409 con `motivos`). Mismas reglas que la web del cliente.
 */

/** Nombre del archivo (el mismo que propone la API en `Content-Disposition`). */
export const ARCHIVO_DATOS = 'enfermera24-mis-datos.json';
export const RUTA_DATOS = '/yo/datos';
export const RUTA_BAJA = '/yo/baja';

export const MOTIVOS_BAJA = [
  'turnos_pendientes',
  'pagos_pendientes',
  'efectivo_pendiente',
  'creditos_pendientes',
  'saldo_pendiente',
] as const;
export type MotivoBaja = (typeof MOTIVOS_BAJA)[number];

/** Los motivos de un 409 `baja_no_permitida` (solo los conocidos; vacío si el error es otro). */
export function motivosBaja(e: unknown): MotivoBaja[] {
  if (!(e instanceof ErrorApi) || e.estado !== 409 || e.codigo !== 'baja_no_permitida') return [];
  const lista = Array.isArray(e.detalle.motivos) ? (e.detalle.motivos as unknown[]) : [];
  return MOTIVOS_BAJA.filter((m) => lista.includes(m));
}

export type ModoBaja = 'contrasena' | 'codigo';
export interface DatosBaja {
  contrasena: string;
  destino: string;
  codigo: string;
}

/** Cuerpo de `POST /yo/baja` (solo uno de los dos modos), o `null` si falta algo. */
export function cuerpoBaja(
  modo: ModoBaja,
  d: DatosBaja,
): { contrasena: string } | { destino: string; codigo: string } | null {
  if (modo === 'contrasena') return d.contrasena ? { contrasena: d.contrasena } : null;
  const destino = d.destino.trim();
  const codigo = d.codigo.replace(/\s/g, '');
  return destino.length >= 3 && /^\d{6}$/.test(codigo) ? { destino, codigo } : null;
}
