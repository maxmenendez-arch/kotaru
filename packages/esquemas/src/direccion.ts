import { z } from 'zod';
import { LIMITES_CUBA } from './zonas';

const texto = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .transform((s) => s.replace(/\s+/g, ' '));

export const coordenadasCuba = z.object({
  lat: z.number().min(LIMITES_CUBA.latMin).max(LIMITES_CUBA.latMax),
  lon: z.number().min(LIMITES_CUBA.lonMin).max(LIMITES_CUBA.lonMax),
});

/**
 * Dirección al estilo cubano como dato principal: «Calle 23 e/ L y M, Vedado, Plaza de la
 * Revolución». Coordenadas opcionales (el GPS no es fiable ni necesario para encontrar la casa).
 */
export const direccionCubana = z.object({
  calle: texto(120),
  entreCalles: z.tuple([texto(80), texto(80)]).optional(),
  numero: texto(20).optional(),
  apartamento: texto(30).optional(),
  reparto: texto(80).optional(),
  municipio: texto(80),
  provincia: texto(60),
  referencia: texto(200).optional(),
  coordenadas: coordenadasCuba.optional(),
});
export type DireccionCubana = z.infer<typeof direccionCubana>;

/** Dónde se presta el servicio: en casa o en un hospital (con sala y cama). */
export const lugarServicio = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('domicilio'), direccion: direccionCubana }),
  z.object({
    tipo: z.literal('hospital'),
    hospital: texto(120),
    sala: texto(60),
    cama: texto(20),
    direccion: direccionCubana,
  }),
]);
export type LugarServicio = z.infer<typeof lugarServicio>;

/** Texto de una línea como lo diría un cubano: «Calle 23 No. 456 e/ L y M, Vedado, Plaza de la Revolución». */
export function formatearDireccion(d: DireccionCubana, opciones: { conProvincia?: boolean } = {}): string {
  let calle = d.calle;
  if (d.numero) calle += ` No. ${d.numero}`;
  if (d.apartamento) calle += `, apto. ${d.apartamento}`;
  if (d.entreCalles) calle += ` e/ ${d.entreCalles[0]} y ${d.entreCalles[1]}`;
  const partes = [calle, d.reparto, d.municipio, opciones.conProvincia ? d.provincia : undefined].filter(Boolean);
  return partes.join(', ');
}

export function formatearLugar(l: LugarServicio): string {
  if (l.tipo === 'domicilio') return formatearDireccion(l.direccion);
  return `${l.hospital}, sala ${l.sala}, cama ${l.cama} (${formatearDireccion(l.direccion)})`;
}
