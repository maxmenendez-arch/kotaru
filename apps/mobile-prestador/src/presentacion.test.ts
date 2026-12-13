import { t as traducir } from '@e24/textos';
import { describe, expect, it } from 'vitest';
import {
  claveSexo,
  conMayuscula,
  ESTADOS_TURNO,
  fechaEnPalabras,
  grupoDocumento,
  grupoEstadoTurno,
  grupoExcepcion,
} from './presentacion';
import { tema } from './tema';

/** Contraste WCAG 2.x entre dos colores #RRGGBB (la misma fórmula que @e24/ui). */
function contraste(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x! + 0.05) / (y! + 0.05);
}

describe('fecha en palabras', () => {
  it('dice el día de la semana, el día y el mes', () => {
    expect(fechaEnPalabras('2026-12-22', 'es-CU')).toBe('martes 22 de diciembre');
    expect(fechaEnPalabras('2026-12-22', 'en')).toBe('Tuesday, December 22');
    expect(fechaEnPalabras('2027-01-01', 'es-CU')).toBe('viernes 1 de enero');
  });
  it('no cambia de día por la zona horaria y deja tal cual lo que no es una fecha', () => {
    expect(fechaEnPalabras('2026-12-13', 'es-CU')).toBe('domingo 13 de diciembre');
    expect(fechaEnPalabras('mañana', 'es-CU')).toBe('mañana');
  });
  it('sirve de título con la primera letra en mayúscula', () => {
    expect(conMayuscula(fechaEnPalabras('2026-12-22', 'es-CU'))).toBe('Martes 22 de diciembre');
    expect(conMayuscula('')).toBe('');
  });
});

describe('etiqueta del estado del turno', () => {
  it('por confirmar en ámbar, confirmado en verde, en curso en petróleo y el resto en gris', () => {
    expect(grupoEstadoTurno('asignado')).toBe('atencion');
    expect(grupoEstadoTurno('confirmado')).toBe('exito');
    expect(grupoEstadoTurno('en_curso')).toBe('activo');
    expect(grupoEstadoTurno('pendiente')).toBe('neutro');
    expect(grupoEstadoTurno('otro')).toBe('neutro');
  });
  it('cada estado tiene su texto en los dos idiomas', () => {
    for (const idioma of ['es-CU', 'en'] as const)
      for (const estado of ESTADOS_TURNO) {
        const texto = traducir(idioma, `prestador.estadoTurno.${estado}`);
        expect(texto).not.toContain('prestador.');
        expect(texto.length).toBeGreaterThan(2);
      }
    expect(traducir('es-CU', 'prestador.estadoTurno.asignado')).toBe('Por confirmar');
  });
});

describe('contraste de las etiquetas y la tarjeta de oferta (AA)', () => {
  const c = tema.color;
  it.each([
    ['etiqueta de éxito', c.exitoTexto, c.exitoFondo],
    ['etiqueta de atención', c.atencionTexto, c.atencionFondo],
    ['etiqueta de peligro (urgente, apurada)', c.peligroTexto, c.peligroFondo],
    ['etiqueta en curso', c.primarioOscuro, c.infoFondo],
    ['etiqueta neutra', c.suave, c.fondoSuave],
    ['cuenta atrás normal', c.primarioOscuro, c.primarioSuave],
    ['datos de la oferta sobre fondo suave', c.texto, c.fondoSuave],
    ['nombre del dato sobre fondo suave', c.suave, c.fondoSuave],
  ])('%s llega a 4,5', (_uso, frente, fondo) => {
    expect(contraste(frente, fondo)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('documentos y paciente (D-108)', () => {
  it('da a cada situación de documento su color', () => {
    expect(grupoDocumento('aprobado')).toBe('exito');
    expect(grupoDocumento('pendiente')).toBe('activo');
    expect(grupoDocumento('vencePronto')).toBe('atencion');
    expect(grupoDocumento('vencido')).toBe('peligro');
    expect(grupoDocumento('rechazado')).toBe('peligro');
    expect(grupoDocumento('otra')).toBe('neutro');
  });
  it('traduce el sexo del paciente que manda la API en español', () => {
    expect(claveSexo('mujer')).toBe('mujer');
    expect(claveSexo('hombre')).toBe('hombre');
    expect(claveSexo('otro')).toBe('otro');
    expect(claveSexo('desconocido')).toBeNull();
    expect(claveSexo(null)).toBeNull();
    expect(traducir('en', `prestador.sexo.${claveSexo('mujer')!}`)).toBe('female');
    expect(traducir('es-CU', `prestador.sexo.${claveSexo('hombre')!}`)).toBe('hombre');
    expect(traducir('en', 'prestador.paciente', { sexo: traducir('en', 'prestador.sexo.otro'), edad: 80 })).toBe(
      'Patient: other, 80 years old',
    );
  });
  it('tiene en los dos idiomas las etiquetas de las cifras de ganancias', () => {
    const claves = [
      'porPagar',
      'retenido',
      'disponible',
      'deuda',
      'servicios',
      'propinas',
      'cancelaciones',
      'total',
    ] as const;
    for (const k of claves)
      for (const idioma of ['es-CU', 'en'] as const)
        expect(traducir(idioma, `prestador.gan.l.${k}`)).not.toContain('prestador.');
    expect(traducir('es-CU', 'prestador.gan.cifra')).toBe('Se te pagará en la próxima liquidación');
  });
  it('la cifra grande y las filas de ganancias tienen contraste AA', () => {
    expect(contraste(tema.color.primarioOscuro, tema.color.primarioSuave)).toBeGreaterThanOrEqual(4.5);
    expect(contraste(tema.color.suave, tema.color.tarjeta)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('disponibilidad y mi cuenta (D-109)', () => {
  it('da a cada día suelto su color: «No puedo» en ámbar y «Puedo además» en verde', () => {
    expect(grupoExcepcion('bloqueo')).toBe('atencion');
    expect(grupoExcepcion('extra')).toBe('exito');
    expect(grupoExcepcion('otro')).toBe('neutro');
  });
  it('dice las horas de una franja y el periodo de un día suelto en los dos idiomas', () => {
    expect(traducir('es-CU', 'prestador.disp.horas', { desde: '08:00', hasta: '14:00' })).toBe('de 08:00 a 14:00');
    expect(traducir('en', 'prestador.disp.horasNoche', { desde: '20:00', hasta: '08:00' })).toBe(
      'from 20:00 to 08:00 the next day',
    );
    const p = { fechaInicio: '2026-12-24', horaInicio: '08:00', fechaFin: '2026-12-25', horaFin: '20:00' };
    expect(traducir('es-CU', 'prestador.disp.periodo', p)).toBe('del 2026-12-24 a las 08:00 al 2026-12-25 a las 20:00');
    expect(traducir('en', 'prestador.disp.periodo', p)).not.toContain('prestador.');
  });
  it('el botón de darse de baja (rojo) y el bloque de aviso tienen contraste AA', () => {
    expect(contraste(tema.color.sobrePrimario, tema.color.peligro)).toBeGreaterThanOrEqual(4.5);
    expect(contraste(tema.color.texto, tema.color.tarjeta)).toBeGreaterThanOrEqual(4.5);
  });
});
