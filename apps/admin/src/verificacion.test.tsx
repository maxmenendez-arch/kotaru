import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Api } from './api';
import { FichaServicio } from './Catalogo';
import {
  type Expediente,
  type ServicioCatalogo,
  cuerpoCambioEstado,
  cuerpoServicio,
  motivoNoActivable,
  puedeEditarCatalogo,
  puedeVerCatalogo,
  cuerpoRevision,
  estadosPermitidos,
  grupoVerificacion,
  motivoEstadoValido,
  puedeRevisarDocumentos,
  puedeVerVerificacion,
  situacionAntecedentesPanel,
  valorEnPalabras,
} from './logica';
import { vistasPara } from './Panel';
import { FormularioEstado, VistaExpediente } from './Verificacion';

const expediente = (extra: Partial<Expediente> = {}): Expediente => ({
  id: '00000000-0000-4000-8000-0000000000aa',
  nombre: 'Ana Prueba',
  tipo: 'enfermeria',
  estado: 'solicitud',
  motivoEstado: null,
  municipios: ['plaza'],
  servicios: ['curas_simples'],
  certificaciones: [],
  antecedentesVerificados: null,
  codigoConductaAceptado: true,
  entrevistaOk: null,
  pruebaOk: null,
  documentos: [
    {
      id: 'd1',
      tipo: 'carne_identidad',
      estado: 'pendiente',
      tipoMime: 'image/jpeg',
      tamano: 1000,
      vencimiento: null,
      borrado: false,
      nota: null,
    },
  ],
  ...extra,
});

describe('verificación de prestadores en el panel (F1-33)', () => {
  it('la pestaña la ven verificación y coordinación; solo quien verifica revisa documentos', () => {
    expect(puedeVerVerificacion(['verificador'])).toBe(true);
    expect(puedeVerVerificacion(['coordinador'])).toBe(true);
    expect(puedeVerVerificacion(['soporte'])).toBe(false);
    expect(puedeVerVerificacion(['finanzas'])).toBe(false);
    expect(puedeRevisarDocumentos(['verificador'])).toBe(true);
    expect(puedeRevisarDocumentos(['coordinador'])).toBe(false);
    expect(vistasPara(['verificador'])).toContain('verificacion');
    expect(vistasPara(['soporte'])).not.toContain('verificacion');
  });

  it('estados permitidos como en la API: verificación decide entrevista y aprobación; coordinación además suspende y da de baja', () => {
    expect(estadosPermitidos(['verificador'])).toEqual(['entrevista', 'aprobado', 'rechazado']);
    expect(estadosPermitidos(['coordinador'])).toEqual(['entrevista', 'aprobado', 'rechazado', 'suspendido', 'baja']);
    expect(estadosPermitidos(['soporte'])).toEqual([]);
  });

  it('el cambio de estado sin motivo no se envía', () => {
    expect(motivoEstadoValido('  ')).toBe(false);
    expect(motivoEstadoValido('ok')).toBe(false);
    expect(motivoEstadoValido('Entrevista hecha')).toBe(true);
    expect(cuerpoCambioEstado('', '')).toEqual({ faltan: ['faltaEstado', 'faltaMotivoEstado'] });
    expect(cuerpoCambioEstado('aprobado', ' x ')).toEqual({ faltan: ['faltaMotivoEstado'] });
    expect(cuerpoCambioEstado('entrevista', '  Citada el lunes  ', { entrevistaOk: false, pruebaOk: true })).toEqual({
      cuerpo: { estado: 'entrevista', motivo: 'Citada el lunes', pruebaOk: true },
    });
  });

  it('la revisión de un documento valida la fecha de vencimiento si se escribe', () => {
    expect(cuerpoRevision('aprobado', '', '')).toEqual({ decision: 'aprobado' });
    expect(cuerpoRevision('rechazado', ' borroso ', '')).toEqual({ decision: 'rechazado', nota: 'borroso' });
    expect(cuerpoRevision('aprobado', '', '2030-01-31')).toEqual({ decision: 'aprobado', vencimiento: '2030-01-31' });
    expect(cuerpoRevision('aprobado', '', '31/01/2030')).toBeUndefined();
  });

  it('el expediente muestra documentos y, a quien verifica, los botones de revisión y el cambio de estado', () => {
    const api = new Api('/api/v1', async () => new Response('{}'));
    const html = renderToStaticMarkup(
      <VistaExpediente
        api={api}
        idioma="es-CU"
        expediente={expediente()}
        roles={['verificador']}
        alCambiar={() => {}}
      />,
    );
    expect(html).toContain('Expediente de Ana Prueba');
    expect(html).toContain('Carné de identidad');
    expect(html).not.toContain('carne_identidad');
    expect(html).toContain('Ver documento');
    expect(html).toContain('Aprobar');
    expect(html).toContain('Motivo (obligatorio)');
    const coord = renderToStaticMarkup(
      <VistaExpediente api={api} idioma="en" expediente={expediente()} roles={['coordinador']} alCambiar={() => {}} />,
    );
    expect(coord).toContain('File of Ana Prueba');
    expect(coord).not.toContain('Approve</button>');
    expect(coord).toContain('suspended');
  });

  it('antecedentes penales (D-121): no frenan la aprobación; el expediente dice el plazo o que venció', () => {
    const base = { estado: 'aprobado', antecedentesVerificados: null, limite: null, enRevision: false };
    const hoy = '2027-01-10';
    expect(situacionAntecedentesPanel({ ...base, antecedentesVerificados: true }, hoy)).toBe('verificados');
    expect(situacionAntecedentesPanel({ ...base, limite: '2027-01-09', enRevision: true }, hoy)).toBe(
      'antecedentesEnRevision',
    );
    expect(situacionAntecedentesPanel({ ...base, limite: hoy }, hoy)).toBe('antecedentesPlazo');
    expect(situacionAntecedentesPanel({ ...base, limite: '2027-01-09' }, hoy)).toBe('antecedentesVencido');
    expect(situacionAntecedentesPanel(base, hoy)).toBe('antecedentesSinVerificar');
    expect(situacionAntecedentesPanel({ ...base, estado: 'entrevista' }, hoy)).toBe('antecedentesAlAprobar');
    const api = new Api('/api/v1', async () => new Response('{}'));
    const vista = (e: Partial<Expediente>) =>
      renderToStaticMarkup(
        <VistaExpediente
          api={api}
          idioma="es-CU"
          expediente={expediente(e)}
          roles={['coordinador']}
          alCambiar={() => {}}
        />,
      );
    expect(vista({})).toContain('tendrá 90 días para presentarlo');
    expect(vista({ estado: 'aprobado', antecedentesLimite: '2099-03-20' })).toContain('plazo hasta el 2099-03-20');
    const vencido = vista({ estado: 'aprobado', antecedentesLimite: '2020-03-20' });
    expect(vencido).toContain('el plazo venció el 2020-03-20');
    expect(vencido).toContain('detalle--peligro');
    expect(vista({ antecedentesVerificados: true })).not.toContain('Antecedentes penales:');
  });

  it('estados y valores de la API en etiquetas y en palabras del idioma del panel (D-110)', () => {
    expect(grupoVerificacion('solicitud')).toBe('activo');
    expect(grupoVerificacion('entrevista')).toBe('activo');
    expect(grupoVerificacion('pendiente')).toBe('activo');
    expect(grupoVerificacion('aprobado')).toBe('hecho');
    expect(grupoVerificacion('rechazado')).toBe('atencion');
    expect(grupoVerificacion('suspendido')).toBe('atencion');
    expect(grupoVerificacion('baja')).toBe('cerrado');
    expect(valorEnPalabras('es-CU', 'tipoPrestador', 'enfermeria')).toBe('Enfermería');
    expect(valorEnPalabras('en', 'tipoPrestador', 'cuidado')).toBe('Care');
    expect(valorEnPalabras('es-CU', 'servicioPrestador', 'acompanamiento_cuidado')).toBe('Acompañamiento y cuidado');
    expect(valorEnPalabras('en', 'tipoDocumento', 'carne_identidad')).toBe('Identity card');
    expect(valorEnPalabras('es-CU', 'servicioPrestador', 'servicio_nuevo')).toBe('servicio_nuevo');

    const api = new Api('/api/v1', async () => new Response('{}'));
    const exp = expediente({
      estado: 'entrevista',
      servicios: ['cuidados_basicos_enfermeria', 'acompanamiento_cuidado'],
      antecedentesVerificados: true,
      documentos: [
        { ...expediente().documentos[0]!, id: 'd2', estado: 'rechazado', nota: 'Borroso' },
        { ...expediente().documentos[0]!, id: 'd3', tipo: 'titulo_enfermeria', estado: 'aprobado' },
      ],
    });
    const html = renderToStaticMarkup(
      <VistaExpediente api={api} idioma="es-CU" expediente={exp} roles={['verificador']} alCambiar={() => {}} />,
    );
    expect(html).toContain('class="e24-chip estado-panel estado-panel--activo">entrevista');
    expect(html).toContain('Enfermería');
    expect(html).toContain('Cuidados básicos de enfermería · Acompañamiento y cuidado');
    expect(html).not.toContain('acompanamiento_cuidado');
    expect(html).toContain('class="lista-requisitos"');
    expect(html).toMatch(/Antecedentes verificados<\/span><span class="e24-chip estado-panel estado-panel--hecho">sí/);
    expect(html).toMatch(/Entrevista superada<\/span><span class="e24-chip estado-panel estado-panel--atencion">no/);
    expect(html).toContain('class="incidencia fila-documento fila-verificacion--atencion"');
    expect(html).toContain('estado-panel--atencion">rechazado');
    expect(html).toContain('estado-panel--hecho">aprobado');
    expect(html).toContain('Título de enfermería');
    const en = renderToStaticMarkup(
      <VistaExpediente api={api} idioma="en" expediente={exp} roles={['verificador']} alCambiar={() => {}} />,
    );
    expect(en).toContain('Nursing');
    expect(en).toContain('Basic nursing care · Companionship and personal care');
    expect(en).toContain('Identity card');
    expect(en).toContain('Requirements');
  });

  it('el formulario de estado ofrece solo los estados del rol', () => {
    const api = new Api('/api/v1', async () => new Response('{}'));
    const html = renderToStaticMarkup(
      <FormularioEstado api={api} idioma="es-CU" prestadorId="x" roles={['verificador']} alCambiar={() => {}} />,
    );
    expect(html).toContain('value="aprobado"');
    expect(html).not.toContain('value="baja"');
  });
});

describe('catálogo en el panel (F1-33)', () => {
  const servicio = (extra: Partial<ServicioCatalogo> = {}): ServicioCatalogo => ({
    codigo: 'curas_simples',
    activo: false,
    categoria: 'enfermeria_basica',
    nombre: { 'es-CU': 'Curas simples', en: 'Simple wound care' },
    descripcion: { 'es-CU': 'Curas', en: 'Care' },
    certificacionesAceptadas: ['titulo_enfermeria'],
    modalidades: ['visita'],
    admiteUrgente: true,
    admiteEfectivo: true,
    baseLegal: null,
    autorizacionNumero: null,
    autorizacionVence: null,
    ...extra,
  });

  it('lo ven coordinación y administración; solo la administración lo cambia', () => {
    expect(puedeVerCatalogo(['coordinador'])).toBe(true);
    expect(puedeVerCatalogo(['verificador'])).toBe(false);
    expect(puedeEditarCatalogo(['administrador'])).toBe(true);
    expect(puedeEditarCatalogo(['coordinador'])).toBe(false);
  });

  it('no se activa sin base legal ni con la autorización vencida', () => {
    expect(motivoNoActivable(servicio(), '2026-12-11')).toBe('faltaBaseLegal');
    expect(motivoNoActivable(servicio({ baseLegal: '   ' }), '2026-12-11')).toBe('faltaBaseLegal');
    expect(
      motivoNoActivable(servicio({ baseLegal: 'Resolución X', autorizacionVence: '2026-12-10' }), '2026-12-11'),
    ).toBe('autorizacionVencida');
    expect(
      motivoNoActivable(servicio({ baseLegal: 'Resolución X', autorizacionVence: null }), '2026-12-11'),
    ).toBeNull();
  });

  it('el cuerpo del PUT reenvía el servicio con la base legal y la autorización cambiadas', () => {
    const r = cuerpoServicio(servicio(), {
      baseLegal: ' Resolución X ',
      autorizacionNumero: '',
      autorizacionVence: '2027-06-30',
    });
    expect(r).toMatchObject({ baseLegal: 'Resolución X', autorizacionNumero: null, autorizacionVence: '2027-06-30' });
    expect(r).not.toHaveProperty('codigo');
    expect(r).not.toHaveProperty('activo');
    expect(cuerpoServicio(servicio(), { baseLegal: 'abc', autorizacionNumero: '', autorizacionVence: '' })).toEqual({
      error: 'baseLegalCorta',
    });
    expect(
      cuerpoServicio(servicio(), { baseLegal: '', autorizacionNumero: '', autorizacionVence: '30/06/2027' }),
    ).toEqual({
      error: 'fechaInvalida',
    });
  });

  it('la ficha marca lo pendiente de validación legal y no deja activar sin base legal', () => {
    const api = new Api('/api/v1', async () => new Response('{}'));
    const html = renderToStaticMarkup(
      <FichaServicio api={api} idioma="es-CU" servicio={servicio()} editable hoy="2026-12-11" alGuardar={() => {}} />,
    );
    expect(html).toContain('pendiente de validación legal');
    // D-106: el estado y lo pendiente de validación legal van en etiquetas con su grupo de color.
    expect(html).toMatch(/class="e24-chip estado-panel estado-panel--(hecho|cerrado)"/);
    expect(html).toContain('class="e24-chip estado-panel estado-panel--atencion">pendiente de validación legal');
    expect(html).toContain('formulario formulario--rejilla');
    expect(html).toContain('No se puede activar sin base legal registrada.');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>[^<]*(<[^>]+>)*Activar/);
    const lectura = renderToStaticMarkup(
      <FichaServicio
        api={api}
        idioma="en"
        servicio={servicio()}
        editable={false}
        hoy="2026-12-11"
        alGuardar={() => {}}
      />,
    );
    expect(lectura).toContain('Simple wound care');
    expect(lectura).not.toContain('<form');
  });
});
