import type { Idioma } from '@e24/config';
import { t } from '@e24/textos';
import { Aviso, Boton } from '@e24/ui';
import { useCallback, useEffect, useState } from 'react';
import { type Api, ErrorApi } from './api';
import { Retencion } from './Retencion';
import {
  type IndicadorClave,
  type InformeIndicadores,
  PERIODOS_INDICADORES,
  cifraIndicador,
  horaCuba,
  puedeActuarRetencion,
  rutaIndicadores,
  textoBase,
  textoMeta,
} from './logica';

/* Panel 3 (F1-34): indicadores clave de la especificación con su meta. Solo lectura. */

const codigoDe = (e: unknown) => (e instanceof ErrorApi ? e.codigo : 'desconocido');

/** Una tarjeta por indicador: nombre, cifra, estado frente a la meta (en palabras, no solo en color), meta y definición. */
export function TarjetaIndicador({ idioma, indicador: i }: { idioma: Idioma; indicador: IndicadorClave }) {
  const cifra = cifraIndicador(idioma, i.unidad, i.valor) ?? t(idioma, 'panel.sinDatos');
  const base = textoBase(idioma, i);
  return (
    <li className={`indicador indicador--${i.estado}`}>
      <h3 className="indicador__nombre">{t(idioma, `panel.indicador.${i.clave}`)}</h3>
      <p className="indicador__cifra">{cifra}</p>
      <p className="indicador__estado">
        <span className={`e24-chip estado-indicador estado-indicador--${i.estado}`}>
          <span aria-hidden="true">{i.estado === 'cumple' ? '✓ ' : i.estado === 'no_cumple' ? '✗ ' : '– '}</span>
          {t(idioma, `panel.estadoIndicador.${i.estado}`)}
        </span>
      </p>
      <p className="detalle">{textoMeta(idioma, i)}</p>
      {base && <p className="detalle">{base}</p>}
      <p className="detalle">{t(idioma, `panel.indicadorDef.${i.clave}`)}</p>
    </li>
  );
}

export function Indicadores({ api, idioma, roles = [] }: { api: Api; idioma: Idioma; roles?: readonly string[] }) {
  const [dias, setDias] = useState<number>(30);
  const [informe, setInforme] = useState<InformeIndicadores | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [version, setVersion] = useState(0);

  const cargar = useCallback(() => {
    setCargando(true);
    setError(null);
    api
      .pedir<InformeIndicadores>('GET', rutaIndicadores(dias))
      .then(setInforme)
      .catch((e: unknown) => setError(codigoDe(e)))
      .finally(() => setCargando(false));
  }, [api, dias]);
  useEffect(cargar, [cargar]);

  return (
    <section aria-labelledby="titulo-indicadores">
      <h2 id="titulo-indicadores">{t(idioma, 'panel.indicadores')}</h2>
      <p className="detalle">{t(idioma, 'panel.indicadoresAyuda')}</p>
      <div className="fila-acciones">
        <label>
          {t(idioma, 'panel.periodo')}{' '}
          <select value={dias} onChange={(e) => setDias(Number(e.target.value))}>
            {PERIODOS_INDICADORES.map((n) => (
              <option key={n} value={n}>
                {t(idioma, 'panel.ultimosDias', { n })}
              </option>
            ))}
          </select>
        </label>
        <Boton
          variante="secundario"
          onClick={() => {
            cargar();
            setVersion((v) => v + 1);
          }}
          cargando={cargando}
        >
          {t(idioma, 'panel.actualizarAhora')}
        </Boton>
      </div>
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      {!informe && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
      {informe && (
        <>
          <p className="detalle">
            {t(idioma, 'panel.indicadoresPeriodo', { desde: horaCuba(informe.desde), hasta: horaCuba(informe.hasta) })}
          </p>
          <ul className="indicadores" aria-live="polite">
            {informe.indicadores.map((i) => (
              <TarjetaIndicador key={i.clave} idioma={idioma} indicador={i} />
            ))}
          </ul>
        </>
      )}
      <Retencion api={api} idioma={idioma} dias={dias} version={version} puedeActuar={puedeActuarRetencion(roles)} />
    </section>
  );
}
