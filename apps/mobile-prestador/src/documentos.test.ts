import { instanteHabana } from '@e24/config';
import { catalogos, t } from '@e24/textos';
import { describe, expect, it } from 'vitest';
import {
  avisosDocumentos,
  diasEntre,
  documentosEnPantalla,
  hoyHabana,
  problemaSubida,
  requisitosPendientes,
  rutaSubida,
  situacionDocumento,
  TAMANO_MAXIMO,
  textoTamano,
  TIPOS_DOCUMENTO,
  type DocumentoPropio,
  type PerfilPropio,
} from './documentos';

const doc = (parcial: Partial<DocumentoPropio>): DocumentoPropio => ({
  id: parcial.id ?? 'd',
  tipo: 'carne_identidad',
  estado: 'aprobado',
  tipoMime: 'image/jpeg',
  tamano: 120_000,
  vencimiento: null,
  borrado: false,
  nota: null,
  ...parcial,
});

const perfil = (parcial: Partial<PerfilPropio>): PerfilPropio => ({
  nombre: 'Prestadora Sintética',
  tipo: 'enfermeria',
  estado: 'aprobado',
  certificaciones: ['titulo_enfermeria'],
  antecedentesVerificados: true,
  codigoConductaAceptado: true,
  reverificarAntes: null,
  documentos: [],
  ...parcial,
});

const HOY = '2026-12-12';

describe('fechas', () => {
  it('hoy en La Habana no depende del huso del teléfono', () => {
    // 23:30 del 11 en La Habana ya es día 12 en UTC: sigue siendo 11.
    expect(hoyHabana(instanteHabana('2026-12-11', 23, 30))).toBe('2026-12-11');
    expect(hoyHabana(instanteHabana('2026-12-12', 0, 5))).toBe('2026-12-12');
  });

  it('días entre fechas, negativos si ya pasó, también al cambiar de año', () => {
    expect(diasEntre(HOY, HOY)).toBe(0);
    expect(diasEntre(HOY, '2027-01-11')).toBe(30);
    expect(diasEntre(HOY, '2026-12-11')).toBe(-1);
    // Cambio de horario de marzo: el cálculo en UTC no pierde ni gana un día.
    expect(diasEntre('2027-03-13', '2027-03-15')).toBe(2);
  });
});

describe('situación de cada documento', () => {
  it('vence el día que dice (ese día aún vale) y avisa 30 días antes', () => {
    expect(situacionDocumento(doc({ vencimiento: '2026-12-11' }), HOY)).toBe('vencido');
    expect(situacionDocumento(doc({ vencimiento: HOY }), HOY)).toBe('vencePronto');
    expect(situacionDocumento(doc({ vencimiento: '2027-01-11' }), HOY)).toBe('vencePronto');
    expect(situacionDocumento(doc({ vencimiento: '2027-01-12' }), HOY)).toBe('aprobado');
    expect(situacionDocumento(doc({ vencimiento: null }), HOY)).toBe('aprobado');
    expect(situacionDocumento(doc({ estado: 'pendiente' }), HOY)).toBe('pendiente');
    // Rechazado manda aunque tenga fecha; un pendiente con fecha pasada ya está vencido.
    expect(situacionDocumento(doc({ estado: 'rechazado', vencimiento: '2026-01-01' }), HOY)).toBe('rechazado');
    expect(situacionDocumento(doc({ estado: 'pendiente', vencimiento: '2026-01-01' }), HOY)).toBe('vencido');
  });

  it('en pantalla: sin borrados, de lo más urgente a lo menos y, a igualdad, en el orden de subida', () => {
    const lista = documentosEnPantalla(
      [
        doc({ id: 'a1', tipo: 'selfie' }),
        doc({ id: 'p', tipo: 'otro', estado: 'pendiente' }),
        doc({ id: 'b', tipo: 'titulo_enfermeria', borrado: true, vencimiento: '2020-01-01' }),
        doc({ id: 'r', tipo: 'antecedentes_penales', estado: 'rechazado', nota: 'Ilegible' }),
        doc({ id: 'v', vencimiento: '2026-12-01' }),
        doc({ id: 'a2', tipo: 'titulo_enfermeria' }),
        doc({ id: 'pr', tipo: 'carne_identidad', vencimiento: '2026-12-20' }),
      ],
      HOY,
    );
    expect(lista.map((d) => d.id)).toEqual(['v', 'r', 'pr', 'p', 'a1', 'a2']);
    expect(lista.map((d) => d.dias)).toEqual([-11, null, 8, null, null, null]);
    expect(documentosEnPantalla(undefined, HOY)).toEqual([]);
  });
});

describe('requisitos y avisos', () => {
  it('requisitos con las mismas reglas que la API al aprobar', () => {
    const candidata = perfil({
      estado: 'solicitud',
      certificaciones: [],
      antecedentesVerificados: null,
      codigoConductaAceptado: false,
      documentos: [
        doc({ tipo: 'carne_identidad', estado: 'aprobado' }),
        doc({ tipo: 'selfie', estado: 'pendiente' }),
        doc({ tipo: 'selfie', estado: 'aprobado', borrado: true }),
      ],
    });
    expect(requisitosPendientes(candidata)).toEqual([
      'selfie',
      'antecedentes_penales',
      'titulo_enfermeria',
      'codigo_conducta',
    ]);
    // Cuidado: vale el certificado de la escuela o el título de enfermería.
    const base = { documentos: [doc({ tipo: 'carne_identidad' }), doc({ tipo: 'selfie' })] };
    expect(requisitosPendientes(perfil({ ...base, tipo: 'cuidado', certificaciones: [] }))).toEqual([
      'certificado_cuidadores',
    ]);
    expect(requisitosPendientes(perfil({ ...base, tipo: 'cuidado', certificaciones: ['titulo_enfermeria'] }))).toEqual(
      [],
    );
    expect(requisitosPendientes(perfil({ ...base, tipo: 'cuidado', certificaciones: ['escuela_cuidadores'] }))).toEqual(
      [],
    );
  });

  it('avisos: vencidos, por vencer, reverificación y, solo antes de la aprobación, lo que falta', () => {
    const p = perfil({
      reverificarAntes: '2027-01-05',
      documentos: [
        doc({ id: '1', vencimiento: '2026-12-10' }),
        doc({ id: '2', tipo: 'selfie', vencimiento: '2026-12-31' }),
        doc({ id: '3', tipo: 'titulo_enfermeria', vencimiento: '2027-01-01' }),
      ],
    });
    expect(avisosDocumentos(p, HOY)).toEqual([
      { clave: 'vencidos', n: 1 },
      { clave: 'porVencer', n: 2 },
      { clave: 'reverificarPronto', fecha: '2027-01-05' },
    ]);
    expect(avisosDocumentos(perfil({ reverificarAntes: '2026-12-01' }), HOY)).toEqual([
      { clave: 'reverificarVencida', fecha: '2026-12-01' },
    ]);
    expect(avisosDocumentos(perfil({ reverificarAntes: '2027-06-01' }), HOY)).toEqual([]);
    // Aprobada con certificación: no se le piden requisitos aunque no tenga documentos en la lista.
    expect(avisosDocumentos(perfil({}), HOY)).toEqual([]);
    expect(avisosDocumentos(perfil({ estado: 'entrevista', codigoConductaAceptado: false }), HOY)).toEqual([
      { clave: 'requisitos', faltan: ['carne_identidad', 'selfie', 'codigo_conducta'] },
    ]);
  });
});

describe('textos', () => {
  it('tamaño legible con coma decimal en español', () => {
    expect(textoTamano(120_000, 'es-CU')).toBe('120 KB');
    expect(textoTamano(300, 'es-CU')).toBe('1 KB');
    expect(textoTamano(2_450_000, 'es-CU')).toBe('2,5 MB');
    expect(textoTamano(2_450_000, 'en')).toBe('2.5 MB');
    expect(textoTamano(null, 'en')).toBe('');
    expect(textoTamano(-1, 'en')).toBe('');
  });

  it('cada tipo, situación y aviso tiene texto en los dos idiomas, con sus variables', () => {
    for (const idioma of ['es-CU', 'en'] as const) {
      for (const tipo of [...TIPOS_DOCUMENTO, 'codigo_conducta'] as const) {
        expect(t(idioma, `prestador.docs.tipos.${tipo}`)).not.toContain('prestador.');
      }
      for (const s of ['vencido', 'rechazado', 'vencePronto', 'pendiente', 'aprobado'] as const) {
        expect(t(idioma, `prestador.docs.situacion.${s}`)).not.toContain('prestador.');
      }
      expect(t(idioma, 'prestador.docs.avisos.vencidos', { n: 2 })).toContain('2');
      expect(t(idioma, 'prestador.docs.avisos.reverificarPronto', { fecha: '2027-01-05' })).toContain('2027-01-05');
      expect(t(idioma, 'prestador.docs.avisos.requisitos', { lista: 'X, Y' })).toContain('X, Y');
      expect(t(idioma, 'prestador.docs.venceEnDias', { n: 8 })).toContain('8');
      expect(t(idioma, 'prestador.docs.venceManana')).not.toContain('prestador.');
      expect(t(idioma, 'prestador.documentos')).not.toContain('prestador.');
    }
    expect(Object.keys(catalogos['es-CU'].prestador.docs).sort()).toEqual(
      Object.keys(catalogos.en.prestador.docs).sort(),
    );
  });
});

describe('subida', () => {
  const foto = { tamano: 800_000, mime: 'image/jpeg' };
  it('comprueba tipo, archivo, formato, tamaño y fecha antes de enviar', () => {
    expect(problemaSubida(null, '', foto, HOY)).toBe('tipo');
    expect(problemaSubida('selfie', '', null, HOY)).toBe('archivo');
    expect(problemaSubida('selfie', '', { tamano: 10, mime: 'image/gif' }, HOY)).toBe('formato');
    expect(problemaSubida('selfie', '', { tamano: 10, mime: null }, HOY)).toBe('formato');
    expect(problemaSubida('selfie', '', { tamano: TAMANO_MAXIMO + 1, mime: 'application/pdf' }, HOY)).toBe('tamano');
    expect(problemaSubida('selfie', '', { tamano: 0, mime: 'application/pdf' }, HOY)).toBe('tamano');
    expect(problemaSubida('selfie', '', { tamano: TAMANO_MAXIMO, mime: 'application/pdf' }, HOY)).toBeNull();
    // Sin tamaño conocido (algunos teléfonos no lo dan): lo decide la API.
    expect(problemaSubida('selfie', '', { tamano: null, mime: 'image/png' }, HOY)).toBeNull();
    expect(problemaSubida('carne_identidad', '31/12/2030', foto, HOY)).toBe('fecha');
    expect(problemaSubida('carne_identidad', '2027-02-30', foto, HOY)).toBe('fecha');
    expect(problemaSubida('carne_identidad', '2026-12-11', foto, HOY)).toBe('pasado');
    expect(problemaSubida('carne_identidad', ` ${HOY} `, foto, HOY)).toBeNull();
    expect(problemaSubida('carne_identidad', '2030-12-31', foto, HOY)).toBeNull();
  });

  it('ruta con el tipo y, si hay, el vencimiento', () => {
    expect(rutaSubida('selfie', '')).toBe('/prestadores/yo/documentos?tipo=selfie');
    expect(rutaSubida('carne_identidad', ' 2030-12-31 ')).toBe(
      '/prestadores/yo/documentos?tipo=carne_identidad&vencimiento=2030-12-31',
    );
  });

  it('textos de la subida en los dos idiomas', () => {
    for (const idioma of ['es-CU', 'en'] as const) {
      for (const p of ['tipo', 'archivo', 'formato', 'tamano', 'fecha', 'pasado'] as const) {
        expect(t(idioma, `prestador.docs.subir.problemas.${p}`)).not.toContain('prestador.');
      }
      expect(t(idioma, 'prestador.docs.subir.elegido', { nombre: 'carne.jpg', tamano: '2 MB' })).toBe(
        'carne.jpg · 2 MB',
      );
    }
    expect(Object.keys(catalogos['es-CU'].prestador.docs.subir).sort()).toEqual(
      Object.keys(catalogos.en.prestador.docs.subir).sort(),
    );
  });
});
