import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { type ResumenPruebas, VistaPruebaPagoReal } from './PruebaPagoReal';

const resumen: ResumenPruebas = {
  disponible: true,
  entorno: 'produccion',
  minimoUsd: 1,
  maximoUsd: 5,
  pruebas: [
    {
      id: 'a',
      importeCentavos: 100,
      estado: 'pendiente',
      enlace: 'https://www.tropipay.com/money-request/x',
      creadoEn: '2026-12-13T17:00:00.000Z',
      importeConfirmadoCentavos: null,
      detalle: {},
    },
    {
      id: 'b',
      importeCentavos: 200,
      estado: 'pagado',
      enlace: 'https://www.tropipay.com/money-request/y',
      creadoEn: '2026-12-13T16:00:00.000Z',
      importeConfirmadoCentavos: 200,
      detalle: {},
    },
    {
      id: 'c',
      importeCentavos: 100,
      estado: 'pendiente',
      enlace: null,
      creadoEn: '2026-12-13T15:00:00.000Z',
      importeConfirmadoCentavos: null,
      detalle: { error: 'TropiPay token: HTTP 401' },
    },
  ],
};

describe('prueba de cobro real (D-113)', () => {
  it('importes de 1 a 5 USD, enlace y «Comprobar» solo en las pendientes, lo que confirma TropiPay y sus errores', () => {
    const html = renderToStaticMarkup(
      <VistaPruebaPagoReal
        idioma="es-CU"
        resumen={resumen}
        importeUsd={1}
        cambiarImporte={() => undefined}
        crear={() => undefined}
        comprobar={() => undefined}
        ocupado={false}
      />,
    );
    expect(html).toContain('Prueba de cobro real con TropiPay');
    expect(html).toContain('Cuenta de TropiPay: produccion.');
    for (const u of ['1.00 USD', '5.00 USD']) expect(html).toContain(u);
    expect(html).toContain('Crear el enlace de pago de 1.00 USD');
    expect(html.match(/Abrir la página de pago de TropiPay/g)).toHaveLength(1);
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('TropiPay confirma 2.00 USD.');
    expect(html).toContain('TropiPay no respondió bien: TropiPay token: HTTP 401');
  });
});
