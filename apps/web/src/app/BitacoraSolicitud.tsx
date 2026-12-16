import type { Idioma } from '@e24/config';
import type { ClaveTexto } from '@e24/textos';
import { Aviso, Boton } from '@e24/ui';
import { useState } from 'react';
import type { Api } from './api';
import { horaMensaje } from './ChatTurno';

type T = (clave: ClaveTexto, vars?: Record<string, string | number>) => string;

/**
 * Bitácora de cuidados en la web del cliente (F1-31, D-54): lo que anotó quien atiende en los turnos de
 * una solicitud (`GET /pacientes/:id/bitacora?solicitudId=`), siempre con el aviso de la API de que la
 * plataforma no da consejo médico, y el PDF (`GET /pacientes/:id/bitacora/pdf`).
 *
 * Las listas copian las plantillas de `services/api/src/bitacora/bitacora.servicio.ts`; una prueba de la
 * API comprueba que cada tipo, campo y valor tiene su texto en `@e24/textos`.
 */
export const TIPOS_BITACORA = [
  'signos_vitales',
  'medicacion',
  'curas',
  'alimentacion',
  'higiene',
  'eliminacion',
  'sueno',
  'movilidad',
  'animo',
  'incidencia',
  'nota',
] as const;

export const CAMPOS_BITACORA = [
  'tensionSistolica',
  'tensionDiastolica',
  'pulso',
  'temperatura',
  'saturacion',
  'frecuenciaRespiratoria',
  'glucemia',
  'medicamento',
  'dosis',
  'via',
  'indicadaPor',
  'administrada',
  'zona',
  'descripcion',
  'comida',
  'cantidad',
  'liquidosMl',
  'tipo',
  'horas',
  'calidad',
  'actividad',
  'ayuda',
  'estado',
  'gravedad',
  'avisadoA',
  'texto',
  'que',
  'como',
  'nota',
] as const;

/** Valores cerrados de las plantillas (comida, cantidad, ánimo…): se traducen; el texto libre no. */
export const VALORES_BITACORA = [
  'desayuno',
  'almuerzo',
  'merienda',
  'cena',
  'otra',
  'nada',
  'poco',
  'mitad',
  'casi_todo',
  'todo',
  'bano',
  'aseo_parcial',
  'bucal',
  'cambio_panal',
  'buena',
  'regular',
  'mala',
  'ninguna',
  'parcial',
  'total',
  'bien',
  'tranquilo',
  'triste',
  'ansioso',
  'agitado',
  'confuso',
  'leve',
  'moderada',
  'grave',
  'orina',
  'deposicion',
  'ambas',
  'inodoro',
  'orinal_cuna',
  'panal',
  'sonda',
] as const;

/** Campos de texto libre: nunca se traducen aunque coincidan con un valor cerrado («Todo» en una nota). */
const CAMPOS_LIBRES = new Set([
  'medicamento',
  'dosis',
  'via',
  'indicadaPor',
  'zona',
  'descripcion',
  'actividad',
  'avisadoA',
  'texto',
  'nota',
]);

export interface EntradaBitacora {
  id: string;
  turnoId: string;
  solicitudId: string;
  tipo: string;
  datos: Record<string, unknown>;
  creadoEn: string;
  autor: { id: string; nombre: string };
}

export interface RespuestaBitacora {
  aviso: string;
  entradas: EntradaBitacora[];
}

const incluye = <L extends readonly string[]>(lista: L, x: string): x is L[number] => lista.includes(x);

/** Hay algo que mirar cuando algún turno de la solicitud empezó. */
export const bitacoraDisponible = (estadosTurno: readonly string[]) =>
  estadosTurno.some((e) => e === 'en_curso' || e === 'completado');

export const idiomaApi = (idioma: Idioma) => (idioma === 'en' ? 'en' : 'es');

/** Ruta de la lista o del PDF, filtrada por la solicitud y en el idioma de la clienta. */
export const rutaBitacora = (pacienteId: string, solicitudId: string, idioma: Idioma, pdf = false) =>
  `/pacientes/${encodeURIComponent(pacienteId)}/bitacora${pdf ? '/pdf' : ''}?solicitudId=${encodeURIComponent(
    solicitudId,
  )}&idioma=${idiomaApi(idioma)}`;

export const nombrePdf = (solicitudId: string) => `bitacora-${solicitudId.slice(0, 8)}.pdf`;

export const nombreTipo = (tipo: string, t: T) =>
  incluye(TIPOS_BITACORA, tipo) ? t(`bitacora.t_${tipo}` as ClaveTexto) : tipo.replaceAll('_', ' ');

/** Un valor de la bitácora en palabras: sí/no, números con la coma del idioma y valores cerrados traducidos. */
export function valorLegible(campo: string, valor: unknown, idioma: Idioma, t: T): string {
  if (typeof valor === 'boolean') return t(valor ? 'bitacora.si' : 'bitacora.no');
  if (typeof valor === 'number')
    return new Intl.NumberFormat(idioma === 'en' ? 'en-US' : 'es-ES', { maximumFractionDigits: 1 }).format(valor);
  const texto = String(valor);
  if (!CAMPOS_LIBRES.has(campo) && incluye(VALORES_BITACORA, texto)) return t(`bitacora.v_${texto}` as ClaveTexto);
  return texto;
}

/** Filas «etiqueta: valor» de una entrada, en el orden en que llegan y sin los campos vacíos. */
export function filasEntrada(e: Pick<EntradaBitacora, 'datos'>, idioma: Idioma, t: T) {
  return Object.entries(e.datos)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([campo, v]) => ({
      campo,
      etiqueta: incluye(CAMPOS_BITACORA, campo) ? t(`bitacora.c_${campo}` as ClaveTexto) : campo,
      valor: valorLegible(campo, v, idioma, t),
    }));
}

/** Lo más reciente arriba: es lo que la familia busca al abrir el seguimiento. */
export const recientesPrimero = (entradas: readonly EntradaBitacora[]) =>
  [...entradas].sort((a, b) => Date.parse(b.creadoEn) - Date.parse(a.creadoEn));

export function ListaBitacora({ respuesta, idioma, t }: { respuesta: RespuestaBitacora; idioma: Idioma; t: T }) {
  return (
    <>
      <Aviso tipo="info">{respuesta.aviso}</Aviso>
      {respuesta.entradas.length === 0 ? (
        <p>{t('bitacora.vacia')}</p>
      ) : (
        <ol className="bitacora-lista">
          {recientesPrimero(respuesta.entradas).map((e) => (
            <li key={e.id} className={`bitacora-entrada bitacora-entrada--${e.tipo}`}>
              <p className="bitacora-cabecera">
                <strong>{nombreTipo(e.tipo, t)}</strong> ·{' '}
                <time dateTime={e.creadoEn}>{horaMensaje(e.creadoEn, idioma)}</time>
                <br />
                <small>{t('bitacora.por', { nombre: e.autor.nombre })}</small>
              </p>
              <dl>
                {filasEntrada(e, idioma, t).map((f) => (
                  <div key={f.campo}>
                    <dt>{f.etiqueta}</dt>
                    <dd>{f.valor}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

/** Guarda un archivo con un enlace de objeto (el enlace directo no llevaría la sesión). */
export function guardarArchivo(blob: Blob, nombre: string) {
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

export function BitacoraSolicitud({
  api,
  t,
  idioma,
  pacienteId,
  solicitudId,
  error: aError,
}: {
  api: Api;
  t: T;
  idioma: Idioma;
  pacienteId: string;
  solicitudId: string;
  error: (e: unknown) => string;
}) {
  const [respuesta, setRespuesta] = useState<RespuestaBitacora | null>(null);
  const [abierta, setAbierta] = useState(false);
  const [ocupado, setOcupado] = useState<'ver' | 'pdf' | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const [descargado, setDescargado] = useState(false);

  const cargar = async () => {
    setFallo(null);
    setOcupado('ver');
    try {
      setRespuesta(await api.pedir<RespuestaBitacora>('GET', rutaBitacora(pacienteId, solicitudId, idioma)));
      setAbierta(true);
    } catch (e) {
      setFallo(aError(e));
    } finally {
      setOcupado(null);
    }
  };

  const pdf = async () => {
    setFallo(null);
    setDescargado(false);
    setOcupado('pdf');
    try {
      guardarArchivo(await api.descargar(rutaBitacora(pacienteId, solicitudId, idioma, true)), nombrePdf(solicitudId));
      setDescargado(true);
    } catch (e) {
      setFallo(aError(e));
    } finally {
      setOcupado(null);
    }
  };

  return (
    <section aria-labelledby={`bitacora-${solicitudId}`} className="bitacora">
      <h3 id={`bitacora-${solicitudId}`}>{t('bitacora.titulo')}</h3>
      <p className="seguimiento-nota">{t('bitacora.ayuda')}</p>
      {fallo && <Aviso tipo="peligro">{fallo}</Aviso>}
      {abierta && respuesta ? (
        <>
          <ListaBitacora respuesta={respuesta} idioma={idioma} t={t} />
          {descargado && <Aviso tipo="exito">{t('bitacora.pdfListo')}</Aviso>}
          {respuesta.entradas.length > 0 && (
            <Boton variante="secundario" ancho cargando={ocupado === 'pdf'} onClick={() => void pdf()}>
              {t('bitacora.pdf')}
            </Boton>
          )}
          <Boton variante="texto" ancho cargando={ocupado === 'ver'} onClick={() => void cargar()}>
            {t('bitacora.actualizar')}
          </Boton>
          <Boton variante="texto" ancho onClick={() => setAbierta(false)}>
            {t('bitacora.ocultar')}
          </Boton>
        </>
      ) : (
        <Boton variante="secundario" ancho cargando={ocupado === 'ver'} onClick={() => void cargar()}>
          {t('bitacora.abrir')}
        </Boton>
      )}
    </section>
  );
}
