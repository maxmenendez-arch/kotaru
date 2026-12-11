import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { direccionCubana, formatearDireccion, formatearLugar, lugarServicio } from './direccion';
import { esCubano, normalizarTelefono, telefono } from './telefono';
import { MUNICIPIOS_LA_HABANA, PROVINCIAS } from './zonas';

describe('direcciones cubanas', () => {
  const vedado = direccionCubana.parse({
    calle: '  Calle 23 ',
    entreCalles: ['L', 'M'],
    reparto: 'Vedado',
    municipio: 'Plaza de la Revolución',
    provincia: 'La Habana',
    referencia: 'Frente a Coppelia',
  });

  it('formatea como se dice en Cuba', () => {
    expect(formatearDireccion(vedado)).toBe('Calle 23 e/ L y M, Vedado, Plaza de la Revolución');
    expect(formatearDireccion({ ...vedado, numero: '456', apartamento: '3B' }, { conProvincia: true })).toBe(
      'Calle 23 No. 456, apto. 3B e/ L y M, Vedado, Plaza de la Revolución, La Habana',
    );
  });

  it('exige calle, municipio y provincia; coordenadas opcionales y dentro de Cuba', () => {
    expect(direccionCubana.safeParse({ calle: 'Línea', provincia: 'La Habana' }).success).toBe(false);
    expect(direccionCubana.safeParse({ ...vedado, coordenadas: { lat: 23.136, lon: -82.383 } }).success).toBe(true);
    expect(direccionCubana.safeParse({ ...vedado, coordenadas: { lat: 40.4, lon: -3.7 } }).success).toBe(false);
  });

  it('acepta hospitales con sala y cama', () => {
    const l = lugarServicio.parse({
      tipo: 'hospital',
      hospital: 'Hospital Calixto García',
      sala: 'Medicina B',
      cama: '12',
      direccion: {
        calle: 'Avenida Universidad',
        reparto: 'Vedado',
        municipio: 'Plaza de la Revolución',
        provincia: 'La Habana',
      },
    });
    expect(formatearLugar(l)).toBe(
      'Hospital Calixto García, sala Medicina B, cama 12 (Avenida Universidad, Vedado, Plaza de la Revolución)',
    );
    expect(lugarServicio.safeParse({ tipo: 'hospital', hospital: 'X', direccion: vedado }).success).toBe(false);
  });
});

describe('teléfonos', () => {
  it.each([
    ['+53 5 123 4567', '+5351234567'],
    ['0053-5-1234567', '+5351234567'],
    ['51234567', '+5351234567'],
    ['+1 (305) 555-0142', '+13055550142'],
    ['+34 612 34 56 78', '+34612345678'],
  ])('normaliza %s', (entrada, salida) => {
    expect(normalizarTelefono(entrada)).toBe(salida);
    expect(telefono.parse(entrada)).toBe(salida);
  });

  it.each(['1234', '+53 512', '+53 5123456789', 'hola', '+0 123456789'])('rechaza %s', (malo) => {
    expect(normalizarTelefono(malo)).toBeNull();
    expect(telefono.safeParse(malo).success).toBe(false);
  });

  it('distingue los cubanos', () => {
    expect(esCubano('+5351234567')).toBe(true);
    expect(esCubano('+13055550142')).toBe(false);
  });
});

describe('zonas', () => {
  it('tiene 16 provincias (15 y el municipio especial) y los 15 municipios de La Habana', () => {
    expect(PROVINCIAS).toHaveLength(16);
    expect(MUNICIPIOS_LA_HABANA).toHaveLength(15);
  });

  it('coincide con la migración 0002_zonas.sql', () => {
    const sql = readFileSync(join(__dirname, '../../../services/api/migraciones/0002_zonas.sql'), 'utf8');
    for (const p of PROVINCIAS) expect(sql).toContain(`('${p.codigo}', '${p.nombre}'`);
    for (const m of MUNICIPIOS_LA_HABANA) expect(sql).toContain(`'${m.replace(/'/g, "''")}'`);
  });
});
