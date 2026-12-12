import type { Idioma } from '@e24/config';
import { t } from '@e24/textos';
import { Aviso, Boton } from '@e24/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type Api, ErrorApi } from './api';
import {
  type EntradaAuditoria,
  type FiltrosAuditoria,
  type PaginaAuditoria,
  diasAuditoriaValidos,
  horaCuba,
  idCorto,
  rutaAuditoria,
  textoValorAuditoria,
} from './logica';

/* Panel 3 (F1-34, D-63): registro de auditoría, solo lectura y solo administración. */

const codigoDe = (e: unknown) => (e instanceof ErrorApi ? e.codigo : 'desconocido');

/** Una entrada: cuándo, quién (rol e identificador corto), qué, sobre qué, los valores (ya tapados por la API) y la cadena. */
export function FilaAuditoria({ idioma, entrada: e }: { idioma: Idioma; entrada: EntradaAuditoria }) {
  const antes = textoValorAuditoria(e.valorAnterior);
  const despues = textoValorAuditoria(e.valorNuevo);
  return (
    <li className={e.integra ? 'auditoria' : 'auditoria auditoria--alterada'}>
      <p className="auditoria__cabecera">
        <strong>{e.accion}</strong> · {e.entidad}
        {e.entidadId && <> · {idCorto(e.entidadId)}</>}
      </p>
      <p className="detalle">
        {t(idioma, 'panel.aud.cuando', { hora: horaCuba(e.creadoEn) })} ·{' '}
        {e.actorId
          ? t(idioma, 'panel.aud.quien', { rol: e.actorRol ?? '—', id: idCorto(e.actorId) ?? '' })
          : t(idioma, 'panel.aud.sistema')}
        {e.ip && <> · {t(idioma, 'panel.aud.ip', { ip: e.ip })}</>}
      </p>
      {antes && <p className="detalle auditoria__valor">{t(idioma, 'panel.aud.antes', { valor: antes })}</p>}
      {despues && <p className="detalle auditoria__valor">{t(idioma, 'panel.aud.despues', { valor: despues })}</p>}
      <p className="detalle">
        <span aria-hidden="true">{e.integra ? '✓ ' : '⚠ '}</span>
        {e.integra ? t(idioma, 'panel.aud.integra') : t(idioma, 'panel.aud.alterada')} ·{' '}
        {t(idioma, 'panel.aud.hash', { hash: e.hash ?? '—' })}
      </p>
    </li>
  );
}

export function Auditoria({ api, idioma }: { api: Api; idioma: Idioma }) {
  const [borrador, setBorrador] = useState<FiltrosAuditoria>({});
  const [filtros, setFiltros] = useState<FiltrosAuditoria>({});
  const [opciones, setOpciones] = useState<{ entidades: string[]; acciones: string[] }>({
    entidades: [],
    acciones: [],
  });
  const [elementos, setElementos] = useState<EntradaAuditoria[] | null>(null);
  const [siguiente, setSiguiente] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorDias, setErrorDias] = useState(false);
  const [cargando, setCargando] = useState(false);

  const cargar = useCallback(
    (antesDe?: number | null) => {
      setCargando(true);
      setError(null);
      api
        .pedir<PaginaAuditoria>('GET', rutaAuditoria(filtros, antesDe))
        .then((p) => {
          setElementos((previos) => (antesDe && previos ? [...previos, ...p.elementos] : p.elementos));
          setSiguiente(p.siguiente);
        })
        .catch((e: unknown) => setError(codigoDe(e)))
        .finally(() => setCargando(false));
    },
    [api, filtros],
  );
  useEffect(() => cargar(), [cargar]);
  useEffect(() => {
    api
      .pedir<{ entidades: string[]; acciones: string[] }>('GET', '/auditoria/opciones')
      .then(setOpciones)
      .catch(() => undefined);
  }, [api]);

  const aplicar = (ev: FormEvent) => {
    ev.preventDefault();
    if (!diasAuditoriaValidos(borrador)) {
      setErrorDias(true);
      return;
    }
    setErrorDias(false);
    setFiltros({ ...borrador });
  };
  const limpiar = () => {
    setErrorDias(false);
    setBorrador({});
    setFiltros({});
  };
  const poner = (campo: keyof FiltrosAuditoria) => (valor: string) =>
    setBorrador((b) => ({ ...b, [campo]: valor || undefined }));

  return (
    <section aria-labelledby="titulo-auditoria">
      <h2 id="titulo-auditoria">{t(idioma, 'panel.auditoria')}</h2>
      <p className="detalle">{t(idioma, 'panel.aud.ayuda')}</p>
      <form className="filtros-auditoria" onSubmit={aplicar} noValidate>
        <label>
          {t(idioma, 'panel.aud.entidad')}{' '}
          <select value={borrador.entidad ?? ''} onChange={(e) => poner('entidad')(e.target.value)}>
            <option value="">{t(idioma, 'panel.aud.todas')}</option>
            {opciones.entidades.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t(idioma, 'panel.aud.accion')}{' '}
          <select value={borrador.accion ?? ''} onChange={(e) => poner('accion')(e.target.value)}>
            <option value="">{t(idioma, 'panel.aud.todas')}</option>
            {opciones.acciones.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="campo-texto">
          {t(idioma, 'panel.aud.entidadId')}
          <input
            value={borrador.entidadId ?? ''}
            maxLength={80}
            onChange={(e) => poner('entidadId')(e.target.value)}
            autoComplete="off"
          />
        </label>
        <label>
          {t(idioma, 'panel.aud.desde')}{' '}
          <input type="date" value={borrador.desdeDia ?? ''} onChange={(e) => poner('desdeDia')(e.target.value)} />
        </label>
        <label>
          {t(idioma, 'panel.aud.hasta')}{' '}
          <input type="date" value={borrador.hastaDia ?? ''} onChange={(e) => poner('hastaDia')(e.target.value)} />
        </label>
        {errorDias && <Aviso tipo="peligro">{t(idioma, 'panel.aud.errorDias')}</Aviso>}
        <div className="fila-acciones">
          <Boton type="submit">{t(idioma, 'panel.aud.filtrar')}</Boton>
          <Boton type="button" variante="secundario" onClick={limpiar}>
            {t(idioma, 'panel.aud.limpiar')}
          </Boton>
          <Boton type="button" variante="secundario" onClick={() => cargar()} cargando={cargando && !siguiente}>
            {t(idioma, 'panel.actualizarAhora')}
          </Boton>
        </div>
      </form>
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      {!elementos && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
      {elementos && elementos.length === 0 && <p role="status">{t(idioma, 'panel.aud.vacia')}</p>}
      {elementos && elementos.length > 0 && (
        <>
          <p className="detalle" role="status">
            {t(idioma, 'panel.aud.mostrando', { n: elementos.length })}
          </p>
          <ul className="lista-auditoria" aria-live="polite">
            {elementos.map((e) => (
              <FilaAuditoria key={e.id} idioma={idioma} entrada={e} />
            ))}
          </ul>
          {siguiente && (
            <Boton variante="secundario" onClick={() => cargar(siguiente)} cargando={cargando}>
              {t(idioma, 'panel.aud.masAntiguas')}
            </Boton>
          )}
        </>
      )}
    </section>
  );
}
