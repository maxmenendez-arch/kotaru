import type { Idioma } from '@e24/config';
import type { ClaveTexto } from '@e24/textos';
import { Aviso, Boton, Campo } from '@e24/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import type { Api } from './api';

type T = (clave: ClaveTexto, vars?: Record<string, string | number>) => string;

/** Mensaje tal como lo da `GET /turnos/:id/chat` (F1-27): el texto ya viene filtrado. */
export interface MensajeChat {
  id: string;
  autorRol: 'cliente' | 'prestador' | 'coordinacion';
  propio: boolean;
  texto: string;
  oculto: boolean;
  creadoEn: string;
}

export interface DatosChat {
  puedeEscribir: boolean;
  mensajes: MensajeChat[];
}

/** Estados del turno en los que el chat existe (la API decide si aún se puede escribir). */
export const ESTADOS_CON_CHAT = ['asignado', 'confirmado', 'en_curso', 'completado'];

export const chatDisponible = (estado: string, conPrestador: boolean) =>
  conPrestador && ESTADOS_CON_CHAT.includes(estado);

/**
 * Identificador local de un envío (8–100 caracteres `[A-Za-z0-9_.:-]`): si la red falla, el
 * reenvío lleva el mismo y la API no duplica el mensaje.
 */
export function idLocalNuevo(prefijo: string, ahora = Date.now(), azar = Math.random()): string {
  const sufijo = Math.floor(azar * 36 ** 6)
    .toString(36)
    .padStart(6, '0');
  return `${prefijo}-${ahora.toString(36)}-${sufijo}`;
}

/** Día y hora de un mensaje en hora de La Habana (D-23). */
export function horaMensaje(iso: string, idioma: Idioma): string {
  return new Intl.DateTimeFormat(idioma === 'en' ? 'en-US' : 'es-ES', {
    timeZone: 'America/Havana',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

export function autorMensaje(m: MensajeChat, nombrePrestador: string, t: T): string {
  if (m.propio) return t('chat.tu');
  if (m.autorRol === 'prestador') return nombrePrestador;
  if (m.autorRol === 'coordinacion') return t('chat.coordinacion');
  return t('chat.cliente');
}

export function ListaMensajes({
  mensajes,
  t,
  idioma,
  nombrePrestador,
}: {
  mensajes: MensajeChat[];
  t: T;
  idioma: Idioma;
  nombrePrestador: string;
}) {
  if (mensajes.length === 0) return <p className="seguimiento-nota">{t('chat.vacio')}</p>;
  return (
    <ol className="chat-lista" aria-live="polite">
      {mensajes.map((m) => (
        <li key={m.id} className={m.propio ? 'chat-mensaje chat-mensaje--propio' : 'chat-mensaje'}>
          <span className="chat-autor">
            {autorMensaje(m, nombrePrestador, t)} · <time dateTime={m.creadoEn}>{horaMensaje(m.creadoEn, idioma)}</time>
          </span>
          <span className="chat-texto">{m.texto}</span>
          {m.oculto && <small className="seguimiento-nota">{t('chat.ocultoNota')}</small>}
        </li>
      ))}
    </ol>
  );
}

/**
 * Chat del turno en la web del cliente (F1-31). Cerrado hasta que la clienta lo abre (ahorro de
 * datos: sin sondeo; «Ver mensajes nuevos» vuelve a pedirlos). La API filtra teléfonos y emails.
 */
export function ChatTurno({
  api,
  t,
  idioma,
  turnoId,
  nombrePrestador,
  error: aError,
  abiertoAlInicio = false,
}: {
  api: Api;
  t: T;
  idioma: Idioma;
  turnoId: string;
  nombrePrestador: string;
  error: (e: unknown) => string;
  abiertoAlInicio?: boolean;
}) {
  const [abierto, setAbierto] = useState(abiertoAlInicio);
  const [datos, setDatos] = useState<DatosChat | null>(null);
  const [texto, setTexto] = useState('');
  const [pendiente, setPendiente] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const cargar = useCallback(async () => {
    setFallo(null);
    try {
      setDatos(await api.pedir<DatosChat>('GET', `/turnos/${turnoId}/chat`));
    } catch (e) {
      setFallo(aError(e));
    }
  }, [api, turnoId, aError]);

  useEffect(() => {
    if (abierto) void cargar();
  }, [abierto, cargar]);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    const limpio = texto.trim();
    if (!limpio) return;
    // Si el envío anterior del mismo texto falló, se reintenta con el mismo idLocal.
    const idLocal = pendiente ?? idLocalNuevo('chat');
    setPendiente(idLocal);
    setEnviando(true);
    setFallo(null);
    setAviso(null);
    try {
      const r = await api.pedir<{ aviso: string | null }>('POST', `/turnos/${turnoId}/chat`, {
        texto: limpio,
        idLocal,
        idioma: idioma === 'en' ? 'en' : 'es',
      });
      setTexto('');
      setPendiente(null);
      setAviso(r.aviso);
      await cargar();
    } catch (er) {
      setFallo(aError(er));
    } finally {
      setEnviando(false);
    }
  };

  if (!abierto) {
    return (
      <Boton variante="secundario" ancho onClick={() => setAbierto(true)}>
        {t('chat.abrir')}
      </Boton>
    );
  }

  return (
    <section className="chat" aria-label={t('chat.titulo')}>
      <h4>{t('chat.titulo')}</h4>
      <p className="seguimiento-nota">{t('chat.ayuda', { nombre: nombrePrestador })}</p>
      {!datos && !fallo && <p aria-busy="true">…</p>}
      {datos && <ListaMensajes mensajes={datos.mensajes} t={t} idioma={idioma} nombrePrestador={nombrePrestador} />}
      {aviso && <Aviso tipo="atencion">{aviso}</Aviso>}
      {fallo && <Aviso tipo="peligro">{fallo}</Aviso>}
      {datos && !datos.puedeEscribir && <p className="seguimiento-nota">{t('chat.cerrado')}</p>}
      {datos?.puedeEscribir && (
        <form onSubmit={(e) => void enviar(e)}>
          <Campo
            etiqueta={t('chat.mensaje')}
            value={texto}
            maxLength={2000}
            autoComplete="off"
            onChange={(e) => {
              setTexto(e.target.value);
              setPendiente(null);
            }}
          />
          <Boton type="submit" ancho cargando={enviando} disabled={!texto.trim()}>
            {t('chat.enviar')}
          </Boton>
        </form>
      )}
      <Boton variante="texto" ancho onClick={() => void cargar()}>
        {t('chat.actualizar')}
      </Boton>
    </section>
  );
}
