import { instanteHabana } from '@e24/config';
import { catalogos, t } from '@e24/textos';
import { describe, expect, it } from 'vitest';
import {
  claveDia,
  cuerpoSemana,
  duracionMinutos,
  excepcionesVigentes,
  excepcionNueva,
  fechaHoraHabana,
  franjaNueva,
  horasSemana,
  instanteIso,
  MAX_FRANJAS,
  normalizarHora,
  problemasSemana,
  semanaCambiada,
  semanaDeApi,
  textoExcepcion,
  textoFranja,
  type Excepcion,
  type Franja,
} from './disponibilidad';

const f = (dia: number, desde: string, hasta: string): Franja => ({ dia, desde, hasta });

describe('semana tipo', () => {
  it('duración como la API: hasta ≤ desde sigue al día siguiente y iguales son 24 h', () => {
    expect(duracionMinutos(f(1, '08:00', '14:00'))).toBe(360);
    expect(duracionMinutos(f(1, '20:00', '08:00'))).toBe(720);
    expect(duracionMinutos(f(1, '08:00', '08:00'))).toBe(1440);
    expect(duracionMinutos(f(1, '00:00', '00:00'))).toBe(1440);
  });

  it('detecta horas mal escritas, días fuera de rango, más de 28 franjas y solapes (también de domingo a lunes)', () => {
    expect(problemasSemana([f(1, '08:00', '14:00'), f(1, '14:00', '20:00'), f(3, '20:00', '08:00')])).toEqual([]);
    expect(problemasSemana([f(1, '8:00', '14:00')])).toEqual(['hora']);
    expect(problemasSemana([f(1, '08:00', '24:00')])).toEqual(['hora']);
    expect(problemasSemana([f(0, '08:00', '14:00'), f(8, '08:00', '14:00'), f(1.5, '08:00', '14:00')])).toEqual([
      'dia',
    ]);
    expect(problemasSemana([f(1, '08:00', '14:00'), f(1, '13:00', '15:00')])).toEqual(['solape']);
    // La noche del martes llega hasta el miércoles a las 08:00 y pisa la mañana del miércoles.
    expect(problemasSemana([f(2, '22:00', '08:00'), f(3, '07:00', '12:00')])).toEqual(['solape']);
    // La noche del domingo sigue el lunes (cambio de semana).
    expect(problemasSemana([f(7, '22:00', '06:00'), f(1, '05:00', '09:00')])).toEqual(['solape']);
    expect(problemasSemana([f(7, '22:00', '06:00'), f(1, '06:00', '09:00')])).toEqual([]);
    const muchas = Array.from({ length: MAX_FRANJAS + 1 }, (_, i) =>
      f((i % 7) + 1, `0${Math.floor(i / 7)}:00`, `0${Math.floor(i / 7)}:30`),
    );
    expect(problemasSemana(muchas)).toEqual(['demasiadas']);
    expect(problemasSemana(muchas.slice(0, MAX_FRANJAS))).toEqual([]);
    expect(
      problemasSemana([f(9, '08:00', '14:00'), f(1, 'x', '14:00'), f(2, '08:00', '14:00'), f(2, '09:00', '10:00')]),
    ).toEqual(['dia', 'hora', 'solape']);
  });

  it('horas por semana sin contar dos veces lo que se solapa', () => {
    expect(horasSemana([])).toBe(0);
    expect(horasSemana([f(1, '08:00', '14:00'), f(2, '08:00', '14:00'), f(3, '20:00', '08:00')])).toBe(24);
    expect(horasSemana([f(1, '08:00', '14:00'), f(1, '12:00', '16:00')])).toBe(8);
    expect(horasSemana([f(7, '22:00', '06:00'), f(1, '05:00', '07:00')])).toBe(9);
    expect(horasSemana([f(1, '08:00', '08:30'), f(1, 'mal', '09:00')])).toBe(0.5);
    expect(horasSemana(Array.from({ length: 7 }, (_, i) => f(i + 1, '00:00', '00:00')))).toBe(168);
  });

  it('el cuerpo del PUT va ordenado por día y hora y sin campos de más', () => {
    const conExtra = { ...f(3, '08:00', '10:00'), id: 'x' } as Franja;
    expect(cuerpoSemana([conExtra, f(1, '14:00', '18:00'), f(1, '08:00', '12:00')])).toEqual({
      reglas: [f(1, '08:00', '12:00'), f(1, '14:00', '18:00'), f(3, '08:00', '10:00')],
    });
  });

  it('texto de cada franja en los dos idiomas, con la noche que sigue al día siguiente', () => {
    const diurna = textoFranja(f(1, '08:00', '14:00'));
    const nocturna = textoFranja(f(7, '20:00', '08:00'));
    const texto = (x: ReturnType<typeof textoFranja>, idioma: 'es-CU' | 'en') =>
      t(idioma, x.clave, { dia: t(idioma, x.dia!), desde: x.desde, hasta: x.hasta });
    expect(texto(diurna, 'es-CU')).toBe('Lunes, de 08:00 a 14:00');
    expect(texto(nocturna, 'es-CU')).toBe('Domingo, de 20:00 a 08:00 del día siguiente');
    expect(texto(diurna, 'en')).toBe('Monday, from 08:00 to 14:00');
    expect(texto(textoFranja(f(3, '08:00', '08:00')), 'en')).toBe('Wednesday, from 08:00 to 08:00 the next day');
    expect(claveDia(0)).toBeNull();
    expect(claveDia(8)).toBeNull();
    expect(claveDia(6)).toBe('prestador.disp.dias.sabado');
  });
});

describe('días sueltos (excepciones)', () => {
  // 2026-12-12 12:00 en La Habana; el desfase lo da la misma tabla de husos que usa la API (@e24/config).
  const ahora = instanteHabana('2026-12-12', 12, 0);
  const iso = (fecha: string, h: number, m = 0) => new Date(instanteHabana(fecha, h, m)).toISOString();

  it('fecha y hora de La Habana a ISO, también en horario de verano, y fechas imposibles rechazadas', () => {
    expect(instanteIso('2026-12-24', '08:00')).toBe(iso('2026-12-24', 8));
    expect(instanteIso('2026-07-01', '08:30')).toBe(iso('2026-07-01', 8, 30));
    for (const [fecha, hora] of [
      ['2026-12-24', '08:00'],
      ['2026-07-01', '23:45'],
      ['2027-03-14', '00:30'],
    ] as const) {
      expect(fechaHoraHabana(instanteIso(fecha, hora)!)).toEqual({ fecha, hora });
    }
    expect(instanteIso('2026-02-30', '08:00')).toBeNull();
    expect(instanteIso('24/12/2026', '08:00')).toBeNull();
    expect(instanteIso('2026-12-24', '8:00')).toBeNull();
  });

  it('comprueba una excepción antes de enviarla', () => {
    const base = {
      tipo: 'bloqueo' as const,
      fechaInicio: '2026-12-20',
      horaInicio: '00:00',
      fechaFin: '2026-12-23',
      horaFin: '00:00',
    };
    expect(excepcionNueva({ ...base, motivo: '  Viaje a Santiago  ' }, ahora)).toEqual({
      cuerpo: {
        tipo: 'bloqueo',
        inicio: iso('2026-12-20', 0),
        fin: iso('2026-12-23', 0),
        motivo: 'Viaje a Santiago',
      },
    });
    expect(excepcionNueva({ ...base, motivo: '   ' }, ahora)).toEqual({
      cuerpo: { tipo: 'bloqueo', inicio: iso('2026-12-20', 0), fin: iso('2026-12-23', 0) },
    });
    expect(excepcionNueva({ ...base, fechaFin: '2026-12-31', horaFin: '25:00' }, ahora)).toEqual({ problema: 'fecha' });
    expect(excepcionNueva({ ...base, fechaFin: '2026-12-20' }, ahora)).toEqual({ problema: 'orden' });
    expect(
      excepcionNueva({ ...base, fechaInicio: '2026-12-01', fechaFin: '2026-12-12', horaFin: '11:59' }, ahora),
    ).toEqual({
      problema: 'pasado',
    });
    // Ya empezado pero sin terminar: vale (por ejemplo, enfermedad desde esta mañana).
    expect(
      'cuerpo' in excepcionNueva({ ...base, tipo: 'extra', fechaInicio: '2026-12-12', horaInicio: '06:00' }, ahora),
    ).toBe(true);
    expect(excepcionNueva({ ...base, motivo: 'x'.repeat(201) }, ahora)).toEqual({ problema: 'motivo' });
  });

  it('solo las vigentes, de la más próxima a la más lejana', () => {
    const e = (id: string, inicio: string, fin: string): Excepcion => ({ id, tipo: 'bloqueo', inicio, fin });
    const lista = [
      e('c', iso('2026-12-30', 0), iso('2026-12-31', 0)),
      e('a', iso('2026-12-01', 0), iso('2026-12-02', 0)),
      e('b', iso('2026-12-12', 6), iso('2026-12-13', 0)),
      e('d', iso('2026-12-12', 6), iso('2026-12-12', 12)),
    ];
    expect(excepcionesVigentes(lista, ahora).map((x) => x.id)).toEqual(['b', 'c']);
  });
});

describe('textos de la disponibilidad', () => {
  it('los dos idiomas tienen las mismas claves en prestador.disp', () => {
    const claves = (o: object, p = ''): string[] =>
      Object.entries(o).flatMap(([k, v]) => (typeof v === 'string' ? [`${p}${k}`] : claves(v as object, `${p}${k}.`)));
    expect(claves(catalogos.en.prestador.disp)).toEqual(claves(catalogos['es-CU'].prestador.disp));
    expect(claves(catalogos['es-CU'].prestador.disp.problemas)).toEqual(
      expect.arrayContaining(['dia', 'hora', 'demasiadas', 'solape', 'fecha', 'orden', 'pasado', 'motivo']),
    );
  });
});

describe('pantalla «Mi disponibilidad» (D-67)', () => {
  it('normaliza las horas escritas a mano y rechaza las que no existen', () => {
    expect(normalizarHora('8:00')).toBe('08:00');
    expect(normalizarHora(' 08.30 ')).toBe('08:30');
    expect(normalizarHora('0800')).toBe('08:00');
    expect(normalizarHora('8h15')).toBe('08:15');
    expect(normalizarHora('23:59')).toBe('23:59');
    expect(normalizarHora('24:00')).toBeNull();
    expect(normalizarHora('12:60')).toBeNull();
    expect(normalizarHora('8')).toBeNull();
    expect(normalizarHora('')).toBeNull();
    expect(normalizarHora('ocho')).toBeNull();
  });

  it('una franja nueva necesita día y dos horas válidas; la que cruza la medianoche vale', () => {
    expect(franjaNueva(1, '8:00', '14:00')).toEqual(f(1, '08:00', '14:00'));
    expect(franjaNueva(5, '20:00', '08:00')).toEqual(f(5, '20:00', '08:00'));
    expect(franjaNueva(null, '08:00', '14:00')).toBeNull();
    expect(franjaNueva(0, '08:00', '14:00')).toBeNull();
    expect(franjaNueva(8, '08:00', '14:00')).toBeNull();
    expect(franjaNueva(1, '08:00', '')).toBeNull();
    expect(franjaNueva(1, '25:00', '14:00')).toBeNull();
  });

  it('la semana de la API se ordena y se compara sin importar el orden', () => {
    const api = [
      { dia: 3, desde: '08:00', hasta: '12:00', id: 9 },
      { dia: 1, desde: '14:00', hasta: '18:00' },
      { dia: 1, desde: '08:00', hasta: '12:00' },
    ] as unknown as Franja[];
    const semana = semanaDeApi(api);
    expect(semana).toEqual([f(1, '08:00', '12:00'), f(1, '14:00', '18:00'), f(3, '08:00', '12:00')]);
    expect(semanaDeApi(undefined)).toEqual([]);
    expect(semanaCambiada(semana, [...semana].reverse())).toBe(false);
    expect(semanaCambiada(semana, semana.slice(1))).toBe(true);
    expect(semanaCambiada([], [])).toBe(false);
    expect(semanaCambiada(semana, [...semana.slice(0, 2), f(3, '08:00', '13:00')])).toBe(true);
  });

  it('el texto de un día suelto va en hora de La Habana y en los dos idiomas', () => {
    const e: Excepcion = {
      id: 'x',
      tipo: 'bloqueo',
      inicio: new Date(instanteHabana('2027-03-01', 8)).toISOString(),
      fin: new Date(instanteHabana('2027-03-03', 20, 30)).toISOString(),
    };
    const v = textoExcepcion(e);
    expect(v).toEqual({
      clave: 'prestador.disp.excepcionTexto',
      tipo: 'prestador.disp.bloqueo',
      fechaInicio: '2027-03-01',
      horaInicio: '08:00',
      fechaFin: '2027-03-03',
      horaFin: '20:30',
    });
    expect(t('es-CU', v.clave, { ...v, tipo: t('es-CU', v.tipo) })).toBe(
      'No puedo (enfermedad, viaje…): del 2027-03-01 a las 08:00 al 2027-03-03 a las 20:30',
    );
    expect(t('en', v.clave, { ...v, tipo: t('en', v.tipo) })).toBe(
      'I cannot (illness, travel…): from 2027-03-01 at 08:00 to 2027-03-03 at 20:30',
    );
    expect(textoExcepcion({ ...e, tipo: 'extra' }).tipo).toBe('prestador.disp.extra');
  });

  it('los textos nuevos de la pantalla existen en español y en inglés', () => {
    const claves = [
      'prestador.disponibilidad',
      'prestador.disp.dia',
      'prestador.disp.anadirExcepcion',
      'prestador.disp.excepcionGuardada',
      'prestador.disp.sinGuardar',
      'prestador.disp.quitarFranja',
    ] as const;
    for (const c of claves) {
      for (const idioma of ['es-CU', 'en'] as const) {
        const texto = t(idioma, c, { franja: 'Lunes' });
        expect(texto).not.toBe(c);
        expect(texto.length).toBeGreaterThan(2);
      }
    }
    expect(catalogos).toBeDefined();
  });
});
