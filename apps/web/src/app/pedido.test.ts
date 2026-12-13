import { describe, expect, it } from 'vitest';
import {
  MODALIDADES,
  PASOS,
  cuerpoCotizacion,
  cuerpoSolicitud,
  inicioPropuesto,
  instanteHabana,
  lineasPolitica,
  pagoDeRuta,
  pasoListo,
  pasoParaRepetir,
  inicioContinuacion,
  pedidoContinuacion,
  pedidoNuevo,
  pedidoRepetido,
  repetibles,
  textoLugar,
  grupoEstado,
  grupoEstadoTurno,
  iniciales,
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
  it('la cotización lleva las horas diarias solo en planes (24 si no se cambian, D-112)', () => {
    const p = listo();
    expect(cuerpoCotizacion(p)).toEqual({
      servicio: 'cuidados_basicos_enfermeria',
      modalidad: 'turno_12',
      inicio: '2026-12-12T12:00:00.000Z',
    });
    p.modalidad = 'plan_7';
    expect(cuerpoCotizacion(p)).toMatchObject({ turnoHoras: 24 });
    p.turnoHoras = 12;
    expect(cuerpoCotizacion(p)).toMatchObject({ turnoHoras: 12 });
    expect(MODALIDADES).toEqual(['turno_12', 'turno_24', 'plan_3', 'plan_7', 'plan_30']);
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

describe('volver a pedir a la misma persona (D-55)', () => {
  const PAC = '0b0c7a4e-1111-4222-8333-944455556666';
  const ANA = { prestadorId: '7f000000-0000-4000-8000-000000000001', nombre: 'Ana' };
  const anterior = {
    servicio: 'cuidados_basicos_enfermeria',
    pacienteId: PAC,
    modalidad: 'turno_12',
    lugar: {
      tipo: 'domicilio' as const,
      direccion: {
        calle: 'Calle 23',
        numero: '456',
        entreCalles: ['L', 'M'] as [string, string],
        municipio: 'Plaza de la Revolución',
      },
    },
    // 9:30 de La Habana (UTC-4 en invierno); el segundo turno no cuenta para la hora.
    turnos: [{ inicio: '2026-12-08T13:30:00.000Z' }, { inicio: '2026-12-05T13:30:00.000Z' }],
  };
  const ahora = Date.parse('2026-12-11T12:00:00Z');

  it('copia servicio, modalidad, persona y lugar, propone mañana a la misma hora y manda el favorito', () => {
    const p = pedidoRepetido(anterior, ANA, [PAC], ahora);
    expect(p).toMatchObject({
      servicio: 'cuidados_basicos_enfermeria',
      pacienteId: PAC,
      modalidad: 'turno_12',
      inicioLocal: '2026-12-12T09:30',
      favoritoId: ANA.prestadorId,
      favoritoNombre: 'Ana',
    });
    expect(textoLugar(p.lugar)).toBe('Calle 23 No. 456 e/ L y M, Plaza de la Revolución');
    expect(pasoParaRepetir(p)).toBe(PASOS.indexOf('cuando'));
    const cuerpo = cuerpoSolicitud(p);
    expect(cuerpo?.favoritoId).toBe(ANA.prestadorId);
    expect(cuerpo?.inicio).toBe('2026-12-12T13:30:00.000Z');
  });

  it('hospital con sala y cama', () => {
    const p = pedidoRepetido(
      {
        ...anterior,
        lugar: {
          tipo: 'hospital',
          hospital: 'Hospital Calixto García',
          sala: 'B',
          cama: '12',
          direccion: { calle: 'Avenida Universidad', municipio: 'Plaza de la Revolución' },
        },
      },
      ANA,
      [PAC],
      ahora,
    );
    expect(textoLugar(p.lugar)).toBe(
      'Hospital Calixto García, sala B, cama 12 (Avenida Universidad, Plaza de la Revolución)',
    );
    expect(pasoListo(p, 'lugar')).toBe(true);
  });

  it('si la persona ya no está o falta algo, empieza en la primera pantalla pendiente', () => {
    const sinPaciente = pedidoRepetido(anterior, ANA, [], ahora);
    expect(sinPaciente.pacienteId).toBe('');
    expect(pasoParaRepetir(sinPaciente)).toBe(PASOS.indexOf('paciente'));
    const raro = pedidoRepetido({ ...anterior, modalidad: 'otra', lugar: null, turnos: [] }, ANA, [PAC], ahora);
    expect(raro.modalidad).toBe('');
    expect(raro.inicioLocal).toBe(inicioPropuesto(ahora));
    expect(pasoParaRepetir(raro)).toBe(PASOS.indexOf('cuando'));
    const fueraDelPiloto = pedidoRepetido(
      { ...anterior, lugar: { tipo: 'domicilio', direccion: { calle: 'Calle 1', municipio: 'Santiago' } } },
      ANA,
      [PAC],
      ahora,
    );
    expect(fueraDelPiloto.lugar.municipio).toBe('');
  });

  it('otra semana a continuación: empieza justo al acabar la anterior, con sus horas y su persona (D-112)', () => {
    // Semana de 12 h al día desde el 14/12 a las 8:00 de La Habana (UTC-4): 7 turnos.
    const semana = {
      ...anterior,
      modalidad: 'plan_7',
      turnos: Array.from({ length: 7 }, (_, d) => ({
        inicio: new Date(Date.parse('2026-12-14T12:00:00.000Z') + d * 86_400_000).toISOString(),
      })),
    };
    expect(inicioContinuacion(semana)).toBe(Date.parse('2026-12-21T12:00:00.000Z'));
    const p = pedidoContinuacion(semana, ANA, [PAC], ahora)!;
    expect(p).toMatchObject({
      modalidad: 'plan_7',
      turnoHoras: 12,
      inicioLocal: '2026-12-21T08:00',
      favoritoId: ANA.prestadorId,
    });
    expect(cuerpoSolicitud(p)).toMatchObject({ inicio: '2026-12-21T12:00:00.000Z', turnoHoras: 12 });
    // 24 h al día: dos bloques por día; sin nadie asignado aún, sin favorito.
    const doble = { ...semana, turnos: [...semana.turnos, ...semana.turnos] };
    const q = pedidoContinuacion(doble, null, [PAC], ahora)!;
    expect(q).toMatchObject({ turnoHoras: 24, favoritoId: '' });
    // Solo semanas.
    expect(pedidoContinuacion(anterior, ANA, [PAC], ahora)).toBeNull();
    expect(inicioContinuacion({ modalidad: 'plan_7', turnos: [] })).toBeNull();
  });

  it('sin favorito no se manda favoritoId', () => {
    const p = { ...pedidoRepetido(anterior, ANA, [PAC], ahora), favoritoId: '', favoritoNombre: '' };
    expect(cuerpoSolicitud(p)).not.toHaveProperty('favoritoId');
    expect(cuerpoSolicitud(listo())).not.toHaveProperty('favoritoId');
  });

  it('se ofrece solo a quien completó un turno y sigue en la lista de anteriores, una vez', () => {
    const LUIS = { prestadorId: '7f000000-0000-4000-8000-000000000002', nombre: 'Luis' };
    const turnos = [
      { estado: 'completado', prestadorId: ANA.prestadorId },
      { estado: 'completado', prestadorId: ANA.prestadorId },
      { estado: 'asignado', prestadorId: LUIS.prestadorId },
      { estado: 'completado', prestadorId: '7f000000-0000-4000-8000-000000000003' },
      { estado: 'completado', prestadorId: null },
    ];
    expect(repetibles(turnos, [LUIS, ANA])).toEqual([ANA]);
    expect(repetibles(turnos, [])).toEqual([]);
  });
});

describe('presentación de estados y avatares (D-94, D-97)', () => {
  it('agrupa los estados de la solicitud y del turno para el color de la etiqueta', () => {
    expect(grupoEstado('confirmada')).toBe('activo');
    expect(grupoEstado('calificada')).toBe('hecho');
    expect(grupoEstado('pendiente_pago')).toBe('atencion');
    expect(grupoEstado('cancelada_cliente')).toBe('cerrado');
    expect(grupoEstadoTurno('confirmado')).toBe('activo');
    expect(grupoEstadoTurno('en_curso')).toBe('activo');
    expect(grupoEstadoTurno('completado')).toBe('hecho');
    expect(grupoEstadoTurno('pendiente')).toBe('atencion');
    expect(grupoEstadoTurno('no_presentado')).toBe('atencion');
    expect(grupoEstadoTurno('cancelado')).toBe('cerrado');
  });
  it('saca dos iniciales del nombre', () => {
    expect(iniciales('Marisol Castillo Leyva')).toBe('MC');
    expect(iniciales('  mercedes ')).toBe('M');
  });
});
