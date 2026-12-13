import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Api } from './api';
import {
  altaVacia,
  cuerpoAlta,
  cuerpoNoPresentado,
  grupoEstado,
  horaCuba,
  instanteDeCuba,
  pasoTrasEntrar,
  puedeDarDeAlta,
  puedeVerPanel,
  relativo,
  rutaNoPresentado,
} from './logica';
import { type DatosMonitor, type FilaSustitucion, VistaCola, VistaMonitor, VistaSustituciones } from './Operaciones';
import { Panel, vistasPara } from './Panel';

describe('acceso al panel: solo personal con doble factor', () => {
  it('tras el código, quien no es personal no entra y el personal pasa por el 2FA', () => {
    expect(pasoTrasEntrar({ requiere2fa: false, tiene2fa: false })).toBe('sin_permiso');
    expect(pasoTrasEntrar({ requiere2fa: true, tiene2fa: true })).toBe('codigo_2fa');
    expect(pasoTrasEntrar({ requiere2fa: true, tiene2fa: false })).toBe('configurar_2fa');
  });

  it('el panel solo se ve con rol del personal y sesión con 2FA', () => {
    expect(puedeVerPanel(null)).toBe(false);
    expect(puedeVerPanel({ roles: ['coordinador'], mfa: false })).toBe(false);
    expect(puedeVerPanel({ roles: ['cliente'], mfa: true })).toBe(false);
    expect(puedeVerPanel({ roles: ['prestador'], mfa: true })).toBe(false);
    expect(puedeVerPanel({ roles: ['cliente', 'soporte'], mfa: true })).toBe(true);
    expect(puedeVerPanel({ roles: ['coordinador'], mfa: true })).toBe(true);
  });

  it('solo la coordinación ve la pestaña de alta por teléfono', () => {
    expect(puedeDarDeAlta(['coordinador'])).toBe(true);
    expect(vistasPara(['soporte'])).toEqual(['monitor', 'cola', 'incidencias', 'finanzas', 'sistema']);
    expect(vistasPara(['coordinador'])).toEqual([
      'monitor',
      'cola',
      'alta',
      'asignacion',
      'verificacion',
      'catalogo',
      'configuracion',
      'incidencias',
      'finanzas',
      'indicadores',
      'sistema',
    ]);
    expect(vistasPara(['verificador'])).toEqual(['monitor', 'cola', 'verificacion']);
    expect(vistasPara(['administrador'])).toEqual([
      'monitor',
      'cola',
      'asignacion',
      'catalogo',
      'configuracion',
      'incidencias',
      'finanzas',
      'indicadores',
      'sistema',
      'auditoria',
    ]);
    expect(vistasPara(['finanzas'])).toEqual(['monitor', 'cola', 'configuracion', 'finanzas', 'indicadores']);
  });

  it('sin sesión el panel muestra la entrada y nada de operaciones', () => {
    const html = renderToStaticMarkup(
      <Panel api={new Api('/api/v1', () => Promise.reject(new Error('x')))} idioma="es-CU" />,
    );
    expect(html).toContain('Entrar al panel');
    expect(html).not.toContain('Monitor');
  });
});

describe('monitor y cola', () => {
  const ahora = Date.parse('2026-12-11T14:00:00Z');
  const fila = {
    solicitudId: 's1',
    servicio: 'cuidados_basicos_enfermeria',
    modalidad: 'turno_8',
    municipio: 'Plaza de la Revolución',
    urgente: true,
    estado: 'confirmada',
    inicio: '2026-12-11T13:20:00Z',
    paciente: 'Caridad Pérez',
    telefonoCliente: '+5351234567',
  };

  it('hora de Cuba y tiempo relativo', () => {
    expect(horaCuba('2026-12-11T13:20:00Z')).toBe('11/12 09:20');
    expect(relativo('2026-12-11T13:20:00Z', 'es-CU', ahora)).toBe('hace 40 min');
    expect(relativo('2026-12-11T16:05:00Z', 'en', ahora)).toBe('in 2 h 5 min');
  });

  it('pinta cada grupo con su cuenta, los tardíos con sus minutos y avisa de que faltan las incidencias', () => {
    const datos: DatosMonitor = {
      generado: '2026-12-11T14:00:00Z',
      sinAsignar: [],
      sinConfirmar: [],
      checkinTardio: [{ ...fila, turnoId: 't1', minutosTarde: 40 }],
      llamadasPendientes: [],
      incidenciasAbiertas: { disponible: false, elementos: [] },
    };
    const html = renderToStaticMarkup(<VistaMonitor datos={datos} idioma="es-CU" />);
    expect(html).toContain('Check-in tardío (más de 15 min) (1)');
    expect(html).toContain('40 min tarde');
    expect(html).toContain('href="tel:+5351234567"');
    expect(html).toContain('Sin asignar (0)');
    expect(html).toContain('F1-28');
    const en = renderToStaticMarkup(<VistaMonitor datos={datos} idioma="en" />);
    expect(en).toContain('Late check-in');
  });

  it('pinta las alertas sin ver (SOS primero en palabras) con «Marcar vista» y las incidencias abiertas con su plazo', () => {
    const datos: DatosMonitor = {
      generado: '2026-12-11T14:00:00Z',
      sinAsignar: [],
      sinConfirmar: [],
      checkinTardio: [],
      llamadasPendientes: [],
      alertas: [
        { id: '7', tipo: 'sos', referencia: 'i1', mensaje: 'SOS en el turno t9', creadaEn: '2026-12-11T13:50:00Z' },
        {
          id: '8',
          tipo: 'retraso_checkin',
          referencia: 't2',
          mensaje: 'Sin check-in a los 15 min',
          creadaEn: '2026-12-11T13:40:00Z',
        },
      ],
      incidenciasAbiertas: {
        disponible: true,
        elementos: [
          {
            id: 'i1',
            turnoId: 't9',
            solicitudId: 's9',
            tipo: 'sos',
            gravedad: 'critica',
            estado: 'abierta',
            reportanteRol: 'prestador',
            suspensionPreventiva: false,
            responderAntes: '2026-12-11T15:50:00Z',
            primeraRespuestaEn: null,
            vencida: false,
            resolucion: null,
            resueltaEn: null,
            creadaEn: '2026-12-11T13:50:00Z',
            descripcion: null,
          },
        ],
      },
    };
    const marcadas: string[] = [];
    const html = renderToStaticMarkup(
      <VistaMonitor datos={datos} idioma="es-CU" alMarcarAlerta={(id) => marcadas.push(id)} marcando="8" />,
    );
    expect(html).toContain('Alertas sin ver (2)');
    expect(html.indexOf('SOS en el turno t9')).toBeLessThan(html.indexOf('Sin check-in a los 15 min'));
    expect(html).toContain('Retraso de check-in');
    expect(html).toContain('Llegó a las 11/12 09:50');
    expect(html.match(/Marcar vista</g)).toHaveLength(2);
    expect(html).toContain('aria-label="Marcar vista la alerta de SOS"');
    expect(html).toMatch(
      /aria-label="Marcar vista la alerta de Retraso de check-in"[^>]*disabled|disabled[^>]*aria-label="Marcar vista la alerta de Retraso de check-in"/,
    );
    expect(html).toContain('Incidencias abiertas (1)');
    expect(html).toContain('Crítica');
    expect(html).toContain('Reporta: prestador');
    expect(html).toContain('Responder antes de las 11/12 11:50');
    expect(html).not.toContain('F1-28');
    const en = renderToStaticMarkup(<VistaMonitor datos={datos} idioma="en" />);
    expect(en).toContain('Unseen alerts (2)');
    expect(en).toContain('Late check-in');
    expect(en).toContain('Open incidents (1)');
    expect(en).not.toContain('Mark as seen');
    const vacio = renderToStaticMarkup(
      <VistaMonitor
        datos={{ ...datos, alertas: [], incidenciasAbiertas: { disponible: true, elementos: [] } }}
        idioma="es-CU"
      />,
    );
    expect(vacio).toContain('No hay alertas sin ver.');
    expect(vacio).toContain('Incidencias abiertas (0)');
  });

  it('«Marcar no presentado» solo para coordinación y en los check-in tardíos; el motivo pide de 5 a 500 caracteres', () => {
    const datos: DatosMonitor = {
      generado: '2026-12-11T14:00:00Z',
      sinAsignar: [{ ...fila, turnoId: 't3' }],
      sinConfirmar: [],
      checkinTardio: [{ ...fila, turnoId: 't1', minutosTarde: 40 }],
      llamadasPendientes: [],
      incidenciasAbiertas: { disponible: true, elementos: [] },
      alertas: [],
    };
    const coord = renderToStaticMarkup(<VistaMonitor datos={datos} idioma="es-CU" alNoPresentado={() => undefined} />);
    expect(coord.match(/Marcar no presentado/g)).toHaveLength(1);
    expect(renderToStaticMarkup(<VistaMonitor datos={datos} idioma="es-CU" />)).not.toContain('Marcar no presentado');
    expect(renderToStaticMarkup(<VistaMonitor datos={datos} idioma="en" alNoPresentado={() => undefined} />)).toContain(
      'Mark as no-show',
    );
    // El código de llegada sale en los sin confirmar y en los tardíos solo si se puede pedir.
    const conCodigo = renderToStaticMarkup(
      <VistaMonitor datos={datos} idioma="es-CU" alPedirCodigo={() => Promise.resolve('123456')} />,
    );
    expect(conCodigo.match(/Ver el código de llegada/g)).toHaveLength(1);
    expect(conCodigo).toContain('Generar un código nuevo');
    expect(renderToStaticMarkup(<VistaMonitor datos={datos} idioma="es-CU" />)).not.toContain('código de llegada');
    expect(cuerpoNoPresentado('  no ')).toBeNull();
    expect(cuerpoNoPresentado('  No contesta el teléfono  ')).toEqual({ motivo: 'No contesta el teléfono' });
    expect(cuerpoNoPresentado('x'.repeat(501))).toBeNull();
    expect(rutaNoPresentado('t1')).toBe('/turnos/t1/no-presentado');
  });

  it('los escalados muestran el motivo y el turno; las sustituciones, la causa, quién sale y entra y el turno', () => {
    const datos: DatosMonitor = {
      generado: '2026-12-11T14:00:00Z',
      sinAsignar: [],
      sinConfirmar: [],
      checkinTardio: [],
      llamadasPendientes: [],
      incidenciasAbiertas: { disponible: true, elementos: [] },
      escalados: [{ ...fila, turnoId: 'turno-esc', motivoEscalado: 'nadie aceptó la oferta' }],
    };
    const html = renderToStaticMarkup(<VistaMonitor datos={datos} idioma="es-CU" />);
    expect(html).toContain('Escalados a la coordinación (1)');
    expect(html).toContain('nadie aceptó la oferta');
    expect(html).toContain('<code>turno-esc</code>');
    expect(html).toContain('«Asignación»');
    const base: FilaSustitucion = {
      id: 'su1',
      turnoId: 'turno-1',
      solicitudId: 'sol-1',
      causa: 'no_presentado',
      motivo: 'no contesta',
      justificada: false,
      iniciadaEn: '2026-12-11T13:20:00Z',
      plazoHasta: '2026-12-11T14:20:00Z',
      cubiertaEn: null,
      saliente: 'Yanet',
      entrante: null,
      inicio: '2026-12-11T13:00:00Z',
      escaladoEn: '2026-12-11T13:50:00Z',
    };
    const sust = renderToStaticMarkup(
      <VistaSustituciones
        idioma="es-CU"
        filas={[
          base,
          {
            ...base,
            id: 'su2',
            causa: 'cancelacion_prestador',
            justificada: true,
            entrante: 'Odalys',
            cubiertaEn: '2026-12-11T13:40:00Z',
          },
        ]}
      />,
    );
    expect(sust).toContain('No presentado');
    expect(sust).toContain('Sale Yanet, sin sustituta todavía');
    expect(sust).toContain('penaliza');
    expect(sust).toContain('Escalada a la coordinación a las 11/12 09:50');
    expect(sust).toContain('<code>turno-1</code>');
    expect(sust).toContain('Cancelación de la prestadora');
    expect(sust).toContain('Yanet → Odalys');
    expect(sust).toContain('Cubierta a las 11/12 09:40');
    expect(renderToStaticMarkup(<VistaSustituciones idioma="en" filas={[base]} />)).toContain('No-show');
    expect(renderToStaticMarkup(<VistaSustituciones idioma="es-CU" filas={[]} />)).toContain('No hay sustituciones');
  });

  it('la cola muestra precio, estado y turnos sin asignar de un plan', () => {
    const html = renderToStaticMarkup(
      <VistaCola
        idioma="es-CU"
        filas={[{ ...fila, id: 's1', formaPago: 'tarjeta', precioCentavos: 2800, turnos: 7, turnosSinAsignar: 3 }]}
      />,
    );
    expect(html).toContain('28.00 USD');
    expect(html).toContain('3 de 7 turnos sin asignar');
    // D-104: el estado va en una etiqueta con texto y el color de su grupo.
    expect(html).toMatch(new RegExp(`e24-chip estado-panel estado-panel--${grupoEstado(fila.estado)}">`));
    expect(grupoEstado('buscando')).toBe('activo');
    expect(grupoEstado('completada')).toBe('hecho');
    expect(grupoEstado('sin_cobertura')).toBe('atencion');
    expect(grupoEstado('cancelada_plataforma')).toBe('cerrado');
    expect(renderToStaticMarkup(<VistaCola idioma="es-CU" filas={[]} />)).toContain('No hay solicitudes');
  });
});

describe('alta por teléfono', () => {
  const completo = {
    ...altaVacia('c1', 'p1'),
    motivo: 'Llamó la hija desde Madrid',
    inicioLocal: '2026-12-14T09:00',
    calle: 'Calle 23',
    numero: '456',
    entreCalle1: 'L',
    entreCalle2: 'M',
    reparto: 'Vedado',
    referencias: 'Portal verde',
  };

  it('convierte la hora de Cuba (UTC-4) y arma el cuerpo de la API', () => {
    expect(instanteDeCuba('2026-12-14T09:00')).toBe('2026-12-14T13:00:00.000Z');
    expect(instanteDeCuba('2026-12-14T25:00')).toBeNull();
    const r = cuerpoAlta(completo);
    expect('cuerpo' in r && r.cuerpo).toEqual({
      clienteId: 'c1',
      motivo: 'Llamó la hija desde Madrid',
      solicitud: {
        pacienteId: 'p1',
        servicio: 'cuidados_basicos_enfermeria',
        modalidad: 'turno_8',
        inicio: '2026-12-14T13:00:00.000Z',
        lugar: {
          tipo: 'domicilio',
          direccion: {
            calle: 'Calle 23',
            numero: '456',
            entreCalles: ['L', 'M'],
            reparto: 'Vedado',
            municipio: 'Plaza de la Revolución',
            provincia: 'La Habana',
            referencia: 'Portal verde',
          },
        },
        preferenciaSexo: 'indiferente',
        requisitos: [],
        formaPago: 'tarjeta',
      },
    });
    const visita = cuerpoAlta({ ...completo, modalidad: 'visita', duracionHoras: '1.5' });
    expect(
      'cuerpo' in visita && (visita.cuerpo as { solicitud: { duracionHoras: number } }).solicitud.duracionHoras,
    ).toBe(1.5);
  });

  it('dice qué falta antes de llamar a la API (el motivo es obligatorio)', () => {
    expect(cuerpoAlta(altaVacia())).toEqual({
      faltan: ['faltaCliente', 'faltaPaciente', 'faltaMotivo', 'faltaInicio', 'faltaDireccion'],
    });
    expect(cuerpoAlta({ ...completo, motivo: '  ' })).toEqual({ faltan: ['faltaMotivo'] });
  });
});
