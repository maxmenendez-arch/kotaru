import { describe, expect, it } from 'vitest';
import { informeEquidad } from './equidad';
import { simularEquidad } from './simulacion';

describe('informe de equidad', () => {
  it('calcula la diferencia y alerta a quien queda más de un 30 % por debajo de la media', () => {
    const informe = informeEquidad([
      { prestadorId: 'a', horas: 100 },
      { prestadorId: 'b', horas: 100 },
      { prestadorId: 'c', horas: 100 },
      { prestadorId: 'd', horas: 40 },
    ]);
    expect(informe.media).toBe(85);
    expect(informe.diferencia).toBeCloseTo(0.6);
    expect(informe.alertas).toEqual([{ prestadorId: 'd', horas: 40, porDebajoDeLaMedia: expect.closeTo(0.5294, 3) }]);
  });

  it('en modo proporcional compara horas por hora disponible', () => {
    const informe = informeEquidad(
      [
        { prestadorId: 'a', horas: 100, horasDisponibles: 200 },
        { prestadorId: 'b', horas: 50, horasDisponibles: 100 },
      ],
      { proporcional: true },
    );
    expect(informe.diferencia).toBe(0);
    expect(informe.alertas).toEqual([]);
  });

  it('no se rompe sin datos', () => {
    expect(informeEquidad([]).prestadores).toBe(0);
  });
});

describe('simulación de equidad de la especificación (criterio de aceptación de la fase 1)', () => {
  // 1.000 solicitudes, 50 prestadores con igual disponibilidad: la diferencia de horas entre el
  // que más y el que menos recibe no supera el 15 % (D-16). Varias semillas para que no sea suerte.
  it.each(['equidad-1', 'equidad-2', 'equidad-3', 'equidad-4', 'equidad-5'])(
    'semilla %s: diferencia ≤ 15 % y nadie sin trabajo',
    (semilla) => {
      const r = simularEquidad({ solicitudes: 1000, prestadores: 50, dias: 30, probabilidadAceptar: 1, semilla });
      expect(r.asignadas).toBe(1000);
      expect(r.escaladasACoordinador).toBe(0);
      expect(r.informe.diferencia).toBeLessThanOrEqual(0.15);
      expect(r.informe.minimo).toBeGreaterThan(0);
      expect(r.informe.alertas).toEqual([]);
    },
  );

  it('con rechazos (10 %), el rechazo no da ventaja y nadie queda un 30 % por debajo de la media', () => {
    const r = simularEquidad({
      solicitudes: 1000,
      prestadores: 50,
      dias: 30,
      probabilidadAceptar: 0.9,
      semilla: 'rechazos',
    });
    expect(r.asignadas).toBeGreaterThanOrEqual(995);
    expect(r.informe.alertas).toEqual([]);
  });

  it('es reproducible con la misma semilla', () => {
    const o = { solicitudes: 200, prestadores: 20, dias: 10, probabilidadAceptar: 0.9, semilla: 'repetible' };
    expect(simularEquidad(o).horasPorPrestador).toEqual(simularEquidad(o).horasPorPrestador);
  });
});
