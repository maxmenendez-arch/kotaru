import { describe, expect, it } from 'vitest';
import { es, en } from '@e24/textos';
import { Api, ErrorApi } from './api';
import {
  descripcionValida,
  EMERGENCIAS_SIN_RED,
  enviarSos,
  idLocalNuevo,
  plazoRespuestaHoras,
  puedeReportar,
  puedeSos,
  reportarIncidencia,
  suspendeOtraParte,
  TIPOS_INCIDENCIA,
} from './incidencias';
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

async function apiCon(responder: (url: string, init?: RequestInit) => Response | Promise<Response>) {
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

const API_EMERGENCIAS = {
  verificados: false,
  numeros: [{ servicio: 'ambulancia', numero: '104' }],
  protocolo: { es: 'Llame primero a emergencias.', en: 'Call emergency services first.' },
};

describe('SOS e incidencias del prestador (F1-46)', () => {
  it('el SOS se ofrece desde 2 h antes del inicio, durante el turno y en curso aunque se pase de la hora', () => {
    expect(puedeSos(turno('confirmado', 2), ahora)).toBe(true);
    expect(puedeSos(turno('asignado', 1.5), ahora)).toBe(true);
    expect(puedeSos(turno('confirmado', 2.1), ahora)).toBe(false);
    expect(puedeSos(turno('confirmado', -2, 1), ahora)).toBe(true);
    expect(puedeSos(turno('confirmado', -5, -1), ahora)).toBe(false);
    expect(puedeSos(turno('en_curso', -5, -1), ahora)).toBe(true);
    for (const estado of ['completado', 'cancelado', 'pendiente'])
      expect(puedeSos(turno(estado, 0), ahora)).toBe(false);
  });

  it('una incidencia se reporta con el turno asignado, confirmado, en curso o completado', () => {
    for (const estado of ['asignado', 'confirmado', 'en_curso', 'completado'])
      expect(puedeReportar({ estado })).toBe(true);
    for (const estado of ['cancelado', 'pendiente', 'no_presentado']) expect(puedeReportar({ estado })).toBe(false);
  });

  it('plazos, gravedad y descripción como en la API', () => {
    expect(plazoRespuestaHoras('retraso', false)).toBe(24);
    expect(plazoRespuestaHoras('retraso', true)).toBe(2);
    expect(plazoRespuestaHoras('seguridad', false)).toBe(2);
    expect(plazoRespuestaHoras('acoso', false)).toBe(2);
    expect(suspendeOtraParte('acoso')).toBe(true);
    expect(suspendeOtraParte('cobro')).toBe(false);
    expect(descripcionValida('  ab ')).toBe(false);
    expect(descripcionValida('abc')).toBe(true);
    expect(descripcionValida('x'.repeat(4000))).toBe(true);
    expect(descripcionValida('x'.repeat(4001))).toBe(false);
  });

  it('la clave local cumple el formato de idempotencia de la API', () => {
    const re = /^[A-Za-z0-9_.:-]{8,100}$/;
    expect(idLocalNuevo('sos', ahora, 0)).toMatch(re);
    expect(idLocalNuevo('inc', ahora, 0.999999)).toMatch(re);
    expect(idLocalNuevo('inc', ahora, 0.1)).not.toBe(idLocalNuevo('inc', ahora, 0.2));
  });

  it('SOS: ruta y cuerpo, devuelve los números de la API; sin red lanza sin_conexion y se reintenta con la misma clave', async () => {
    let falla = true;
    const { api, llamadas } = await apiCon(() => {
      if (falla) throw new TypeError('Failed to fetch');
      return respuesta(201, { id: 'i1', tipo: 'sos', emergencias: API_EMERGENCIAS });
    });
    await expect(enviarSos(api, 't 1', 'sos-abc-000001')).rejects.toMatchObject({ codigo: 'sin_conexion' });
    falla = false;
    expect(await enviarSos(api, 't 1', 'sos-abc-000001')).toEqual(API_EMERGENCIAS);
    const sos = llamadas.filter((l) => l.url.includes('/sos'));
    expect(sos.at(-1)).toEqual({
      metodo: 'POST',
      url: '/api/v1/turnos/t%201/sos',
      cuerpo: { idLocal: 'sos-abc-000001' },
    });
  });

  it('sin red se muestran los números con la advertencia de verificar y el aviso de llamar a la coordinación', () => {
    expect(EMERGENCIAS_SIN_RED.verificados).toBe(false);
    expect(EMERGENCIAS_SIN_RED.numeros.map((n) => n.numero)).toEqual(['104', '105', '106']);
    expect(EMERGENCIAS_SIN_RED.protocolo.es).toMatch(/coordinación/);
    expect(EMERGENCIAS_SIN_RED.protocolo.en).toMatch(/coordinators/);
  });

  it('incidencia: ruta y cuerpo (sin grave si no se marca, texto recortado) y errores de la API', async () => {
    const { api, llamadas } = await apiCon((url) =>
      url.includes('/t2/')
        ? respuesta(403, { error: 'turno_ajeno' })
        : respuesta(201, { id: 'i2', gravedad: 'normal', responderAntes: '2026-12-14T12:00:00Z' }),
    );
    await reportarIncidencia(api, 't1', {
      tipo: 'cobro',
      descripcion: '  No me pagaron  ',
      grave: false,
      idLocal: 'inc-1-abcdef',
    });
    await reportarIncidencia(api, 't1', {
      tipo: 'retraso',
      descripcion: 'Llego 20 min tarde',
      grave: true,
      idLocal: 'inc-2-abcdef',
    });
    expect(llamadas.map((l) => l.cuerpo)).toEqual([
      { tipo: 'cobro', descripcion: 'No me pagaron', idLocal: 'inc-1-abcdef' },
      { tipo: 'retraso', descripcion: 'Llego 20 min tarde', grave: true, idLocal: 'inc-2-abcdef' },
    ]);
    expect(llamadas[0]).toMatchObject({ metodo: 'POST', url: '/api/v1/turnos/t1/incidencias' });
    const x = await reportarIncidencia(api, 't2', {
      tipo: 'acoso',
      descripcion: 'abc',
      grave: false,
      idLocal: 'inc-3-abcdef',
    }).catch((e: unknown) => e);
    expect(x).toBeInstanceOf(ErrorApi);
    expect(x).toMatchObject({ estado: 403, codigo: 'turno_ajeno' });
  });

  it('cada tipo y cada texto nuevo existe en es-CU y en', () => {
    for (const d of [es, en]) {
      const s = d.prestador.seguridad;
      for (const tipo of TIPOS_INCIDENCIA) expect(s.tipos[tipo]).toBeTruthy();
      for (const c of ['sos', 'sosConfirmar', 'sosSi', 'sosEnviado', 'sinRed', 'reportar', 'enviada'] as const)
        expect(s[c]).toBeTruthy();
    }
  });
});
