import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Api } from './api';
import {
  type TurnoExplicado,
  cuerpoAsignacion,
  elegiblesAMano,
  esUuid,
  grupoRespuesta,
  motivoManualValido,
  puedeAsignarAMano,
  puedeEditarConfiguracion,
  puedeVerAsignacion,
  tasaDesdeTexto,
  textoRespuesta,
} from './logica';
import { Asignacion, FormularioManual, VistaTurnoExplicado } from './Panel2';

const turno = (extra: Partial<TurnoExplicado> = {}): TurnoExplicado => ({
  turnoId: '00000000-0000-4000-8000-000000000001',
  inicio: '2026-12-12T13:00:00.000Z',
  fin: '2026-12-12T21:00:00.000Z',
  prestadorId: null,
  manual: false,
  escaladoEn: '2026-12-11T12:00:00.000Z',
  motivoEscalado: 'sin_candidatos',
  evaluaciones: [
    {
      evaluadoEn: '2026-12-11T11:00:00.000Z',
      modo: 'horas',
      semilla: 42,
      mediana: 8,
      orden: [
        {
          prestadorId: 'a',
          horasVentana: 0,
          indice: 0,
          nuevoConMediana: true,
          turnoConsumido: false,
          esFavorito: false,
          distanciaKm: 2.345,
        },
        {
          prestadorId: 'b',
          horasVentana: 12,
          indice: 12,
          nuevoConMediana: false,
          turnoConsumido: true,
          esFavorito: true,
          distanciaKm: null,
        },
      ],
      descartes: [{ prestadorId: 'c', motivos: ['fuera_de_zona', 'deuda_efectivo'] }],
    },
  ],
  ofertas: [
    {
      prestadorId: 'a',
      orden: 1,
      enviadaEn: '2026-12-11T11:00:00.000Z',
      venceEn: '2026-12-11T12:00:00.000Z',
      respuesta: 'rechazada',
      motivo: 'enfermedad',
    },
    {
      prestadorId: 'd',
      orden: 2,
      enviadaEn: '2026-12-11T11:30:00.000Z',
      venceEn: '2026-12-11T12:30:00.000Z',
      respuesta: null,
      motivo: null,
    },
  ],
  nombres: { a: 'Ana Sintética', b: 'Berta Sintética', c: 'Carla Sintética', d: 'Dora Sintética' },
  ...extra,
});

describe('panel 2: asignación manual (F1-33)', () => {
  it('sin motivo es imposible: el formulario no envía nada', () => {
    expect(motivoManualValido('')).toBe(false);
    expect(motivoManualValido('     ')).toBe(false);
    expect(motivoManualValido(' ok  ')).toBe(false);
    expect(motivoManualValido('  Aceptó por teléfono ')).toBe(true);
    expect(motivoManualValido('x'.repeat(501))).toBe(false);
    expect(cuerpoAsignacion('a', '')).toEqual({ faltan: ['faltaMotivoManual'] });
    expect(cuerpoAsignacion('', '   ')).toEqual({ faltan: ['faltaPrestador', 'faltaMotivoManual'] });
    expect(cuerpoAsignacion('a', '  Conoce a la paciente ')).toEqual({
      cuerpo: { prestadorId: 'a', motivo: 'Conoce a la paciente' },
    });
  });

  it('roles: coordinación asigna; administración ve; solo administración cambia la configuración', () => {
    expect(puedeAsignarAMano(['coordinador'])).toBe(true);
    expect(puedeAsignarAMano(['administrador'])).toBe(false);
    expect(puedeVerAsignacion(['administrador'])).toBe(true);
    expect(puedeVerAsignacion(['soporte'])).toBe(false);
    expect(puedeEditarConfiguracion(['coordinador'])).toBe(false);
    expect(puedeEditarConfiguracion(['administrador'])).toBe(true);
  });

  it('elegibles: orden del motor, luego ofertas y al final descartados, sin repetir y con nombre', () => {
    expect(elegiblesAMano(turno())).toEqual([
      { id: 'a', nombre: 'Ana Sintética' },
      { id: 'b', nombre: 'Berta Sintética' },
      { id: 'd', nombre: 'Dora Sintética' },
      { id: 'c', nombre: 'Carla Sintética' },
    ]);
  });

  it('la explicación muestra orden con índice, descartes con motivo en palabras y ofertas', () => {
    const html = renderToStaticMarkup(<VistaTurnoExplicado turno={turno()} idioma="es-CU" />);
    expect(html).toContain('Sin asignar');
    expect(html).toContain('Escalado a la coordinación: sin_candidatos');
    expect(html).toContain('Ana Sintética');
    expect(html).toContain('índice 12 · 12 h en la ventana');
    expect(html).toContain('favorito del cliente');
    expect(html).toContain('2.3 km');
    expect(html).toMatch(
      /Carla Sintética<\/strong><span class="explicacion__datos">fuera de su zona, deuda de efectivo por encima del límite</,
    );
    expect(html).toContain('rechazada (enfermedad)');
    expect(html).toContain('esperando respuesta');
    // D-104: la respuesta a cada oferta va en una etiqueta con su grupo de color; el favorito, en otra.
    expect(html).toContain('estado-panel--atencion">rechazada (enfermedad)');
    expect(html).toMatch(/estado-panel--activo">esperando respuesta/);
    expect(html).toContain('estado-panel--hecho">favorito del cliente');
    expect(grupoRespuesta(null)).toBe('activo');
    expect(grupoRespuesta('aceptada')).toBe('hecho');
    expect(grupoRespuesta('vencida')).toBe('atencion');
    expect(grupoRespuesta('anulada')).toBe('cerrado');
    const en = renderToStaticMarkup(<VistaTurnoExplicado turno={turno()} idioma="en" />);
    expect(en).toContain('outside their area');
    // F1-49: la respuesta y el motivo salen en el idioma del panel, no con el valor de la API.
    expect(en).toContain('estado-panel--atencion">declined (illness)');
    expect(en).not.toContain('rechazada');
    const asignado = renderToStaticMarkup(
      <VistaTurnoExplicado turno={turno({ prestadorId: 'b', manual: true, escaladoEn: null })} idioma="es-CU" />,
    );
    expect(asignado).toContain('Asignado a Berta Sintética');
    expect(asignado).toContain('asignación manual');
  });

  it('textoRespuesta: traduce respuesta y motivo, deja el detalle del prestador y lo desconocido tal cual', () => {
    expect(textoRespuesta('es-CU', 'aceptada', null)).toBe('aceptada');
    expect(textoRespuesta('en', 'vencida', null)).toBe('expired without an answer');
    expect(textoRespuesta('es-CU', 'rechazada', 'otro_trabajo')).toBe('rechazada (otro trabajo a esa hora)');
    expect(textoRespuesta('en', 'rechazada', 'personal: mi hija está enferma')).toBe(
      'declined (personal reason: mi hija está enferma)',
    );
    expect(textoRespuesta('en', 'anulada', 'conflicto_de_horario')).toBe('withdrawn (schedule conflict)');
    expect(textoRespuesta('es-CU', 'anulada', 'asignacion_manual')).toBe('anulada (asignación manual)');
    expect(textoRespuesta('en', 'nueva_respuesta', 'motivo_nuevo')).toBe('nueva_respuesta (motivo_nuevo)');
  });

  it('el formulario pide el motivo como obligatorio y ofrece a los elegibles', () => {
    const api = new Api('/api/v1', () => Promise.reject(new Error('x')));
    const html = renderToStaticMarkup(
      <FormularioManual api={api} idioma="es-CU" turno={turno()} alAsignar={() => undefined} />,
    );
    expect(html).toContain('Motivo de la asignación manual (obligatorio)');
    expect(html).toMatch(/required=""/);
    expect(html).toContain('minLength="5"');
    expect(html).toContain('Dora Sintética');
  });

  it('la pestaña de asignación empieza con el buscador por identificador', () => {
    const api = new Api('/api/v1', () => Promise.reject(new Error('x')));
    const html = renderToStaticMarkup(<Asignacion api={api} idioma="es-CU" puedeAsignar />);
    expect(html).toContain('Identificador de la solicitud');
    expect(esUuid('00000000-0000-4000-8000-000000000001')).toBe(true);
    expect(esUuid('1; DROP')).toBe(false);
  });
});

describe('panel 2: tasa de cambio', () => {
  it('acepta números positivos (coma o punto), vacío = sin tasa, rechaza el resto', () => {
    expect(tasaDesdeTexto('')).toEqual({ cupPorUsd: null });
    expect(tasaDesdeTexto(' 120 ')).toEqual({ cupPorUsd: 120 });
    expect(tasaDesdeTexto('365,5')).toEqual({ cupPorUsd: 365.5 });
    expect(tasaDesdeTexto('0')).toBeUndefined();
    expect(tasaDesdeTexto('-3')).toBeUndefined();
    expect(tasaDesdeTexto('abc')).toBeUndefined();
    expect(tasaDesdeTexto('1e3')).toBeUndefined();
  });
});
