import { randomBytes } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { comprobarPresupuesto, type Pieza, primeraCarga } from '../../presupuesto';
import { Api, ErrorApi } from './api';
import { App, DOMINIO_DEMO, Entrar, FormularioPaciente, preferenciasIniciales } from './App';
import { t as traducir } from '@e24/textos';

/** Texto casi incompresible: gzip apenas lo reduce, así se puede pasar del presupuesto a propósito. */
const aleatorio = (kb: number) => randomBytes(kb * 1024).toString('base64');

describe('presupuesto de la primera carga (D-07)', () => {
  const html: Pieza = { tipo: 'asset', nombre: 'index.html', contenido: '<!doctype html>' };

  it('el build falla si se pasa de 300 KB comprimidos', () => {
    const grande: Pieza = { tipo: 'chunk', nombre: 'index.js', contenido: aleatorio(400), esEntrada: true };
    expect(() => comprobarPresupuesto([html, grande])).toThrow(/Presupuesto superado/);
  });

  it('cuenta lo que importa la entrada (y su CSS) pero no los fragmentos con import()', () => {
    const piezas: Pieza[] = [
      html,
      {
        tipo: 'chunk',
        nombre: 'index.js',
        contenido: 'x',
        esEntrada: true,
        importaciones: ['comun.js'],
        cssImportado: ['index.css'],
      },
      { tipo: 'chunk', nombre: 'comun.js', contenido: 'y' },
      { tipo: 'asset', nombre: 'index.css', contenido: 'z' },
      { tipo: 'chunk', nombre: 'app.js', contenido: aleatorio(400) },
    ];
    expect(primeraCarga(piezas).map((p) => p.nombre)).toEqual(['index.html', 'index.js', 'comun.js', 'index.css']);
    expect(comprobarPresupuesto(piezas)).toBeLessThan(1);
  });
});

/** fetch falso que responde por ruta y anota las llamadas. */
function fetchFalso(rutas: Record<string, (n: number, cuerpo: unknown) => [number, unknown]>) {
  const llamadas: { ruta: string; auth: string | null }[] = [];
  const cuenta: Record<string, number> = {};
  const f = (async (url: string, init?: RequestInit) => {
    const ruta = `${init?.method ?? 'GET'} ${url}`;
    cuenta[ruta] = (cuenta[ruta] ?? 0) + 1;
    llamadas.push({ ruta, auth: (init?.headers as Record<string, string>)?.authorization ?? null });
    const r = rutas[ruta];
    if (!r) return new Response('{}', { status: 404 });
    const [estado, json] = r(cuenta[ruta]!, init?.body ? JSON.parse(String(init.body)) : undefined);
    return new Response(estado === 204 ? null : JSON.stringify(json), { status: estado });
  }) as unknown as typeof fetch;
  return { f, llamadas };
}

describe('cliente de la API', () => {
  it('renueva el acceso una vez cuando vence y repite la petición', async () => {
    const { f, llamadas } = fetchFalso({
      'GET /api/v1/pacientes': (n) => (n === 1 ? [401, { error: 'no_autenticado' }] : [200, []]),
      'POST /api/v1/auth/renovar': () => [200, { acceso: 'acc-2', renovacion: 'ren-2' }],
    });
    const api = new Api('/api/v1', f);
    api.abrir({ acceso: 'acc-1', renovacion: 'ren-1' });
    expect(await api.pedir('GET', '/pacientes')).toEqual([]);
    expect(llamadas.map((l) => `${l.ruta} ${l.auth ?? ''}`.trim())).toEqual([
      'GET /api/v1/pacientes Bearer acc-1',
      'POST /api/v1/auth/renovar',
      'GET /api/v1/pacientes Bearer acc-2',
    ]);
  });

  it('si la renovación se rechaza, cierra la sesión', async () => {
    const { f } = fetchFalso({
      'GET /api/v1/pacientes': () => [401, { error: 'no_autenticado' }],
      'POST /api/v1/auth/renovar': () => [401, { error: 'renovacion_invalida' }],
    });
    const api = new Api('/api/v1', f);
    api.abrir({ acceso: 'a', renovacion: 'r' });
    await expect(api.pedir('GET', '/pacientes')).rejects.toBeInstanceOf(ErrorApi);
    expect(api.conSesion).toBe(false);
  });

  it('sin red da un error propio (no una excepción del navegador)', async () => {
    const api = new Api('/api/v1', (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch);
    await expect(api.publica('POST', '/auth/codigo', {})).rejects.toMatchObject({ codigo: 'sin_conexion' });
  });
});

describe('pantallas de la web app', () => {
  const sinRed = new Api('/api/v1', (async () => new Response('{}')) as unknown as typeof fetch);

  it('sin sesión pide teléfono o email y explica el modo demostración', () => {
    const html = renderToStaticMarkup(<App api={sinRed} />);
    // El idioma inicial sale del navegador (aquí, el de Node).
    expect(html).toContain(traducir(preferenciasIniciales().idioma, 'acceso.tuTelefonoOEmail'));
    expect(html).toContain(DOMINIO_DEMO);
    expect(html.toLowerCase()).toContain('autocomplete="username"');
    // Etiqueta siempre visible y ligada al campo.
    expect(html).toMatch(/<label[^>]*for="[^"]+"/);
  });

  it('en inglés, todo el texto cambia de idioma', () => {
    const t = (c: Parameters<typeof traducir>[1], v?: Record<string, string | number>) => traducir('en', c, v);
    const html = renderToStaticMarkup(<Entrar api={sinRed} t={t} idioma="en" entrar={() => undefined} />);
    expect(html).toContain('Your phone or email');
    expect(html).not.toContain('Tu teléfono');
  });

  it('el formulario de la persona cuidada marca lo obligatorio y avisa del cifrado', () => {
    const t = (c: Parameters<typeof traducir>[1], v?: Record<string, string | number>) => traducir('es-CU', c, v);
    const html = renderToStaticMarkup(
      <FormularioPaciente api={sinRed} t={t} idioma="es-CU" cerrar={() => undefined} />,
    );
    expect(html.match(/\(obligatorio\)/g)).toHaveLength(3);
    expect(html).toContain(traducir('es-CU', 'cliente.saludCifrada'));
    expect(html).toContain('Está encamada');
  });
});
