import { describe, expect, it } from 'vitest';
import { FRACCION_COMPENSACION_PRESTADOR, festivosCuba, politicaCancelacion, reglasPrecioIniciales } from './index';
import { type PeticionPrecio, calcularCancelacion, calcularPrecio, instanteHabana, localHabana } from './precio';

const H = 3_600_000;
const reglas = reglasPrecioIniciales();
/** Hora local de La Habana → milisegundos UTC, sin suponer el desfase (Cuba lo cambia por decreto). */
const habanaInvierno = (fecha: string, hora: number) => instanteHabana(fecha, hora);
const pedido = (cambios: Partial<PeticionPrecio> = {}): PeticionPrecio => ({
  servicio: 'cuidados_basicos_enfermeria',
  turnos: [{ inicio: habanaInvierno('2027-02-10', 9), fin: habanaInvierno('2027-02-10', 17) }],
  urgente: false,
  plan: null,
  membresia: false,
  tasaCup: null,
  ...cambios,
});

describe('precio cerrado', () => {
  it('un turno de día de 8 h: 8 × 3,50 = 28 USD', () => {
    const p = calcularPrecio(pedido(), reglas);
    expect(p.totalUsd).toBe(28);
    expect(p.lineas).toEqual([{ concepto: 'horas_dia', horas: 8, centavos: 2800 }]);
  });

  it('separa día y noche en hora de La Habana: turno de 12 h de 20:00 a 08:00 es todo noche', () => {
    const p = calcularPrecio(
      pedido({ turnos: [{ inicio: habanaInvierno('2027-02-10', 20), fin: habanaInvierno('2027-02-11', 8) }] }),
      reglas,
    );
    expect(p).toMatchObject({ horas: 12, horasNoche: 12, totalUsd: 54 });
  });

  it('un turno de 24 h: 12 de día y 12 de noche', () => {
    const p = calcularPrecio(
      pedido({ turnos: [{ inicio: habanaInvierno('2027-02-10', 8), fin: habanaInvierno('2027-02-11', 8) }] }),
      reglas,
    );
    expect(p).toMatchObject({ horas: 24, horasNoche: 12, totalUsd: 12 * 3.5 + 12 * 4.5 });
  });

  it('cobra el mínimo de 2 h en una visita de 1 h', () => {
    const p = calcularPrecio(
      pedido({ turnos: [{ inicio: habanaInvierno('2027-02-10', 10), fin: habanaInvierno('2027-02-10', 11) }] }),
      reglas,
    );
    expect(p.totalUsd).toBe(7);
    expect(p.lineas.map((l) => l.concepto)).toEqual(['horas_dia', 'minimo']);
  });

  it('recarga los festivos (1 de enero) y la urgencia, en ese orden', () => {
    const p = calcularPrecio(
      pedido({
        urgente: true,
        turnos: [{ inicio: habanaInvierno('2027-01-01', 9), fin: habanaInvierno('2027-01-01', 13) }],
      }),
      reglas,
    );
    // 4 h × 3,50 = 14; festivo +50 % = 21; urgente +25 % = 26,25
    expect(p.totalUsd).toBe(26.25);
    expect(p.horasFestivo).toBe(4);
  });

  it('aplica descuento de plan y de membresía; el total cuadra con las líneas', () => {
    const turnos = Array.from({ length: 7 }, (_, d) => ({
      inicio: habanaInvierno('2027-02-15', 20) + d * 24 * H,
      fin: habanaInvierno('2027-02-16', 8) + d * 24 * H,
    }));
    const p = calcularPrecio(pedido({ turnos, plan: 'plan_7', membresia: true }), reglas);
    const bruto = 7 * 12 * 4.5; // 378
    expect(p.totalUsd).toBeCloseTo(bruto * 0.95 * 0.95, 2);
    expect(p.lineas.reduce((s, l) => s + l.centavos, 0)).toBe(p.totalCentavos);
  });

  it('da la referencia en CUP solo si el administrador fijó la tasa', () => {
    expect(calcularPrecio(pedido(), reglas).referenciaCup).toBeNull();
    expect(calcularPrecio(pedido({ tasaCup: 410 }), reglas).referenciaCup).toBe(28 * 410);
  });

  it('respeta el horario de Cuba (día y noche siguen siendo hora local)', () => {
    // En julio de 2027 La Habana está en UTC-4: 20:00 local = 00:00 UTC.
    const inicio = Date.parse('2027-07-12T20:00:00-04:00');
    expect(instanteHabana('2027-07-12', 20)).toBe(inicio);
    const p = calcularPrecio(pedido({ turnos: [{ inicio, fin: inicio + 4 * H }] }), reglas);
    expect(p.horasNoche).toBe(4);
    expect(localHabana(inicio)).toEqual({ fecha: '2027-07-12', hora: 20 });
  });

  it('rechaza servicios sin tarifa, turnos raros y planes de un solo turno', () => {
    expect(() => calcularPrecio(pedido({ servicio: 'masaje' }), reglas)).toThrow(/Sin tarifa/);
    const raro = { inicio: habanaInvierno('2027-02-10', 9), fin: habanaInvierno('2027-02-10', 9) + 10 * 60_000 };
    expect(() => calcularPrecio(pedido({ turnos: [raro] }), reglas)).toThrow(/15 minutos/);
    expect(() => calcularPrecio(pedido({ plan: 'plan_7' }), reglas)).toThrow(/varios turnos/);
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
