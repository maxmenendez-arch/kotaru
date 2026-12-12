import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  type AccionesRetencion,
  type InformeRetencion,
  accionesDeSenal,
  puedeActuarRetencion,
  rutaCerrarTareaRetencion,
  rutaRetencion,
} from './logica';
import { type Actuar, VistaRetencion } from './Retencion';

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
    {
      tipo: 'caida_disponibilidad',
      clienteId: null,
      prestadorId: '55555555-5555-4555-8555-555555555555',
      cuenta: 4,
      ultimo: '2026-12-08T14:00:00.000Z',
      horasSemana: { disponibles: 2.5, trabajadas: 16 },
    },
  ],
  embudo: {
    pasos: [
      { paso: 'creada', cuenta: 20, conversion: null },
      { paso: 'pagada', cuenta: 15, conversion: 0.75 },
      { paso: 'asignada', cuenta: 12, conversion: 0.8 },
      { paso: 'completada', cuenta: 9, conversion: 0.75 },
    ],
    salidas: [
      { paso: 'cancelada', cuenta: 2 },
      { paso: 'sin_cobertura', cuenta: 1 },
    ],
  },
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

  it('caída de disponibilidad y embudo en los dos idiomas', () => {
    const es = renderToStaticMarkup(<VistaRetencion idioma="es-CU" informe={informe} />);
    expect(es).toContain('Caída de disponibilidad del prestador (1)');
    expect(es).toContain('Prestador 55555555…');
    expect(es).toMatch(/2[.,]5 h por semana disponibles/);
    expect(es).toContain('trabajó 16 h por semana');
    expect(es).toContain('Embudo de solicitudes');
    expect(es).toContain('Creadas: 20');
    expect(es).toContain('Pagadas o confirmadas en efectivo: 15');
    expect(es).toMatch(/80\s?% del paso anterior/);
    expect(es).toContain('Sin cobertura: 1');
    const en = renderToStaticMarkup(<VistaRetencion idioma="en" informe={informe} />);
    expect(en).toContain('Provider availability drop (1)');
    expect(en).toContain('Request funnel');
    expect(en).toContain('Completed: 9');
    expect(en).toMatch(/75\s?% of the previous step/);
    // Sin embudo (API anterior): no se pinta la sección.
    const sin = renderToStaticMarkup(<VistaRetencion idioma="es-CU" informe={{ ...informe, embudo: undefined }} />);
    expect(sin).not.toContain('Embudo de solicitudes');
  });

  const C1 = '11111111-1111-4111-8111-111111111111';
  const P1 = '22222222-2222-4222-8222-222222222222';
  const P5 = '55555555-5555-4555-8555-555555555555';
  const acciones: AccionesRetencion = {
    diasEntreAcciones: 30,
    creditoPorDefectoUsd: 5,
    creditoMaximoUsd: 25,
    recientes: [
      {
        id: 'a1',
        tipo: 'encuesta',
        senal: { tipo: 'par_sin_volver', clienteId: C1, prestadorId: P1 },
        importeUsd: null,
        estado: null,
        nota: null,
        creadaEn: '2026-12-11T14:00:00.000Z',
        cerradaEn: null,
      },
    ],
    tareas: [
      {
        id: 't1',
        tipo: 'tarea',
        senal: { tipo: 'caida_disponibilidad', clienteId: null, prestadorId: P5 },
        importeUsd: null,
        estado: 'abierta',
        nota: 'Llamar el lunes',
        creadaEn: '2026-12-12T14:00:00.000Z',
        cerradaEn: null,
      },
    ],
  };
  const actuar: Actuar = { acciones, ocupado: false, onAccion: () => undefined, onCerrar: () => undefined };

  it('acciones posibles por señal: sin cliente solo la tarea; las hechas no se repiten', () => {
    expect(puedeActuarRetencion(['coordinador'])).toBe(true);
    expect(puedeActuarRetencion(['administrador'])).toBe(true);
    expect(puedeActuarRetencion(['finanzas'])).toBe(false);
    expect(rutaCerrarTareaRetencion('t1')).toBe('/panel/retencion/tareas/t1/hecha');
    expect(accionesDeSenal(informe.senales[0]!, acciones)).toEqual([
      { tipo: 'encuesta', hecha: true },
      { tipo: 'credito_regreso', hecha: false },
      { tipo: 'tarea', hecha: false },
    ]);
    expect(accionesDeSenal(informe.senales[2]!, acciones)).toEqual([{ tipo: 'tarea', hecha: true }]);
    // La tarea abierta es de otra señal del mismo prestador: esta sí admite una.
    expect(accionesDeSenal({ ...informe.senales[2]!, tipo: 'par_sin_volver' }, acciones)).toEqual([
      { tipo: 'tarea', hecha: false },
    ]);
    expect(accionesDeSenal(informe.senales[1]!, null).every((a) => !a.hecha)).toBe(true);
  });

  it('botones por señal y bandeja de tareas en los dos idiomas; finanzas no ve botones', () => {
    const es = renderToStaticMarkup(<VistaRetencion idioma="es-CU" informe={informe} actuar={actuar} />);
    expect(es).toContain('Las acciones no sancionan a nadie');
    expect(es).toContain('Encuesta enviada');
    expect(es).toContain('Dar crédito de regreso (5.00 USD)');
    expect(es).toContain('Crear tarea para coordinación');
    expect(es).toContain('Tarea abierta');
    expect(es).toContain('Tareas de coordinación (1)');
    expect(es).toContain('Llamar el lunes');
    expect(es).toContain('Marcar hecha');
    const en = renderToStaticMarkup(
      <VistaRetencion idioma="en" informe={informe} actuar={{ ...actuar, acciones: { ...acciones, tareas: [] } }} />,
    );
    expect(en).toContain('Send survey');
    expect(en).toContain('Give a come-back credit (5.00 USD)');
    expect(en).toContain('Coordination tasks (0)');
    expect(en).toContain('No open tasks.');
    const soloLectura = renderToStaticMarkup(<VistaRetencion idioma="es-CU" informe={informe} />);
    expect(soloLectura).not.toContain('<button');
    expect(soloLectura).not.toContain('Tareas de coordinación');
  });
});
