import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Cifrador, ErrorCifrado, contextoCampo } from '../src/cripto/cifrado';

const clave = () => randomBytes(32).toString('hex');

describe('cifrado por campo', () => {
  const cifrador = new Cifrador(clave());
  const ctx = contextoCampo('paciente', '0f1e', 'alergias');

  it('ida y vuelta, también con tildes, emojis y vacío', () => {
    for (const texto of ['Alergia a la penicilina', 'Diabetes tipo 2 · insulina 10 UI', '💊', '']) {
      const c = cifrador.cifrar(texto, ctx);
      expect(c.startsWith('e24c1.')).toBe(true);
      expect(c).not.toContain(Buffer.from(texto).toString('base64url') || '¬');
      expect(cifrador.descifrar(c, ctx)).toBe(texto);
    }
  });

  it('cada cifrado es distinto aunque el texto sea igual', () => {
    expect(cifrador.cifrar('igual', ctx)).not.toBe(cifrador.cifrar('igual', ctx));
  });

  it('JSON', () => {
    const datos = { tension: '120/80', pulso: 72, medicacion: ['enalapril 10 mg'] };
    expect(cifrador.descifrarJson(cifrador.cifrarJson(datos, ctx), ctx)).toEqual(datos);
  });

  it('detecta un dato alterado', () => {
    const c = cifrador.cifrar('Alergia a la penicilina', ctx);
    const partes = c.split('.');
    const datos = Buffer.from(partes[3]!, 'base64url');
    datos[datos.length - 1]! ^= 1;
    partes[3] = datos.toString('base64url');
    expect(() => cifrador.descifrar(partes.join('.'), ctx)).toThrow(ErrorCifrado);
  });

  it('no deja mover un valor a otra fila o campo (contexto distinto)', () => {
    const c = cifrador.cifrar('secreto', ctx);
    expect(() => cifrador.descifrar(c, contextoCampo('paciente', 'otro', 'alergias'))).toThrow(ErrorCifrado);
    expect(() => cifrador.descifrar(c, contextoCampo('paciente', '0f1e', 'notas'))).toThrow(ErrorCifrado);
  });

  it('falla con otra clave maestra', () => {
    const c = cifrador.cifrar('secreto', ctx);
    expect(() => new Cifrador(clave()).descifrar(c, ctx)).toThrow(/Falta la clave maestra/);
  });

  it('rota la clave maestra reenvolviendo, sin descifrar los datos', () => {
    const vieja = clave();
    const nueva = clave();
    const antes = new Cifrador(vieja).cifrar('Hipertensión', ctx);
    const rotando = new Cifrador(nueva, [vieja]);
    expect(rotando.descifrar(antes, ctx)).toBe('Hipertensión');
    expect(rotando.necesitaReenvolver(antes)).toBe(true);
    const despues = rotando.reenvolver(antes, ctx);
    expect(despues.split('.')[3]).toBe(antes.split('.')[3]); // el dato cifrado no cambia
    expect(new Cifrador(nueva).descifrar(despues, ctx)).toBe('Hipertensión'); // ya no hace falta la vieja
    expect(rotando.reenvolver(despues, ctx)).toBe(despues);
  });

  it('rechaza claves maestras mal formadas y valores ajenos', () => {
    expect(() => new Cifrador('corta')).toThrow(ErrorCifrado);
    expect(() => cifrador.descifrar('texto en claro', ctx)).toThrow(/No es un valor cifrado/);
  });
});
