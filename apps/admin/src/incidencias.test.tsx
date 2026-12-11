import { catalogos } from '@e24/textos';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Api } from './api';
import { DetalleIncidencia, FilaIncidencia, Incidencias, textoTipoIncidencia } from './Incidencias';
import {
  FILTROS_INCIDENCIAS,
  type IncidenciaDetalle,
  type IncidenciaResumen,
  RESOLUCIONES,
  cuerpoResolucion,
  plazoIncidencia,
  puedeVerIncidencias,
  rutaIncidencias,
} from './logica';
import { vistasPara } from './Panel';

const AHORA = Date.parse('2026-12-11T23:00:00.000Z');
const TIPOS = ['no_presentado', 'retraso', 'trato_inadecuado', 'dano_perdida', 'cobro', 'seguridad', 'acoso', 'sos'];

const acoso: IncidenciaResumen = {
  id: '00000000-0000-4000-8000-000000000001',
  turnoId: '00000000-0000-4000-8000-000000000002',
  solicitudId: '00000000-0000-4000-8000-000000000003',
  tipo: 'acoso',
  gravedad: 'critica',
  estado: 'abierta',
  reportanteRol: 'cliente',
  suspensionPreventiva: true,
  responderAntes: '2026-12-11T22:00:00.000Z',
  primeraRespuestaEn: null,
  vencida: true,
  resolucion: null,
  resueltaEn: null,
  creadaEn: '2026-12-11T20:00:00.000Z',
  descripcion: 'Me habló de forma inadecuada (dato sintético).',
};

describe('panel 3: incidencias', () => {
  it('pestaña para coordinación, soporte y administración', () => {
    expect(puedeVerIncidencias(['coordinador'])).toBe(true);
    expect(puedeVerIncidencias(['soporte'])).toBe(true);
    expect(puedeVerIncidencias(['administrador'])).toBe(true);
    expect(puedeVerIncidencias(['finanzas'])).toBe(false);
    expect(puedeVerIncidencias(['verificador'])).toBe(false);
    expect(vistasPara(['soporte'])).toContain('incidencias');
    expect(vistasPara(['finanzas'])).not.toContain('incidencias');
  });

  it('rutas de la lista según el filtro', () => {
    expect(rutaIncidencias('abiertas')).toBe('/incidencias?abiertas=1');
    expect(rutaIncidencias('en_revision')).toBe('/incidencias?estado=en_revision');
    expect(rutaIncidencias('resuelta')).toBe('/incidencias?estado=resuelta');
    expect(rutaIncidencias('todas')).toBe('/incidencias');
  });

  it('plazo de primera respuesta en palabras', () => {
    expect(plazoIncidencia(acoso, 'es-CU', AHORA)).toEqual({
      clave: 'panel.inc.vencida',
      vars: { hora: '11/12 18:00' },
    });
    const aTiempo = { ...acoso, vencida: false, responderAntes: '2026-12-12T00:30:00.000Z' };
    expect(plazoIncidencia(aTiempo, 'es-CU', AHORA)).toEqual({
      clave: 'panel.inc.responderAntes',
      vars: { hora: '11/12 20:30', relativo: 'en 1 h 30 min' },
    });
    const respondida = { ...acoso, vencida: false, primeraRespuestaEn: '2026-12-11T21:00:00.000Z' };
    expect(plazoIncidencia(respondida, 'en', AHORA).clave).toBe('panel.inc.respondida');
    expect(plazoIncidencia({ ...respondida, vencida: true }, 'en', AHORA).clave).toBe('panel.inc.respondidaTarde');
  });

  it('la resolución pide una opción válida y una nota', () => {
    expect(cuerpoResolucion('', '')).toEqual({ faltan: ['faltaResolucion', 'faltaNota'] });
    expect(cuerpoResolucion('perdonar', 'Hablado con las dos partes')).toEqual({ faltan: ['faltaResolucion'] });
    expect(cuerpoResolucion('advertencia', ' ok ')).toEqual({ faltan: ['faltaNota'] });
    expect(cuerpoResolucion('advertencia', '  Hablado con las dos partes ')).toEqual({
      cuerpo: { resolucion: 'advertencia', nota: 'Hablado con las dos partes' },
    });
  });

  it('la fila dice tipo, gravedad, estado y plazo en palabras', () => {
    const html = renderToStaticMarkup(<FilaIncidencia idioma="es-CU" incidencia={acoso} ahora={AHORA} />);
    expect(html).toContain('Acoso · Crítica · Abierta');
    expect(html).toContain('Reporta: cliente');
    expect(html).toContain('Vencida: había que responder antes de las 11/12 18:00');
    expect(html).toContain('suspendida de forma preventiva');
    expect(html).toContain('incidencia--vencida');
    const resuelta = renderToStaticMarkup(
      <FilaIncidencia
        idioma="en"
        incidencia={{
          ...acoso,
          tipo: 'sos',
          estado: 'resuelta',
          resolucion: 'suspension',
          resueltaEn: acoso.responderAntes,
        }}
      />,
    );
    expect(resuelta).toContain('SOS · Critical · Resolved');
    expect(resuelta).toContain('Resolved at 11/12 18:00: Suspension');
    expect(resuelta).not.toContain('preventively suspended');
  });

  it('el detalle muestra lo contado, las evidencias y las acciones si sigue abierta', () => {
    const detalle: IncidenciaDetalle = {
      ...acoso,
      resolucionNota: null,
      evidencias: [
        {
          id: 'e1',
          tipo: 'nota',
          referencia: null,
          nota: 'Llamé a la clienta (sintético).',
          agregadaPor: 'u1',
          creadaEn: '2026-12-11T21:30:00.000Z',
        },
        { id: 'e2', tipo: 'chat', referencia: 'mensaje-42', nota: null, agregadaPor: 'u1', creadaEn: acoso.creadaEn },
      ],
    };
    const html = renderToStaticMarkup(<DetalleIncidencia api={new Api()} idioma="es-CU" incidencia={detalle} />);
    expect(html).toContain('Me habló de forma inadecuada');
    expect(html).toContain('Nota, a las 11/12 17:30');
    expect(html).toContain('Llamé a la clienta');
    expect(html).toContain('mensaje-42');
    expect(html).toContain('Tomar la incidencia');
    expect(html).toContain('Añadir la nota');
    expect(html).toContain('Elige una resolución');
    expect(html).toContain('dos aprobaciones');
    const cerrada = renderToStaticMarkup(
      <DetalleIncidencia
        api={new Api()}
        idioma="en"
        incidencia={{
          ...detalle,
          estado: 'resuelta',
          resolucion: 'advertencia',
          resueltaEn: '2026-12-11T22:30:00.000Z',
          resolucionNota: 'Warned (synthetic).',
          evidencias: [],
        }}
      />,
    );
    expect(cerrada).toContain('Resolved at 11/12 18:30: Warning');
    expect(cerrada).toContain('Warned (synthetic).');
    expect(cerrada).toContain('No evidence yet.');
    expect(cerrada).not.toContain('Take the incident');
    expect(cerrada).not.toContain('Add the note');
  });

  it('cada tipo, filtro, estado y resolución tiene texto en los dos idiomas', () => {
    for (const idioma of ['es-CU', 'en'] as const) {
      const inc = catalogos[idioma].panel.inc as Record<string, string>;
      for (const tipo of TIPOS) expect(textoTipoIncidencia(idioma, tipo)).not.toMatch(/^(incidencia|panel)\./);
      for (const f of FILTROS_INCIDENCIAS) expect(inc[`f_${f}`]?.length).toBeGreaterThan(2);
      for (const e of ['abierta', 'en_revision', 'resuelta']) expect(inc[`e_${e}`]?.length).toBeGreaterThan(3);
      for (const r of RESOLUCIONES) expect(inc[`res_${r}`]?.length).toBeGreaterThan(3);
      for (const q of ['cliente', 'prestador', 'coordinacion']) expect(inc[`q_${q}`]?.length).toBeGreaterThan(3);
      for (const ev of ['bitacora', 'checkin', 'chat', 'nota']) expect(inc[`ev_${ev}`]?.length).toBeGreaterThan(3);
    }
  });

  it('la pestaña empieza cargando las que faltan por cerrar', () => {
    const html = renderToStaticMarkup(<Incidencias api={new Api()} idioma="es-CU" />);
    expect(html).toContain('Incidencias');
    expect(html).toContain('Por cerrar (abiertas y en revisión)');
    expect(html).toContain('role="status"');
  });
});
