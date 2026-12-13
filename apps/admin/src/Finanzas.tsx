import type { Idioma } from '@e24/config';
import { t } from '@e24/textos';
import { Aviso, Boton, Campo, type TipoAviso } from '@e24/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type Api, ErrorApi } from './api';
import {
  type AlertaOperaciones,
  type CobroEfectivoPendiente,
  type Conciliacion,
  FILTROS_REEMBOLSOS,
  type FilaLiquidacion as DatosLiquidacion,
  type PropuestaLiquidacion,
  type ResultadoLiquidacion,
  anioCertificado,
  estadoLiquidacion,
  puedeLiquidar,
  rutaCertificado,
  rutaComprobante,
  type FiltroReembolsos,
  type Reembolso,
  TEXTO_MINIMO_REEMBOLSO,
  ayerCuba,
  claveAlerta,
  cuerpoRespuestaEfectivo,
  MOTIVO_EFECTIVO,
  rutaRespuestaEfectivo,
  cuerpoReembolso,
  decisionReembolso,
  horaCuba,
  puedeVerConciliacion,
  puedeVerEfectivo,
  rutaConciliar,
  rutaReembolsos,
  textoDiferencia,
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
    <form
      className="formulario formulario--rejilla"
      onSubmit={(e) => void pedir(e)}
      noValidate
      aria-labelledby="titulo-pedir-reembolso"
    >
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

/**
 * Un cobro en efectivo sin confirmar con la respuesta del cliente por teléfono (F1-47): «El cliente
 * confirma» lo cierra (y la comisión pasa a deuda del prestador); «No está conforme» pide el motivo y
 * abre la disputa. La API audita quién respondió.
 */
export function FilaCobroEfectivo({
  idioma,
  cobro: c,
  alResponder,
  ocupado,
}: {
  idioma: Idioma;
  cobro: CobroEfectivoPendiente;
  alResponder?: (turnoId: string, cuerpo: { conforme: boolean; motivo?: string }) => void;
  ocupado?: boolean;
}) {
  const [discrepancia, setDiscrepancia] = useState(false);
  const [motivo, setMotivo] = useState('');
  const cuerpo = cuerpoRespuestaEfectivo(false, motivo);
  const enviarDiscrepancia = (e: FormEvent) => {
    e.preventDefault();
    if (cuerpo && alResponder) alResponder(c.turnoId, cuerpo);
  };
  return (
    <li className="incidencia reembolso--pendiente">
      <p>
        {t(idioma, 'panel.fin.efectivoFila', {
          prestador: c.prestador,
          importe: c.importeMoneda.toFixed(2),
          moneda: c.moneda,
          hora: horaCuba(c.marcadoEn),
        })}
      </p>
      <p className="detalle">
        {t(idioma, 'panel.fin.solicitud')}: <code>{c.solicitudId}</code> · {t(idioma, 'panel.fin.turno')}:{' '}
        <code>{c.turnoId}</code>
      </p>
      {alResponder && !discrepancia && (
        <div className="acciones">
          <Boton onClick={() => alResponder(c.turnoId, { conforme: true })} cargando={ocupado}>
            {t(idioma, 'panel.fin.efectivoConforme')}
          </Boton>
          <Boton variante="secundario" onClick={() => setDiscrepancia(true)} disabled={ocupado}>
            {t(idioma, 'panel.fin.efectivoNoConforme')}
          </Boton>
        </div>
      )}
      {alResponder && discrepancia && (
        <form onSubmit={enviarDiscrepancia}>
          <Campo
            etiqueta={t(idioma, 'panel.fin.efectivoMotivo')}
            ayuda={t(idioma, 'panel.fin.efectivoMotivoAyuda', { min: MOTIVO_EFECTIVO.min, max: MOTIVO_EFECTIVO.max })}
            value={motivo}
            maxLength={MOTIVO_EFECTIVO.max}
            onChange={(e) => setMotivo(e.target.value)}
            required
          />
          <div className="acciones">
            <Boton type="submit" variante="peligro" disabled={!cuerpo} cargando={ocupado}>
              {t(idioma, 'panel.fin.efectivoAbrirDisputa')}
            </Boton>
            <Boton variante="texto" onClick={() => setDiscrepancia(false)}>
              {t(idioma, 'panel.fin.efectivoVolver')}
            </Boton>
          </div>
        </form>
      )}
    </li>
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
  const [respondiendo, setRespondiendo] = useState<string | null>(null);
  const [hecho, setHecho] = useState<string | null>(null);
  const responder = (turnoId: string, cuerpo: { conforme: boolean; motivo?: string }) => {
    setRespondiendo(turnoId);
    setError(null);
    setHecho(null);
    api
      .pedir('POST', rutaRespuestaEfectivo(turnoId), cuerpo)
      .then(() => {
        setHecho(cuerpo.conforme ? 'panel.fin.efectivoConfirmado' : 'panel.fin.efectivoDisputado');
        setLista((l) => (l ? l.filter((c) => c.turnoId !== turnoId) : l));
      })
      .catch((e: unknown) => setError(codigoDe(e)))
      .finally(() => setRespondiendo(null));
  };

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
      {hecho && (
        <Aviso tipo="exito">
          {t(
            idioma,
            hecho === 'panel.fin.efectivoConfirmado' ? 'panel.fin.efectivoConfirmado' : 'panel.fin.efectivoDisputado',
          )}
        </Aviso>
      )}
      {lista && lista.length > 0 && (
        <ul className="incidencias filas-compactas">
          {lista.map((c) => (
            <FilaCobroEfectivo
              key={c.turnoId}
              idioma={idioma}
              cobro={c}
              alResponder={responder}
              ocupado={respondiendo === c.turnoId}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Una alerta sin ver: su tipo en el idioma del panel y la hora; el texto del sistema va tal cual (en español). */
export function FilaAlerta({ idioma, alerta: a }: { idioma: Idioma; alerta: AlertaOperaciones }) {
  return (
    <li className="incidencia reembolso--pendiente">
      <p>
        <strong>
          {'⚠ '}
          {t(idioma, 'panel.fin.alertaFila', { tipo: t(idioma, claveAlerta(a.tipo)), hora: horaCuba(a.creadaEn) })}
        </strong>
      </p>
      <p className="texto-libre">
        <span className="detalle">{t(idioma, 'panel.fin.alertaTextoSistema')}:</span> {a.mensaje}
      </p>
    </li>
  );
}

/** Una conciliación diaria: día, si cuadra, cuántos pagos y cada diferencia en palabras. */
export function FilaConciliacion({ idioma, conciliacion: c }: { idioma: Idioma; conciliacion: Conciliacion }) {
  const clases = ['incidencia'];
  if (c.estado === 'con_diferencias') clases.push('reembolso--pendiente');
  return (
    <li className={clases.join(' ')}>
      <h4 className="incidencia__titulo">
        {t(idioma, 'panel.fin.conciliacionFila', { fecha: c.fecha, proveedor: c.proveedor })}
        {' · '}
        {c.estado === 'cuadra' ? '✓ ' : '⚠ '}
        {t(idioma, c.estado === 'cuadra' ? 'panel.fin.c_cuadra' : 'panel.fin.c_con_diferencias')}
      </h4>
      <p className="detalle">
        {t(idioma, 'panel.fin.revisados', { n: c.revisados, d: c.diferencias })}
        {' · '}
        {t(idioma, 'panel.fin.hecha', { hora: horaCuba(c.creadoEn) })}
      </p>
      {c.detalle.length > 0 && (
        <ul>
          {c.detalle.map((d, i) => {
            const { clave, valores } = textoDiferencia(d);
            return (
              <li key={`${d.pagoId}-${d.tipo}-${i}`}>
                {t(idioma, clave, valores)}{' '}
                <span className="detalle">
                  {t(idioma, 'panel.fin.pago')}: <code>{d.pagoId}</code>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

/** Conciliación con la pasarela (F1-22): alertas sin ver, últimas conciliaciones y repetir un día. */
export function Conciliaciones({ api, idioma, ahora }: { api: Api; idioma: Idioma; ahora?: number }) {
  const [lista, setLista] = useState<Conciliacion[] | null>(null);
  const [alertas, setAlertas] = useState<AlertaOperaciones[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [fecha, setFecha] = useState(() => ayerCuba(ahora));
  const [faltaFecha, setFaltaFecha] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);

  const cargar = useCallback(() => {
    setCargando(true);
    setError(null);
    Promise.all([
      api.pedir<Conciliacion[]>('GET', '/conciliaciones'),
      api.pedir<AlertaOperaciones[]>('GET', '/conciliaciones/alertas'),
    ])
      .then(([c, a]) => {
        setLista(c);
        setAlertas(a);
      })
      .catch((e: unknown) => setError(codigoDe(e)))
      .finally(() => setCargando(false));
  }, [api]);
  useEffect(cargar, [cargar]);

  const repetir = async (e: FormEvent) => {
    e.preventDefault();
    const ruta = rutaConciliar(fecha, ahora);
    if (!ruta) {
      setFaltaFecha(true);
      return;
    }
    setFaltaFecha(false);
    setOcupado(true);
    setMensaje(null);
    try {
      const r = await api.pedir<{ fecha: string; revisados: number; diferencias: number; estado: string }>(
        'POST',
        ruta,
      );
      setMensaje({
        tipo: r.diferencias > 0 ? 'atencion' : 'exito',
        texto: t(idioma, 'panel.fin.conciliado', { fecha: r.fecha, n: r.revisados, d: r.diferencias }),
      });
      cargar();
    } catch (err) {
      setMensaje({ tipo: 'peligro', texto: t(idioma, 'panel.errorApi', { codigo: codigoDe(err) }) });
    } finally {
      setOcupado(false);
    }
  };

  return (
    <section aria-labelledby="titulo-conciliacion">
      <h3 id="titulo-conciliacion">{t(idioma, 'panel.fin.conciliacion')}</h3>
      <p className="detalle">{t(idioma, 'panel.fin.conciliacionAyuda')}</p>
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      <Boton variante="secundario" onClick={cargar} cargando={cargando}>
        {t(idioma, 'panel.actualizarAhora')}
      </Boton>
      {!lista && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
      {alertas && (
        <>
          <h4>{t(idioma, 'panel.fin.alertas')}</h4>
          {alertas.length === 0 ? (
            <p className="vacio">{t(idioma, 'panel.fin.alertasVacio')}</p>
          ) : (
            <ul className="incidencias filas-compactas">
              {alertas.map((a) => (
                <FilaAlerta key={a.id} idioma={idioma} alerta={a} />
              ))}
            </ul>
          )}
        </>
      )}
      {lista && lista.length === 0 && <p className="vacio">{t(idioma, 'panel.fin.conciliacionesVacio')}</p>}
      {lista && lista.length > 0 && (
        <ul className="incidencias filas-compactas" aria-live="polite">
          {lista.map((c) => (
            <FilaConciliacion key={c.id} idioma={idioma} conciliacion={c} />
          ))}
        </ul>
      )}
      <form
        className="formulario formulario--rejilla"
        onSubmit={(e) => void repetir(e)}
        noValidate
        aria-labelledby="titulo-repetir"
      >
        <h4 id="titulo-repetir">{t(idioma, 'panel.fin.repetir')}</h4>
        <Campo
          etiqueta={t(idioma, 'panel.fin.fecha')}
          ayuda={t(idioma, 'panel.fin.repetirAyuda')}
          type="date"
          value={fecha}
          error={faltaFecha ? t(idioma, 'panel.fin.faltaFecha') : undefined}
          onChange={(e) => setFecha(e.target.value)}
        />
        {mensaje && <Aviso tipo={mensaje.tipo}>{mensaje.texto}</Aviso>}
        <Boton type="submit" variante="primario" cargando={ocupado}>
          {t(idioma, 'panel.fin.repetirBoton')}
        </Boton>
      </form>
    </section>
  );
}

/** Guarda un PDF con un enlace de objeto (un enlace directo no llevaría la sesión). */
function guardarArchivo(blob: Blob, nombre: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Un prestador en la liquidación de la semana: saldos en palabras, liquidar con confirmación y sus PDF. */
export function FilaLiquidacion({
  api,
  idioma,
  fila: f,
  ahora,
  alLiquidar,
}: {
  api: Api;
  idioma: Idioma;
  fila: DatosLiquidacion;
  ahora?: number;
  /** Tras pagar, con el mensaje: la lista se vuelve a pedir. */
  alLiquidar?: (texto: string, tipo: TipoAviso) => void;
}) {
  const [confirmando, setConfirmando] = useState(false);
  const [ocupado, setOcupado] = useState<'liquidar' | 'comprobante' | 'certificado' | null>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const nombre = f.nombre ?? t(idioma, 'panel.fin.sinNombre');
  const estado = estadoLiquidacion(f);
  const anio = anioCertificado(ahora);
  const clases = ['incidencia'];
  if (estado === 'liquidable') clases.push('reembolso--pendiente');

  const liquidar = async () => {
    setOcupado('liquidar');
    setMensaje(null);
    try {
      const r = await api.pedir<ResultadoLiquidacion>('POST', '/liquidaciones', { prestadorId: f.prestadorId });
      setConfirmando(false);
      const texto = r.repetida
        ? t(idioma, 'panel.fin.liquidadoRepetida', { nombre })
        : r.pagado === 0 && r.compensado === 0
          ? t(idioma, 'panel.fin.liquidadoNada', { nombre })
          : t(idioma, 'panel.fin.liquidado', { nombre, pagado: usd(r.pagado), compensado: usd(r.compensado) });
      const tipo: TipoAviso = r.repetida || r.pagado === 0 ? 'atencion' : 'exito';
      if (alLiquidar) alLiquidar(texto, tipo);
      else setMensaje({ tipo, texto });
    } catch (e) {
      setMensaje({ tipo: 'peligro', texto: t(idioma, 'panel.errorApi', { codigo: codigoDe(e) }) });
    } finally {
      setOcupado(null);
    }
  };

  const bajar = async (que: 'comprobante' | 'certificado') => {
    setOcupado(que);
    setMensaje(null);
    try {
      const ruta =
        que === 'comprobante' && f.asientoId
          ? rutaComprobante(f.asientoId, idioma)
          : rutaCertificado(f.prestadorId, anio, idioma);
      const archivo =
        que === 'comprobante' && f.asientoId
          ? `comprobante-${f.asientoId.slice(0, 8)}.pdf`
          : `certificado-ingresos-${anio}-${f.prestadorId.slice(0, 8)}.pdf`;
      guardarArchivo(await api.descargar(ruta), archivo);
      setMensaje({ tipo: 'exito', texto: t(idioma, 'panel.fin.descargado', { archivo }) });
    } catch (e) {
      setMensaje({ tipo: 'peligro', texto: t(idioma, 'panel.errorApi', { codigo: codigoDe(e) }) });
    } finally {
      setOcupado(null);
    }
  };

  return (
    <li className={clases.join(' ')}>
      <h4 className="incidencia__titulo">
        {nombre}
        {' · '}
        {estado === 'hecha' ? '✓ ' : ''}
        {estado === 'liquidable'
          ? `${t(idioma, 'panel.fin.l_liquidable')}: ${usd(f.liquidable)}`
          : t(idioma, estado === 'hecha' ? 'panel.fin.l_hecha' : 'panel.fin.l_nada')}
      </h4>
      <p className="detalle">
        {t(idioma, 'panel.fin.l_porPagar')}: {usd(f.porPagar)}
        {' · '}
        {t(idioma, 'panel.fin.l_retenido')}: {usd(f.retenido)}
        {' · '}
        {t(idioma, 'panel.fin.l_disponible')}: {usd(f.disponible)}
        {' · '}
        {t(idioma, 'panel.fin.l_deuda')}: {usd(f.deuda)}
      </p>
      {mensaje && <Aviso tipo={mensaje.tipo}>{mensaje.texto}</Aviso>}
      {estado === 'liquidable' && !confirmando && (
        <Boton variante="primario" onClick={() => setConfirmando(true)}>
          {t(idioma, 'panel.fin.liquidar', { importe: usd(f.liquidable) })}
        </Boton>
      )}
      {estado === 'liquidable' && confirmando && (
        <div role="group" aria-label={t(idioma, 'panel.fin.liquidar', { importe: usd(f.liquidable) })}>
          <p>
            <strong>{t(idioma, 'panel.fin.confirmarLiquidar', { importe: usd(f.liquidable), nombre })}</strong>
          </p>
          <div className="fila-acciones">
            <Boton variante="primario" onClick={() => void liquidar()} cargando={ocupado === 'liquidar'}>
              {t(idioma, 'panel.fin.confirmar')}
            </Boton>
            <Boton variante="secundario" onClick={() => setConfirmando(false)} disabled={ocupado === 'liquidar'}>
              {t(idioma, 'panel.fin.noLiquidar')}
            </Boton>
          </div>
        </div>
      )}
      <div className="fila-acciones">
        {f.asientoId && (
          <Boton variante="secundario" onClick={() => void bajar('comprobante')} cargando={ocupado === 'comprobante'}>
            {t(idioma, 'panel.fin.comprobante')}
          </Boton>
        )}
        <Boton variante="secundario" onClick={() => void bajar('certificado')} cargando={ocupado === 'certificado'}>
          {t(idioma, 'panel.fin.certificado', { anio })}
        </Boton>
      </div>
    </li>
  );
}

/** Liquidación semanal asistida (F1-22): la propuesta de la semana y pagar uno a uno. */
export function Liquidaciones({ api, idioma, ahora }: { api: Api; idioma: Idioma; ahora?: number }) {
  const [propuesta, setPropuesta] = useState<PropuestaLiquidacion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const cargar = useCallback(() => {
    setCargando(true);
    setError(null);
    api
      .pedir<PropuestaLiquidacion>('GET', '/liquidaciones/propuesta')
      .then(setPropuesta)
      .catch((e: unknown) => setError(codigoDe(e)))
      .finally(() => setCargando(false));
  }, [api]);
  useEffect(cargar, [cargar]);

  return (
    <section aria-labelledby="titulo-liquidaciones">
      <h3 id="titulo-liquidaciones">{t(idioma, 'panel.fin.liquidaciones')}</h3>
      <p className="detalle">{t(idioma, 'panel.fin.liquidacionesAyuda')}</p>
      {propuesta && <p>{t(idioma, 'panel.fin.semana', { semana: propuesta.semana })}</p>}
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      {mensaje && <Aviso tipo={mensaje.tipo}>{mensaje.texto}</Aviso>}
      <Boton variante="secundario" onClick={cargar} cargando={cargando}>
        {t(idioma, 'panel.actualizarAhora')}
      </Boton>
      {!propuesta && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
      {propuesta && propuesta.prestadores.length === 0 && (
        <p className="vacio">{t(idioma, 'panel.fin.liquidacionesVacio')}</p>
      )}
      {propuesta && propuesta.prestadores.length > 0 && (
        <ul className="incidencias filas-compactas" aria-live="polite">
          {propuesta.prestadores.map((f) => (
            <FilaLiquidacion
              key={f.prestadorId}
              api={api}
              idioma={idioma}
              fila={f}
              ahora={ahora}
              alLiquidar={(texto, tipo) => {
                setMensaje({ tipo, texto });
                cargar();
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Pestaña «Finanzas»: reembolsos (lista, pedir, segunda aprobación), efectivo sin confirmar, conciliación y liquidaciones. */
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
        <ul className="incidencias filas-compactas" aria-live="polite">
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
      {puedeVerConciliacion(roles) && <Conciliaciones api={api} idioma={idioma} />}
      {puedeLiquidar(roles) && <Liquidaciones api={api} idioma={idioma} />}
    </section>
  );
}
