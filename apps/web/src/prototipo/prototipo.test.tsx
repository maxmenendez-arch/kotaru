import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { INICIO, guion, pantallas, salidas } from './guion';
import { VistaPantalla } from './Prototipo';

const html = (id: string) =>
  renderToStaticMarkup(<VistaPantalla p={pantallas[id]!} ir={() => undefined} volver={() => undefined} />);

function alcanzables(desde: string) {
  const vistos = new Set([desde]);
  const cola = [desde];
  while (cola.length)
    for (const s of salidas(pantallas[cola.shift()!]!)) {
      if (vistos.has(s)) continue;
      vistos.add(s);
      cola.push(s);
    }
  return vistos;
}

function camino(desde: string, hasta: string): string[] | null {
  const previo = new Map<string, string | null>([[desde, null]]);
  const cola = [desde];
  while (cola.length) {
    const id = cola.shift()!;
    if (id === hasta) break;
    for (const s of salidas(pantallas[id]!)) {
      if (previo.has(s)) continue;
      previo.set(s, id);
      cola.push(s);
    }
  }
  if (!previo.has(hasta)) return null;
  const r: string[] = [];
  for (let x: string | null = hasta; x; x = previo.get(x)!) r.unshift(x);
  return r;
}

describe('prototipo navegable', () => {
  it('cada salida lleva a una pantalla que existe y los ids no se repiten', () => {
    expect(new Set(guion.map((p) => p.id)).size).toBe(guion.length);
    for (const p of guion) for (const s of salidas(p)) expect(pantallas[s], `${p.id} → ${s}`).toBeDefined();
  });

  it('desde el inicio se llega a todas las pantallas y cada una tiene salida', () => {
    expect([...alcanzables(INICIO)].sort()).toEqual(guion.map((p) => p.id).sort());
    for (const p of guion) expect(salidas(p).length, p.id).toBeGreaterThan(0);
  });

  it('el cliente recorre los 5 pasos en orden hasta el seguimiento', () => {
    const c = camino(INICIO, 'seguimiento')!;
    expect(c).not.toBeNull();
    const pasos = c.map((id) => pantallas[id]!.paso).filter((x) => x !== undefined);
    expect(pasos).toEqual([0, 1, 2, 3, 4]);
    expect(c).toEqual(expect.arrayContaining(['buscando', 'asignada']));
  });

  it('el prestador recorre oferta, llegada con código, bitácora y salida', () => {
    const c = camino(INICIO, 'fin-turno')!;
    expect(c).toEqual(['inicio', 'oferta', 'aceptado', 'llegada', 'bitacora', 'salida', 'fin-turno']);
    expect(camino('bitacora', 'signos')).not.toBeNull();
  });

  it.each(guion.map((p) => [p.id]))('«%s»: una sola decisión por pantalla', (id) => {
    const h = html(id);
    expect(h.match(/<h1/g), 'un solo título').toHaveLength(1);
    expect((h.match(/e24-boton--primario/g) ?? []).length, 'como mucho una acción principal').toBeLessThanOrEqual(1);
    const ids = [...h.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
