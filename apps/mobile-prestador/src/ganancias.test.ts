import { instanteHabana } from '@e24/config';
import { en, es, t } from '@e24/textos';
import { describe, expect, it } from 'vitest';
import {
  archivoComprobante,
  compararConMedia,
  esMes,
  fechaHabana,
  hayAnterior,
  haySiguiente,
  liquidacionesEnOrden,
  mesHabana,
  moverMes,
  nombreMes,
  rutaComprobante,
  rutaGanancias,
  textoHoras,
  usd,
} from './ganancias';

type Arbol = { [clave: string]: string | Arbol };
function claves(obj: Arbol, prefijo = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === 'string' ? [`${prefijo}${k}`] : claves(v, `${prefijo}${k}.`),
  );
}

describe('ganancias en la app del prestador (D-70)', () => {
  it('el mes es el de La Habana, también en el cambio de año, y se mueve con el año', () => {
    // 31 de diciembre a las 23:30 en La Habana ya es 1 de enero en UTC.
    const finDeAno = instanteHabana('2026-12-31', 23, 30);
    expect(new Date(finDeAno).toISOString().slice(0, 7)).toBe('2027-01');
    expect(mesHabana(finDeAno)).toBe('2026-12');
    expect(mesHabana(instanteHabana('2027-01-01', 0))).toBe('2027-01');
    expect(moverMes('2026-12', 1)).toBe('2027-01');
    expect(moverMes('2027-01', -1)).toBe('2026-12');
    expect(moverMes('2026-05', -1)).toBe('2026-04');
    expect(esMes('2026-12')).toBe(true);
    expect(esMes('2026-13')).toBe(false);
    expect(esMes('1999-12')).toBe(false);
  });

  it('no se pasa del mes actual ni de enero de 2000', () => {
    const ahora = instanteHabana('2026-12-12', 3);
    expect(haySiguiente('2026-12', ahora)).toBe(false);
    expect(haySiguiente('2026-11', ahora)).toBe(true);
    expect(haySiguiente('2025-12', ahora)).toBe(true);
    expect(hayAnterior('2000-01')).toBe(false);
    expect(hayAnterior('2000-02')).toBe(true);
  });

  it('rutas de la API y nombre del comprobante como el panel', () => {
    expect(rutaGanancias('2026-12')).toBe('/prestadores/yo/ganancias?mes=2026-12');
    expect(rutaComprobante('a1b2c3d4-0000', 'es-CU')).toBe('/liquidaciones/a1b2c3d4-0000/comprobante?idioma=es');
    expect(rutaComprobante('a/b', 'en')).toBe('/liquidaciones/a%2Fb/comprobante?idioma=en');
    expect(archivoComprobante('a1b2c3d4-0000-1111')).toBe('comprobante-a1b2c3d4.pdf');
  });

  it('importes en USD desde centavos y horas legibles', () => {
    expect(usd(0)).toBe('0.00 USD');
    expect(usd(1250)).toBe('12.50 USD');
    expect(usd(-305)).toBe('-3.05 USD');
    expect(usd(123456)).toBe('1234.56 USD');
    expect(textoHoras(0)).toBe('0 min');
    expect(textoHoras(45)).toBe('45 min');
    expect(textoHoras(480)).toBe('8 h');
    expect(textoHoras(450)).toBe('7 h 30 min');
    expect(textoHoras(-10)).toBe('0 min');
  });

  it('compara con la media de la red con media hora de margen y sin media con menos de 3', () => {
    expect(compararConMedia(600, null)).toEqual({ clave: 'sinMedia' });
    expect(compararConMedia(600, 580)).toEqual({ clave: 'comoMedia' });
    expect(compararConMedia(600, 630)).toEqual({ clave: 'comoMedia' });
    expect(compararConMedia(690, 530)).toEqual({ clave: 'porEncima', diferencia: 160 });
    expect(compararConMedia(240, 530)).toEqual({ clave: 'porDebajo', diferencia: 290 });
  });

  it('mes en palabras, fechas de La Habana y liquidaciones de la más reciente a la más antigua', () => {
    expect(nombreMes('2026-12', 'es-CU')).toBe('diciembre de 2026');
    expect(nombreMes('2027-01', 'en')).toBe('January 2027');
    // Pagada a las 21:00 del lunes en La Habana: ya es martes en UTC, la fecha es la de Cuba.
    expect(fechaHabana(new Date(instanteHabana('2026-12-07', 21)).toISOString())).toBe('2026-12-07');
    const ls = [
      { asientoId: 'a', semana: '2026-11-30', fecha: '2026-12-01T15:00:00.000Z', pagado: 1, compensado: 0 },
      { asientoId: 'b', semana: '2026-12-07', fecha: '2026-12-08T15:00:00.000Z', pagado: 2, compensado: 0 },
    ];
    expect(liquidacionesEnOrden(ls).map((l) => l.asientoId)).toEqual(['b', 'a']);
    expect(ls.map((l) => l.asientoId)).toEqual(['a', 'b']);
  });

  it('textos de la pestaña en los dos idiomas, con las mismas claves y variables', () => {
    const clavesEs = claves((es as unknown as { prestador: { gan: Arbol } }).prestador.gan);
    const clavesEn = claves((en as unknown as { prestador: { gan: Arbol } }).prestador.gan);
    expect(clavesEn.sort()).toEqual(clavesEs.sort());
    expect(t('es-CU', 'prestador.ganancias')).toBe('Ganancias');
    expect(t('en', 'prestador.ganancias')).toBe('Earnings');
    expect(t('es-CU', 'prestador.gan.porEncima', { diferencia: '2 h 40 min', media: '8 h 50 min' })).toBe(
      '2 h 40 min más que la media de la red (8 h 50 min).',
    );
    expect(t('en', 'prestador.gan.pagadoEl', { fecha: '2026-12-07', importe: usd(9000) })).toBe(
      'Paid on 2026-12-07: 90.00 USD',
    );
  });
});
