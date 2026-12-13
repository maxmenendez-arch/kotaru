import { describe, expect, it } from 'vitest';
import {
  type PeticionEfectivo,
  type ReglasEfectivo,
  comisionCentavos,
  evaluarEfectivo,
  repartirEntreTurnos,
  tasaComision,
} from './efectivo';

const comision = { general: 0.2, desdeCuartoServicioMismoCliente: 0.15, planes: 0.12 };
const reglas: ReglasEfectivo = {
  duracionMaximaHoras: 24,
  importeMaximoUsd: 60,
  exigeTarjeta: ['plan_3', 'plan_7', 'plan_30', 'membresia'],
  clienteNuevoRequiereLlamada: true,
  limiteDeudaPrestadorUsd: 50,
  monedas: ['USD', 'CUP'],
  pierdeTrasIncumplimiento: true,
};
const peticion = (cambios: Partial<PeticionEfectivo> = {}): PeticionEfectivo => ({
  flagEfectivo: true,
  servicioAdmiteEfectivo: true,
  modalidad: 'turno_12',
  horas: 12,
  totalCentavos: 2800,
  tasaCup: 400,
  clienteNuevo: false,
  incumplimiento: false,
  ...cambios,
});

describe('comisión decreciente por fidelidad', () => {
  it('20 % general, 15 % desde el cuarto servicio con el mismo cliente, 12 % en planes', () => {
    expect(tasaComision(comision, { esPlan: false, serviciosPreviosMismoCliente: 0 })).toEqual({
      tasa: 0.2,
      motivo: 'general',
    });
    expect(tasaComision(comision, { esPlan: false, serviciosPreviosMismoCliente: 2 }).tasa).toBe(0.2);
    expect(tasaComision(comision, { esPlan: false, serviciosPreviosMismoCliente: 3 })).toEqual({
      tasa: 0.15,
      motivo: 'fidelidad',
    });
    expect(tasaComision(comision, { esPlan: true, serviciosPreviosMismoCliente: 0 })).toEqual({
      tasa: 0.12,
      motivo: 'plan',
    });
    expect(tasaComision(comision, { esPlan: true, serviciosPreviosMismoCliente: 10 }).tasa).toBe(0.12);
  });

  it('si la configuración cambia, aplica siempre la menor que corresponda', () => {
    const raro = { general: 0.2, desdeCuartoServicioMismoCliente: 0.1, planes: 0.12 };
    expect(tasaComision(raro, { esPlan: true, serviciosPreviosMismoCliente: 5 })).toEqual({
      tasa: 0.1,
      motivo: 'fidelidad',
    });
  });

  it('redondea al centavo y rechaza valores imposibles', () => {
    expect(comisionCentavos(5400, 0.2)).toBe(1080);
    expect(comisionCentavos(333, 0.15)).toBe(50);
    expect(() => comisionCentavos(-1, 0.2)).toThrow();
    expect(() => comisionCentavos(100, 1.5)).toThrow();
  });

  it('reparte el precio de un plan entre sus turnos sin perder centavos', () => {
    expect(repartirEntreTurnos(1000, 3)).toEqual([334, 333, 333]);
    for (const [total, n] of [
      [10_001, 7],
      [99, 30],
      [5400, 1],
    ] as const)
      expect(repartirEntreTurnos(total, n).reduce((a, b) => a + b, 0)).toBe(total);
  });
});

describe('reglas del efectivo', () => {
  it('lo ofrece en USD y en CUP a la tasa fijada', () => {
    expect(evaluarEfectivo(reglas, peticion())).toEqual({
      disponible: true,
      requiereLlamada: false,
      importes: [
        { moneda: 'USD', importe: 28 },
        { moneda: 'CUP', importe: 11_200 },
      ],
    });
  });

  it('sin tasa del día solo en USD; si solo se admite CUP y no hay tasa, no hay efectivo', () => {
    expect(evaluarEfectivo(reglas, peticion({ tasaCup: null }))).toMatchObject({
      importes: [{ moneda: 'USD', importe: 28 }],
    });
    expect(evaluarEfectivo({ ...reglas, monedas: ['CUP'] }, peticion({ tasaCup: null }))).toMatchObject({
      disponible: false,
      motivo: 'sin_moneda_efectivo',
    });
  });

  it('explica cada motivo, con las cifras que el texto necesita', () => {
    const motivo = (c: Partial<PeticionEfectivo>, r = reglas) => {
      const o = evaluarEfectivo(r, peticion(c));
      return o.disponible ? null : [o.motivo, o.variables];
    };
    expect(motivo({ flagEfectivo: false })).toEqual(['efectivo_desactivado', {}]);
    expect(motivo({ servicioAdmiteEfectivo: false })).toEqual(['servicio_solo_tarjeta', {}]);
    expect(motivo({ modalidad: 'plan_7', horas: 84 })).toEqual(['plan_exige_tarjeta', {}]);
    expect(motivo({ horas: 25 })).toEqual(['duracion_excede_efectivo', { horas: 24 }]);
    expect(motivo({ totalCentavos: 6001 })).toEqual(['importe_excede_efectivo', { importeMaximoUsd: 60 }]);
    expect(motivo({ totalCentavos: 6000 })).toBeNull();
    expect(motivo({ incumplimiento: true })).toEqual(['efectivo_perdido', {}]);
    expect(motivo({ incumplimiento: true }, { ...reglas, pierdeTrasIncumplimiento: false })).toBeNull();
  });

  it('cliente nuevo: se ofrece con llamada de la coordinación; sin sesión no se sabe', () => {
    expect(evaluarEfectivo(reglas, peticion({ clienteNuevo: true }))).toMatchObject({ requiereLlamada: true });
    expect(
      evaluarEfectivo({ ...reglas, clienteNuevoRequiereLlamada: false }, peticion({ clienteNuevo: true })),
    ).toMatchObject({ requiereLlamada: false });
    expect(evaluarEfectivo(reglas, peticion({ clienteNuevo: null }))).toMatchObject({ requiereLlamada: null });
  });
});
