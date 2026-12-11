import { describe, expect, it } from 'vitest';
import { Api, ErrorApi } from './api';
import { almacenEnMemoria, CLAVE_RENOVACION } from './sesion';

const respuesta = (estado: number, cuerpo: unknown) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'content-type': 'application/json' } });

describe('cliente de la API del prestador', () => {
  it('guarda solo la renovación en el almacén seguro y renueva al abrir la app', async () => {
    const almacen = almacenEnMemoria();
    await almacen.escribir(CLAVE_RENOVACION, 'r1');
    const llamadas: string[] = [];
    const api = new Api(almacen, '/api/v1', async (url, init) => {
      llamadas.push(`${init?.method} ${String(url)} ${(init?.headers as Record<string, string>).authorization ?? ''}`);
      if (String(url).endsWith('/auth/renovar')) return respuesta(200, { acceso: 'a2', renovacion: 'r2' });
      return respuesta(200, []);
    });
    expect(await api.cargar()).toBe(true);
    expect(await api.pedir('GET', '/ofertas')).toEqual([]);
    expect(llamadas).toEqual(['POST /api/v1/auth/renovar ', 'GET /api/v1/ofertas Bearer a2']);
    expect(await almacen.leer(CLAVE_RENOVACION)).toBe('r2');
  });

  it('si la renovación ya no vale, cierra la sesión y borra el token', async () => {
    const almacen = almacenEnMemoria();
    await almacen.escribir(CLAVE_RENOVACION, 'vieja');
    const api = new Api(almacen, '', async () => respuesta(401, { error: 'renovacion_invalida' }));
    await api.cargar();
    await expect(api.pedir('GET', '/ofertas')).rejects.toMatchObject({ estado: 401 });
    expect(api.conSesion).toBe(false);
    expect(await almacen.leer(CLAVE_RENOVACION)).toBeNull();
  });

  it('sin red da un error claro', async () => {
    const api = new Api(almacenEnMemoria(), '', () => Promise.reject(new TypeError('fetch failed')));
    const e = await api.publica('POST', '/auth/codigo', { destino: 'x' }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErrorApi);
    expect((e as ErrorApi).codigo).toBe('sin_conexion');
  });
});
