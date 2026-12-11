import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AA_TEXTO, colores, contraste, cssDeTokens, medidas, paresDeContraste } from './tokens';

describe('contraste WCAG AA', () => {
  it('la fórmula coincide con valores de referencia', () => {
    expect(contraste('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contraste('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
    expect(contraste('#777777', '#FFFFFF')).toBeCloseTo(4.48, 2);
  });

  it.each(paresDeContraste.map((p) => [p.uso, p] as const))('%s cumple su mínimo', (_uso, p) => {
    expect(contraste(colores[p.frente], colores[p.fondo])).toBeGreaterThanOrEqual(p.minimo);
  });

  it('todo texto de la hoja de estilos está cubierto por un par comprobado', () => {
    const css = readFileSync(join(__dirname, 'componentes.css'), 'utf8');
    // Cada regla con `color:` y `background:` debe usar una pareja de la lista.
    const reglas = css.split('}').map((r) => r.replace(/\/\*[\s\S]*?\*\//g, ''));
    const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
    const nombre = Object.fromEntries(Object.keys(colores).map((k) => [`--e24-${kebab(k)}`, k]));
    const comprobados = new Set(paresDeContraste.map((p) => `${p.frente}/${p.fondo}`));
    for (const r of reglas) {
      const frente = /(?:^|[;{\s])color:\s*var\((--e24-[\w-]+)\)/.exec(r)?.[1];
      const fondo = /background:\s*var\((--e24-[\w-]+)\)/.exec(r)?.[1];
      if (frente && fondo) expect(comprobados, r.trim()).toContain(`${nombre[frente]}/${nombre[fondo]}`);
    }
  });

  it('las alertas de error no dependen solo del color', () => {
    expect(contraste(colores.peligro, colores.fondo)).toBeGreaterThanOrEqual(AA_TEXTO);
  });
});

describe('tokens', () => {
  it('genera una variable CSS por token y respeta la letra grande y los objetivos de 48 px', () => {
    const css = cssDeTokens();
    expect(css).toContain('--e24-primario: #0B6E6E;');
    expect(css).toContain('--e24-objetivo-tactil: 48px;');
    expect(parseInt(medidas.letraBase, 10)).toBeGreaterThanOrEqual(18);
    expect(parseInt(medidas.objetivoTactil, 10)).toBeGreaterThanOrEqual(48);
  });

  it('la hoja solo usa variables que existen', () => {
    const css = readFileSync(join(__dirname, 'componentes.css'), 'utf8');
    const definidas = new Set([...cssDeTokens().matchAll(/(--e24-[\w-]+):/g)].map((m) => m[1]));
    for (const m of css.matchAll(/var\((--e24-[\w-]+)\)/g)) expect(definidas, m[1]).toContain(m[1]);
  });
});
