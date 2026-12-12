import { describe, expect, it } from 'vitest';
import { Api, CuerpoBinario, ErrorApi } from './api';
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

  it('un cuerpo binario va tal cual con su tipo, sin JSON (documentos, D-68)', async () => {
    const almacen = almacenEnMemoria();
    await almacen.escribir(CLAVE_RENOVACION, 'r1');
    const vistos: Array<{ tipo: string | undefined; cuerpo: unknown }> = [];
    const api = new Api(almacen, '', async (url, init) => {
      if (String(url).endsWith('/auth/renovar')) return respuesta(200, { acceso: 'a', renovacion: 'r2' });
      vistos.push({ tipo: (init?.headers as Record<string, string>)['content-type'], cuerpo: init?.body });
      return respuesta(201, { id: 'd1' });
    });
    await api.cargar();
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    expect(
      await api.pedir('POST', '/prestadores/yo/documentos?tipo=otro', new CuerpoBinario(bytes, 'application/pdf')),
    ).toEqual({
      id: 'd1',
    });
    await api.pedir('POST', '/x', { a: 1 });
    expect(vistos).toEqual([
      { tipo: 'application/pdf', cuerpo: bytes },
      { tipo: 'application/json', cuerpo: '{"a":1}' },
    ]);
  });

  it('descargar devuelve los bytes del PDF, renueva una vez con 401 y da el error de la API (D-70)', async () => {
    const almacen = almacenEnMemoria();
    await almacen.escribir(CLAVE_RENOVACION, 'r1');
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    let accesos = 0;
    const api = new Api(almacen, '', async (url, init) => {
      if (String(url).endsWith('/auth/renovar')) return respuesta(200, { acceso: `a${++accesos}`, renovacion: 'r2' });
      const auth = (init?.headers as Record<string, string>).authorization;
      if (String(url).includes('/otra/')) return respuesta(403, { error: 'prohibido' });
      if (auth === 'Bearer a1') return respuesta(401, { error: 'token_vencido' });
      return new Response(pdf, { status: 200, headers: { 'content-type': 'application/pdf' } });
    });
    await api.cargar();
    const bytes = new Uint8Array(await api.descargar('/liquidaciones/l1/comprobante?idioma=es'));
    expect([...bytes]).toEqual([...pdf]);
    expect(accesos).toBe(2);
    await expect(api.descargar('/liquidaciones/otra/comprobante')).rejects.toMatchObject({
      estado: 403,
      codigo: 'prohibido',
    });
  });
});
