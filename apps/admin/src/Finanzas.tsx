import type { Idioma } from '@e24/config';
import { t } from '@e24/textos';
import { Aviso, Boton, Campo, type TipoAviso } from '@e24/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type Api, ErrorApi } from './api';
import {
  type CobroEfectivoPendiente,
  FILTROS_REEMBOLSOS,
  type FiltroReembolsos,
  type Reembolso,
  TEXTO_MINIMO_REEMBOLSO,
  cuerpoReembolso,
  decisionReembolso,
  horaCuba,
  puedeVerEfectivo,
  rutaReembolsos,
  usd,
} from './logica';

/* Panel 3 (F1-34): finanzas. Las reglas (umbral, lo disponible, quién aprueba, asientos y auditoría) están en la API (F1-21, F1-22). */

const codigoDe = (e: unknown) => (e instanceof ErrorApi ? e.codigo : 'desconocido');
type Mensaje = { tipo: TipoAviso; texto: string };

/** Un reembolso: importe, estado y origen en palabras; si espera aprobación y puede decidir, aprobar o rechazar con nota. */
export function FilaReembolso({
  api,
  idioma,
  reembolso: r,
  roles,
  usuarioId,
  alCambiar,
}: {
  api: Api;
  idioma: Idioma;
  reembolso: Reembolso;
  roles: readonly string[];
  usuarioId: string;
  /** Tras decidir, con el mensaje de éxito: la fila puede salir de la lista al recargarla. */
  alCambiar?: (exito: string) => void;
}) {
  const [nota, setNota] = useState('');
  const [faltaNota, setFaltaNota] = useState(false);
  const [ocupado, setOcupado] = useState<'aprobar' | 'rechazar' | null>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const decision = decisionReembolso(r, roles, usuarioId);

  const decidir = async (que: 'aprobar' | 'rechazar') => {
    if (nota.trim().length < TEXTO_MINIMO_REEMBOLSO) {
      setFaltaNota(true);
      return;
    }
    setFaltaNota(false);
    setOcupado(que);
    setMensaje(null);
    try {
      await api.pedir('POST', `/reembolsos/${r.id}/${que}`, { nota: nota.trim() });
      const exito = t(idioma, que === 'aprobar' ? 'panel.fin.aprobado' : 'panel.fin.rechazado');
      setNota('');
      if (alCambiar) alCambiar(exito);
      else setMensaje({ tipo: 'exito', texto: exito });
    } catch (e) {
      setMensaje({ tipo: 'peligro', texto: t(idioma, 'panel.errorApi', { codigo: codigoDe(e) }) });
    } finally {
      setOcupado(null);
    }
  };
  const enviar = (e: FormEvent) => e.preventDefault();

  const clases = ['incidencia'];
  if (r.estado === 'pendiente_aprobacion') clases.push('reembolso--pendiente');
  const idNota = `nota-reembolso-${r.id}`;
  return (
    <li className={clases.join(' ')}>
      <h3 className="incidencia__titulo">
        {usd(r.importeCentavos)}
        {' · '}
        {t(idioma, `panel.fin.e_${r.estado}`)}
      </h3>
      <p className="detalle">
        {t(idioma, `panel.fin.o_${r.origen}`)}
        {r.dobleAprobacion && ` · ${t(idioma, 'panel.fin.dobleAprobacion')}`}
        {' · '}
        {t(idioma, 'panel.fin.pedido', { hora: horaCuba(r.creadoEn) })}
        {r.resueltoEn && ` · ${t(idioma, 'panel.fin.resuelto', { hora: horaCuba(r.resueltoEn) })}`}
      </p>
      <p className="detalle">
        {t(idioma, 'panel.fin.solicitud')}: <code>{r.solicitudId}</code>
      </p>
      {r.motivo && (
        <p className="texto-libre">
          <strong>{t(idioma, 'panel.fin.motivo')}:</strong> {r.motivo}
        </p>
      )}
      {r.notaResolucion && (
        <p className="texto-libre">
          <strong>{t(idioma, 'panel.fin.notaResolucion')}:</strong> {r.notaResolucion}
        </p>
      )}
      {decision === 'propio' && <p className="detalle">{t(idioma, 'panel.fin.propio')}</p>}
      {mensaje && <Aviso tipo={mensaje.tipo}>{mensaje.texto}</Aviso>}
      {decision === 'decidir' && (
        <form className="formulario" onSubmit={enviar} noValidate>
          <label className="campo-texto" htmlFor={idNota}>
            {t(idioma, 'panel.fin.notaDecision')}
          </label>
          <textarea
            id={idNota}
            value={nota}
            rows={2}
            maxLength={500}
            aria-invalid={faltaNota ? true : undefined}
            onChange={(e) => setNota(e.target.value)}
          />
          {faltaNota && (
            <p className="error-campo">{t(idioma, 'panel.fin.faltaTexto', { n: TEXTO_MINIMO_REEMBOLSO })}</p>
          )}
          <div className="fila-acciones">
            <Boton variante="primario" onClick={() => void decidir('aprobar')} cargando={ocupado === 'aprobar'}>
              {t(idioma, 'panel.fin.aprobar')}
            </Boton>
            <Boton variante="peligro" onClick={() => void decidir('rechazar')} cargando={ocupado === 'rechazar'}>
              {t(idioma, 'panel.fin.rechazar')}
            </Boton>
          </div>
        </form>
      )}
    </li>
  );
}

/** Pedir un reembolso manual total o parcial. La API decide si se ejecuta ya o espera otra aprobación. */
export function PedirReembolso({ api, idioma, alPedir }: { api: Api; idioma: Idioma; alPedir?: () => void }) {
  const [solicitudId, setSolicitudId] = useState('');
  const [importe, setImporte] = useState('');
  const [motivo, setMotivo] = useState('');
  const [faltan, setFaltan] = useState<string[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);

  const pedir = async (e: FormEvent) => {
    e.preventDefault();
    const c = cuerpoReembolso(solicitudId, importe, motivo);
    if ('faltan' in c) {
      setFaltan(c.faltan);
      return;
    }
    setFaltan([]);
    setOcupado(true);
    setMensaje(null);
    try {
      const r = await api.pedir<{ estado: string; requiereDobleAprobacion: boolean; umbralCentavos: number }>(
        'POST',
        '/reembolsos',
        c.cuerpo,
      );
      const importeTexto = usd(c.cuerpo.importeCentavos);
      setMensaje({
        tipo: r.requiereDobleAprobacion ? 'atencion' : 'exito',
        texto: r.requiereDobleAprobacion
          ? t(idioma, 'panel.fin.pedidoPendiente', { importe: importeTexto, umbral: usd(r.umbralCentavos) })
          : t(idioma, 'panel.fin.pedidoEjecutado', { importe: importeTexto }),
      });
      setImporte('');
      setMotivo('');
      alPedir?.();
    } catch (err) {
      setMensaje({ tipo: 'peligro', texto: t(idioma, 'panel.errorApi', { codigo: codigoDe(err) }) });
    } finally {
      setOcupado(false);
    }
  };

  return (
    <form className="formulario" onSubmit={(e) => void pedir(e)} noValidate aria-labelledby="titulo-pedir-reembolso">
      <h3 id="titulo-pedir-reembolso">{t(idioma, 'panel.fin.pedir')}</h3>
      <Campo
        etiqueta={t(idioma, 'panel.fin.solicitudId')}
        ayuda={t(idioma, 'panel.fin.solicitudAyuda')}
        value={solicitudId}
        autoComplete="off"
        spellCheck={false}
        error={faltan.includes('faltaSolicitud') ? t(idioma, 'panel.fin.faltaSolicitud') : undefined}
        onChange={(e) => setSolicitudId(e.target.value)}
      />
      <Campo
        etiqueta={t(idioma, 'panel.fin.importe')}
        ayuda={t(idioma, 'panel.fin.importeAyuda')}
        value={importe}
        inputMode="decimal"
        autoComplete="off"
        error={faltan.includes('faltaImporte') ? t(idioma, 'panel.fin.faltaImporte') : undefined}
        onChange={(e) => setImporte(e.target.value)}
      />
      <label className="campo-texto">
        {t(idioma, 'panel.fin.motivo')}
        <span className="detalle">{t(idioma, 'panel.fin.motivoAyuda')}</span>
        <textarea
          value={motivo}
          rows={3}
          maxLength={500}
          aria-invalid={faltan.includes('faltaMotivo') ? true : undefined}
          onChange={(e) => setMotivo(e.target.value)}
        />
      </label>
      {faltan.includes('faltaMotivo') && (
        <p className="error-campo">{t(idioma, 'panel.fin.faltaTexto', { n: TEXTO_MINIMO_REEMBOLSO })}</p>
      )}
      {mensaje && <Aviso tipo={mensaje.tipo}>{mensaje.texto}</Aviso>}
      <Boton type="submit" variante="primario" cargando={ocupado}>
        {t(idioma, 'panel.fin.enviar')}
      </Boton>
    </form>
  );
}

/** Cobros en efectivo que la prestadora marcó y el cliente aún no confirmó. */
export function CobrosEfectivo({ api, idioma }: { api: Api; idioma: Idioma }) {
  const [lista, setLista] = useState<CobroEfectivoPendiente[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const cargar = useCallback(() => {
    setCargando(true);
    setError(null);
    api
      .pedir<CobroEfectivoPendiente[]>('GET', '/efectivo/pendientes')
      .then(setLista)
      .catch((e: unknown) => setError(codigoDe(e)))
      .finally(() => setCargando(false));
  }, [api]);
  useEffect(cargar, [cargar]);

  return (
    <section aria-labelledby="titulo-efectivo">
      <h3 id="titulo-efectivo">{t(idioma, 'panel.fin.efectivo')}</h3>
      <p className="detalle">{t(idioma, 'panel.fin.efectivoAyuda')}</p>
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      <Boton variante="secundario" onClick={cargar} cargando={cargando}>
        {t(idioma, 'panel.actualizarAhora')}
      </Boton>
      {!lista && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
      {lista && lista.length === 0 && <p className="vacio">{t(idioma, 'panel.fin.efectivoVacio')}</p>}
      {lista && lista.length > 0 && (
        <ul className="incidencias">
          {lista.map((c) => (
            <li key={c.turnoId} className="incidencia reembolso--pendiente">
              <p>
                {t(idioma, 'panel.fin.efectivoFila', {
                  prestador: c.prestador,
                  importe: c.importeMoneda.toFixed(2),
                  moneda: c.moneda,
                  hora: horaCuba(c.marcadoEn),
                })}
              </p>
              <p className="detalle">
                {t(idioma, 'panel.fin.solicitud')}: <code>{c.solicitudId}</code>
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Pestaña «Finanzas»: reembolsos (lista, pedir, segunda aprobación) y efectivo sin confirmar. */
export function Finanzas({
  api,
  idioma,
  roles,
  usuarioId,
}: {
  api: Api;
  idioma: Idioma;
  roles: readonly string[];
  usuarioId: string;
}) {
  const [filtro, setFiltro] = useState<FiltroReembolsos>('pendiente_aprobacion');
  const [lista, setLista] = useState<Reembolso[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [exito, setExito] = useState<string | null>(null);

  const cargar = useCallback(() => {
    setCargando(true);
    setError(null);
    api
      .pedir<Reembolso[]>('GET', rutaReembolsos(filtro))
      .then(setLista)
      .catch((e: unknown) => setError(codigoDe(e)))
      .finally(() => setCargando(false));
  }, [api, filtro]);
  useEffect(cargar, [cargar]);

  return (
    <section aria-labelledby="titulo-finanzas">
      <h2 id="titulo-finanzas">{t(idioma, 'panel.finanzas')}</h2>
      <p className="detalle">{t(idioma, 'panel.fin.ayuda')}</p>
      <h3>{t(idioma, 'panel.fin.reembolsos')}</h3>
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      {exito && <Aviso tipo="exito">{exito}</Aviso>}
      <div className="fila-acciones">
        <label>
          {t(idioma, 'panel.fin.mostrar')}{' '}
          <select
            value={filtro}
            onChange={(e) => {
              setExito(null);
              setFiltro(e.target.value as FiltroReembolsos);
            }}
          >
            {FILTROS_REEMBOLSOS.map((f) => (
              <option key={f} value={f}>
                {t(idioma, `panel.fin.f_${f}`)}
              </option>
            ))}
          </select>
        </label>
        <Boton variante="secundario" onClick={cargar} cargando={cargando}>
          {t(idioma, 'panel.actualizarAhora')}
        </Boton>
      </div>
      {!lista && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
      {lista && lista.length === 0 && <p className="vacio">{t(idioma, 'panel.fin.vacia')}</p>}
      {lista && lista.length > 0 && (
        <ul className="incidencias" aria-live="polite">
          {lista.map((r) => (
            <FilaReembolso
              key={r.id}
              api={api}
              idioma={idioma}
              reembolso={r}
              roles={roles}
              usuarioId={usuarioId}
              alCambiar={(texto) => {
                setExito(texto);
                cargar();
              }}
            />
          ))}
        </ul>
      )}
      <PedirReembolso api={api} idioma={idioma} alPedir={cargar} />
      {puedeVerEfectivo(roles) && <CobrosEfectivo api={api} idioma={idioma} />}
    </section>
  );
}
