import { instanteHabana } from '@e24/config';
import { describe, expect, it } from 'vitest';
import { expandirDisponibilidad, restar, unir } from './disponibilidad';
import { evaluarFiltros } from './filtros';
import { reglasAsignacionPorDefecto } from './motor';

const H = 3_600_000;
const L = (fecha: string, hora: number, minuto = 0) => instanteHabana(fecha, hora, minuto);
// 2027-03-01 es lunes.

describe('disponibilidad semanal', () => {
  it('expande una regla de día en hora local', () => {
    const v = expandirDisponibilidad(
      [{ dia: 1, desde: '08:00', hasta: '16:00' }],
      [],
      L('2027-03-01', 0),
      L('2027-03-08', 0),
    );
    expect(v).toEqual([{ inicio: L('2027-03-01', 8), fin: L('2027-03-01', 16) }]);
  });

  it('cruza la medianoche: lunes de 22:00 a 06:00 termina el martes', () => {
    const v = expandirDisponibilidad(
      [{ dia: 1, desde: '22:00', hasta: '06:00' }],
      [],
      L('2027-03-01', 0),
      L('2027-03-03', 0),
    );
    expect(v).toEqual([{ inicio: L('2027-03-01', 22), fin: L('2027-03-02', 6) }]);
  });

  it('desde = hasta son 24 h', () => {
    const v = expandirDisponibilidad(
      [{ dia: 3, desde: '08:00', hasta: '08:00' }],
      [],
      L('2027-03-01', 0),
      L('2027-03-08', 0),
    );
    expect(v).toEqual([{ inicio: L('2027-03-03', 8), fin: L('2027-03-04', 8) }]);
  });

  it('cambio de semana: la noche del domingo sigue el lunes, y la recoge aunque se pregunte desde el lunes', () => {
    const v = expandirDisponibilidad(
      [{ dia: 7, desde: '20:00', hasta: '08:00' }],
      [],
      L('2027-03-08', 0),
      L('2027-03-09', 0),
    );
    expect(v).toEqual([{ inicio: L('2027-03-08', 0), fin: L('2027-03-08', 8) }]);
  });

  it('une reglas contiguas, suma extras y resta bloqueos', () => {
    const reglas = [
      { dia: 1, desde: '08:00', hasta: '14:00' },
      { dia: 1, desde: '14:00', hasta: '20:00' },
    ];
    const bloqueo = { tipo: 'bloqueo' as const, inicio: L('2027-03-01', 12), fin: L('2027-03-01', 13) };
    const extra = { tipo: 'extra' as const, inicio: L('2027-03-02', 20), fin: L('2027-03-03', 8) };
    const v = expandirDisponibilidad(reglas, [bloqueo, extra], L('2027-03-01', 0), L('2027-03-04', 0));
    expect(v).toEqual([
      { inicio: L('2027-03-01', 8), fin: L('2027-03-01', 12) },
      { inicio: L('2027-03-01', 13), fin: L('2027-03-01', 20) },
      { inicio: L('2027-03-02', 20), fin: L('2027-03-03', 8) },
    ]);
  });

  it('ignora reglas mal formadas', () => {
    expect(
      expandirDisponibilidad([{ dia: 9, desde: '25:00', hasta: 'x' }], [], L('2027-03-01', 0), L('2027-03-08', 0)),
    ).toEqual([]);
  });

  it('unir y restar', () => {
    expect(
      unir([
        { inicio: 5, fin: 9 },
        { inicio: 0, fin: 5 },
        { inicio: 20, fin: 30 },
      ]),
    ).toEqual([
      { inicio: 0, fin: 9 },
      { inicio: 20, fin: 30 },
    ]);
    expect(
      restar(
        [{ inicio: 0, fin: 10 }],
        [
          { inicio: 3, fin: 4 },
          { inicio: 8, fin: 20 },
        ],
      ),
    ).toEqual([
      { inicio: 0, fin: 3 },
      { inicio: 4, fin: 8 },
    ]);
  });

  it('un turno de 24 h solo lo cubre quien declaró las 24 h seguidas (con el filtro del motor)', () => {
    const disponibilidad = expandirDisponibilidad(
      [
        { dia: 1, desde: '08:00', hasta: '20:00' },
        { dia: 1, desde: '20:00', hasta: '08:00' },
      ],
      [],
      L('2027-03-01', 0),
      L('2027-03-08', 0),
    );
    const p = {
      id: 'p',
      activo: true,
      verificado: true,
      documentosVigentesHasta: L('2028-01-01', 0),
      sexo: 'mujer' as const,
      servicios: ['s'],
      certificaciones: [],
      municipios: ['Cerro'],
      capacidades: [],
      calificacionMedia: null,
      serviciosCompletados: 0,
      enPeriodoPrueba: true,
      fechaAlta: 0,
      deudaEfectivoUsd: 0,
      incidenciaGraveAbierta: false,
      bloqueadoPorClientes: [],
      disponibilidad,
      turnos: [],
      ultimaAsignacion: null,
      ultimoRechazo: null,
    };
    const s = (inicio: number) => ({
      id: 's',
      clienteId: 'c',
      servicio: 's',
      certificacionesAceptadas: [],
      municipio: 'Cerro',
      intervalo: { inicio, fin: inicio + 24 * H },
      preferenciaSexo: 'indiferente' as const,
      requisitosObligatorios: [],
      urgente: false,
      efectivo: false,
    });
    expect(evaluarFiltros(p, s(L('2027-03-01', 8)), reglasAsignacionPorDefecto)).toEqual([]);
    expect(evaluarFiltros(p, s(L('2027-03-01', 10)), reglasAsignacionPorDefecto)).toContain('no_disponible');
  });
});
