import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Api } from './api';
import {
  altaVacia,
  cuerpoAlta,
  horaCuba,
  instanteDeCuba,
  pasoTrasEntrar,
  puedeDarDeAlta,
  puedeVerPanel,
  relativo,
} from './logica';
import { type DatosMonitor, VistaCola, VistaMonitor } from './Operaciones';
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

  it('la cola muestra precio, estado y turnos sin asignar de un plan', () => {
    const html = renderToStaticMarkup(
      <VistaCola
        idioma="es-CU"
        filas={[{ ...fila, id: 's1', formaPago: 'tarjeta', precioCentavos: 2800, turnos: 7, turnosSinAsignar: 3 }]}
      />,
    );
    expect(html).toContain('28.00 USD');
    expect(html).toContain('3 de 7 turnos sin asignar');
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
