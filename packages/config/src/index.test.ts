import { describe, expect, it } from 'vitest';
import { emergencias, marca, reglasPorDefecto } from './index';

describe('configuración por defecto', () => {
  it('saca el nombre comercial de un solo sitio', () => {
    expect(marca.nombre).toBe('enfermera24');
    expect(marca.dominio).toBe('enfermera24.com');
  });

  it('tiene comisiones decrecientes y entre 0 y 1', () => {
    const { general, desdeCuartoServicioMismoCliente, planes } = reglasPorDefecto.comision;
    for (const c of [general, desdeCuartoServicioMismoCliente, planes]) {
      expect(c).toBeGreaterThan(0);
      expect(c).toBeLessThan(1);
    }
    expect(general).toBeGreaterThan(desdeCuartoServicioMismoCliente);
    expect(desdeCuartoServicioMismoCliente).toBeGreaterThan(planes);
  });

  it('ordena la política de cancelación de más a menos antelación, con cargo creciente', () => {
    const tramos = reglasPorDefecto.cancelacion;
    for (let i = 1; i < tramos.length; i++) {
      expect(tramos[i]!.masDeHoras).toBeLessThan(tramos[i - 1]!.masDeHoras);
      expect(tramos[i]!.cargo).toBeGreaterThan(tramos[i - 1]!.cargo);
    }
    expect(tramos.at(-1)).toEqual({ masDeHoras: 0, cargo: 1 });
  });

  it('exige tarjeta en planes y membresías', () => {
    expect(reglasPorDefecto.efectivo.exigeTarjeta).toEqual(
      expect.arrayContaining(['plan_7', 'plan_15', 'plan_30', 'membresia']),
    );
  });

  it('lleva los números de emergencia de Cuba (pendientes de verificar antes del lanzamiento)', () => {
    expect(emergencias).toEqual({ ambulancia: '104', bomberos: '105', policia: '106' });
  });
});
