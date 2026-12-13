/**
 * SOS e incidencias desde la agenda del prestador (F1-46, D-93). Mismas reglas que la API
 * (`IncidenciasServicio`): la incidencia lleva tipo, descripción de 3 a 4000 caracteres y `grave`
 * opcional; seguridad, acoso y SOS son críticas (respuesta en 2 h) y seguridad y acoso suspenden de
 * forma preventiva a la otra parte. Las dos van directas a la API con una clave `idLocal` que se
 * reutiliza al reintentar (la API devuelve la misma incidencia): sin red, la app muestra los números
 * de emergencia y pide llamar a la coordinación, porque un SOS en cola llegaría tarde.
 */
import type { Api } from './api';

/** Tipos que acepta la API (`TIPOS_INCIDENCIA`). */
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

/** Críticas sin marcar «grave»; las que además suspenden de forma preventiva a la otra parte. */
const CRITICOS: readonly TipoIncidencia[] = ['seguridad', 'acoso'];
export const suspendeOtraParte = (tipo: TipoIncidencia) => CRITICOS.includes(tipo);

/** Plazo de primera respuesta de la coordinación, en horas (`PLAZO_RESPUESTA_H`). */
export const plazoRespuestaHoras = (tipo: TipoIncidencia, grave: boolean) =>
  grave || CRITICOS.includes(tipo) ? 2 : 24;

export const DESCRIPCION_MIN = 3;
export const DESCRIPCION_MAX = 4000;
export const descripcionValida = (d: string) => {
  const n = d.trim().length;
  return n >= DESCRIPCION_MIN && n <= DESCRIPCION_MAX;
};

/** El SOS se ofrece desde 2 h antes del inicio (camino al domicilio) y mientras el turno dure. */
export const SOS_ANTES_MS = 2 * 60 * 60 * 1000;

interface TurnoMinimo {
  inicio: string;
  fin: string;
  estado: string;
}

/** Turno en curso (aunque se pase de la hora) o asignado o confirmado desde 2 h antes hasta su fin. */
export const puedeSos = (t: TurnoMinimo, ahora: number) =>
  t.estado === 'en_curso' ||
  ((t.estado === 'asignado' || t.estado === 'confirmado') &&
    ahora >= Date.parse(t.inicio) - SOS_ANTES_MS &&
    ahora <= Date.parse(t.fin));

/** Como en la web del cliente: con el turno asignado, confirmado, en curso o completado. */
export const puedeReportar = (t: Pick<TurnoMinimo, 'estado'>) =>
  ['asignado', 'confirmado', 'en_curso', 'completado'].includes(t.estado);

/** Clave de idempotencia válida para la API (`claveIdempotencia`: 8–100 de `[A-Za-z0-9_.:-]`). */
export const idLocalNuevo = (prefijo: string, ahora = Date.now(), azar = Math.random()) =>
  `${prefijo}-${ahora.toString(36)}-${Math.floor(azar * 36 ** 6)
    .toString(36)
    .padStart(6, '0')}`;

export interface Emergencias {
  verificados: boolean;
  numeros: { servicio: 'ambulancia' | 'bomberos' | 'policia'; numero: string }[];
  protocolo: { es: string; en: string };
}

/**
 * Lo que se muestra si el SOS no llega a la API (sin red): los mismos números que `NUMEROS_EMERGENCIA`,
 * pendientes de validación legal y de verificar antes del lanzamiento.
 */
export const EMERGENCIAS_SIN_RED: Emergencias = {
  verificados: false,
  numeros: [
    { servicio: 'ambulancia', numero: '104' },
    { servicio: 'bomberos', numero: '105' },
    { servicio: 'policia', numero: '106' },
  ],
  protocolo: {
    es: 'Llame primero a emergencias. La alerta no llegó a la coordinación: llámela en cuanto pueda.',
    en: 'Call emergency services first. The alert did not reach our coordinators: call them as soon as you can.',
  },
};

export const enviarSos = async (api: Pick<Api, 'pedir'>, turnoId: string, idLocal: string) =>
  (
    await api.pedir<{ id: string; emergencias: Emergencias }>('POST', `/turnos/${encodeURIComponent(turnoId)}/sos`, {
      idLocal,
    })
  ).emergencias;

export interface NuevaIncidencia {
  tipo: TipoIncidencia;
  descripcion: string;
  grave: boolean;
  idLocal: string;
}

export const reportarIncidencia = (api: Pick<Api, 'pedir'>, turnoId: string, d: NuevaIncidencia) =>
  api.pedir<{ id: string; gravedad: 'critica' | 'normal'; responderAntes: string }>(
    'POST',
    `/turnos/${encodeURIComponent(turnoId)}/incidencias`,
    {
      tipo: d.tipo,
      descripcion: d.descripcion.trim(),
      ...(d.grave ? { grave: true } : {}),
      idLocal: d.idLocal,
    },
  );
