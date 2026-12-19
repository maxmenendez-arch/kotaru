import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { vistasPara } from './Panel';
import { type MiembroPersonal, VistaPersonal } from './Personal';

const miembros: MiembroPersonal[] = [
  {
    id: 'max',
    email: 'max@demo.enfermera24.com',
    telefono: null,
    roles: ['administrador', 'verificador'],
    estado: 'activo',
    dobleFactor: true,
  },
  {
    id: 'c1',
    email: null,
    telefono: '+5351234567',
    roles: ['cliente', 'coordinador'],
    estado: 'activo',
    dobleFactor: false,
  },
];

describe('personal del panel (D-118)', () => {
  it('solo la administración tiene la pestaña', () => {
    expect(vistasPara(['administrador'])).toContain('personal');
    expect(vistasPara(['coordinador', 'verificador'])).not.toContain('personal');
  });

  it('lista roles con su botón para quitarlos; la administración propia no se puede quitar', () => {
    const html = renderToStaticMarkup(
      <VistaPersonal
        idioma="es-CU"
        miembros={miembros}
        yoId="max"
        dar={() => undefined}
        quitar={() => undefined}
        ocupado={false}
      />,
    );
    expect(html).toContain('max@demo.enfermera24.com');
    expect(html).toContain('tu cuenta');
    expect(html).toContain('+5351234567');
    expect(html).toContain('aún sin doble factor');
    expect(html).toContain('Quitar el rol Administración a max@demo.enfermera24.com');
    expect(html).toContain('Quitar el rol Coordinación a +5351234567');
    // «cliente» no es un rol del personal: no sale como botón.
    expect(html).not.toMatch(/cliente ✕/);
    // El botón de su propia administración está desactivado.
    expect(html).toMatch(/aria-label="Quitar el rol Administración a max@demo[^"]*"[^>]*disabled=""/);
    expect(html).toContain('Monitor, cola, alta por teléfono');
  });
});
