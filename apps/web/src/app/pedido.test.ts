import { describe, expect, it } from 'vitest';
import {
  cuerpoCotizacion,
  cuerpoSolicitud,
  inicioPropuesto,
  instanteHabana,
  lineasPolitica,
  pagoDeRuta,
  pasoListo,
  pedidoNuevo,
  textoLugar,
} from './pedido';

const listo = () => {
  const p = pedidoNuevo('0b0c7a4e-1111-4222-8333-944455556666', Date.parse('2026-12-11T12:00:00Z'));
  p.servicio = 'cuidados_basicos_enfermeria';
  p.modalidad = 'turno_12';
  p.lugar = {
    ...p.lugar,
    calle: 'Calle 23',
    numero: '456',
    entre1: 'L',
    entre2: 'M',
    municipio: 'Plaza de la Revolución',
  };
  return p;
};

describe('hora de La Habana', () => {
  it('usa la base de husos horarios: Cuba sigue en UTC-4 este invierno (D-23)', () => {
    expect(instanteHabana('2026-12-12T08:00')).toBe('2026-12-12T12:00:00.000Z');
    expect(instanteHabana('2026-07-01T20:30')).toBe('2026-07-02T00:30:00.000Z');
  });

  it('rechaza fechas que no existen o mal escritas', () => {
    expect(instanteHabana('2026-02-30T08:00')).toBeNull();
    expect(instanteHabana('mañana')).toBeNull();
    expect(instanteHabana('')).toBeNull();
  });

  it('propone mañana a las 8:00, también cerca de la medianoche de Cuba', () => {
    // 23:30 del 11 en La Habana = 03:30 UTC del 12: «mañana» es el 12, no el 13.
    expect(inicioPropuesto(Date.parse('2026-12-12T03:30:00Z'))).toBe('2026-12-12T08:00');
    expect(inicioPropuesto(Date.parse('2026-12-11T12:00:00Z'))).toBe('2026-12-12T08:00');
  });
});

describe('pantallas de la solicitud', () => {
  it('no deja seguir sin lo necesario de cada pantalla', () => {
    const p = pedidoNuevo();
    expect(pasoListo(p, 'servicio')).toBe(false);
    expect(pasoListo(p, 'paciente')).toBe(false);
    expect(pasoListo(p, 'cuando')).toBe(false);
    expect(pasoListo(p, 'lugar')).toBe(false);
    const l = listo();
    expect(['servicio', 'paciente', 'cuando', 'lugar', 'resumen'].every((x) => pasoListo(l, x as never))).toBe(true);
  });

  it('las entrecalles van las dos o ninguna; el municipio, de la lista', () => {
    const p = listo();
    p.lugar.entre2 = '';
    expect(pasoListo(p, 'lugar')).toBe(false);
    p.lugar.entre1 = '';
    expect(pasoListo(p, 'lugar')).toBe(true);
    p.lugar.municipio = 'Vedado';
    expect(pasoListo(p, 'lugar')).toBe(false);
  });

  it('en un hospital pide hospital, sala y cama', () => {
    const p = listo();
    p.lugar.tipo = 'hospital';
    expect(pasoListo(p, 'lugar')).toBe(false);
    p.lugar = { ...p.lugar, hospital: 'Hospital Calixto García', sala: 'B', cama: '12' };
    expect(pasoListo(p, 'lugar')).toBe(true);
    expect(cuerpoSolicitud(p)!.lugar).toMatchObject({ tipo: 'hospital', sala: 'B', cama: '12' });
  });
});

describe('cuerpos para la API', () => {
  it('la cotización lleva la duración solo en visitas y las horas diarias solo en planes', () => {
    const p = listo();
    expect(cuerpoCotizacion(p)).toEqual({
      servicio: 'cuidados_basicos_enfermeria',
      modalidad: 'turno_12',
      inicio: '2026-12-12T12:00:00.000Z',
    });
    p.modalidad = 'visita';
    expect(cuerpoCotizacion(p)).toMatchObject({ duracionHoras: 2 });
    expect(cuerpoCotizacion(p)).not.toHaveProperty('turnoHoras');
    p.modalidad = 'plan_7';
    expect(cuerpoCotizacion(p)).toMatchObject({ turnoHoras: 12 });
    expect(cuerpoCotizacion(p)).not.toHaveProperty('duracionHoras');
  });

  it('la solicitud tiene la forma que valida la API (dirección cubana, provincia del piloto)', () => {
    const c = cuerpoSolicitud({ ...listo(), lugar: { ...listo().lugar, reparto: '  ', numero: ' 456 ' } })!;
    expect(c).toMatchObject({
      pacienteId: '0b0c7a4e-1111-4222-8333-944455556666',
      preferenciaSexo: 'indiferente',
      formaPago: 'tarjeta',
      requisitos: [],
      lugar: {
        tipo: 'domicilio',
        direccion: {
          calle: 'Calle 23',
          numero: '456',
          entreCalles: ['L', 'M'],
          municipio: 'Plaza de la Revolución',
          provincia: 'La Habana',
        },
      },
    });
    expect(c.lugar.direccion).not.toHaveProperty('reparto');
    expect(cuerpoSolicitud(pedidoNuevo())).toBeNull();
  });

  it('escribe la dirección como se dice en Cuba', () => {
    expect(textoLugar(listo().lugar)).toBe('Calle 23 No. 456 e/ L y M, Plaza de la Revolución');
  });
});

describe('política de cancelación en frases', () => {
  it('de más a menos antelación; el último tramo cubre lo que queda', () => {
    const l = lineasPolitica([
      { masDeHoras: 3, cargo: 0.5 },
      { masDeHoras: 24, cargo: 0 },
      { masDeHoras: 0, cargo: 1 },
    ]);
    expect(l).toEqual([
      { clave: 'pedir.politicaSinCargo', vars: { horas: 24, porcentaje: 0 } },
      { clave: 'pedir.politicaCargo', vars: { horas: 3, porcentaje: 50 } },
      { clave: 'pedir.politicaUltimo', vars: { horas: 3, porcentaje: 100 } },
    ]);
    expect(lineasPolitica([{ masDeHoras: 0, cargo: 0.25 }])).toEqual([
      { clave: 'pedir.politicaUnica', vars: { porcentaje: 25 } },
    ]);
  });
});

describe('vuelta de la pasarela', () => {
  it('solo reconoce /app/pago/<uuid>', () => {
    expect(pagoDeRuta('/app/pago/0B0C7A4E-1111-4222-8333-944455556666')).toBe('0b0c7a4e-1111-4222-8333-944455556666');
    expect(pagoDeRuta('/app/pago/x')).toBeNull();
    expect(pagoDeRuta('/app')).toBeNull();
  });
});
