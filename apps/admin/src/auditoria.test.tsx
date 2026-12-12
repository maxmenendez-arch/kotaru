import { localHabana } from '@e24/config';
import { catalogos } from '@e24/textos';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Api } from './api';
import { Auditoria, FilaAuditoria } from './Auditoria';
import {
  type EntradaAuditoria,
  diasAuditoriaValidos,
  horaCuba,
  idCorto,
  inicioDiaCuba,
  puedeVerAuditoria,
  rutaAuditoria,
  textoValorAuditoria,
} from './logica';
import { vistasPara } from './Panel';

const entrada: EntradaAuditoria = {
  id: 41,
  creadoEn: '2026-12-11T15:30:00.000Z',
  actorId: '7f1c2d3e-0000-4000-8000-000000000001',
  actorRol: 'coordinador',
  accion: 'alta_por_telefono',
  entidad: 'solicitud',
  entidadId: '9a8b7c6d-0000-4000-8000-000000000002',
  valorAnterior: null,
  valorNuevo: { clienteId: 'c-1', motivo: 'llamó la hija', telefono: '•••' },
  ip: '200.55.x.x',
  hash: 'abcdef012345',
  hashAnterior: '0123456789ab',
  integra: true,
};

describe('panel 3: auditoría', () => {
  it('pestaña solo para administración', () => {
    expect(puedeVerAuditoria(['administrador'])).toBe(true);
    for (const rol of ['coordinador', 'finanzas', 'soporte', 'verificador'])
      expect(puedeVerAuditoria([rol])).toBe(false);
    expect(vistasPara(['administrador'])).toContain('auditoria');
    expect(vistasPara(['finanzas', 'coordinador'])).not.toContain('auditoria');
  });

  it('ruta con filtros, días de La Habana enteros y cursor', () => {
    expect(rutaAuditoria({})).toBe('/auditoria?limite=50');
    expect(rutaAuditoria({ entidad: 'reembolso', accion: 'aprobar', entidadId: '  r-1 ' }, 90)).toBe(
      '/auditoria?entidad=reembolso&accion=aprobar&entidadId=r-1&limite=50&antesDe=90',
    );
    // Los días son de La Habana (el desfase lo pone la zona horaria del entorno); «hasta» incluye el día entero.
    const ruta = new URLSearchParams(rutaAuditoria({ desdeDia: '2026-12-01', hastaDia: '2026-12-11' }).split('?')[1]);
    expect(localHabana(Date.parse(ruta.get('desde')!))).toEqual({ fecha: '2026-12-01', hora: 0, minuto: 0 });
    expect(localHabana(Date.parse(ruta.get('hasta')!))).toEqual({ fecha: '2026-12-12', hora: 0, minuto: 0 });
    expect(localHabana(Date.parse(inicioDiaCuba('2026-07-15')!))).toEqual({ fecha: '2026-07-15', hora: 0, minuto: 0 });
    expect(inicioDiaCuba('ayer')).toBeNull();
    expect(rutaAuditoria({ desdeDia: 'no-es-un-dia' })).toBe('/auditoria?limite=50');
    expect(diasAuditoriaValidos({ desdeDia: '2026-12-11', hastaDia: '2026-12-01' })).toBe(false);
    expect(diasAuditoriaValidos({ desdeDia: '2026-12-01', hastaDia: '2026-12-01' })).toBe(true);
    expect(diasAuditoriaValidos({ hastaDia: '2026-12-01' })).toBe(true);
  });

  it('valores e identificadores legibles', () => {
    expect(textoValorAuditoria(null)).toBeNull();
    expect(textoValorAuditoria({})).toBeNull();
    expect(textoValorAuditoria({ motivo: 'x', importeCentavos: 7550, extra: { a: 1 } })).toBe(
      'motivo: x; importeCentavos: 7550; extra: {"a":1}',
    );
    expect(textoValorAuditoria([1, 2])).toBe('[1,2]');
    expect(textoValorAuditoria(true)).toBe('true');
    expect(idCorto('7f1c2d3e-0000-4000-8000-000000000001')).toBe('7f1c2d3e…');
    expect(idCorto('r-1')).toBe('r-1');
    expect(idCorto(null)).toBeNull();
  });

  it('fila es/en: quién, cuándo en La Habana, valores tapados y la cadena en palabras', () => {
    const es = renderToStaticMarkup(<FilaAuditoria idioma="es-CU" entrada={entrada} />);
    expect(es).toContain('alta_por_telefono');
    expect(es).toContain('solicitud · 9a8b7c6d…');
    expect(es).toContain(`El ${horaCuba(entrada.creadoEn)}`);
    expect(es).toContain('por coordinador (7f1c2d3e…)');
    expect(es).toContain('IP 200.55.x.x');
    expect(es).toContain('Después: clienteId: c-1; motivo: llamó la hija; telefono: •••');
    expect(es).not.toContain('Antes:');
    expect(es).toContain('Cadena íntegra');
    expect(es).toContain('hash abcdef012345');

    const en = renderToStaticMarkup(
      <FilaAuditoria
        idioma="en"
        entrada={{
          ...entrada,
          actorId: null,
          actorRol: null,
          ip: null,
          valorAnterior: { estado: 'a' },
          integra: false,
        }}
      />,
    );
    expect(en).toContain('by the system');
    expect(en).toContain('Before: estado: a');
    expect(en).toContain('The content does not match its hash');
    expect(en).toContain('auditoria--alterada');
    expect(en).not.toContain('IP ');
  });

  it('textos es/en con las mismas claves', () => {
    const es = catalogos['es-CU'].panel.aud;
    const en = catalogos.en.panel.aud;
    expect(Object.keys(en).sort()).toEqual(Object.keys(es).sort());
    for (const v of [...Object.values(es), ...Object.values(en)]) expect(v.length).toBeGreaterThan(1);
    expect(catalogos.en.panel.auditoria).toBe('Audit');
  });

  it('la pestaña empieza cargando, con los filtros', () => {
    const html = renderToStaticMarkup(<Auditoria api={new Api()} idioma="es-CU" />);
    expect(html).toContain('Auditoría');
    expect(html).toContain('Sobre qué');
    expect(html).toContain('Quitar filtros');
    expect(html).toContain('role="status"');
  });
});
