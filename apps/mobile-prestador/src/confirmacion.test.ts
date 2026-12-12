import { describe, expect, it } from 'vitest';
import { Api, ErrorApi } from './api';
import {
  confirmarAntesDe,
  confirmarTurno,
  detalleCancelacionValido,
  dejarTurno,
  MOTIVOS_CANCELACION,
  penalizaCancelacion,
  puedeConfirmar,
  puedeDejar,
} from './confirmacion';
import { almacenEnMemoria, CLAVE_RENOVACION } from './sesion';

const H = 3_600_000;
const ahora = Date.parse('2026-12-13T12:00:00Z');
const turno = (estado: string, inicioH: number, finH = inicioH + 4) => ({
  inicio: new Date(ahora + inicioH * H).toISOString(),
  fin: new Date(ahora + finH * H).toISOString(),
  estado,
});

const respuesta = (estado: number, cuerpo: unknown) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'content-type': 'application/json' } });

async function apiCon(responder: (url: string, init?: RequestInit) => Response) {
  const almacen = almacenEnMemoria();
  await almacen.escribir(CLAVE_RENOVACION, 'r1');
  const llamadas: { metodo?: string; url: string; cuerpo?: unknown }[] = [];
  const api = new Api(almacen, '/api/v1', async (url, init) => {
    if (String(url).endsWith('/auth/renovar')) return respuesta(200, { acceso: 'a', renovacion: 'r2' });
    llamadas.push({
      metodo: init?.method,
      url: String(url),
      cuerpo: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return responder(String(url), init);
  });
  await api.cargar();
  return { api, llamadas };
}

describe('confirmar y dejar un turno (F1-46)', () => {
  it('se confirma un turno asignado que no terminó; no uno confirmado, en curso o terminado', () => {
    expect(puedeConfirmar(turno('asignado', 24), ahora)).toBe(true);
    expect(puedeConfirmar(turno('asignado', -1, 2), ahora)).toBe(true);
    expect(puedeConfirmar(turno('asignado', -5, -1), ahora)).toBe(false);
    for (const estado of ['confirmado', 'en_curso', 'completado', 'cancelado', 'pendiente'])
      expect(puedeConfirmar(turno(estado, 24), ahora)).toBe(false);
  });

  it('se deja un turno asignado o confirmado antes de que empiece', () => {
    expect(puedeDejar(turno('asignado', 24), ahora)).toBe(true);
    expect(puedeDejar(turno('confirmado', 1), ahora)).toBe(true);
    expect(puedeDejar(turno('confirmado', 0), ahora)).toBe(false);
    expect(puedeDejar(turno('en_curso', 1), ahora)).toBe(false);
  });

  it('pide confirmar hasta 3 h antes del inicio y solo si hace falta', () => {
    expect(confirmarAntesDe(turno('asignado', 24), ahora)).toBe(new Date(ahora + 21 * H).toISOString());
    expect(confirmarAntesDe(turno('confirmado', 24), ahora)).toBeNull();
  });

  it('enfermedad y emergencia no penalizan; los motivos son los de la API', () => {
    expect(MOTIVOS_CANCELACION).toEqual(['enfermedad', 'emergencia', 'conflicto', 'personal', 'otro']);
    expect(MOTIVOS_CANCELACION.filter(penalizaCancelacion)).toEqual(['conflicto', 'personal', 'otro']);
    expect(detalleCancelacionValido('x'.repeat(300))).toBe(true);
    expect(detalleCancelacionValido('x'.repeat(301))).toBe(false);
  });

  it('confirma con POST a la ruta del prestador', async () => {
    const { api, llamadas } = await apiCon(() => respuesta(200, { estado: 'confirmado' }));
    expect(await confirmarTurno(api, 't-1')).toEqual({ estado: 'confirmado' });
    expect(llamadas).toEqual([
      { metodo: 'POST', url: '/api/v1/prestadores/yo/turnos/t-1/confirmar', cuerpo: undefined },
    ]);
  });

  it('deja el turno con el motivo y el detalle solo si lo hay', async () => {
    const { api, llamadas } = await apiCon(() => respuesta(200, {}));
    await dejarTurno(api, 't-2', 'enfermedad');
    await dejarTurno(api, 't-2', 'otro', '  se me rompió la guagua  ');
    expect(llamadas.map((l) => l.cuerpo)).toEqual([
      { motivo: 'enfermedad' },
      { motivo: 'otro', detalle: 'se me rompió la guagua' },
    ]);
    expect(llamadas[0]!.url).toBe('/api/v1/prestadores/yo/turnos/t-2/cancelar');
  });

  it('el 409 de la API llega con su código para mostrarlo', async () => {
    const { api } = await apiCon(() => respuesta(409, { error: 'turno_no_confirmable' }));
    const e = await confirmarTurno(api, 't-3').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErrorApi);
    expect((e as ErrorApi).codigo).toBe('turno_no_confirmable');
  });
});
