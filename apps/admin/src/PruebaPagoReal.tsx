import type { Idioma } from '@e24/config';
import { t } from '@e24/textos';
import { Aviso, Boton, Selector } from '@e24/ui';
import { useCallback, useEffect, useState } from 'react';
import { type Api, ErrorApi } from './api';
import { horaCuba, usd } from './logica';

/* Prueba de cobro real con TropiPay (D-113): solo administración, de 1 a 5 USD. */

export interface PruebaPago {
  id: string;
  importeCentavos: number;
  estado: 'pendiente' | 'pagado';
  enlace: string | null;
  creadoEn: string;
  importeConfirmadoCentavos: number | null;
  detalle: { error?: string };
}

export interface ResumenPruebas {
  disponible: boolean;
  entorno: 'sandbox' | 'produccion' | null;
  minimoUsd: number;
  maximoUsd: number;
  pruebas: PruebaPago[];
}

const codigoDe = (e: unknown) => (e instanceof ErrorApi ? e.codigo : 'desconocido');

/** La lista y el formulario, ya cargados (sin red, para probarlo solo). */
export function VistaPruebaPagoReal({
  idioma,
  resumen,
  importeUsd,
  cambiarImporte,
  crear,
  comprobar,
  ocupado,
}: {
  idioma: Idioma;
  resumen: ResumenPruebas;
  importeUsd: number;
  cambiarImporte: (usd: number) => void;
  crear: () => void;
  comprobar: (id: string) => void;
  ocupado: boolean;
}) {
  const importes = Array.from({ length: resumen.maximoUsd - resumen.minimoUsd + 1 }, (_, i) => resumen.minimoUsd + i);
  return (
    <section aria-labelledby="titulo-prueba-real" className="prueba-real">
      <h3 id="titulo-prueba-real">{t(idioma, 'panel.pruebaReal.titulo')}</h3>
      <p className="detalle">{t(idioma, 'panel.pruebaReal.ayuda')}</p>
      {resumen.entorno && (
        <p className="detalle">{t(idioma, 'panel.pruebaReal.entorno', { entorno: resumen.entorno })}</p>
      )}
      <Selector
        etiqueta={t(idioma, 'panel.pruebaReal.importe')}
        value={String(importeUsd)}
        onChange={(e) => cambiarImporte(Number(e.target.value))}
        opciones={importes.map((u) => ({ valor: String(u), etiqueta: usd(u * 100) }))}
      />
      <div className="fila-acciones">
        <Boton onClick={crear} cargando={ocupado}>
          {t(idioma, 'panel.pruebaReal.crear', { usd: usd(importeUsd * 100) })}
        </Boton>
      </div>
      {resumen.pruebas.length === 0 ? (
        <p>{t(idioma, 'panel.pruebaReal.ninguna')}</p>
      ) : (
        <ul className="pruebas-reales">
          {resumen.pruebas.map((p) => (
            <li key={p.id}>
              <strong>
                {t(idioma, 'panel.pruebaReal.linea', { hora: horaCuba(p.creadoEn), usd: usd(p.importeCentavos) })}
              </strong>{' '}
              · {t(idioma, `panel.pruebaReal.estado.${p.estado}`)}
              {p.importeConfirmadoCentavos !== null && (
                <> · {t(idioma, 'panel.pruebaReal.confirmado', { usd: usd(p.importeConfirmadoCentavos) })}</>
              )}
              {p.detalle.error && (
                <Aviso tipo="peligro">{t(idioma, 'panel.pruebaReal.error', { motivo: p.detalle.error })}</Aviso>
              )}
              {p.estado === 'pendiente' && p.enlace && (
                <div className="fila-acciones">
                  <a href={p.enlace} target="_blank" rel="noopener noreferrer">
                    {t(idioma, 'panel.pruebaReal.abrir')}
                  </a>
                  <Boton variante="secundario" onClick={() => comprobar(p.id)} cargando={ocupado}>
                    {t(idioma, 'panel.pruebaReal.comprobar')}
                  </Boton>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Solo se muestra si la API tiene la prueba encendida (E24_TROPIPAY_PRUEBA_REAL=si). */
export function PruebaPagoReal({ api, idioma }: { api: Api; idioma: Idioma }) {
  const [resumen, setResumen] = useState<ResumenPruebas | null>(null);
  const [importeUsd, setImporteUsd] = useState(1);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(() => {
    api
      .pedir<ResumenPruebas>('GET', '/panel/prueba-pago-real')
      .then((r) => setResumen(r))
      .catch((e: unknown) => setError(codigoDe(e)));
  }, [api]);
  useEffect(cargar, [cargar]);

  const accion = (f: () => Promise<unknown>) => async () => {
    setOcupado(true);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(codigoDe(e));
    } finally {
      setOcupado(false);
      cargar();
    }
  };

  if (!resumen?.disponible) return null;
  return (
    <>
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      <VistaPruebaPagoReal
        idioma={idioma}
        resumen={resumen}
        importeUsd={importeUsd}
        cambiarImporte={setImporteUsd}
        crear={accion(() => api.pedir('POST', '/panel/prueba-pago-real', { importeUsd }))}
        comprobar={(id) => void accion(() => api.pedir('POST', `/panel/prueba-pago-real/${id}/comprobar`))()}
        ocupado={ocupado}
      />
    </>
  );
}
