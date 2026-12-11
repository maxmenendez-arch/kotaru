import { catalogos } from '@e24/textos';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Api } from './api';
import { Indicadores, TarjetaIndicador } from './Indicadores';
import {
  type IndicadorClave,
  cifraIndicador,
  puedeVerIndicadores,
  rutaIndicadores,
  textoBase,
  textoMeta,
} from './logica';
import { vistasPara } from './Panel';

const CLAVES: IndicadorClave['clave'][] = [
  'recompra60',
  'cobertura',
  'equidad',
  'tiempoAsignacion',
  'puntualidad',
  'noPresentados',
  'sustitucionATiempo',
  'calificacionMedia',
  'pagoTarjeta',
  'fugaEstimada',
];

const cobertura: IndicadorClave = {
  clave: 'cobertura',
  unidad: 'fraccion',
  meta: { tipo: 'minimo', valor: 0.95 },
  valor: 0.75,
  numerador: 3,
  denominador: 4,
  estado: 'no_cumple',
};

describe('panel 3: indicadores clave', () => {
  it('pestaña solo para coordinación, finanzas y administración', () => {
    expect(puedeVerIndicadores(['coordinador'])).toBe(true);
    expect(puedeVerIndicadores(['finanzas'])).toBe(true);
    expect(puedeVerIndicadores(['administrador'])).toBe(true);
    expect(puedeVerIndicadores(['soporte'])).toBe(false);
    expect(puedeVerIndicadores(['verificador'])).toBe(false);
    expect(vistasPara(['finanzas'])).toContain('indicadores');
    expect(vistasPara(['soporte'])).not.toContain('indicadores');
  });

  it('cifras en su unidad y en los dos idiomas', () => {
    expect(cifraIndicador('es-CU', 'fraccion', 0.75)).toMatch(/^75\s?%$/);
    expect(cifraIndicador('en', 'fraccion', 0.762)).toBe('76.2%');
    expect(cifraIndicador('es-CU', 'minutos', 25.5)).toBe('25,5 min');
    expect(cifraIndicador('es-CU', 'nota', 4.5)).toBe('4,5');
    expect(cifraIndicador('en', 'pares', 1)).toBe('1');
    expect(cifraIndicador('es-CU', 'pares', 3)).toBe('3');
    expect(cifraIndicador('es-CU', 'nota', null)).toBeNull();
  });

  it('meta y recuento en palabras', () => {
    expect(textoMeta('es-CU', cobertura)).toMatch(/^Meta: 95\s?% o más$/);
    expect(textoMeta('en', cobertura)).toBe('Target: 95% or more');
    const tiempo: IndicadorClave = {
      clave: 'tiempoAsignacion',
      unidad: 'minutos',
      meta: { tipo: 'maximo', valor: 30, estricta: true },
      valor: 25,
      denominador: 2,
      estado: 'cumple',
    };
    expect(textoMeta('es-CU', tiempo)).toBe('Meta: menos de 30 min');
    expect(textoBase('es-CU', tiempo)).toBe('Con 2 datos');
    expect(textoBase('es-CU', cobertura)).toBe('3 de 4');
    expect(textoBase('es-CU', { ...cobertura, numerador: 0, denominador: 0 })).toBeNull();
    const tarjeta: IndicadorClave = {
      clave: 'pagoTarjeta',
      unidad: 'fraccion',
      meta: { tipo: 'sube' },
      valor: 0.5,
      anterior: null,
      numerador: 16000,
      denominador: 21000,
      estado: 'sin_datos',
    };
    expect(textoMeta('es-CU', tarjeta)).toBe('Meta: creciente (periodo anterior: sin datos)');
    expect(textoBase('es-CU', tarjeta)).toBeNull();
    const fuga: IndicadorClave = {
      clave: 'fugaEstimada',
      unidad: 'pares',
      meta: { tipo: 'baja' },
      valor: 1,
      anterior: 0,
      denominador: 2,
      estado: 'no_cumple',
    };
    expect(textoMeta('en', fuga)).toBe('Target: falling (previous period: 0)');
  });

  it('la tarjeta dice el estado en palabras, no solo con el color', () => {
    const html = renderToStaticMarkup(<TarjetaIndicador idioma="es-CU" indicador={cobertura} />);
    expect(html).toContain('Cobertura');
    expect(html).toContain('No cumple la meta');
    expect(html).toContain('3 de 4');
    expect(html).toContain('indicador--no_cumple');
    const vacio = renderToStaticMarkup(
      <TarjetaIndicador idioma="en" indicador={{ ...cobertura, valor: null, estado: 'sin_datos' }} />,
    );
    expect(vacio).toContain('No data');
    expect(vacio).toContain('Not enough data');
  });

  it('cada indicador tiene nombre y definición en los dos idiomas', () => {
    for (const idioma of ['es-CU', 'en'] as const) {
      const panel = catalogos[idioma].panel;
      for (const clave of CLAVES) {
        expect(panel.indicador[clave].length).toBeGreaterThan(3);
        expect(panel.indicadorDef[clave].length).toBeGreaterThan(10);
      }
    }
  });

  it('pide los últimos días a la API y empieza cargando', () => {
    const ahora = Date.parse('2026-12-11T22:00:00.000Z');
    expect(rutaIndicadores(30, ahora)).toBe(
      '/panel/indicadores?desde=2026-11-11T22%3A00%3A00.000Z&hasta=2026-12-11T22%3A00%3A00.000Z',
    );
    const html = renderToStaticMarkup(<Indicadores api={new Api()} idioma="es-CU" />);
    expect(html).toContain('Indicadores');
    expect(html).toContain('Últimos 30 días');
    expect(html).toContain('role="status"');
  });
});
