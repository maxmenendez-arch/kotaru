import { catalogos } from '@e24/textos';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Api } from './api';
import { Conciliaciones, FilaAlerta, FilaConciliacion, Finanzas } from './Finanzas';
import {
  type Conciliacion,
  TIPOS_ALERTA,
  TIPOS_DIFERENCIA,
  ayerCuba,
  claveAlerta,
  puedeVerConciliacion,
  rutaConciliar,
  textoDiferencia,
} from './logica';

const PAGO = '00000000-0000-4000-8000-0000000000c1';
const YO = '00000000-0000-4000-8000-0000000000a2';
// 12/12/2026 01:30 UTC = 11/12 21:30 en La Habana (UTC−4 en este entorno, como `horaCuba`).
const AHORA = Date.parse('2026-12-12T01:30:00.000Z');

const conDiferencias: Conciliacion = {
  id: '00000000-0000-4000-8000-0000000000d1',
  fecha: '2026-12-10',
  proveedor: 'simulada',
  revisados: 7,
  diferencias: 2,
  estado: 'con_diferencias',
  creadoEn: '2026-12-11T11:05:00.000Z',
  detalle: [
    { pagoId: PAGO, tipo: 'importe', detalle: { nuestro: 4500, pasarela: 4000 } },
    { pagoId: PAGO, tipo: 'sin_asiento', detalle: { importe: 4500 } },
  ],
};

describe('panel 3: conciliación y alertas', () => {
  it('solo finanzas y administración la ven', () => {
    expect(puedeVerConciliacion(['finanzas'])).toBe(true);
    expect(puedeVerConciliacion(['administrador'])).toBe(true);
    for (const r of ['coordinador', 'soporte', 'verificador']) expect(puedeVerConciliacion([r])).toBe(false);
  });

  it('cada diferencia en palabras, con los importes en USD', () => {
    expect(textoDiferencia({ tipo: 'estado', detalle: { nuestro: 'cobrado', pasarela: 'pendiente' } })).toEqual({
      clave: 'panel.fin.d_estado',
      valores: { nuestro: 'cobrado', pasarela: 'pendiente' },
    });
    expect(textoDiferencia({ tipo: 'importe', detalle: { nuestro: 4500, pasarela: 4000 } }).valores).toEqual({
      nuestro: '45.00 USD',
      pasarela: '40.00 USD',
    });
    expect(textoDiferencia({ tipo: 'sin_asiento', detalle: { importe: 1250 } }).valores).toEqual({
      importe: '12.50 USD',
    });
    expect(textoDiferencia({ tipo: 'asiento_importe', detalle: { nuestro: 500, libro: 400 } }).valores).toEqual({
      nuestro: '5.00 USD',
      libro: '4.00 USD',
    });
    expect(textoDiferencia({ tipo: 'consulta_fallida', detalle: { estado: 'cobrado' } }).clave).toBe(
      'panel.fin.d_consulta_fallida',
    );
    // Un detalle incompleto no rompe la fila.
    expect(textoDiferencia({ tipo: 'importe', detalle: {} }).valores).toEqual({ nuestro: '?', pasarela: '?' });
    expect(textoDiferencia({ tipo: 'nuevo' as never, detalle: {} })).toEqual({
      clave: 'panel.fin.d_otra',
      valores: { tipo: 'nuevo' },
    });
  });

  it('repetir un día: hoy o antes, nunca después; por defecto ayer en La Habana', () => {
    expect(ayerCuba(AHORA)).toBe('2026-12-10');
    expect(rutaConciliar('2026-12-10', AHORA)).toBe('/conciliaciones?fecha=2026-12-10');
    expect(rutaConciliar('2026-12-11', AHORA)).toBe('/conciliaciones?fecha=2026-12-11');
    expect(rutaConciliar('2026-12-12', AHORA)).toBeNull();
    expect(rutaConciliar('', AHORA)).toBeNull();
    expect(rutaConciliar('10/12/2026', AHORA)).toBeNull();
    expect(rutaConciliar('2026-13-45', AHORA)).toBeNull();
  });

  it('una conciliación con diferencias y otra que cuadra, en los dos idiomas', () => {
    const es = renderToStaticMarkup(<FilaConciliacion idioma="es-CU" conciliacion={conDiferencias} />);
    expect(es).toContain('2026-12-10 · simulada · ⚠ Con diferencias');
    expect(es).toContain('7 pagos revisados · 2 diferencias · Hecha el 11/12 07:05');
    expect(es).toContain('El importe no coincide: aquí 45.00 USD, en la pasarela 40.00 USD.');
    expect(es).toContain('Cobro de 45.00 USD sin asiento en el libro.');
    expect(es).toContain(PAGO);
    expect(es).toContain('reembolso--pendiente');
    const en = renderToStaticMarkup(
      <FilaConciliacion
        idioma="en"
        conciliacion={{ ...conDiferencias, estado: 'cuadra', diferencias: 0, detalle: [] }}
      />,
    );
    expect(en).toContain('2026-12-10 · simulada · ✓ Balanced');
    expect(en).toContain('7 payments checked · 0 differences · Run on 11/12 07:05');
    expect(en).not.toContain('reembolso--pendiente');
    expect(en).not.toContain('<ul>');
  });

  it('una alerta con su tipo traducido y el texto del sistema tal cual', () => {
    const alerta = {
      id: '00000000-0000-4000-8000-0000000000e1',
      tipo: 'conciliacion',
      referencia: 'simulada:2026-12-10',
      mensaje: 'Conciliación del 2026-12-10: 2 diferencia(s) en 7 pago(s)',
      creadaEn: '2026-12-11T11:05:00.000Z',
    };
    const en = renderToStaticMarkup(<FilaAlerta idioma="en" alerta={alerta} />);
    expect(en).toContain('⚠ Reconciliation with differences · 11/12 07:05');
    expect(en).toContain('System text');
    expect(en).toContain('2 diferencia(s) en 7 pago(s)');
    const otra = renderToStaticMarkup(<FilaAlerta idioma="es-CU" alerta={{ ...alerta, tipo: 'desconocida' }} />);
    expect(otra).toContain('Otra alerta');
    expect(claveAlerta('sos')).toBe('panel.fin.a_sos');
  });

  it('cada tipo de diferencia y de alerta tiene texto en los dos idiomas', () => {
    for (const idioma of ['es-CU', 'en'] as const) {
      const fin = catalogos[idioma].panel.fin as Record<string, string>;
      for (const d of TIPOS_DIFERENCIA) expect(fin[`d_${d}`]?.length).toBeGreaterThan(10);
      for (const a of TIPOS_ALERTA) expect(fin[`a_${a}`]?.length).toBeGreaterThan(2);
      expect(fin.c_cuadra && fin.c_con_diferencias).toBeTruthy();
    }
  });

  it('la sección empieza cargando, con el día de ayer para repetir; solo para finanzas y administración', () => {
    const sola = renderToStaticMarkup(<Conciliaciones api={new Api()} idioma="es-CU" ahora={AHORA} />);
    expect(sola).toContain('Conciliación con la pasarela');
    expect(sola).toContain('role="status"');
    expect(sola).toContain('type="date"');
    expect(sola).toContain('value="2026-12-10"');
    expect(sola).toContain('Conciliar ese día');
    const finanzas = renderToStaticMarkup(<Finanzas api={new Api()} idioma="en" roles={['finanzas']} usuarioId={YO} />);
    expect(finanzas).toContain('Reconciliation with the payment gateway');
    const soporte = renderToStaticMarkup(
      <Finanzas api={new Api()} idioma="es-CU" roles={['soporte']} usuarioId={YO} />,
    );
    expect(soporte).not.toContain('Conciliación con la pasarela');
  });
});
