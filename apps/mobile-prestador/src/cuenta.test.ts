import { t } from '@e24/textos';
import { describe, expect, it } from 'vitest';
import { Api, ErrorApi } from './api';
import { ARCHIVO_DATOS, cuerpoBaja, MOTIVOS_BAJA, motivosBaja, RUTA_BAJA, RUTA_DATOS } from './cuenta';
import { almacenEnMemoria } from './sesion';

describe('mi cuenta (A-11, D-80)', () => {
  it('rutas y archivo de la API', () => {
    expect(RUTA_DATOS).toBe('/yo/datos');
    expect(RUTA_BAJA).toBe('/yo/baja');
    expect(ARCHIVO_DATOS).toBe('enfermera24-mis-datos.json');
  });

  it('el 409 de la baja llega con sus motivos (solo los conocidos); otros errores no tienen', async () => {
    const f = (async () =>
      new Response(JSON.stringify({ error: 'baja_no_permitida', motivos: ['efectivo_pendiente', 'raro'] }), {
        status: 409,
      })) as unknown as typeof fetch;
    const api = new Api(almacenEnMemoria(), 'https://x/api/v1', f);
    await api.abrir({ acceso: 'a', renovacion: 'r' });
    const e = await api.pedir('POST', RUTA_BAJA, { contrasena: 'x' }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErrorApi);
    expect(motivosBaja(e)).toEqual(['efectivo_pendiente']);
    expect(motivosBaja(new ErrorApi(403, 'confirmacion_invalida'))).toEqual([]);
    expect(motivosBaja(new ErrorApi(409, 'baja_no_permitida', { motivos: 'turnos_pendientes' }))).toEqual([]);
  });

  it('el cuerpo de la baja lleva un solo modo y solo si está completo', () => {
    const vacio = { contrasena: '', destino: '', codigo: '' };
    expect(cuerpoBaja('contrasena', vacio)).toBeNull();
    expect(cuerpoBaja('contrasena', { ...vacio, contrasena: 'frase', codigo: '123456' })).toEqual({
      contrasena: 'frase',
    });
    expect(cuerpoBaja('codigo', { ...vacio, destino: ' +5355555555 ', codigo: ' 123456 ' })).toEqual({
      destino: '+5355555555',
      codigo: '123456',
    });
    expect(cuerpoBaja('codigo', { ...vacio, destino: '+5355555555', codigo: '12a456' })).toBeNull();
  });

  it('textos en los dos idiomas: pestaña, motivos y nota legal del prestador', () => {
    expect(t('es-CU', 'prestador.cuenta')).toBe('Mi cuenta');
    expect(t('en', 'prestador.cuenta')).toBe('My account');
    expect(t('es-CU', 'cuenta.bajaPrestador')).toContain('pendiente de validación legal');
    expect(t('en', 'cuenta.bajaPrestador')).toContain('pending legal validation');
    for (const m of MOTIVOS_BAJA) {
      expect(t('es-CU', `cuenta.motivos.${m}`)).not.toContain('cuenta.');
      expect(t('en', `cuenta.motivos.${m}`)).not.toContain('cuenta.');
    }
  });
});
