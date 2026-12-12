import { describe, expect, it } from 'vitest';
import { BASES_COMUNES, esContrasenaComun } from '../src/identidad/contrasenas-comunes';
import { contrasena } from '../src/identidad/contrasena.servicio';

describe('contraseñas comunes (F1-39, A-03)', () => {
  it('rechaza las formas comunes de 12 o más caracteres', () => {
    for (const c of [
      'Password1234',
      'password1234!',
      'P4ssw0rd2026',
      'p@ssw0rd2026',
      '@dmin2026!!!',
      'Contraseña2026',
      'contrasena123',
      'Enfermera2026!',
      'enfermera24 24',
      'Habana12345678',
      'LaHabana2026',
      'Cuba12345678',
      '2026Cuba2026',
      'teamoteamo12',
      'TeQuiero2026!',
      'HolaCuba2026',
      'Iloveyou2026',
      'iloveyou1234',
      'qwerty123456',
      'qwertyuiopas',
      'asdfghjklñ12',
      '1q2w3e4r5t6y',
      'abcdefghijkl',
      'zyxwvutsrqpo',
      '123456789012',
      '098765432109',
      '111111111111',
      '121212121212',
      'abcabcabcabc',
      'Dios Te Bendiga 1',
      'Diostebendiga1',
      'Princesa2026!',
      'Industriales1',
    ])
      expect(esContrasenaComun(c), c).toBe(true);
  });

  it('deja pasar frases y contraseñas al azar', () => {
    for (const c of [
      'mi perro come mangos',
      'Ana2026Mango!',
      'tz8#Kq2!vLp9',
      '839201746512',
      'Cuba2026Libre de verdad',
      'el malecón a las seis',
      'correcto caballo batería grapa',
      'Yuniel y el dominó del barrio',
    ])
      expect(esContrasenaComun(c), c).toBe(false);
  });

  it('la lista local está en minúsculas, sin tildes ni repetidas', () => {
    expect(BASES_COMUNES.length).toBeGreaterThan(100);
    for (const b of BASES_COMUNES) expect(b, b).toBe(b.toLowerCase().normalize('NFD').replace(/\p{M}/gu, ''));
    expect(new Set(BASES_COMUNES).size).toBe(BASES_COMUNES.length);
  });

  it('el esquema de contraseña usa la lista y sigue pidiendo 12 caracteres', () => {
    expect(contrasena.safeParse('Habana12345678').success).toBe(false);
    expect(contrasena.safeParse('tz8#Kq2!vLp9').success).toBe(true);
    expect(contrasena.safeParse('tz8#Kq2!vLp').success).toBe(false);
  });
});
