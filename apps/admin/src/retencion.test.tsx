import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { type InformeRetencion, rutaRetencion } from './logica';
import { VistaRetencion } from './Retencion';

const informe: InformeRetencion = {
  desde: '2026-11-12T16:00:00.000Z',
  hasta: '2026-12-12T16:00:00.000Z',
  recompra: [
    { dias: 30, cohorte: 2, vuelven: 1, valor: 0.5 },
    { dias: 60, cohorte: 0, vuelven: 0, valor: null },
    { dias: 90, cohorte: 4, vuelven: 3, valor: 0.75 },
  ],
  dosOMas: { clientes: 5, conDosOMas: 4, valor: 0.8 },
  senales: [
    {
      tipo: 'par_sin_volver',
      clienteId: '11111111-1111-4111-8111-111111111111',
      prestadorId: '22222222-2222-4222-8222-222222222222',
      cuenta: 3,
      ultimo: '2026-10-01T14:00:00.000Z',
    },
    {
      tipo: 'intentos_contacto',
      clienteId: '33333333-3333-4333-8333-333333333333',
      prestadorId: '44444444-4444-4444-8444-444444444444',
      cuenta: 1,
      ultimo: '2026-12-10T14:00:00.000Z',
    },
  ],
};

describe('F1-42: retención y fuga en el panel', () => {
  it('ruta con el mismo periodo que los indicadores', () => {
    const ahora = Date.parse('2026-12-12T16:00:00Z');
    expect(rutaRetencion(30, ahora)).toBe(
      `/panel/retencion?desde=${encodeURIComponent('2026-11-12T16:00:00.000Z')}&hasta=${encodeURIComponent('2026-12-12T16:00:00.000Z')}`,
    );
  });

  it('recompra, clientes con 2 o más y señales en español', () => {
    const html = renderToStaticMarkup(<VistaRetencion idioma="es-CU" informe={informe} />);
    expect(html).toContain('Recompra a 30 días');
    expect(html).toContain('Recompra a 90 días');
    expect(html).toContain('Sin datos');
    expect(html).toContain('Clientes con 2 o más servicios');
    expect(html).toMatch(/80\s?%/);
    expect(html).toContain('Dejó de pedir tras 2 o más servicios con el mismo prestador (1)');
    expect(html).toContain('Intentos de contacto externo en el chat (1)');
    expect(html).not.toContain('Cancelaciones repetidas');
    expect(html).toContain('Cliente 11111111…');
    expect(html).toContain('3 veces');
  });

  it('en inglés y sin señales', () => {
    const html = renderToStaticMarkup(<VistaRetencion idioma="en" informe={{ ...informe, senales: [] }} />);
    expect(html).toContain('30-day repeat purchase');
    expect(html).toContain('Clients with 2 or more services');
    expect(html).toContain('No leakage signals right now.');
  });
});
