import { catalogos } from '@e24/textos';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Api } from './api';
import { FilaLiquidacion, Finanzas, Liquidaciones } from './Finanzas';
import {
  type FilaLiquidacion as DatosLiquidacion,
  anioCertificado,
  estadoLiquidacion,
  puedeLiquidar,
  rutaCertificado,
  rutaComprobante,
} from './logica';

const YO = '00000000-0000-4000-8000-0000000000a2';
const MAYRA = '00000000-0000-4000-8000-0000000000b1';
const ASIENTO = '00000000-0000-4000-8000-0000000000f1';
// 12/12/2026 02:30 UTC = 11/12 22:30 en La Habana.
const AHORA = Date.parse('2026-12-12T02:30:00.000Z');

const pendiente: DatosLiquidacion = {
  prestadorId: MAYRA,
  nombre: 'Mayra Pérez',
  porPagar: 12500,
  retenido: 2500,
  disponible: 10000,
  deuda: 1500,
  liquidable: 8500,
  liquidadaEstaSemana: false,
  asientoId: null,
};

describe('Liquidaciones en la pestaña «Finanzas» (F1-34, D-62)', () => {
  it('solo finanzas y administración liquidan; estado de cada fila', () => {
    expect(puedeLiquidar(['finanzas'])).toBe(true);
    expect(puedeLiquidar(['administrador'])).toBe(true);
    expect(puedeLiquidar(['coordinador', 'soporte'])).toBe(false);
    expect(estadoLiquidacion(pendiente)).toBe('liquidable');
    expect(estadoLiquidacion({ ...pendiente, liquidable: 0 })).toBe('nada');
    expect(estadoLiquidacion({ ...pendiente, liquidable: 0, liquidadaEstaSemana: true, asientoId: ASIENTO })).toBe(
      'hecha',
    );
  });

  it('rutas de los PDF en el idioma del panel y año del certificado', () => {
    expect(rutaComprobante(ASIENTO, 'es-CU')).toBe(`/liquidaciones/${ASIENTO}/comprobante?idioma=es`);
    expect(rutaComprobante(ASIENTO, 'en')).toBe(`/liquidaciones/${ASIENTO}/comprobante?idioma=en`);
    expect(rutaCertificado(MAYRA, 2026, 'es-CU')).toBe(
      `/liquidaciones/certificado?anio=2026&prestadorId=${MAYRA}&idioma=es`,
    );
    expect(anioCertificado(AHORA)).toBe(2026);
    // En enero, el año que acaba de cerrarse (La Habana: 15/01/2027 08:00).
    expect(anioCertificado(Date.parse('2027-01-15T13:00:00.000Z'))).toBe(2026);
    // El 1 de enero a las 02:00 UTC todavía es 31/12 en La Habana.
    expect(anioCertificado(Date.parse('2027-01-01T02:00:00.000Z'))).toBe(2026);
    expect(anioCertificado(Date.parse('2027-02-01T15:00:00.000Z'))).toBe(2027);
  });

  it('fila pendiente es/en: saldos en palabras, liquidar y el certificado; sin comprobante todavía', () => {
    const es = renderToStaticMarkup(<FilaLiquidacion api={new Api()} idioma="es-CU" fila={pendiente} ahora={AHORA} />);
    expect(es).toContain('Mayra Pérez · A pagar ahora: 85.00 USD');
    expect(es).toContain('Por pagar: 125.00 USD · Retenido 48 h: 25.00 USD · Disponible: 100.00 USD');
    expect(es).toContain('Deuda de efectivo: 15.00 USD');
    expect(es).toContain('Liquidar 85.00 USD');
    expect(es).toContain('Certificado de ingresos 2026 (PDF)');
    expect(es).not.toContain('comprobante (PDF)');
    expect(es).toContain('reembolso--pendiente');
    const en = renderToStaticMarkup(<FilaLiquidacion api={new Api()} idioma="en" fila={pendiente} ahora={AHORA} />);
    expect(en).toContain('Mayra Pérez · To pay now: 85.00 USD');
    expect(en).toContain('Pay out 85.00 USD');
    expect(en).toContain('Income certificate 2026 (PDF)');
  });

  it('fila ya liquidada: ✓, sin botón de pagar y con el comprobante; sin nombre, el texto por defecto', () => {
    const hecha = { ...pendiente, nombre: null, liquidable: 0, liquidadaEstaSemana: true, asientoId: ASIENTO };
    const es = renderToStaticMarkup(<FilaLiquidacion api={new Api()} idioma="es-CU" fila={hecha} ahora={AHORA} />);
    expect(es).toContain('Prestador sin nombre · ✓ Liquidada esta semana');
    expect(es).not.toContain('Liquidar ');
    expect(es).toContain('Descargar el comprobante (PDF)');
    expect(es).not.toContain('reembolso--pendiente');
    const nada = renderToStaticMarkup(
      <FilaLiquidacion api={new Api()} idioma="en" fila={{ ...pendiente, liquidable: 0 }} ahora={AHORA} />,
    );
    expect(nada).toContain('Nothing to pay yet');
    expect(nada).not.toContain('Pay out');
  });

  it('Api.descargar con sesión devuelve el PDF y traduce los errores', async () => {
    const f = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes('/auth/renovar'))
        return new Response(JSON.stringify({ acceso: 'a', renovacion: 'r2' }), { status: 200 });
      if (String(url).includes('/comprobante')) return new Response(new Blob(['%PDF-1.4']), { status: 200 });
      return new Response(JSON.stringify({ error: 'sin_permiso' }), { status: 403 });
    });
    const api = new Api('/api/v1', f as unknown as typeof fetch);
    await expect(api.descargar('/x')).rejects.toMatchObject({ codigo: 'no_autenticado' });
    api.abrir({ acceso: 'a', renovacion: 'r' });
    const blob = await api.descargar(rutaComprobante(ASIENTO, 'es-CU'));
    expect(await blob.text()).toBe('%PDF-1.4');
    await expect(api.descargar('/liquidaciones/certificado?anio=2026')).rejects.toMatchObject({
      estado: 403,
      codigo: 'sin_permiso',
    });
  });

  it('textos es/en con las mismas claves; la sección solo para finanzas y administración', () => {
    const es = catalogos['es-CU'].panel.fin as Record<string, string>;
    const en = catalogos.en.panel.fin as Record<string, string>;
    for (const clave of Object.keys(es).filter((c) => c.startsWith('l_') || c.startsWith('liquid')))
      expect(en[clave]?.length, clave).toBeGreaterThan(2);
    const sola = renderToStaticMarkup(<Liquidaciones api={new Api()} idioma="es-CU" ahora={AHORA} />);
    expect(sola).toContain('Liquidaciones de la semana');
    expect(sola).toContain('role="status"');
    expect(
      renderToStaticMarkup(<Finanzas api={new Api()} idioma="en" roles={['finanzas']} usuarioId={YO} />),
    ).toContain('This week&#x27;s payouts');
    expect(
      renderToStaticMarkup(<Finanzas api={new Api()} idioma="es-CU" roles={['coordinador']} usuarioId={YO} />),
    ).not.toContain('Liquidaciones de la semana');
  });
});
