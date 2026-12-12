import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { type AlertaSistema, type EstadoSistema, ordenarAlertas, puedeVerSistema, textoAlertaSistema } from './logica';
import { vistasPara } from './Panel';
import { InformeSistema } from './Sistema';

const CODIGOS: AlertaSistema['codigo'][] = [
  'worker_sin_latido',
  'copia_vencida',
  'copia_fallida',
  'avisos_fallidos',
  'avisos_atascados',
  'tareas_fallidas',
  'errores_5xx',
  'cola_atascada',
  'redis_error',
  'base_error',
];

const estado: EstadoSistema = {
  version: '20261212-1500-abc1234',
  entorno: 'piloto',
  hora: '2026-12-12T15:00:00.000Z',
  baseDeDatos: 'ok',
  redis: 'ok',
  ultimoLatido: '2026-12-12T14:59:30.000Z',
  tareas: [
    { nombre: 'conciliacion', en: '2026-12-12T09:00:00.000Z', resultado: 'fallida' },
    { nombre: 'latido', en: '2026-12-12T14:59:30.000Z', resultado: 'ok' },
  ],
  ultimaCopia: { archivo: 'e24-2026-12-12.copia', creadaEn: '2026-12-12T08:30:00.000Z', restauracion: 'ok' },
  ultimaCopiaOk: '2026-12-12T08:30:00.000Z',
  avisosFallidos24h: 0,
  avisosAtascados: 0,
  cola: { espera: 0, activos: 1, fallidos: 2, retrasados: 5 },
  api: {
    ventanaMinutos: 60,
    desde: '2026-12-12T14:01:00.000Z',
    arrancadaEn: '2026-12-12T12:43:00.000Z',
    peticiones: { total: 12, '2xx': 9, '3xx': 0, '4xx': 2, '5xx': 1 },
    rutas: [{ ruta: 'GET /panel/monitor', peticiones: 10, errores5xx: 0, p50: 12, p95: 40 }],
    errores: [{ ruta: 'GET /pacientes/:id', estado: 500, en: '2026-12-12T14:30:00.000Z' }],
  },
  alertas: [],
};

describe('panel 3: estado del sistema (F1-41)', () => {
  it('pestaña para coordinación, soporte y administración (como la API)', () => {
    expect(puedeVerSistema(['coordinador'])).toBe(true);
    expect(puedeVerSistema(['soporte'])).toBe(true);
    expect(puedeVerSistema(['administrador'])).toBe(true);
    expect(puedeVerSistema(['finanzas'])).toBe(false);
    expect(puedeVerSistema(['verificador'])).toBe(false);
    expect(vistasPara(['soporte'])).toContain('sistema');
    expect(vistasPara(['finanzas'])).not.toContain('sistema');
  });

  it('cada alerta tiene su frase en los dos idiomas, con la cifra', () => {
    for (const codigo of CODIGOS)
      for (const idioma of ['es-CU', 'en'] as const) {
        const texto = textoAlertaSistema(idioma, { codigo, nivel: 'aviso', valor: 3 });
        expect(texto).not.toContain('panel.sis');
        expect(texto).not.toMatch(/\{\w+\}/);
      }
    expect(textoAlertaSistema('es-CU', { codigo: 'avisos_fallidos', nivel: 'aviso', valor: 2 })).toContain(
      '2 aviso(s)',
    );
    expect(textoAlertaSistema('en', { codigo: 'errores_5xx', nivel: 'aviso', valor: 4 })).toContain(
      '4 server error(s)',
    );
  });

  it('las críticas van primero', () => {
    expect(
      ordenarAlertas([
        { codigo: 'errores_5xx', nivel: 'aviso', valor: 1 },
        { codigo: 'copia_vencida', nivel: 'critica' },
        { codigo: 'avisos_fallidos', nivel: 'aviso', valor: 1 },
        { codigo: 'worker_sin_latido', nivel: 'critica' },
      ]).map((a) => a.codigo),
    ).toEqual(['copia_vencida', 'worker_sin_latido', 'errores_5xx', 'avisos_fallidos']);
  });

  it('sin alertas: «todo en orden», servicios, copia, peticiones y rutas', () => {
    const html = renderToStaticMarkup(<InformeSistema idioma="es-CU" estado={estado} />);
    expect(html).toContain('Todo en orden');
    expect(html).toContain('Versión 20261212-1500-abc1234 (piloto)');
    expect(html).toContain('restauración comprobada');
    expect(html).toContain('conciliacion: falló');
    expect(html).toContain('latido: bien');
    expect(html).toContain('12 en total: 9 bien, 2 rechazadas (4xx), 1 con error del servidor (5xx)');
    expect(html).toContain('GET /panel/monitor');
    expect(html).toContain('GET /pacientes/:id (500)');
    expect(html).toContain('Cola del worker');
    expect(html).toContain('0 en espera, 1 en curso, 5 programadas, 2 fallidas guardadas');
    expect(html).not.toContain('panel.sis');
    // Sin poder leer la cola, se dice; sin Redis configurado, la línea no sale.
    expect(renderToStaticMarkup(<InformeSistema idioma="en" estado={{ ...estado, cola: null }} />)).toContain(
      'Worker queue</dt><dd>could not be read',
    );
    expect(
      renderToStaticMarkup(<InformeSistema idioma="es-CU" estado={{ ...estado, redis: 'sin_configurar' }} />),
    ).not.toContain('Cola del worker');
  });

  it('con alertas: el nivel en palabras y nada sin traducir, también en inglés', () => {
    const conAlertas: EstadoSistema = {
      ...estado,
      redis: 'error',
      ultimoLatido: null,
      ultimaCopia: { ...estado.ultimaCopia!, restauracion: 'fallida' },
      avisosFallidos24h: 2,
      alertas: [
        { codigo: 'avisos_fallidos', nivel: 'aviso', valor: 2 },
        { codigo: 'redis_error', nivel: 'critica' },
        { codigo: 'worker_sin_latido', nivel: 'critica' },
        { codigo: 'copia_fallida', nivel: 'critica' },
      ],
      api: { ...estado.api, rutas: [], errores: [] },
    };
    const es = renderToStaticMarkup(<InformeSistema idioma="es-CU" estado={conAlertas} />);
    expect(es).toContain('Crítica:</strong> Redis no responde.');
    expect(es).toContain('Aviso:</strong> 2 aviso(s) sin entregar');
    expect(es.indexOf('Redis no responde')).toBeLessThan(es.indexOf('2 aviso(s)'));
    expect(es).toContain('sin latido');
    expect(es).toContain('la restauración falló');
    expect(es).toContain('Sin peticiones en la última hora.');
    expect(es).not.toContain('Todo en orden');
    const en = renderToStaticMarkup(<InformeSistema idioma="en" estado={{ ...conAlertas, ultimaCopia: null }} />);
    expect(en).toContain('Critical:</strong> Redis is not answering.');
    expect(en).toContain('none yet');
    expect(en).not.toContain('panel.sis');
  });
});
