/**
 * División político-administrativa de Cuba (15 provincias y el municipio especial Isla de
 * la Juventud, vigente desde 2011). Para el piloto solo se cargan los municipios de La
 * Habana; al abrir otra ciudad se añaden los suyos en una migración nueva.
 * La migración 0002_zonas.sql se comprueba contra estas listas en las pruebas.
 */

export const PROVINCIAS = [
  { codigo: 'PRI', nombre: 'Pinar del Río' },
  { codigo: 'ART', nombre: 'Artemisa' },
  { codigo: 'HAB', nombre: 'La Habana' },
  { codigo: 'MAY', nombre: 'Mayabeque' },
  { codigo: 'MTZ', nombre: 'Matanzas' },
  { codigo: 'CFG', nombre: 'Cienfuegos' },
  { codigo: 'VCL', nombre: 'Villa Clara' },
  { codigo: 'SSP', nombre: 'Sancti Spíritus' },
  { codigo: 'CAV', nombre: 'Ciego de Ávila' },
  { codigo: 'CMG', nombre: 'Camagüey' },
  { codigo: 'LTU', nombre: 'Las Tunas' },
  { codigo: 'HOL', nombre: 'Holguín' },
  { codigo: 'GRA', nombre: 'Granma' },
  { codigo: 'SCU', nombre: 'Santiago de Cuba' },
  { codigo: 'GTM', nombre: 'Guantánamo' },
  { codigo: 'IJV', nombre: 'Isla de la Juventud' },
] as const;

export type CodigoProvincia = (typeof PROVINCIAS)[number]['codigo'];

export const MUNICIPIOS_LA_HABANA = [
  'Playa',
  'Plaza de la Revolución',
  'Centro Habana',
  'La Habana Vieja',
  'Regla',
  'La Habana del Este',
  'Guanabacoa',
  'San Miguel del Padrón',
  'Diez de Octubre',
  'Cerro',
  'Marianao',
  'La Lisa',
  'Boyeros',
  'Arroyo Naranjo',
  'Cotorro',
] as const;

/** Caja que contiene a Cuba (con margen): sirve para rechazar coordenadas absurdas. */
export const LIMITES_CUBA = { latMin: 19.5, latMax: 23.5, lonMin: -85.2, lonMax: -73.9 } as const;
