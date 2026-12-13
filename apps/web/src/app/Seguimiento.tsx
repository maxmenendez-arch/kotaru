import type { Idioma } from '@e24/config';
import type { ClaveTexto } from '@e24/textos';
import { Aviso, Boton, Campo, Tarjeta } from '@e24/ui';
import { useEffect, useState } from 'react';
import type { Api } from './api';
import { BitacoraSolicitud, bitacoraDisponible } from './BitacoraSolicitud';
import { ChatTurno, chatDisponible } from './ChatTurno';
import {
  type SolicitudAnterior,
  fechaHabana,
  grupoEstado,
  grupoEstadoTurno,
  iniciales,
  inicioContinuacion,
  repetibles,
} from './pedido';
import { Calificar, Propina, ReportarIncidencia, puedeReportar } from './TrasElTurno';

type T = (clave: ClaveTexto, vars?: Record<string, string | number>) => string;

/** Ficha pública del prestador asignado (F1-31): nunca trae teléfono ni email. */
export interface FichaPrestador {
  nombre: string;
  tipo: 'enfermeria' | 'cuidado';
  certificaciones: string[];
  calificacionMedia: number | null;
  serviciosCompletados: number;
  antecedentesVerificados: boolean;
}

export interface TurnoSeguimiento {
  id: string;
  inicio: string;
  fin: string;
  estado: string;
  /** Para «Volver a pedir» (D-55): se cruza con `GET /solicitudes/prestadores-anteriores`. */
  prestadorId?: string | null;
  prestador: FichaPrestador | null;
  /** Hora del check-out del prestador; `null` mientras no lo haga. */
  checkoutEn?: string | null;
  /** Ya lo confirmó la clienta, un familiar o la coordinación. */
  checkoutConfirmado?: boolean;
}

export interface DetalleSolicitud {
  id: string;
  estado: string;
  servicio: string;
  pacienteId?: string;
  modalidad?: string;
  lugar?: SolicitudAnterior['lugar'];
  turnos: TurnoSeguimiento[];
}

type Favorito = { prestadorId: string; nombre: string };

interface Emergencias {
  verificados: boolean;
  numeros: { servicio: 'ambulancia' | 'bomberos' | 'policia'; numero: string }[];
  protocolo: { es: string; en: string };
}

/** Turnos en los que la clienta puede pedir el código de llegada o pulsar SOS. */
export const turnoActivo = (estado: string) => ['asignado', 'confirmado', 'en_curso'].includes(estado);

/** El prestador hizo el check-out y nadie lo ha confirmado aún. */
export const necesitaConfirmar = (t: Pick<TurnoSeguimiento, 'estado' | 'checkoutEn' | 'checkoutConfirmado'>) =>
  t.estado === 'completado' && !!t.checkoutEn && !t.checkoutConfirmado;

/** Calificación con una cifra decimal, en el formato del idioma. */
export const notaLegible = (nota: number, idioma: Idioma) =>
  new Intl.NumberFormat(idioma === 'en' ? 'en-US' : 'es-ES', { maximumFractionDigits: 1 }).format(nota);

/** Una semana viva (no cancelada) cuya continuación aún puede empezar a tiempo (D-112). */
export function semanaContinuable(d: DetalleSolicitud, ahora = Date.now()) {
  const inicio = inicioContinuacion(d);
  return inicio !== null && !d.estado.startsWith('cancelada') && inicio > ahora + 3_600_000;
}

/** Quien atiende el último turno con persona asignada, para ofrecerle primero la semana siguiente. */
export function quienAtiende(turnos: readonly TurnoSeguimiento[]): Favorito | null {
  const t = [...turnos]
    .reverse()
    .find((x) => x.prestadorId && x.prestador && (turnoActivo(x.estado) || x.estado === 'completado'));
  return t ? { prestadorId: t.prestadorId!, nombre: t.prestador!.nombre.split(' ')[0]! } : null;
}

export function Seguimiento({
  api,
  t,
  idioma,
  solicitudId,
  nombreServicio,
  volver,
  error: aError,
  volverAPedir,
  otraSemana,
}: {
  api: Api;
  t: T;
  idioma: Idioma;
  solicitudId: string;
  nombreServicio: string;
  volver: () => void;
  error: (e: unknown) => string;
  volverAPedir?: (anterior: SolicitudAnterior, favorito: Favorito) => void;
  /** «Otra semana a continuación» (D-112), solo en un plan de una semana que no se canceló. */
  otraSemana?: (anterior: SolicitudAnterior, favorito: Favorito | null) => void;
}) {
  const [detalle, setDetalle] = useState<DetalleSolicitud | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const [anteriores, setAnteriores] = useState<Favorito[]>([]);
  const terminada = detalle?.turnos.some((x) => x.estado === 'completado') ?? false;

  // Solo si hay turnos completados: quién se puede volver a pedir. Si falla, no se ofrece.
  useEffect(() => {
    if (!volverAPedir || !terminada) return;
    let vivo = true;
    api
      .pedir<Favorito[]>('GET', '/solicitudes/prestadores-anteriores')
      .then((a) => vivo && setAnteriores(a))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [api, volverAPedir, terminada]);

  useEffect(() => {
    let vivo = true;
    api
      .pedir<DetalleSolicitud>('GET', `/solicitudes/${solicitudId}`)
      .then((d) => vivo && setDetalle(d))
      .catch((e: unknown) => vivo && setFallo(aError(e)));
    return () => {
      vivo = false;
    };
  }, [api, solicitudId, aError]);

  return (
    <section aria-labelledby="seguimiento-titulo" className="seguimiento">
      <div className="seguimiento-cabecera">
        <h2 id="seguimiento-titulo">
          {t('seguimiento.titulo')} · {nombreServicio}
        </h2>
        {detalle && (
          <p>
            <span
              className={`e24-chip pedir-estado pedir-estado--${detalle.estado} estado--${grupoEstado(detalle.estado)}`}
            >
              {t(`estados.${detalle.estado}` as ClaveTexto)}
            </span>
          </p>
        )}
      </div>
      {fallo && <Aviso tipo="peligro">{fallo}</Aviso>}
      {!detalle && !fallo && <p aria-busy="true">…</p>}
      {detalle?.turnos.map((turno) => (
        <TarjetaTurno key={turno.id} api={api} t={t} idioma={idioma} turno={turno} error={aError} />
      ))}
      {detalle?.pacienteId && bitacoraDisponible(detalle.turnos.map((x) => x.estado)) && (
        <BitacoraSolicitud
          api={api}
          t={t}
          idioma={idioma}
          pacienteId={detalle.pacienteId}
          solicitudId={detalle.id}
          error={aError}
        />
      )}
      {detalle &&
        volverAPedir &&
        repetibles(detalle.turnos, anteriores).map((f) => (
          <Boton key={f.prestadorId} ancho grande onClick={() => volverAPedir(detalle, f)}>
            {t('seguimiento.volverAPedir', { nombre: f.nombre })}
          </Boton>
        ))}
      {detalle && otraSemana && semanaContinuable(detalle) && (
        <Boton ancho grande onClick={() => otraSemana(detalle, quienAtiende(detalle.turnos))}>
          {t('seguimiento.otraSemana')}
        </Boton>
      )}
      <Boton variante="texto" ancho onClick={volver}>
        {t('seguimiento.volver')}
      </Boton>
    </section>
  );
}

export function TarjetaTurno({
  api,
  t,
  idioma,
  turno,
  error: aError,
}: {
  api: Api;
  t: T;
  idioma: Idioma;
  turno: TurnoSeguimiento;
  error: (e: unknown) => string;
}) {
  const [codigo, setCodigo] = useState<string | null>(null);
  const [preguntaSos, setPreguntaSos] = useState(false);
  const [emergencias, setEmergencias] = useState<Emergencias | null>(null);
  const [ocupado, setOcupado] = useState<'codigo' | 'sos' | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const p = turno.prestador;

  const verCodigo = async () => {
    setFallo(null);
    setOcupado('codigo');
    try {
      setCodigo((await api.pedir<{ codigo: string }>('GET', `/turnos/${turno.id}/codigo-checkin`)).codigo);
    } catch (e) {
      setFallo(aError(e));
    } finally {
      setOcupado(null);
    }
  };

  const sos = async () => {
    setFallo(null);
    setOcupado('sos');
    try {
      const idLocal = `sos-${turno.id}-${Date.now()}`;
      setEmergencias(
        (await api.pedir<{ emergencias: Emergencias }>('POST', `/turnos/${turno.id}/sos`, { idLocal })).emergencias,
      );
      setPreguntaSos(false);
    } catch (e) {
      setFallo(aError(e));
    } finally {
      setOcupado(null);
    }
  };

  return (
    <Tarjeta
      className="seguimiento-turno"
      titulo={t('seguimiento.turno', { fecha: fechaHabana(turno.inicio, idioma) })}
      nivel={3}
    >
      <p>
        <span
          className={`e24-chip pedir-estado pedir-estado--${turno.estado} estado--${grupoEstadoTurno(turno.estado)}`}
        >
          {t(`estadosTurno.${turno.estado}` as ClaveTexto)}
        </span>
      </p>
      {p ? (
        <div className="seguimiento-ficha">
          <div className="seguimiento-persona">
            <span className="app-avatar" aria-hidden="true">
              {iniciales(p.nombre)}
            </span>
            <p>
              {t('seguimiento.quienAtiende')}: <strong>{p.nombre}</strong>
              <br />
              {t(p.tipo === 'enfermeria' ? 'seguimiento.enfermeria' : 'seguimiento.cuidado')}
            </p>
          </div>
          <ul className="seguimiento-verificaciones">
            <li>
              {p.calificacionMedia === null
                ? t('seguimiento.nuevo')
                : t('seguimiento.calificacion', { nota: notaLegible(p.calificacionMedia, idioma) })}
            </li>
            <li>{t('seguimiento.servicios', { n: p.serviciosCompletados })}</li>
            {p.antecedentesVerificados && <li>{t('seguimiento.verificado')}</li>}
            {p.certificaciones.length > 0 && (
              <li>{t('seguimiento.certificaciones', { n: p.certificaciones.length })}</li>
            )}
          </ul>
          <p className="seguimiento-nota">{t('seguimiento.sinTelefono')}</p>
        </div>
      ) : (
        <p>{t('seguimiento.sinAsignar')}</p>
      )}
      {fallo && <Aviso tipo="peligro">{fallo}</Aviso>}
      {p && turnoActivo(turno.estado) && (
        <>
          {codigo ? (
            <Aviso tipo="info">
              <strong>
                {t('seguimiento.codigoTitulo')}: <span className="seguimiento-codigo">{codigo}</span>
              </strong>
              <br />
              {t('seguimiento.codigoAyuda')}
            </Aviso>
          ) : (
            turno.estado !== 'en_curso' && (
              <Boton variante="secundario" ancho cargando={ocupado === 'codigo'} onClick={() => void verCodigo()}>
                {t('seguimiento.codigoVer')}
              </Boton>
            )
          )}
          <div className="seguimiento-sos">
            {emergencias ? (
              <Aviso tipo="peligro">
                <strong>{t('seguimiento.sosEnviado')}</strong>
                <br />
                {emergencias.protocolo[idioma === 'en' ? 'en' : 'es']}
                <ul>
                  {emergencias.numeros.map((n) => (
                    <li key={n.numero}>
                      <a href={`tel:${n.numero}`}>
                        {t('seguimiento.llamar', { numero: n.numero, servicio: t(`seguimiento.${n.servicio}`) })}
                      </a>
                    </li>
                  ))}
                </ul>
                {!emergencias.verificados && <small>{t('seguimiento.numerosSinVerificar')}</small>}
              </Aviso>
            ) : preguntaSos ? (
              <div role="alertdialog" aria-label={t('seguimiento.sos')}>
                <p>
                  <strong>{t('seguimiento.sosConfirmar')}</strong>
                </p>
                <Boton variante="peligro" ancho grande cargando={ocupado === 'sos'} onClick={() => void sos()}>
                  {t('seguimiento.sosSi')}
                </Boton>
                <Boton variante="texto" ancho onClick={() => setPreguntaSos(false)}>
                  {t('cliente.cancelar')}
                </Boton>
              </div>
            ) : (
              <Boton variante="peligro" ancho onClick={() => setPreguntaSos(true)}>
                {t('seguimiento.sos')}
              </Boton>
            )}
          </div>
        </>
      )}
      {p && necesitaConfirmar(turno) && (
        <ConfirmarSalida api={api} t={t} turnoId={turno.id} nombre={p.nombre} error={aError} />
      )}
      {p && turno.estado === 'completado' && (
        <Calificar api={api} t={t} turnoId={turno.id} nombre={p.nombre} error={aError} />
      )}
      {p && turno.estado === 'completado' && (
        <Propina api={api} t={t} idioma={idioma} turnoId={turno.id} nombre={p.nombre} error={aError} />
      )}
      {p && chatDisponible(turno.estado, true) && (
        <ChatTurno api={api} t={t} idioma={idioma} turnoId={turno.id} nombrePrestador={p.nombre} error={aError} />
      )}
      {p && puedeReportar(turno.estado) && <ReportarIncidencia api={api} t={t} turnoId={turno.id} error={aError} />}
    </Tarjeta>
  );
}

/**
 * Confirmación del check-out (`POST /turnos/:id/confirmar-checkout`, F1-25): «todo bien» o
 * «hubo un problema» con un comentario que revisa la coordinación.
 */
export function ConfirmarSalida({
  api,
  t,
  turnoId,
  nombre,
  error: aError,
}: {
  api: Api;
  t: T;
  turnoId: string;
  nombre: string;
  error: (e: unknown) => string;
}) {
  const [paso, setPaso] = useState<'pregunta' | 'problema' | 'conforme' | 'revision'>('pregunta');
  const [comentario, setComentario] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [fallo, setFallo] = useState<string | null>(null);

  const confirmar = async (conforme: boolean) => {
    setFallo(null);
    setOcupado(true);
    try {
      const nota = comentario.trim();
      await api.pedir('POST', `/turnos/${turnoId}/confirmar-checkout`, {
        conforme,
        ...(nota ? { comentario: nota } : {}),
      });
      setPaso(conforme ? 'conforme' : 'revision');
    } catch (e) {
      setFallo(aError(e));
    } finally {
      setOcupado(false);
    }
  };

  if (paso === 'conforme') return <Aviso tipo="exito">{t('seguimiento.salidaGracias')}</Aviso>;
  if (paso === 'revision') return <Aviso tipo="info">{t('seguimiento.salidaRevision')}</Aviso>;
  return (
    <div className="seguimiento-salida">
      <p>
        <strong>{t('seguimiento.salidaPregunta', { nombre })}</strong>
      </p>
      {fallo && <Aviso tipo="peligro">{fallo}</Aviso>}
      {paso === 'pregunta' ? (
        <>
          <Boton ancho cargando={ocupado} onClick={() => void confirmar(true)}>
            {t('seguimiento.salidaSi')}
          </Boton>
          <Boton variante="secundario" ancho onClick={() => setPaso('problema')}>
            {t('seguimiento.salidaNo')}
          </Boton>
        </>
      ) : (
        <>
          <Campo
            etiqueta={t('seguimiento.salidaComentario')}
            value={comentario}
            maxLength={1000}
            onChange={(e) => setComentario(e.target.value)}
          />
          <Boton ancho cargando={ocupado} onClick={() => void confirmar(false)}>
            {t('seguimiento.salidaEnviar')}
          </Boton>
          <Boton variante="texto" ancho onClick={() => setPaso('pregunta')}>
            {t('cliente.cancelar')}
          </Boton>
        </>
      )}
    </div>
  );
}
