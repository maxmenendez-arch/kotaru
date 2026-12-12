import { describe, expect, it } from 'vitest';
import { accionTurno, codigoCheckinValido, resumenCheckoutValido, turnosPorCerrar } from './acciones-turno';
import { agruparAgenda } from './agenda';
import type { Operacion } from './sincronizacion';

const H = 60 * 60 * 1000;
const INICIO = Date.parse('2026-12-12T14:00:00Z'); // 9:00 en La Habana
const turno = (estado = 'confirmado', id = 't1') => ({
  id,
  inicio: new Date(INICIO).toISOString(),
  fin: new Date(INICIO + 8 * H).toISOString(),
  estado,
  servicio: 'cuidado_basico',
});
const op = (tipo: Operacion['tipo'], estado: Operacion['estado'] = 'pendiente', turnoId = 't1'): Operacion => ({
  id: `${tipo}-${estado}`,
  orden: 1,
  tipo,
  turnoId,
  cuerpo: {},
  creadaEn: INICIO,
  estado,
  intentos: 0,
});

describe('qué se puede registrar en un turno', () => {
  it('check-in desde 2 h antes del inicio hasta el fin, como la API', () => {
    expect(accionTurno(turno(), [], INICIO - 2 * H - 1)).toBeNull();
    expect(accionTurno(turno(), [], INICIO - 2 * H)).toBe('checkin');
    expect(accionTurno(turno('asignado'), [], INICIO + 7 * H)).toBe('checkin');
    expect(accionTurno(turno(), [], INICIO + 8 * H)).toBeNull();
    expect(accionTurno(turno('completado'), [], INICIO)).toBeNull();
  });

  it('con el check-in guardado en el teléfono (aún sin enviar) toca el check-out, también tras el fin', () => {
    expect(accionTurno(turno(), [op('checkin')], INICIO + 9 * H)).toBe('checkout');
    expect(accionTurno(turno('en_curso'), [], INICIO + 30 * H)).toBe('checkout');
    expect(accionTurno(turno(), [op('checkin', 'enviada'), op('checkout')], INICIO + 9 * H)).toBeNull();
    // Lo rechazado no cuenta: se puede volver a intentar.
    expect(accionTurno(turno(), [op('checkin', 'rechazada')], INICIO)).toBe('checkin');
    expect(accionTurno(turno('en_curso'), [op('checkout', 'rechazada')], INICIO + H)).toBe('checkout');
    // Lo de otro turno no influye.
    expect(accionTurno(turno(), [op('checkin', 'pendiente', 't2')], INICIO)).toBe('checkin');
  });

  it('la agenda mantiene el turno por cerrar aunque haya pasado su fin', () => {
    const ts = [turno('confirmado', 't1'), turno('confirmado', 't2'), turno('en_curso', 't3')];
    const mantener = turnosPorCerrar(ts, [op('checkin'), op('checkin', 'rechazada', 't2')]);
    expect([...mantener].sort()).toEqual(['t1', 't3']);
    const despues = INICIO + 10 * H;
    expect(agruparAgenda(ts, despues)).toEqual([]);
    const ids = agruparAgenda(ts, despues, mantener).flatMap((d) => d.turnos.map((x) => x.id));
    expect(ids).toEqual(['t1', 't3']);
    expect(turnosPorCerrar(ts, [op('checkin'), op('checkout')]).has('t1')).toBe(false);
  });

  it('valida el código de 4 dígitos y el resumen como la API', () => {
    expect(codigoCheckinValido(' 4821 ')).toBe(true);
    expect(codigoCheckinValido('482')).toBe(false);
    expect(codigoCheckinValido('48a1')).toBe(false);
    expect(resumenCheckoutValido('  ok ')).toBe(false);
    expect(resumenCheckoutValido('Bien, cenó y durmió.')).toBe(true);
    expect(resumenCheckoutValido('x'.repeat(2001))).toBe(false);
  });
});
