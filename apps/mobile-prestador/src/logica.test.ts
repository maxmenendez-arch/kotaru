import { describe, expect, it } from 'vitest';
import { agruparAgenda, nombreServicio } from './agenda';
import { cuentaAtras, ofertasVigentes, type Oferta } from './ofertas';
import { almacenEnMemoria, almacenTolerante } from './sesion';

const AHORA = Date.parse('2026-12-11T14:00:00Z'); // 10:00 en La Habana (UTC-4, D-23)

const oferta = (id: string, venceEn: string, urgente = false): Oferta => ({
  id,
  solicitudId: 's',
  venceEn,
  inicio: '2026-12-11T16:00:00Z',
  fin: '2026-12-11T20:00:00Z',
  servicio: 'acompanamiento',
  modalidad: 'por_horas',
  municipio: 'Plaza',
  urgente,
  sexoPaciente: 'F',
  edadPaciente: 81,
});

describe('cuenta atrás de las ofertas', () => {
  it('muestra minutos y segundos, y horas cuando hace falta', () => {
    expect(cuentaAtras('2026-12-11T14:09:05Z', AHORA)).toMatchObject({
      texto: '09:05',
      vencida: false,
      apurada: false,
    });
    expect(cuentaAtras('2026-12-11T15:00:00Z', AHORA).texto).toBe('1:00:00');
  });
  it('resalta los últimos 2 minutos y nunca baja de cero', () => {
    expect(cuentaAtras('2026-12-11T14:01:59Z', AHORA).apurada).toBe(true);
    expect(cuentaAtras('2026-12-11T13:59:00Z', AHORA)).toMatchObject({
      segundos: 0,
      texto: '00:00',
      vencida: true,
      apurada: false,
    });
  });
  it('quita las vencidas y ordena por vencimiento, urgentes delante en empate', () => {
    const lista = ofertasVigentes(
      [
        oferta('b', '2026-12-11T14:30:00Z'),
        oferta('vencida', '2026-12-11T13:00:00Z'),
        oferta('a', '2026-12-11T14:10:00Z'),
        oferta('u', '2026-12-11T14:30:00Z', true),
      ],
      AHORA,
    );
    expect(lista.map((o) => o.id)).toEqual(['a', 'u', 'b']);
  });
});

describe('agenda', () => {
  it('agrupa por día de La Habana con hoy y mañana, sin terminados ni cancelados', () => {
    const dias = agruparAgenda(
      [
        { id: '3', inicio: '2026-12-13T12:00:00Z', fin: '2026-12-13T16:00:00Z', servicio: 'x', estado: 'asignado' },
        { id: '1', inicio: '2026-12-11T16:00:00Z', fin: '2026-12-11T20:00:00Z', servicio: 'x', estado: 'confirmado' },
        { id: 'fin', inicio: '2026-12-11T08:00:00Z', fin: '2026-12-11T12:00:00Z', servicio: 'x', estado: 'completado' },
        { id: 'c', inicio: '2026-12-12T12:00:00Z', fin: '2026-12-12T16:00:00Z', servicio: 'x', estado: 'cancelado' },
        // 23:30 del 11 en La Habana: 03:30 UTC del 12, pero es «hoy»
        { id: '2', inicio: '2026-12-12T03:30:00Z', fin: '2026-12-12T07:30:00Z', servicio: 'x', estado: 'asignado' },
        { id: 'm', inicio: '2026-12-12T13:00:00Z', fin: '2026-12-12T15:00:00Z', servicio: 'x', estado: 'asignado' },
      ],
      AHORA,
    );
    expect(dias.map((d) => [d.etiqueta, d.turnos.map((t) => t.id)])).toEqual([
      ['hoy', ['1', '2']],
      ['manana', ['m']],
      ['2026-12-13', ['3']],
    ]);
    expect(dias[0]!.turnos[0]).toMatchObject({ desde: '12:00', hasta: '16:00' });
    expect(dias[0]!.turnos[1]).toMatchObject({ desde: '23:30', hasta: '03:30' });
  });

  it('muestra el nombre del servicio en el idioma de la app y, si no viene, el código', () => {
    const t = { servicio: 'acompanamiento', servicioNombre: { 'es-CU': 'Acompañamiento', en: 'Companionship' } };
    expect(nombreServicio(t, 'es-CU')).toBe('Acompañamiento');
    expect(nombreServicio(t, 'en')).toBe('Companionship');
    expect(nombreServicio({ servicio: 'acompanamiento', servicioNombre: { 'es-CU': 'Acompañamiento' } }, 'en')).toBe(
      'Acompañamiento',
    );
    expect(nombreServicio({ servicio: 'acompanamiento' }, 'es-CU')).toBe('acompanamiento');
  });
});

describe('almacén del token', () => {
  it('guarda y borra en memoria', async () => {
    const a = almacenEnMemoria();
    await a.escribir('k', 'v');
    expect(await a.leer('k')).toBe('v');
    await a.escribir('k', null);
    expect(await a.leer('k')).toBeNull();
  });
  it('si el almacén seguro falla, la app sigue sin sesión guardada', async () => {
    const roto = almacenTolerante({
      leer: () => Promise.reject(new Error('sin keystore')),
      escribir: () => Promise.reject(new Error('sin keystore')),
    });
    expect(await roto.leer('k')).toBeNull();
    await expect(roto.escribir('k', 'v')).resolves.toBeUndefined();
  });
});
