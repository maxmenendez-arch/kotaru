import type { Idioma } from '@e24/config';
import { type ClaveTexto, t } from '@e24/textos';
import { Aviso, Boton, Selector, type TipoAviso } from '@e24/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type Api, ErrorApi } from './api';
import {
  FILTROS_INCIDENCIAS,
  type FiltroIncidencias,
  type IncidenciaDetalle,
  type IncidenciaResumen,
  NOTA_MINIMA,
  RESOLUCIONES,
  cuerpoResolucion,
  horaCuba,
  plazoIncidencia,
  rutaIncidencias,
} from './logica';

/* Panel 3 (F1-34): incidencias y disputas. La lógica (plazos, suspensiones, auditoría) está en la API (F1-28). */

const codigoDe = (e: unknown) => (e instanceof ErrorApi ? e.codigo : 'desconocido');

/** Nombre del tipo: los siete del formulario de la app y el SOS. */
export function textoTipoIncidencia(idioma: Idioma, tipo: string): string {
  if (tipo === 'sos') return t(idioma, 'panel.inc.t_sos');
  return t(idioma, `incidencia.t_${tipo}` as ClaveTexto);
}

function textoPlazo(idioma: Idioma, i: IncidenciaResumen, ahora?: number) {
  const p = plazoIncidencia(i, idioma, ahora);
  return t(idioma, p.clave, p.vars);
}

/** Una fila de la lista: tipo, gravedad y estado en palabras (no solo con color) y el plazo de respuesta. */
export function FilaIncidencia({
  idioma,
  incidencia: i,
  alVer,
  ahora,
}: {
  idioma: Idioma;
  incidencia: IncidenciaResumen;
  alVer?: (id: string) => void;
  ahora?: number;
}) {
  const clases = ['incidencia', `incidencia--${i.gravedad}`];
  if (i.vencida && !i.primeraRespuestaEn) clases.push('incidencia--vencida');
  return (
    <li className={clases.join(' ')}>
      <h3 className="incidencia__titulo">
        {textoTipoIncidencia(idioma, i.tipo)}
        {' · '}
        {t(idioma, i.gravedad === 'critica' ? 'panel.inc.critica' : 'panel.inc.normal')}
        {' · '}
        {t(idioma, `panel.inc.e_${i.estado}`)}
      </h3>
      <p className="detalle">
        {t(idioma, 'panel.inc.reporta', { quien: t(idioma, `panel.inc.q_${i.reportanteRol}`) })}
        {' · '}
        {t(idioma, 'panel.inc.creada', { hora: horaCuba(i.creadaEn) })}
      </p>
      {i.estado === 'resuelta' && i.resolucion && i.resueltaEn ? (
        <p>
          {t(idioma, 'panel.inc.resueltaCon', {
            hora: horaCuba(i.resueltaEn),
            resolucion: t(idioma, `panel.inc.res_${i.resolucion}`),
          })}
        </p>
      ) : (
        <p
          className={
            i.vencida && !i.primeraRespuestaEn ? 'incidencia__plazo incidencia__plazo--vencida' : 'incidencia__plazo'
          }
        >
          {i.vencida && !i.primeraRespuestaEn && <span aria-hidden="true">⚠ </span>}
          {textoPlazo(idioma, i, ahora)}
        </p>
      )}
      {i.suspensionPreventiva && i.estado !== 'resuelta' && (
        <p className="detalle">{t(idioma, 'panel.inc.suspension')}</p>
      )}
      {alVer && (
        <Boton variante="secundario" onClick={() => alVer(i.id)}>
          {t(idioma, 'panel.inc.ver')}
        </Boton>
      )}
    </li>
  );
}

/** Detalle de una incidencia: lo que se contó, evidencias y acciones (tomar, añadir nota, resolver). */
export function DetalleIncidencia({
  api,
  idioma,
  incidencia: inicial,
  alCambiar,
  alCerrar,
}: {
  api: Api;
  idioma: Idioma;
  incidencia: IncidenciaDetalle;
  alCambiar?: () => void;
  alCerrar?: () => void;
}) {
  const [i, setI] = useState(inicial);
  const [nota, setNota] = useState('');
  const [resolucion, setResolucion] = useState('');
  const [notaResolucion, setNotaResolucion] = useState('');
  const [faltan, setFaltan] = useState<string[]>([]);
  const [mensaje, setMensaje] = useState<{ tipo: TipoAviso; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState<'tomar' | 'nota' | 'resolver' | null>(null);
  useEffect(() => setI(inicial), [inicial]);

  const recargar = async () => {
    setI(await api.pedir<IncidenciaDetalle>('GET', `/incidencias/${i.id}`));
    alCambiar?.();
  };
  const accion = async (que: 'tomar' | 'nota' | 'resolver', hacer: () => Promise<unknown>, exito: string) => {
    setOcupado(que);
    setMensaje(null);
    try {
      await hacer();
      await recargar();
      setMensaje({ tipo: 'exito', texto: exito });
      return true;
    } catch (e) {
      setMensaje({ tipo: 'peligro', texto: t(idioma, 'panel.errorApi', { codigo: codigoDe(e) }) });
      return false;
    } finally {
      setOcupado(null);
    }
  };

  const tomar = () =>
    void accion('tomar', () => api.pedir('POST', `/incidencias/${i.id}/tomar`), t(idioma, 'panel.inc.tomada'));

  const agregarNota = async (e: FormEvent) => {
    e.preventDefault();
    if (nota.trim().length < NOTA_MINIMA) {
      setFaltan(['nota']);
      return;
    }
    setFaltan([]);
    const ok = await accion(
      'nota',
      () => api.pedir('POST', `/incidencias/${i.id}/evidencias`, { tipo: 'nota', nota: nota.trim() }),
      t(idioma, 'panel.inc.notaAgregada'),
    );
    if (ok) setNota('');
  };

  const resolver = async (e: FormEvent) => {
    e.preventDefault();
    const r = cuerpoResolucion(resolucion, notaResolucion);
    if ('faltan' in r) {
      setFaltan(r.faltan);
      return;
    }
    setFaltan([]);
    await accion(
      'resolver',
      () => api.pedir('POST', `/incidencias/${i.id}/resolver`, r.cuerpo),
      t(idioma, 'panel.inc.resueltaCon', {
        hora: horaCuba(new Date().toISOString()),
        resolucion: t(idioma, `panel.inc.res_${r.cuerpo.resolucion}`),
      }),
    );
  };

  const abierta = i.estado !== 'resuelta';
  return (
    <section aria-labelledby="titulo-incidencia" className="detalle-incidencia">
      <h3 id="titulo-incidencia">
        {textoTipoIncidencia(idioma, i.tipo)} ·{' '}
        {t(idioma, i.gravedad === 'critica' ? 'panel.inc.critica' : 'panel.inc.normal')} ·{' '}
        {t(idioma, `panel.inc.e_${i.estado}`)}
      </h3>
      <p className="detalle">
        {t(idioma, 'panel.inc.solicitud')}: <code>{i.solicitudId}</code> · {t(idioma, 'panel.inc.turno')}:{' '}
        <code>{i.turnoId}</code>
      </p>
      <p className="detalle">
        {t(idioma, 'panel.inc.reporta', { quien: t(idioma, `panel.inc.q_${i.reportanteRol}`) })} ·{' '}
        {t(idioma, 'panel.inc.creada', { hora: horaCuba(i.creadaEn) })}
      </p>
      {abierta && <p className="incidencia__plazo">{textoPlazo(idioma, i)}</p>}
      {i.suspensionPreventiva && abierta && <Aviso tipo="atencion">{t(idioma, 'panel.inc.suspension')}</Aviso>}
      <h4>{t(idioma, 'panel.inc.descripcion')}</h4>
      <p className="texto-libre">{i.descripcion ?? t(idioma, 'panel.inc.sinDescripcion')}</p>
      <h4>{t(idioma, 'panel.inc.evidencias')}</h4>
      {i.evidencias.length === 0 ? (
        <p className="vacio">{t(idioma, 'panel.inc.sinEvidencias')}</p>
      ) : (
        <ul className="evidencias">
          {i.evidencias.map((ev) => (
            <li key={ev.id}>
              <p className="detalle">
                {t(idioma, 'panel.inc.evidenciaDe', {
                  tipo: t(idioma, `panel.inc.ev_${ev.tipo}`),
                  hora: horaCuba(ev.creadaEn),
                })}
              </p>
              {ev.referencia && (
                <p>
                  <code>{ev.referencia}</code>
                </p>
              )}
              {ev.nota && <p className="texto-libre">{ev.nota}</p>}
            </li>
          ))}
        </ul>
      )}
      {!abierta && i.resolucion && i.resueltaEn && (
        <>
          <p>
            {t(idioma, 'panel.inc.resueltaCon', {
              hora: horaCuba(i.resueltaEn),
              resolucion: t(idioma, `panel.inc.res_${i.resolucion}`),
            })}
          </p>
          {i.resolucionNota && (
            <>
              <h4>{t(idioma, 'panel.inc.notaFinal')}</h4>
              <p className="texto-libre">{i.resolucionNota}</p>
            </>
          )}
        </>
      )}
      {mensaje && <Aviso tipo={mensaje.tipo}>{mensaje.texto}</Aviso>}
      {abierta && (
        <>
          {!i.primeraRespuestaEn && (
            <Boton variante="primario" onClick={tomar} cargando={ocupado === 'tomar'}>
              {t(idioma, 'panel.inc.tomar')}
            </Boton>
          )}
          <form className="formulario" onSubmit={(e) => void agregarNota(e)} noValidate>
            <label className="campo-texto">
              {t(idioma, 'panel.inc.nota')}
              <span className="detalle">{t(idioma, 'panel.inc.notaAyuda')}</span>
              <textarea
                value={nota}
                rows={3}
                maxLength={4000}
                aria-invalid={faltan.includes('nota') ? true : undefined}
                onChange={(e) => setNota(e.target.value)}
              />
            </label>
            {faltan.includes('nota') && (
              <p className="error-campo">{t(idioma, 'panel.inc.faltaNota', { n: NOTA_MINIMA })}</p>
            )}
            <Boton type="submit" variante="secundario" cargando={ocupado === 'nota'}>
              {t(idioma, 'panel.inc.agregarNota')}
            </Boton>
          </form>
          <form className="formulario" onSubmit={(e) => void resolver(e)} noValidate>
            <h4>{t(idioma, 'panel.inc.resolver')}</h4>
            <Selector
              etiqueta={t(idioma, 'panel.inc.resolucion')}
              textoVacio={t(idioma, 'panel.inc.eligeResolucion')}
              value={resolucion}
              onChange={(e) => setResolucion(e.target.value)}
              error={faltan.includes('faltaResolucion') ? t(idioma, 'panel.inc.faltaResolucion') : undefined}
              opciones={RESOLUCIONES.map((r) => ({ valor: r, etiqueta: t(idioma, `panel.inc.res_${r}`) }))}
            />
            <label className="campo-texto">
              {t(idioma, 'panel.inc.notaResolucion')}
              <textarea
                value={notaResolucion}
                rows={3}
                maxLength={4000}
                aria-invalid={faltan.includes('faltaNota') ? true : undefined}
                onChange={(e) => setNotaResolucion(e.target.value)}
              />
            </label>
            {faltan.includes('faltaNota') && (
              <p className="error-campo">{t(idioma, 'panel.inc.faltaNota', { n: NOTA_MINIMA })}</p>
            )}
            <p className="detalle">{t(idioma, 'panel.inc.avisoResolucion')}</p>
            <Boton type="submit" variante="peligro" cargando={ocupado === 'resolver'}>
              {t(idioma, 'panel.inc.resolver')}
            </Boton>
          </form>
        </>
      )}
      {alCerrar && (
        <Boton variante="texto" onClick={alCerrar}>
          {t(idioma, 'panel.inc.cerrar')}
        </Boton>
      )}
    </section>
  );
}

/** Pestaña «Incidencias»: lista por cerrar primero (críticas y más urgentes arriba, como las ordena la API) y detalle. */
export function Incidencias({ api, idioma }: { api: Api; idioma: Idioma }) {
  const [filtro, setFiltro] = useState<FiltroIncidencias>('abiertas');
  const [lista, setLista] = useState<IncidenciaResumen[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [detalle, setDetalle] = useState<IncidenciaDetalle | null>(null);

  const cargar = useCallback(() => {
    setCargando(true);
    setError(null);
    api
      .pedir<IncidenciaResumen[]>('GET', rutaIncidencias(filtro))
      .then(setLista)
      .catch((e: unknown) => setError(codigoDe(e)))
      .finally(() => setCargando(false));
  }, [api, filtro]);
  useEffect(cargar, [cargar]);

  const ver = (id: string) => {
    setError(null);
    api
      .pedir<IncidenciaDetalle>('GET', `/incidencias/${id}`)
      .then(setDetalle)
      .catch((e: unknown) => setError(codigoDe(e)));
  };

  return (
    <section aria-labelledby="titulo-incidencias">
      <h2 id="titulo-incidencias">{t(idioma, 'panel.incidencias')}</h2>
      <p className="detalle">{t(idioma, 'panel.inc.ayuda')}</p>
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      {detalle ? (
        <DetalleIncidencia
          api={api}
          idioma={idioma}
          incidencia={detalle}
          alCambiar={cargar}
          alCerrar={() => setDetalle(null)}
        />
      ) : (
        <>
          <div className="fila-acciones">
            <label>
              {t(idioma, 'panel.inc.mostrar')}{' '}
              <select value={filtro} onChange={(e) => setFiltro(e.target.value as FiltroIncidencias)}>
                {FILTROS_INCIDENCIAS.map((f) => (
                  <option key={f} value={f}>
                    {t(idioma, `panel.inc.f_${f}`)}
                  </option>
                ))}
              </select>
            </label>
            <Boton variante="secundario" onClick={cargar} cargando={cargando}>
              {t(idioma, 'panel.actualizarAhora')}
            </Boton>
          </div>
          {!lista && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
          {lista && lista.length === 0 && <p className="vacio">{t(idioma, 'panel.inc.vacia')}</p>}
          {lista && lista.length > 0 && (
            <ul className="incidencias filas-compactas" aria-live="polite">
              {lista.map((i) => (
                <FilaIncidencia key={i.id} idioma={idioma} incidencia={i} alVer={ver} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
