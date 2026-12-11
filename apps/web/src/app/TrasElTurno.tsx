import type { ClaveTexto } from '@e24/textos';
import { Aviso, Boton, Campo, Selector } from '@e24/ui';
import { useState } from 'react';
import type { Api } from './api';
import { idLocalNuevo } from './ChatTurno';

type T = (clave: ClaveTexto, vars?: Record<string, string | number>) => string;

/**
 * Etiquetas que puede poner la clienta (las mismas que `ETIQUETAS.cliente` de la API, que es quien
 * valida): primero las buenas, después las de mejora.
 */
export const ETIQUETAS_CLIENTE = [
  'puntual',
  'amable',
  'profesional',
  'cuidadosa',
  'comunicativa',
  'impuntual',
  'descortes',
  'poco_cuidadosa',
] as const;

/** Tipos de incidencia que puede reportar la clienta (`TIPOS_INCIDENCIA` de la API). */
export const TIPOS_INCIDENCIA = [
  'no_presentado',
  'retraso',
  'trato_inadecuado',
  'dano_perdida',
  'cobro',
  'seguridad',
  'acoso',
] as const;
export type TipoIncidencia = (typeof TIPOS_INCIDENCIA)[number];

/** Horas en las que la coordinación se compromete a responder (D-50): 2 si es crítica, 24 si no. */
export const plazoRespuestaHoras = (tipo: TipoIncidencia, grave: boolean) =>
  grave || tipo === 'seguridad' || tipo === 'acoso' ? 2 : 24;

/** Se puede reportar un problema mientras hay alguien asignado y también después del turno. */
export const puedeReportar = (estado: string) => ['asignado', 'confirmado', 'en_curso', 'completado'].includes(estado);

interface EstadoCalificacion {
  propia: { nota: number; publicada: boolean } | null;
  puedeCalificar: boolean;
}

/**
 * Calificación del turno terminado (`GET`/`POST /turnos/:id/calificacion`, F1-28): 1 a 5, etiquetas
 * cerradas y comentario opcional. No se pide nada a la API hasta que la clienta abre el formulario.
 */
export function Calificar({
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
  const [estado, setEstado] = useState<EstadoCalificacion | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [nota, setNota] = useState(0);
  const [etiquetas, setEtiquetas] = useState<string[]>([]);
  const [comentario, setComentario] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [fallo, setFallo] = useState<string | null>(null);

  const abrir = async () => {
    setFallo(null);
    setOcupado(true);
    try {
      setEstado(await api.pedir<EstadoCalificacion>('GET', `/turnos/${turnoId}/calificacion`));
      setAbierto(true);
    } catch (e) {
      setFallo(aError(e));
    } finally {
      setOcupado(false);
    }
  };

  const enviar = async () => {
    if (nota < 1) {
      setFallo(t('calificar.faltaNota'));
      return;
    }
    setFallo(null);
    setOcupado(true);
    try {
      const texto = comentario.trim();
      await api.pedir('POST', `/turnos/${turnoId}/calificacion`, {
        nota,
        etiquetas,
        ...(texto ? { comentario: texto } : {}),
      });
      setEstado({ propia: { nota, publicada: false }, puedeCalificar: false });
    } catch (e) {
      setFallo(aError(e));
    } finally {
      setOcupado(false);
    }
  };

  const alternar = (e: string) => setEtiquetas((xs) => (xs.includes(e) ? xs.filter((x) => x !== e) : [...xs, e]));

  if (estado?.propia) {
    return (
      <Aviso tipo="exito">
        {t('calificar.hecha', { nota: estado.propia.nota })}
        {!estado.propia.publicada && (
          <>
            <br />
            {t('calificar.oculta', { nombre })}
          </>
        )}
      </Aviso>
    );
  }
  if (!abierto) {
    return (
      <div className="seguimiento-salida">
        {fallo && <Aviso tipo="peligro">{fallo}</Aviso>}
        <Boton variante="secundario" ancho cargando={ocupado} onClick={() => void abrir()}>
          {t('calificar.abrir', { nombre })}
        </Boton>
      </div>
    );
  }
  if (estado && !estado.puedeCalificar) return <p className="seguimiento-nota">{t('calificar.noDisponible')}</p>;
  return (
    <div className="seguimiento-salida calificar">
      <fieldset>
        <legend>
          <strong>{t('calificar.pregunta', { nombre })}</strong>
        </legend>
        <div className="calificar-notas">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className={n <= nota ? 'calificar-nota calificar-nota--marcada' : 'calificar-nota'}>
              <input type="radio" name={`nota-${turnoId}`} value={n} checked={nota === n} onChange={() => setNota(n)} />
              <span aria-hidden="true">★</span>
              <span className="e24-solo-lector">{t('calificar.nota', { n })}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>{t('calificar.etiquetas')}</legend>
        <div className="calificar-etiquetas">
          {ETIQUETAS_CLIENTE.map((e) => (
            <label key={e} className="calificar-etiqueta">
              <input type="checkbox" checked={etiquetas.includes(e)} onChange={() => alternar(e)} />{' '}
              {t(`calificar.e_${e}` as ClaveTexto)}
            </label>
          ))}
        </div>
      </fieldset>
      <Campo
        etiqueta={t('calificar.comentario')}
        ayuda={t('calificar.comentarioAyuda', { nombre })}
        value={comentario}
        maxLength={1000}
        onChange={(e) => setComentario(e.target.value)}
      />
      {fallo && <Aviso tipo="peligro">{fallo}</Aviso>}
      <Boton ancho cargando={ocupado} onClick={() => void enviar()}>
        {t('calificar.enviar')}
      </Boton>
      <Boton variante="texto" ancho onClick={() => setAbierto(false)}>
        {t('cliente.cancelar')}
      </Boton>
    </div>
  );
}

/**
 * Reportar un problema del turno (`POST /turnos/:id/incidencias`, F1-28). El `idLocal` se crea una
 * vez y se reutiliza si el envío falla, para que la API no la duplique.
 */
export function ReportarIncidencia({
  api,
  t,
  turnoId,
  error: aError,
}: {
  api: Api;
  t: T;
  turnoId: string;
  error: (e: unknown) => string;
}) {
  const [abierto, setAbierto] = useState(false);
  const [tipo, setTipo] = useState<TipoIncidencia | ''>('');
  const [descripcion, setDescripcion] = useState('');
  const [grave, setGrave] = useState(false);
  const [idLocal] = useState(() => idLocalNuevo('inc'));
  const [enviada, setEnviada] = useState<number | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [fallo, setFallo] = useState<string | null>(null);

  const enviar = async () => {
    const texto = descripcion.trim();
    if (!tipo || texto.length < 3) {
      setFallo(t('incidencia.falta'));
      return;
    }
    setFallo(null);
    setOcupado(true);
    try {
      await api.pedir('POST', `/turnos/${turnoId}/incidencias`, {
        tipo,
        descripcion: texto,
        ...(grave ? { grave: true } : {}),
        idLocal,
      });
      setEnviada(plazoRespuestaHoras(tipo, grave));
    } catch (e) {
      setFallo(aError(e));
    } finally {
      setOcupado(false);
    }
  };

  if (enviada !== null) return <Aviso tipo="info">{t('incidencia.enviada', { horas: enviada })}</Aviso>;
  if (!abierto) {
    return (
      <Boton variante="texto" ancho onClick={() => setAbierto(true)}>
        {t('incidencia.abrir')}
      </Boton>
    );
  }
  return (
    <div className="seguimiento-salida">
      <p>
        <strong>{t('incidencia.titulo')}</strong>
        <br />
        <span className="seguimiento-nota">{t('incidencia.ayuda')}</span>
      </p>
      <Selector
        etiqueta={t('incidencia.tipo')}
        value={tipo}
        textoVacio={t('incidencia.elige')}
        opciones={TIPOS_INCIDENCIA.map((x) => ({ valor: x, etiqueta: t(`incidencia.t_${x}` as ClaveTexto) }))}
        onChange={(e) => setTipo(e.target.value as TipoIncidencia | '')}
      />
      <Campo
        etiqueta={t('incidencia.descripcion')}
        value={descripcion}
        maxLength={4000}
        onChange={(e) => setDescripcion(e.target.value)}
      />
      <label className="calificar-etiqueta">
        <input type="checkbox" checked={grave} onChange={(e) => setGrave(e.target.checked)} /> {t('incidencia.grave')}
      </label>
      {fallo && <Aviso tipo="peligro">{fallo}</Aviso>}
      <Boton ancho cargando={ocupado} onClick={() => void enviar()}>
        {t('incidencia.enviar')}
      </Boton>
      <Boton variante="texto" ancho onClick={() => setAbierto(false)}>
        {t('cliente.cancelar')}
      </Boton>
    </div>
  );
}
