import { describe, expect, it } from 'vitest';
import { FRACCION_COMPENSACION_PRESTADOR, festivosCuba, politicaCancelacion, reglasPrecioIniciales } from './index';
import { type PeticionPrecio, calcularCancelacion, calcularPrecio, instanteHabana, localHabana } from './precio';

const H = 3_600_000;
const reglas = reglasPrecioIniciales();
/** Hora local de La Habana → milisegundos UTC, sin suponer el desfase (Cuba lo cambia por decreto). */
const habanaInvierno = (fecha: string, hora: number) => instanteHabana(fecha, hora);
const pedido = (cambios: Partial<PeticionPrecio> = {}): PeticionPrecio => ({
  servicio: 'acompanamiento_cuidado',
  modalidad: 'turno_12',
  turnos: [{ inicio: habanaInvierno('2027-02-10', 8), fin: habanaInvierno('2027-02-10', 20) }],
  urgente: false,
  membresia: false,
  tasaCup: null,
  ...cambios,
});
/** Turnos de un plan como los arma la API: un bloque de 12 h por día, o dos si son 24 h. */
const turnosPlan = (dias: number, horasDia: 12 | 24, desde = habanaInvierno('2027-02-15', 8)) =>
  Array.from({ length: dias }, (_, d) =>
    Array.from({ length: horasDia / 12 }, (_, b) => ({
      inicio: desde + d * 24 * H + b * 12 * H,
      fin: desde + d * 24 * H + (b + 1) * 12 * H,
    })),
  ).flat();
const usd = (cambios: Partial<PeticionPrecio>) => calcularPrecio(pedido(cambios), reglas).totalUsd;

describe('precio cerrado (D-112)', () => {
  it('acompañamiento: medio día 10, día completo 18, 3 días 50, semana 110 y mes 400 USD', () => {
    const p = calcularPrecio(pedido(), reglas);
    expect(p.totalUsd).toBe(10);
    expect(p.lineas).toEqual([{ concepto: 'tarifa', modalidad: 'turno_12', horas: 12, centavos: 1000 }]);
    const dia = [{ inicio: habanaInvierno('2027-02-10', 8), fin: habanaInvierno('2027-02-11', 8) }];
    expect(usd({ modalidad: 'turno_24', turnos: dia })).toBe(18);
    expect(usd({ modalidad: 'plan_3', turnos: turnosPlan(3, 24) })).toBe(50);
    expect(usd({ modalidad: 'plan_7', turnos: turnosPlan(7, 24) })).toBe(110);
    expect(usd({ modalidad: 'plan_30', turnos: turnosPlan(30, 24) })).toBe(400);
  });

  it('enfermería, un 20 % más: 12, 22, 60, 132 y 480 USD', () => {
    const s = 'cuidados_basicos_enfermeria';
    expect(usd({ servicio: s })).toBe(12);
    const dia = [{ inicio: habanaInvierno('2027-02-10', 8), fin: habanaInvierno('2027-02-11', 8) }];
    expect(usd({ servicio: s, modalidad: 'turno_24', turnos: dia })).toBe(22);
    expect(usd({ servicio: s, modalidad: 'plan_3', turnos: turnosPlan(3, 24) })).toBe(60);
    expect(usd({ servicio: s, modalidad: 'plan_7', turnos: turnosPlan(7, 24) })).toBe(132);
    expect(usd({ servicio: s, modalidad: 'plan_30', turnos: turnosPlan(30, 24) })).toBe(480);
  });

  it('el medio día cuesta lo mismo de día que de noche', () => {
    const noche = [{ inicio: habanaInvierno('2027-02-10', 20), fin: habanaInvierno('2027-02-11', 8) }];
    expect(usd({ turnos: noche })).toBe(10);
  });

  it('un plan de 12 h al día cuesta en proporción (medio día / día completo)', () => {
    const semana = { modalidad: 'plan_7' as const, turnos: turnosPlan(7, 12), horasDia: 12 as const };
    expect(usd(semana)).toBe(61.11); // 110 × 10/18
    expect(usd({ ...semana, servicio: 'cuidados_basicos_enfermeria' })).toBe(72); // 132 × 12/22
    expect(usd({ modalidad: 'plan_30', turnos: turnosPlan(30, 12), horasDia: 12 })).toBe(222.22);
    expect(calcularPrecio(pedido(semana), reglas).lineas[0]).toMatchObject({ modalidad: 'plan_7', horasDia: 12 });
  });

  it('recarga el festivo solo en la parte que cae en festivo, y después la urgencia', () => {
    // Día completo del 9 de octubre a las 20:00 al 10 (festivo) a las 20:00: 20 de sus 24 h son festivo.
    const turnos = [{ inicio: instanteHabana('2027-10-09', 20), fin: instanteHabana('2027-10-10', 20) }];
    const p = calcularPrecio(pedido({ modalidad: 'turno_24', turnos, urgente: true }), reglas);
    // 18 + 18 × 0,5 × 20/24 = 25,50; urgente +25 % = 31,875 → 31,88
    expect(p.horasFestivo).toBe(20);
    expect(p.lineas.map((l) => [l.concepto, l.centavos])).toEqual([
      ['tarifa', 1800],
      ['recargo_festivo', 750],
      ['recargo_urgente', 638],
    ]);
    expect(p.totalUsd).toBe(31.88);
  });

  it('no hay descuento por membresía (D-112); si se configura uno, el total cuadra con las líneas', () => {
    expect(usd({ membresia: true })).toBe(10);
    const conDescuento = { ...reglas, descuentoMembresia: 0.05 };
    const p = calcularPrecio(
      pedido({ modalidad: 'plan_7', turnos: turnosPlan(7, 12), horasDia: 12, membresia: true }),
      conDescuento,
    );
    expect(p.totalCentavos).toBe(6111 - 306);
    expect(p.lineas.reduce((s, l) => s + l.centavos, 0)).toBe(p.totalCentavos);
  });

  it('da la referencia en CUP solo si el administrador fijó la tasa', () => {
    expect(calcularPrecio(pedido(), reglas).referenciaCup).toBeNull();
    expect(calcularPrecio(pedido({ tasaCup: 410 }), reglas).referenciaCup).toBe(10 * 410);
  });

  it('cuenta los festivos en hora de Cuba', () => {
    // En julio de 2027 La Habana está en UTC-4: 20:00 local = 00:00 UTC.
    const inicio = Date.parse('2027-07-12T20:00:00-04:00');
    expect(instanteHabana('2027-07-12', 20)).toBe(inicio);
    expect(localHabana(inicio)).toEqual({ fecha: '2027-07-12', hora: 20 });
    // Del 24 de julio a las 20:00 al 25 (festivo) a las 08:00: 8 h de festivo de 12.
    const p = calcularPrecio(
      pedido({ turnos: [{ inicio: instanteHabana('2027-07-24', 20), fin: instanteHabana('2027-07-25', 8) }] }),
      reglas,
    );
    expect(p.horasFestivo).toBe(8);
  });

  it('rechaza servicios sin tarifa, modalidades retiradas, turnos raros y turnos que no cuadran', () => {
    expect(() => calcularPrecio(pedido({ servicio: 'masaje' }), reglas)).toThrow(/Sin tarifa/);
    expect(() => calcularPrecio(pedido({ modalidad: 'visita' as never }), reglas)).toThrow(/Modalidad/);
    const raro = { inicio: habanaInvierno('2027-02-10', 9), fin: habanaInvierno('2027-02-10', 9) + 10 * 60_000 };
    expect(() => calcularPrecio(pedido({ turnos: [raro] }), reglas)).toThrow(/15 minutos/);
    expect(() => calcularPrecio(pedido({ modalidad: 'turno_24' }), reglas)).toThrow(/no suman/);
    expect(() => calcularPrecio(pedido({ modalidad: 'plan_7', turnos: turnosPlan(7, 12) }), reglas)).toThrow(
      /no suman/,
    );
  });
});

describe('hora de La Habana', () => {
  it('sigue la decisión de no atrasar los relojes en noviembre de 2026 (UTC-4 hasta noviembre de 2027)', () => {
    expect(instanteHabana('2026-12-10', 20)).toBe(Date.parse('2026-12-11T00:00:00Z'));
    expect(instanteHabana('2025-12-10', 20)).toBe(Date.parse('2025-12-11T01:00:00Z')); // antes: UTC-5
  });
});

describe('cancelación', () => {
  const pagado = 5400;
  it.each([
    [48, 0],
    [24.5, 0],
    [24, 0.5],
    [10, 0.5],
    [3, 1],
    [1, 1],
    [-2, 1],
  ])('con %d h de antelación se retiene el %d', (horas, cargo) => {
    const c = calcularCancelacion(pagado, horas, [...politicaCancelacion], FRACCION_COMPENSACION_PRESTADOR);
    expect(c.cargoCentavos).toBe(Math.round(pagado * cargo));
    expect(c.cargoCentavos + c.reembolsoCentavos).toBe(pagado);
    expect(c.compensacionPrestadorCentavos).toBe(Math.round(c.cargoCentavos * 0.5));
  });
});

describe('feriados de Cuba', () => {
  it('incluye las fechas fijas y el Viernes Santo móvil', () => {
    const f = festivosCuba(2027);
    expect(f).toEqual(
      expect.arrayContaining(['2027-01-01', '2027-01-02', '2027-05-01', '2027-07-26', '2027-10-10', '2027-12-25']),
    );
    expect(f).toContain('2027-03-26'); // Pascua 2027: 28 de marzo
    expect(festivosCuba(2026)).toContain('2026-04-03'); // Pascua 2026: 5 de abril
  });
});
