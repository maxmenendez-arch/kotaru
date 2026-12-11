import { describe, expect, it } from 'vitest';
import { en, es, idiomaPreferido, t, textoError } from './index';

type Arbol = { [clave: string]: string | Arbol };
const valor = (arbol: Arbol, clave: string) =>
  clave.split('.').reduce<string | Arbol>((n, p) => (n as Arbol)[p]!, arbol) as string;

function claves(obj: object, prefijo = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === 'string' ? [`${prefijo}${k}`] : claves(v, `${prefijo}${k}.`),
  );
}

describe('textos', () => {
  it('el inglés tiene exactamente las mismas claves que el español', () => {
    expect(claves(en).sort()).toEqual(claves(es).sort());
  });

  it('ningún texto está vacío y las variables coinciden entre idiomas', () => {
    const variables = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const clave of claves(es)) {
      const valorEs = valor(es, clave);
      const valorEn = valor(en, clave);
      expect(valorEs.trim(), clave).not.toBe('');
      expect(variables(valorEn), clave).toEqual(variables(valorEs));
    }
  });

  it('interpola la marca desde la configuración y variables propias', () => {
    expect(t('es-CU', 'panel.titulo')).toBe('Panel de operaciones · enfermera24');
    expect(t('en', 'sitio.pie')).toContain('enfermera24 is a platform by LEHA, S.U.R.L.');
  });

  it('traduce los códigos de error de la API, con uno genérico para los desconocidos', () => {
    expect(textoError('es-CU', 'codigo_invalido')).toBe('El código no es correcto o ya venció.');
    expect(textoError('en', 'raro')).toBe('Something went wrong. Please try again.');
  });

  it('elige el idioma: español de Cuba salvo que pidan inglés', () => {
    expect(idiomaPreferido(['en-US', 'es'])).toBe('en');
    expect(idiomaPreferido('es-ES,es;q=0.9,en;q=0.8')).toBe('es-CU');
    expect(idiomaPreferido(['fr-FR'])).toBe('es-CU');
    expect(idiomaPreferido(undefined)).toBe('es-CU');
  });
});
