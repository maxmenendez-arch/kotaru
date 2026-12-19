import { describe, expect, it } from 'vitest';
import {
  alternar,
  cuerpoAlta,
  faltaEnAlta,
  faseDe,
  formularioAltaVacio,
  serviciosPorTipo,
  type FormularioAlta,
} from './alta';

const catalogo = [
  { codigo: 'acompanamiento_cuidado', categoria: 'acompanamiento_cuidado' },
  { codigo: 'cuidados_basicos_enfermeria', categoria: 'enfermeria_basica' },
];

const completo = (): FormularioAlta => ({
  ...formularioAltaVacio(),
  nombre: ' Yanet Rodríguez ',
  sexo: 'mujer',
  tipo: 'cuidado',
  municipios: ['Cerro', 'Playa'],
  servicios: ['acompanamiento_cuidado'],
  capacidades: ['encamados', 'demencia'],
  referencias: [
    { nombre: 'Dra. Pérez', telefono: '+53 5 123 4567', relacion: 'Jefa en el policlínico' },
    { nombre: 'Lázaro Gómez', telefono: '7 832 1234', relacion: 'Familia que cuidé' },
  ],
});

describe('quiero trabajar con enfermera24 (D-119)', () => {
  it('dice qué falta, en el orden del formulario', () => {
    expect(faltaEnAlta(formularioAltaVacio())).toEqual([
      'nombre',
      'sexo',
      'tipo',
      'municipios',
      'servicios',
      'referencias',
    ]);
    const f = completo();
    expect(faltaEnAlta(f)).toEqual([]);
    f.referencias[1] = { nombre: 'Lázaro', telefono: 'no sé', relacion: 'vecino' };
    expect(faltaEnAlta(f)).toEqual(['referencias']);
    expect(cuerpoAlta(f)).toBeNull();
  });

  it('arma la solicitud con municipios y capacidades en orden y sin espacios', () => {
    expect(cuerpoAlta(completo())).toEqual({
      nombre: 'Yanet Rodríguez',
      sexo: 'mujer',
      tipo: 'cuidado',
      municipios: ['Playa', 'Cerro'],
      servicios: ['acompanamiento_cuidado'],
      capacidades: ['demencia', 'encamados'],
      referencias: [
        { nombre: 'Dra. Pérez', telefono: '+53 5 123 4567', relacion: 'Jefa en el policlínico' },
        { nombre: 'Lázaro Gómez', telefono: '7 832 1234', relacion: 'Familia que cuidé' },
      ],
    });
    expect(cuerpoAlta({ ...completo(), figuraLegal: ' Trabajadora por cuenta propia ' })).toMatchObject({
      figuraLegal: 'Trabajadora por cuenta propia',
    });
  });

  it('el cuidado no marca de entrada los cuidados de enfermería', () => {
    expect(serviciosPorTipo('cuidado', catalogo)).toEqual(['acompanamiento_cuidado']);
    expect(serviciosPorTipo('enfermeria', catalogo)).toEqual(['acompanamiento_cuidado', 'cuidados_basicos_enfermeria']);
    expect(alternar(['a'], 'b')).toEqual(['a', 'b']);
    expect(alternar(['a', 'b'], 'a')).toEqual(['b']);
  });

  it('la fase según el estado del perfil', () => {
    expect(faseDe(null)).toBe('sin_solicitud');
    expect(faseDe({ estado: 'solicitud' })).toBe('candidata');
    expect(faseDe({ estado: 'entrevista' })).toBe('candidata');
    expect(faseDe({ estado: 'aprobado' })).toBe('aprobada');
    expect(faseDe({ estado: 'rechazado' })).toBe('cerrada');
    expect(faseDe({ estado: 'suspendido' })).toBe('cerrada');
  });
});
