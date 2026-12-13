import type { Idioma } from '@e24/config';
import { type ClaveTexto, t } from '@e24/textos';
import { Aviso, Boton, Campo, Selector, Tarjeta } from '@e24/ui';
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { type Api, ErrorApi } from './api';
import { FilaIncidencia } from './Incidencias';
import {
  type FormularioAlta,
  type IncidenciaResumen,
  MOTIVO_NO_PRESENTADO,
  SEGUNDOS_REFRESCO,
  altaVacia,
  cuerpoAlta,
  cuerpoNoPresentado,
  grupoEstado,
  horaCuba,
  relativo,
  rutaNoPresentado,
  usd,
} from './logica';

export interface FilaTurno {
  turnoId?: string;
  solicitudId: string;
  servicio: string;
  modalidad: string;
  municipio: string;
  urgente: boolean;
  estado: string;
  inicio: string | null;
  paciente: string;
  telefonoCliente: string | null;
  minutosTarde?: number;
  escaladoEn?: string;
  motivoEscalado?: string | null;
}

export interface DatosMonitor {
  generado: string;
  sinAsignar: FilaTurno[];
  sinConfirmar: FilaTurno[];
  checkinTardio: FilaTurno[];
  llamadasPendientes: FilaTurno[];
  incidenciasAbiertas: { disponible: boolean; elementos: IncidenciaResumen[] };
  /** Alertas de operaciones sin ver (SOS, incidencia crítica, retraso de check-in), desde F1-47. */
  alertas?: AlertaOperacion[];
  /** Turnos escalados a la coordinación sin cubrir (F1-47). */
  escalados?: FilaTurno[];
}

export interface FilaSustitucion {
  id: string;
  turnoId: string;
  solicitudId: string;
  causa: 'sin_confirmacion' | 'no_presentado' | 'cancelacion_prestador';
  motivo: string | null;
  justificada: boolean;
  iniciadaEn: string;
  plazoHasta: string;
  cubiertaEn: string | null;
  saliente: string;
  entrante: string | null;
  inicio: string;
  escaladoEn: string | null;
}

/** Lista de sustituciones (abiertas primero) con el turno y la solicitud para buscarlos o asignar a mano. */
export function VistaSustituciones({ filas, idioma }: { filas: FilaSustitucion[]; idioma: Idioma }) {
  if (!filas.length) return <p className="vacio">{t(idioma, 'panel.sust.vacia')}</p>;
  return (
    <ul className="lista-monitor">
      {filas.map((f) => (
        <li key={f.id} className={f.cubiertaEn ? 'fila-monitor' : 'fila-monitor sustitucion--abierta'}>
          <div>
            <strong>{t(idioma, `panel.sust.c_${f.causa}`)}</strong>
            {' · '}
            {f.entrante
              ? t(idioma, 'panel.sust.cambio', { saliente: f.saliente, entrante: f.entrante })
              : t(idioma, 'panel.sust.sinEntrante', { saliente: f.saliente })}
            {' · '}
            {t(idioma, f.justificada ? 'panel.sust.justificada' : 'panel.sust.penaliza')}
          </div>
          <div className="detalle">
            {t(idioma, 'panel.inicio')}: {horaCuba(f.inicio)} ({relativo(f.inicio, idioma)}){' · '}
            {f.cubiertaEn
              ? t(idioma, 'panel.sust.cubierta', { hora: horaCuba(f.cubiertaEn) })
              : f.escaladoEn
                ? t(idioma, 'panel.sust.escalada', { hora: horaCuba(f.escaladoEn) })
                : t(idioma, 'panel.sust.plazo', { hora: horaCuba(f.plazoHasta) })}
          </div>
          <div className="detalle">
            {t(idioma, 'panel.fin.turno')}: <code>{f.turnoId}</code> · {t(idioma, 'panel.fin.solicitud')}:{' '}
            <code>{f.solicitudId}</code>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Sustituciones (F1-47): solo abiertas o todas, con «Actualizar ahora». */
export function Sustituciones({ api, idioma }: { api: Api; idioma: Idioma }) {
  const [soloAbiertas, setSoloAbiertas] = useState(true);
  const [filas, setFilas] = useState<FilaSustitucion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cargar = useCallback(() => {
    api
      .pedir<FilaSustitucion[]>('GET', `/sustituciones${soloAbiertas ? '?abiertas=1' : ''}`)
      .then((f) => {
        setFilas(f);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof ErrorApi ? e.codigo : 'desconocido'));
  }, [api, soloAbiertas]);
  useEffect(cargar, [cargar]);
  return (
    <section aria-labelledby="titulo-sustituciones">
      <h3 id="titulo-sustituciones">{t(idioma, 'panel.sust.titulo')}</h3>
      <p className="detalle">{t(idioma, 'panel.sust.ayuda')}</p>
      <Selector
        etiqueta={t(idioma, 'panel.inc.mostrar')}
        value={soloAbiertas ? 'abiertas' : 'todas'}
        onChange={(e) => setSoloAbiertas(e.target.value === 'abiertas')}
        opciones={[
          { valor: 'abiertas', etiqueta: t(idioma, 'panel.sust.abiertas') },
          { valor: 'todas', etiqueta: t(idioma, 'panel.sust.todas') },
        ]}
      />
      <Boton variante="texto" onClick={cargar}>
        {t(idioma, 'panel.actualizarAhora')}
      </Boton>
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      {!filas && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
      {filas && <VistaSustituciones filas={filas} idioma={idioma} />}
    </section>
  );
}

export interface AlertaOperacion {
  id: string;
  tipo: string;
  referencia: string;
  mensaje: string;
  creadaEn: string;
}

const TIPOS_ALERTA_CONOCIDOS = ['sos', 'incidencia_critica', 'retraso_checkin', 'conciliacion'];

/** Nombre del tipo de alerta en palabras (no solo con color). */
export function textoTipoAlerta(idioma: Idioma, tipo: string): string {
  return TIPOS_ALERTA_CONOCIDOS.includes(tipo) ? t(idioma, `panel.alerta.t_${tipo}` as ClaveTexto) : tipo;
}

/** Alertas sin ver, con «Marcar vista» en cada una (la API audita quién y cuándo). */
export function VistaAlertas({
  alertas,
  idioma,
  alMarcar,
  marcando,
}: {
  alertas: AlertaOperacion[];
  idioma: Idioma;
  alMarcar?: (id: string) => void;
  marcando?: string | null;
}) {
  return (
    <Tarjeta
      titulo={`${t(idioma, 'panel.alerta.titulo')} (${alertas.length})`}
      nivel={3}
      className={alertas.length ? 'grupo grupo--activo grupo--alertas' : 'grupo grupo--alertas'}
    >
      {alertas.length === 0 ? (
        <p className="vacio">{t(idioma, 'panel.alerta.vacia')}</p>
      ) : (
        <ul className="lista-monitor">
          {alertas.map((a) => (
            <li key={a.id} className={`fila-monitor alerta alerta--${a.tipo}`}>
              <div>
                <span className={a.tipo === 'sos' ? 'etiqueta etiqueta--urgente' : 'etiqueta'}>
                  {textoTipoAlerta(idioma, a.tipo)}
                </span>{' '}
                {a.mensaje}
              </div>
              <div className="detalle">
                {t(idioma, 'panel.alerta.creada', {
                  hora: horaCuba(a.creadaEn),
                  relativo: relativo(a.creadaEn, idioma),
                })}
                {alMarcar && (
                  <>
                    {' '}
                    <Boton
                      variante="secundario"
                      disabled={marcando === a.id}
                      onClick={() => alMarcar(a.id)}
                      aria-label={t(idioma, 'panel.alerta.marcarDe', { tipo: textoTipoAlerta(idioma, a.tipo) })}
                    >
                      {t(idioma, 'panel.alerta.marcar')}
                    </Boton>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Tarjeta>
  );
}

export interface FilaCola extends Omit<FilaTurno, 'solicitudId'> {
  id: string;
  formaPago: string;
  precioCentavos: number;
  turnos: number;
  turnosSinAsignar: number;
}

const estadoLegible = (e: string) => e.replace(/_/g, ' ');

/**
 * «Marcar no presentado» en un check-in tardío (F1-47, solo coordinación): pide el motivo (5 a 500
 * caracteres) y lo confirma. La API abre la sustitución urgente, penaliza y lo audita.
 */
export function NoPresentado({
  idioma,
  turnoId,
  alMarcar,
  ocupado,
}: {
  idioma: Idioma;
  turnoId: string;
  alMarcar: (turnoId: string, cuerpo: { motivo: string }) => void;
  ocupado?: boolean;
}) {
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState('');
  const cuerpo = cuerpoNoPresentado(motivo);
  if (!abierto)
    return (
      <div className="acciones">
        <Boton variante="secundario" onClick={() => setAbierto(true)}>
          {t(idioma, 'panel.noPresentado.boton')}
        </Boton>
      </div>
    );
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (cuerpo) alMarcar(turnoId, cuerpo);
      }}
    >
      <Campo
        etiqueta={t(idioma, 'panel.noPresentado.motivo')}
        ayuda={t(idioma, 'panel.noPresentado.ayuda', { min: MOTIVO_NO_PRESENTADO.min, max: MOTIVO_NO_PRESENTADO.max })}
        value={motivo}
        maxLength={MOTIVO_NO_PRESENTADO.max}
        onChange={(e) => setMotivo(e.target.value)}
        required
      />
      <div className="acciones">
        <Boton type="submit" variante="peligro" disabled={!cuerpo} cargando={ocupado}>
          {t(idioma, 'panel.noPresentado.confirmar')}
        </Boton>
        <Boton variante="texto" onClick={() => setAbierto(false)}>
          {t(idioma, 'panel.noPresentado.volver')}
        </Boton>
      </div>
    </form>
  );
}

export type PedirCodigo = (turnoId: string, regenerar: boolean) => Promise<string>;

/**
 * Código de llegada de un turno asignado o confirmado (F1-47, coordinación y administración): «Ver el
 * código» para dictarlo al cliente y «Generar uno nuevo» si se bloqueó o se perdió (el anterior deja de
 * valer). La API audita cada consulta del personal.
 */
export function CodigoLlegada({ idioma, turnoId, alPedir }: { idioma: Idioma; turnoId: string; alPedir: PedirCodigo }) {
  const [codigo, setCodigo] = useState<string | null>(null);
  const [regenerado, setRegenerado] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pedir = (regenerar: boolean) => {
    setCargando(true);
    setError(null);
    alPedir(turnoId, regenerar)
      .then((c) => {
        setCodigo(c);
        setRegenerado(regenerar);
      })
      .catch((e: unknown) => setError(e instanceof ErrorApi ? e.codigo : 'desconocido'))
      .finally(() => setCargando(false));
  };
  return (
    <div className="acciones">
      {codigo ? (
        <span role="status">
          {t(idioma, regenerado ? 'panel.codigo.nuevo' : 'panel.codigo.actual')}{' '}
          <strong className="codigo-llegada">{codigo}</strong>
        </span>
      ) : (
        <Boton variante="texto" onClick={() => pedir(false)} cargando={cargando}>
          {t(idioma, 'panel.codigo.ver')}
        </Boton>
      )}
      <Boton variante="texto" onClick={() => pedir(true)} cargando={cargando}>
        {t(idioma, 'panel.codigo.regenerar')}
      </Boton>
      {error && <span className="detalle">{t(idioma, 'panel.errorApi', { codigo: error })}</span>}
    </div>
  );
}

function Fila({ f, idioma, extra, children }: { f: FilaTurno; idioma: Idioma; extra?: string; children?: ReactNode }) {
  return (
    <li className="fila-monitor">
      <div>
        {f.urgente && <span className="etiqueta etiqueta--urgente">{t(idioma, 'panel.urgente')}</span>}
        <strong>{f.paciente}</strong> · {f.servicio} · {f.modalidad} · {f.municipio}
      </div>
      <div className="detalle">
        {f.inicio && (
          <>
            {horaCuba(f.inicio)} ({relativo(f.inicio, idioma)})
          </>
        )}
        {' · '}
        {estadoLegible(f.estado)}
        {f.telefonoCliente && (
          <>
            {' · '}
            <a href={`tel:${f.telefonoCliente}`}>{f.telefonoCliente}</a>
          </>
        )}
        {extra && (
          <>
            {' '}
            · <strong>{extra}</strong>
          </>
        )}
      </div>
      {children}
    </li>
  );
}

function Grupo({
  titulo,
  filas,
  idioma,
  extra,
  accion,
}: {
  titulo: string;
  filas: FilaTurno[];
  idioma: Idioma;
  extra?: (f: FilaTurno) => string | undefined;
  accion?: (f: FilaTurno) => ReactNode;
}) {
  return (
    <Tarjeta
      titulo={`${titulo} (${filas.length})`}
      nivel={3}
      className={filas.length ? 'grupo grupo--activo' : 'grupo'}
    >
      {filas.length === 0 ? (
        <p className="vacio">{t(idioma, 'panel.nadaAqui')}</p>
      ) : (
        <ul className="lista-monitor">
          {filas.map((f) => (
            <Fila key={f.turnoId ?? f.solicitudId} f={f} idioma={idioma} extra={extra?.(f)}>
              {accion?.(f)}
            </Fila>
          ))}
        </ul>
      )}
    </Tarjeta>
  );
}

/** Vista del monitor (sin estado propio: se puede pintar en pruebas con datos fijos). */
export function VistaMonitor({
  datos,
  idioma,
  alMarcarAlerta,
  marcando,
  alNoPresentado,
  alPedirCodigo,
}: {
  datos: DatosMonitor;
  idioma: Idioma;
  alMarcarAlerta?: (id: string) => void;
  marcando?: string | null;
  /** Solo para coordinación: marca un check-in tardío como no presentado. */
  alNoPresentado?: (turnoId: string, cuerpo: { motivo: string }) => void;
  /** Coordinación y administración: ver o regenerar el código de llegada. */
  alPedirCodigo?: PedirCodigo;
}) {
  const codigo = (f: FilaTurno) =>
    alPedirCodigo && f.turnoId ? <CodigoLlegada idioma={idioma} turnoId={f.turnoId} alPedir={alPedirCodigo} /> : null;
  const incidencias = datos.incidenciasAbiertas.elementos;
  return (
    <div className="monitor">
      {datos.alertas && (
        <VistaAlertas alertas={datos.alertas} idioma={idioma} alMarcar={alMarcarAlerta} marcando={marcando} />
      )}
      <Grupo
        titulo={t(idioma, 'panel.checkinTardio')}
        filas={datos.checkinTardio}
        idioma={idioma}
        extra={(f) =>
          f.minutosTarde !== undefined ? t(idioma, 'panel.tarde', { minutos: f.minutosTarde }) : undefined
        }
        accion={(f) => (
          <>
            {codigo(f)}
            {alNoPresentado && f.turnoId && (
              <NoPresentado
                idioma={idioma}
                turnoId={f.turnoId}
                alMarcar={alNoPresentado}
                ocupado={marcando === f.turnoId}
              />
            )}
          </>
        )}
      />
      {datos.escalados && (
        <Grupo
          titulo={t(idioma, 'panel.escalados')}
          filas={datos.escalados}
          idioma={idioma}
          extra={(f) => f.motivoEscalado ?? undefined}
          accion={(f) =>
            f.turnoId ? (
              <div className="detalle">
                {t(idioma, 'panel.fin.turno')}: <code>{f.turnoId}</code> · {t(idioma, 'panel.fin.solicitud')}:{' '}
                <code>{f.solicitudId}</code> · {t(idioma, 'panel.escaladosAyuda')}
              </div>
            ) : null
          }
        />
      )}
      <Grupo titulo={t(idioma, 'panel.sinAsignar')} filas={datos.sinAsignar} idioma={idioma} />
      <Grupo titulo={t(idioma, 'panel.sinConfirmar')} filas={datos.sinConfirmar} idioma={idioma} accion={codigo} />
      <Grupo titulo={t(idioma, 'panel.llamadasPendientes')} filas={datos.llamadasPendientes} idioma={idioma} />
      <Tarjeta
        titulo={
          datos.incidenciasAbiertas.disponible
            ? `${t(idioma, 'panel.incidenciasAbiertas')} (${incidencias.length})`
            : t(idioma, 'panel.incidenciasAbiertas')
        }
        nivel={3}
        className={incidencias.length ? 'grupo grupo--activo' : 'grupo'}
      >
        {!datos.incidenciasAbiertas.disponible ? (
          <p className="vacio">{t(idioma, 'panel.incidenciasPronto')}</p>
        ) : incidencias.length === 0 ? (
          <p className="vacio">{t(idioma, 'panel.nadaAqui')}</p>
        ) : (
          <>
            <ul className="incidencias">
              {incidencias.map((i) => (
                <FilaIncidencia key={i.id} idioma={idioma} incidencia={i} />
              ))}
            </ul>
            <p className="detalle">{t(idioma, 'panel.alerta.verEnIncidencias')}</p>
          </>
        )}
      </Tarjeta>
    </div>
  );
}

/** Monitor en «tiempo real»: se refresca cada 20 s mientras la pestaña está visible (D-37). */
export function Monitor({ api, idioma, roles = [] }: { api: Api; idioma: Idioma; roles?: readonly string[] }) {
  const [datos, setDatos] = useState<DatosMonitor | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [marcando, setMarcando] = useState<string | null>(null);
  const cargar = useCallback(() => {
    api
      .pedir<DatosMonitor>('GET', '/panel/monitor')
      .then((d) => {
        setDatos(d);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof ErrorApi ? e.codigo : 'desconocido'));
  }, [api]);

  const marcarVista = useCallback(
    (id: string) => {
      setMarcando(id);
      api
        .pedir('POST', `/panel/alertas/${encodeURIComponent(id)}/vista`)
        .then(() => {
          setDatos((d) => (d ? { ...d, alertas: (d.alertas ?? []).filter((a) => a.id !== id) } : d));
          setError(null);
        })
        .catch((e: unknown) => setError(e instanceof ErrorApi ? e.codigo : 'desconocido'))
        .finally(() => setMarcando(null));
    },
    [api],
  );

  const [hecho, setHecho] = useState<string | null>(null);
  const marcarNoPresentado = useCallback(
    (turnoId: string, cuerpo: { motivo: string }) => {
      setMarcando(turnoId);
      setHecho(null);
      api
        .pedir('POST', rutaNoPresentado(turnoId), cuerpo)
        .then(() => {
          setHecho(turnoId);
          setError(null);
          cargar();
        })
        .catch((e: unknown) => setError(e instanceof ErrorApi ? e.codigo : 'desconocido'))
        .finally(() => setMarcando(null));
    },
    [api, cargar],
  );
  const esCoordinacion = roles.includes('coordinador');
  const veCodigo = esCoordinacion || roles.includes('administrador');
  const pedirCodigo = useCallback<PedirCodigo>(
    (turnoId, regenerar) =>
      api
        .pedir<{ codigo: string }>(
          'GET',
          `/turnos/${encodeURIComponent(turnoId)}/codigo-checkin${regenerar ? '?regenerar=1' : ''}`,
        )
        .then((r) => r.codigo),
    [api],
  );

  useEffect(() => {
    cargar();
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') cargar();
    }, SEGUNDOS_REFRESCO * 1000);
    const alVolver = () => document.visibilityState === 'visible' && cargar();
    document.addEventListener('visibilitychange', alVolver);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', alVolver);
    };
  }, [cargar]);

  return (
    <section aria-labelledby="titulo-monitor">
      <h2 id="titulo-monitor">{t(idioma, 'panel.monitor')}</h2>
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      {datos && (
        <p role="status" className="detalle">
          {t(idioma, 'panel.actualizado', { hora: horaCuba(datos.generado).slice(6), segundos: SEGUNDOS_REFRESCO })}{' '}
          <Boton variante="texto" onClick={cargar}>
            {t(idioma, 'panel.actualizarAhora')}
          </Boton>
        </p>
      )}
      {!datos && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
      {hecho && <Aviso tipo="exito">{t(idioma, 'panel.noPresentado.hecho')}</Aviso>}
      {datos && (
        <VistaMonitor
          datos={datos}
          idioma={idioma}
          alMarcarAlerta={marcarVista}
          marcando={marcando}
          alNoPresentado={esCoordinacion ? marcarNoPresentado : undefined}
          alPedirCodigo={veCodigo ? pedirCodigo : undefined}
        />
      )}
      <Sustituciones api={api} idioma={idioma} />
    </section>
  );
}

const ESTADOS_FILTRO = [
  'pendiente_pago',
  'buscando',
  'ofertada',
  'asignada',
  'confirmada',
  'en_curso',
  'sin_cobertura',
  'en_disputa',
  'completada',
  'cancelada_cliente',
  'cancelada_plataforma',
];

export function VistaCola({
  filas,
  idioma,
  alVerAsignacion,
}: {
  filas: FilaCola[];
  idioma: Idioma;
  alVerAsignacion?: (solicitudId: string) => void;
}) {
  if (!filas.length) return <p className="vacio">{t(idioma, 'panel.colaVacia')}</p>;
  return (
    <div className="tabla-envoltura">
      <table className="tabla">
        <thead>
          <tr>
            <th scope="col">{t(idioma, 'panel.inicio')}</th>
            <th scope="col">{t(idioma, 'panel.paciente')}</th>
            <th scope="col">{t(idioma, 'panel.servicio')}</th>
            <th scope="col">{t(idioma, 'panel.zona')}</th>
            <th scope="col">{t(idioma, 'panel.filtrarEstado')}</th>
            <th scope="col">{t(idioma, 'panel.precio')}</th>
            <th scope="col">{t(idioma, 'panel.telefono')}</th>
            {alVerAsignacion && <th scope="col">{t(idioma, 'panel.asignacion')}</th>}
          </tr>
        </thead>
        <tbody>
          {filas.map((s) => (
            <tr key={s.id}>
              <td>
                {s.urgente && <span className="etiqueta etiqueta--urgente">{t(idioma, 'panel.urgente')}</span>}{' '}
                {s.inicio ? horaCuba(s.inicio) : '—'}
              </td>
              <td>{s.paciente}</td>
              <td>
                {s.servicio} · {s.modalidad}
                {s.turnosSinAsignar > 0 && s.turnos > 1 && (
                  <div className="detalle">
                    {t(idioma, 'panel.turnosSinAsignar', { n: s.turnosSinAsignar, total: s.turnos })}
                  </div>
                )}
              </td>
              <td>{s.municipio}</td>
              <td>
                <span className={`e24-chip estado-panel estado-panel--${grupoEstado(s.estado)}`}>
                  {estadoLegible(s.estado)}
                </span>
              </td>
              <td>
                {usd(s.precioCentavos)} · {s.formaPago}
              </td>
              <td>{s.telefonoCliente && <a href={`tel:${s.telefonoCliente}`}>{s.telefonoCliente}</a>}</td>
              {alVerAsignacion && (
                <td>
                  <Boton variante="texto" onClick={() => alVerAsignacion(s.id)}>
                    {t(idioma, 'panel.verAsignacion')}
                  </Boton>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Cola({
  api,
  idioma,
  alVerAsignacion,
}: {
  api: Api;
  idioma: Idioma;
  alVerAsignacion?: (solicitudId: string) => void;
}) {
  const [estado, setEstado] = useState('');
  const [filas, setFilas] = useState<FilaCola[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setFilas(null);
    api
      .pedir<FilaCola[]>('GET', `/panel/cola${estado ? `?estado=${estado}` : ''}`)
      .then(setFilas)
      .catch((e: unknown) => setError(e instanceof ErrorApi ? e.codigo : 'desconocido'));
  }, [api, estado]);
  return (
    <section aria-labelledby="titulo-cola">
      <h2 id="titulo-cola">{t(idioma, 'panel.cola')}</h2>
      <Selector
        etiqueta={t(idioma, 'panel.filtrarEstado')}
        value={estado}
        onChange={(e) => setEstado(e.target.value)}
        opciones={[
          { valor: '', etiqueta: t(idioma, 'panel.todosActivos') },
          ...ESTADOS_FILTRO.map((v) => ({ valor: v, etiqueta: estadoLegible(v) })),
        ]}
      />
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      {!filas && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
      {filas && <VistaCola filas={filas} idioma={idioma} alVerAsignacion={alVerAsignacion} />}
    </section>
  );
}

interface ClienteEncontrado {
  id: string;
  telefono: string | null;
  email: string | null;
  pacientes: Array<{ id: string; nombre: string }>;
}

/** Alta de una solicitud por teléfono en nombre del cliente (solo coordinación). */
export function AltaTelefono({ api, idioma }: { api: Api; idioma: Idioma }) {
  const [busqueda, setBusqueda] = useState('');
  const [cliente, setCliente] = useState<ClienteEncontrado | null>(null);
  const [f, setF] = useState<FormularioAlta>(altaVacia());
  const [faltan, setFaltan] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creada, setCreada] = useState<{ estado: string; precio: { totalCentavos: number } } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const cambiar = <K extends keyof FormularioAlta>(k: K, v: FormularioAlta[K]) => setF((p) => ({ ...p, [k]: v }));

  const buscar = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setCliente(null);
    setCreada(null);
    try {
      const c = await api.pedir<ClienteEncontrado>('POST', '/panel/clientes/buscar', { destino: busqueda });
      setCliente(c);
      setF(altaVacia(c.id, c.pacientes[0]?.id ?? ''));
    } catch (err) {
      setError(
        err instanceof ErrorApi && err.estado === 404
          ? 'cliente_no_encontrado'
          : err instanceof ErrorApi
            ? err.codigo
            : 'desconocido',
      );
    }
  };

  const crear = async (e: FormEvent) => {
    e.preventDefault();
    const r = cuerpoAlta(f);
    if ('faltan' in r) {
      setFaltan(r.faltan);
      return;
    }
    setFaltan([]);
    setError(null);
    setOcupado(true);
    try {
      setCreada(await api.pedir('POST', '/panel/solicitudes', r.cuerpo));
    } catch (err) {
      setError(err instanceof ErrorApi ? err.codigo : 'desconocido');
    } finally {
      setOcupado(false);
    }
  };

  const campo = (k: keyof FormularioAlta, etiqueta: ClaveTexto, extra: object = {}) => (
    <Campo
      etiqueta={t(idioma, etiqueta)}
      value={f[k]}
      onChange={(e) => cambiar(k, e.target.value as never)}
      {...extra}
    />
  );

  return (
    <section aria-labelledby="titulo-alta">
      <h2 id="titulo-alta">{t(idioma, 'panel.altaTelefono')}</h2>
      <form onSubmit={buscar} className="formulario formulario--fila">
        <Campo
          etiqueta={t(idioma, 'panel.buscarCliente')}
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          required
        />
        <Boton type="submit" variante="secundario">
          {t(idioma, 'panel.buscar')}
        </Boton>
      </form>
      {error === 'cliente_no_encontrado' ? (
        <Aviso tipo="atencion">{t(idioma, 'panel.clienteNoEncontrado')}</Aviso>
      ) : (
        error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>
      )}
      {creada && (
        <Aviso tipo="exito">
          {t(idioma, 'panel.creada', {
            estado: estadoLegible(creada.estado),
            precio: usd(creada.precio.totalCentavos),
          })}{' '}
          {creada.estado === 'pendiente_pago' && t(idioma, 'panel.creadaTarjeta')}
        </Aviso>
      )}
      {cliente && cliente.pacientes.length === 0 && (
        <Aviso tipo="atencion">{t(idioma, 'panel.clienteSinPacientes')}</Aviso>
      )}
      {cliente && cliente.pacientes.length > 0 && (
        <form onSubmit={crear} className="formulario">
          <p>
            <strong>{cliente.telefono ?? cliente.email}</strong>
          </p>
          <Selector
            etiqueta={t(idioma, 'panel.paciente')}
            value={f.pacienteId}
            onChange={(e) => cambiar('pacienteId', e.target.value)}
            opciones={cliente.pacientes.map((p) => ({ valor: p.id, etiqueta: p.nombre }))}
          />
          {campo('motivo', 'panel.motivoLlamada', { ayuda: t(idioma, 'panel.motivoAyuda'), required: true })}
          <Selector
            etiqueta={t(idioma, 'panel.modalidad')}
            value={f.modalidad}
            onChange={(e) => cambiar('modalidad', e.target.value as FormularioAlta['modalidad'])}
            opciones={['visita', 'turno_8', 'turno_12', 'turno_24'].map((v) => ({
              valor: v,
              etiqueta: estadoLegible(v),
            }))}
          />
          {f.modalidad === 'visita' &&
            campo('duracionHoras', 'panel.duracion', { type: 'number', min: 1, max: 3, step: 0.25 })}
          {campo('inicioLocal', 'panel.inicioCuba', { type: 'datetime-local', required: true })}
          <Selector
            etiqueta={t(idioma, 'panel.formaPago')}
            value={f.formaPago}
            onChange={(e) => cambiar('formaPago', e.target.value as FormularioAlta['formaPago'])}
            opciones={[
              { valor: 'tarjeta', etiqueta: t(idioma, 'pago.tarjeta') },
              { valor: 'efectivo', etiqueta: t(idioma, 'pago.efectivo') },
            ]}
          />
          <Selector
            etiqueta={t(idioma, 'panel.preferencia')}
            value={f.preferenciaSexo}
            onChange={(e) => cambiar('preferenciaSexo', e.target.value as FormularioAlta['preferenciaSexo'])}
            opciones={['indiferente', 'mujer', 'hombre'].map((v) => ({ valor: v, etiqueta: v }))}
          />
          {campo('calle', 'panel.calle', { required: true })}
          {campo('numero', 'panel.numero')}
          {campo('entreCalle1', 'panel.entreCalle1', { required: true })}
          {campo('entreCalle2', 'panel.entreCalle2', { required: true })}
          {campo('reparto', 'panel.reparto', { required: true })}
          {campo('municipio', 'panel.municipio', { required: true })}
          {campo('provincia', 'panel.provincia', { required: true })}
          {campo('referencias', 'panel.referencias')}
          {faltan.length > 0 && (
            <Aviso tipo="atencion">{faltan.map((k) => t(idioma, `panel.${k}` as ClaveTexto)).join(' ')}</Aviso>
          )}
          <Boton type="submit" cargando={ocupado}>
            {t(idioma, 'panel.crearSolicitud')}
          </Boton>
        </form>
      )}
    </section>
  );
}
