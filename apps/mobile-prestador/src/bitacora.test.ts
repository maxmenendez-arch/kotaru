import { describe, expect, it } from 'vitest';
import { datosEntrada, formularioInicial, comidaPorHora, TIPOS_RAPIDOS, ultimaMedicacion } from './bitacora';

describe('bitácora de un toque (D-115)', () => {
  it('lo habitual ya viene marcado: con un toque se anota', () => {
    for (const tipo of ['alimentacion', 'eliminacion', 'sueno', 'higiene', 'animo'] as const)
      expect(datosEntrada(tipo, formularioInicial(tipo, 13)), tipo).not.toBeNull();
    expect(datosEntrada('eliminacion', formularioInicial('eliminacion', 9))).toEqual({ que: 'orina', como: 'inodoro' });
    expect(datosEntrada('alimentacion', formularioInicial('alimentacion', 13))).toEqual({
      comida: 'almuerzo',
      cantidad: 'todo',
    });
    expect([7, 13, 16, 20, 2].map(comidaPorHora)).toEqual(['desayuno', 'almuerzo', 'merienda', 'cena', 'otra']);
    // Los que necesitan un dato no se pueden anotar vacíos.
    for (const tipo of ['medicacion', 'signos_vitales', 'movilidad', 'curas', 'nota'] as const)
      expect(datosEntrada(tipo, formularioInicial(tipo, 13)), tipo).toBeNull();
    expect(TIPOS_RAPIDOS).not.toContain('incidencia');
  });

  it('medicación: solo la indicada por alguien, y si se tomó o no', () => {
    const f = { medicamento: ' Enalapril ', dosis: '10 mg', indicadaPor: 'Dra. Pérez', administrada: 'si' };
    expect(datosEntrada('medicacion', f)).toEqual({
      medicamento: 'Enalapril',
      dosis: '10 mg',
      indicadaPor: 'Dra. Pérez',
      administrada: true,
    });
    expect(datosEntrada('medicacion', { ...f, administrada: 'no', nota: 'La escupió' })).toMatchObject({
      administrada: false,
      nota: 'La escupió',
    });
    expect(datosEntrada('medicacion', { ...f, indicadaPor: ' ' })).toBeNull();
    expect(datosEntrada('medicacion', { ...f, via: 'x'.repeat(41) })).toBeNull();
  });

  it('signos vitales: al menos una medida, con coma o punto y dentro de lo posible', () => {
    expect(datosEntrada('signos_vitales', { temperatura: '36,8', pulso: '72' })).toEqual({
      temperatura: 36.8,
      pulso: 72,
    });
    expect(datosEntrada('signos_vitales', { pulso: '900' })).toBeNull();
    expect(datosEntrada('signos_vitales', { pulso: '72.5' })).toBeNull();
    expect(datosEntrada('signos_vitales', { nota: 'sin medir' })).toBeNull();
  });

  it('comida con líquidos, sueño con horas y opciones que no existen', () => {
    expect(datosEntrada('alimentacion', { comida: 'cena', cantidad: 'poco', liquidosMl: '250' })).toEqual({
      comida: 'cena',
      cantidad: 'poco',
      liquidosMl: 250,
    });
    expect(datosEntrada('alimentacion', { comida: 'cena', cantidad: 'poco', liquidosMl: 'mucho' })).toBeNull();
    expect(datosEntrada('sueno', { calidad: 'regular', horas: '6,5' })).toEqual({ horas: 6.5, calidad: 'regular' });
    expect(datosEntrada('eliminacion', { que: 'sangre', como: 'inodoro' })).toBeNull();
    expect(datosEntrada('nota', { texto: '  Paseo por el portal  ' })).toEqual({ texto: 'Paseo por el portal' });
  });

  it('repite la última medicación de este turno, no la de otro', () => {
    const ops = [
      {
        tipo: 'bitacora',
        turnoId: 't1',
        cuerpo: { tipo: 'medicacion', datos: { medicamento: 'Enalapril', dosis: '10 mg', indicadaPor: 'Dra. Pérez' } },
      },
      { tipo: 'bitacora', turnoId: 't1', cuerpo: { tipo: 'sueno', datos: { calidad: 'buena' } } },
      {
        tipo: 'bitacora',
        turnoId: 't2',
        cuerpo: { tipo: 'medicacion', datos: { medicamento: 'Otro', dosis: '1', indicadaPor: 'X' } },
      },
    ];
    const u = ultimaMedicacion(ops, 't1');
    expect(u).toEqual({ medicamento: 'Enalapril', dosis: '10 mg', via: '', indicadaPor: 'Dra. Pérez' });
    expect(formularioInicial('medicacion', 9, u)).toMatchObject({ medicamento: 'Enalapril', administrada: 'si' });
    expect(ultimaMedicacion(ops, 't3')).toBeUndefined();
  });
});
