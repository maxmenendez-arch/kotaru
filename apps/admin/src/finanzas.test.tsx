import { catalogos } from '@e24/textos';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Api } from './api';
import { CobrosEfectivo, FilaCobroEfectivo, FilaReembolso, Finanzas, PedirReembolso } from './Finanzas';
import {
  FILTROS_REEMBOLSOS,
  type Reembolso,
  centavosDeUsd,
  cuerpoRespuestaEfectivo,
  rutaRespuestaEfectivo,
  cuerpoReembolso,
  decisionReembolso,
  puedeAprobarReembolso,
  puedeVerEfectivo,
  puedeVerFinanzas,
  rutaReembolsos,
} from './logica';
import { vistasPara } from './Panel';

const SOLICITUD = '00000000-0000-4000-8000-000000000003';
const PIDE = '00000000-0000-4000-8000-0000000000a1';
const APRUEBA = '00000000-0000-4000-8000-0000000000a2';

const pendiente: Reembolso = {
  id: '00000000-0000-4000-8000-000000000010',
  solicitudId: SOLICITUD,
  origen: 'manual',
  importeCentavos: 4500,
  motivo: 'La prestadora llegó una hora tarde (dato sintético).',
  estado: 'pendiente_aprobacion',
  dobleAprobacion: true,
  solicitadoPor: PIDE,
  aprobadoPor: null,
  notaResolucion: null,
  creadoEn: '2026-12-11T20:00:00.000Z',
  resueltoEn: null,
};

describe('panel 3: finanzas', () => {
  it('pestaña para quien pide reembolsos; aprobar solo finanzas y administración; efectivo para coordinación', () => {
    for (const r of ['administrador', 'finanzas', 'coordinador', 'soporte']) expect(puedeVerFinanzas([r])).toBe(true);
    expect(puedeVerFinanzas(['verificador'])).toBe(false);
    expect(vistasPara(['finanzas'])).toContain('finanzas');
    expect(vistasPara(['verificador'])).not.toContain('finanzas');
    expect(puedeAprobarReembolso(['finanzas'])).toBe(true);
    expect(puedeAprobarReembolso(['administrador'])).toBe(true);
    expect(puedeAprobarReembolso(['coordinador'])).toBe(false);
    expect(puedeAprobarReembolso(['soporte'])).toBe(false);
    expect(puedeVerEfectivo(['coordinador'])).toBe(true);
    expect(puedeVerEfectivo(['finanzas'])).toBe(false);
  });

  it('rutas de la lista según el filtro', () => {
    expect(rutaReembolsos('pendiente_aprobacion')).toBe('/reembolsos?estado=pendiente_aprobacion');
    expect(rutaReembolsos('ejecutado')).toBe('/reembolsos?estado=ejecutado');
    expect(rutaReembolsos('rechazado')).toBe('/reembolsos?estado=rechazado');
    expect(rutaReembolsos('todos')).toBe('/reembolsos');
  });

  it('importe en USD a centavos, con punto o coma y hasta dos decimales', () => {
    expect(centavosDeUsd('12')).toBe(1200);
    expect(centavosDeUsd(' 12.5 ')).toBe(1250);
    expect(centavosDeUsd('12,05')).toBe(1205);
    expect(centavosDeUsd('0.01')).toBe(1);
    expect(centavosDeUsd('0')).toBeNull();
    expect(centavosDeUsd('-3')).toBeNull();
    expect(centavosDeUsd('1.234')).toBeNull();
    expect(centavosDeUsd('doce')).toBeNull();
    expect(centavosDeUsd('')).toBeNull();
  });

  it('cuerpo del reembolso o lo que falta', () => {
    expect(cuerpoReembolso(` ${SOLICITUD.toUpperCase()} `, '45', '  Llegó tarde  ')).toEqual({
      cuerpo: { solicitudId: SOLICITUD, importeCentavos: 4500, motivo: 'Llegó tarde' },
    });
    expect(cuerpoReembolso('abc', '0', 'no')).toEqual({ faltan: ['faltaSolicitud', 'faltaImporte', 'faltaMotivo'] });
    expect(cuerpoReembolso(SOLICITUD, '10', 'mal')).toEqual({ faltan: ['faltaMotivo'] });
  });

  it('decidir solo si espera aprobación, con el rol y sin haberlo pedido', () => {
    expect(decisionReembolso(pendiente, ['finanzas'], APRUEBA)).toBe('decidir');
    expect(decisionReembolso(pendiente, ['finanzas'], PIDE)).toBe('propio');
    expect(decisionReembolso(pendiente, ['coordinador'], APRUEBA)).toBeNull();
    expect(decisionReembolso({ ...pendiente, estado: 'ejecutado' }, ['administrador'], APRUEBA)).toBeNull();
  });

  it('fila es/en: importe, estado, origen, motivo y acciones según quién mira', () => {
    const api = new Api();
    const html = renderToStaticMarkup(
      <FilaReembolso api={api} idioma="es-CU" reembolso={pendiente} roles={['finanzas']} usuarioId={APRUEBA} />,
    );
    expect(html).toContain('45.00 USD · Esperando segunda aprobación');
    expect(html).toContain('Manual · Con doble aprobación · Pedido el 11/12 16:00');
    expect(html).toContain(SOLICITUD);
    expect(html).toContain('llegó una hora tarde');
    expect(html).toContain('Aprobar y ejecutar');
    expect(html).toContain('Rechazar');
    expect(html).toContain('reembolso--pendiente');

    const propio = renderToStaticMarkup(
      <FilaReembolso api={api} idioma="en" reembolso={pendiente} roles={['finanzas']} usuarioId={PIDE} />,
    );
    expect(propio).toContain('45.00 USD · Awaiting second approval');
    expect(propio).toContain('You requested it: someone else must approve it.');
    expect(propio).not.toContain('Approve and execute');

    const coordinacion = renderToStaticMarkup(
      <FilaReembolso api={api} idioma="es-CU" reembolso={pendiente} roles={['coordinador']} usuarioId={APRUEBA} />,
    );
    expect(coordinacion).not.toContain('Aprobar y ejecutar');

    const ejecutado = renderToStaticMarkup(
      <FilaReembolso
        api={api}
        idioma="en"
        reembolso={{
          ...pendiente,
          origen: 'cancelacion',
          motivo: null,
          estado: 'ejecutado',
          dobleAprobacion: false,
          aprobadoPor: APRUEBA,
          notaResolucion: 'Checked with the client (synthetic).',
          resueltoEn: '2026-12-11T21:15:00.000Z',
        }}
        roles={['administrador']}
        usuarioId={APRUEBA}
      />,
    );
    expect(ejecutado).toContain('45.00 USD · Executed');
    expect(ejecutado).toContain('From a cancellation · Requested 11/12 16:00 · Resolved 11/12 17:15');
    expect(ejecutado).toContain('Decision note:</strong> Checked with the client');
    expect(ejecutado).not.toContain('Approve and execute');
    expect(ejecutado).not.toContain('reembolso--pendiente');
  });

  it('formulario para pedir un reembolso con etiquetas y ayudas es/en', () => {
    const es = renderToStaticMarkup(<PedirReembolso api={new Api()} idioma="es-CU" />);
    expect(es).toContain('Pedir un reembolso');
    expect(es).toContain('Identificador de la solicitud');
    expect(es).toContain('Importe en USD');
    expect(es).toContain('inputMode="decimal"');
    expect(es).toContain('Pedir el reembolso');
    const en = renderToStaticMarkup(<PedirReembolso api={new Api()} idioma="en" />);
    expect(en).toContain('Request a refund');
    expect(en).toContain('Amount in USD');
  });

  it('cada filtro, estado y origen tiene texto en los dos idiomas', () => {
    for (const idioma of ['es-CU', 'en'] as const) {
      const fin = catalogos[idioma].panel.fin as Record<string, string>;
      for (const f of FILTROS_REEMBOLSOS) expect(fin[`f_${f}`]?.length).toBeGreaterThan(2);
      for (const e of ['pendiente_aprobacion', 'ejecutado', 'rechazado'])
        expect(fin[`e_${e}`]?.length).toBeGreaterThan(3);
      for (const o of ['manual', 'cancelacion']) expect(fin[`o_${o}`]?.length).toBeGreaterThan(3);
      expect(Object.keys(fin).sort()).toEqual(
        Object.keys(catalogos[idioma === 'en' ? 'es-CU' : 'en'].panel.fin).sort(),
      );
    }
  });

  it('la pestaña empieza cargando lo que espera aprobación; el efectivo solo para coordinación', () => {
    const finanzas = renderToStaticMarkup(
      <Finanzas api={new Api()} idioma="es-CU" roles={['finanzas']} usuarioId={APRUEBA} />,
    );
    expect(finanzas).toContain('Finanzas');
    expect(finanzas).toContain('Esperando aprobación');
    expect(finanzas).toContain('role="status"');
    expect(finanzas).toContain('Pedir un reembolso');
    expect(finanzas).not.toContain('Cobros en efectivo sin confirmar');
    const coordinacion = renderToStaticMarkup(
      <Finanzas api={new Api()} idioma="en" roles={['coordinador']} usuarioId={APRUEBA} />,
    );
    expect(coordinacion).toContain('Unconfirmed cash payments');
    expect(renderToStaticMarkup(<CobrosEfectivo api={new Api()} idioma="es-CU" />)).toContain('llama al cliente');
  });
});

describe('respuesta del cliente a un cobro en efectivo (F1-47)', () => {
  it('conforme sin motivo; no conforme solo con un motivo de 3 a 500 caracteres; ruta con el turno', () => {
    expect(cuerpoRespuestaEfectivo(true)).toEqual({ conforme: true });
    expect(cuerpoRespuestaEfectivo(true, 'da igual')).toEqual({ conforme: true });
    expect(cuerpoRespuestaEfectivo(false)).toBeNull();
    expect(cuerpoRespuestaEfectivo(false, '  no ')).toBeNull();
    expect(cuerpoRespuestaEfectivo(false, '  Dice que pagó 20, no 25  ')).toEqual({
      conforme: false,
      motivo: 'Dice que pagó 20, no 25',
    });
    expect(cuerpoRespuestaEfectivo(false, 'x'.repeat(501))).toBeNull();
    expect(rutaRespuestaEfectivo('t 1')).toBe('/turnos/t%201/efectivo/respuesta');
  });

  it('cada cobro muestra el turno y los dos botones; sin acción no hay botones', () => {
    const cobro = {
      turnoId: '11111111-2222-3333-4444-555555555555',
      solicitudId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      moneda: 'CUP',
      importeMoneda: 6000,
      marcadoEn: '2026-12-11T20:00:00Z',
      prestador: 'Yanet',
    };
    const html = renderToStaticMarkup(<FilaCobroEfectivo idioma="es-CU" cobro={cobro} alResponder={() => undefined} />);
    expect(html).toContain('Yanet · 6000.00 CUP · marcado el 11/12 16:00');
    expect(html).toContain(cobro.turnoId);
    expect(html).toContain('El cliente confirma el pago');
    expect(html).toContain('El cliente no está conforme');
    const en = renderToStaticMarkup(<FilaCobroEfectivo idioma="en" cobro={cobro} alResponder={() => undefined} />);
    expect(en).toContain('The client confirms the payment');
    const soloVer = renderToStaticMarkup(<FilaCobroEfectivo idioma="es-CU" cobro={cobro} />);
    expect(soloVer).not.toContain('El cliente confirma');
  });
});
