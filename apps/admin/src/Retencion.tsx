import type { Idioma } from '@e24/config';
import { t } from '@e24/textos';
import { Aviso, Boton } from '@e24/ui';
import { useCallback, useEffect, useState } from 'react';
import { type Api, ErrorApi } from './api';
import {
  type AccionesRetencion,
  type EmbudoSolicitudes,
  type InformeRetencion,
  RUTA_ACCIONES_RETENCION,
  type SenalFuga,
  TIPOS_SENAL,
  type TipoAccionRetencion,
  accionesDeSenal,
  cifraIndicador,
  horaCuba,
  idCorto,
  rutaCerrarTareaRetencion,
  rutaRetencion,
  usd,
} from './logica';

/*
 * F1-42 (D-85, D-86, D-87): recompra a 30, 60 y 90 días, clientes con 2 o más servicios, señales de
 * fuga y embudo; y, para coordinación y administración, acciones por señal y la bandeja de tareas.
 */

/** Lo que hace falta para actuar; sin ello la vista es de solo lectura (finanzas). */
export interface Actuar {
  acciones: AccionesRetencion | null;
  onAccion: (tipo: TipoAccionRetencion, senal: SenalFuga) => void;
  onCerrar: (id: string) => void;
  ocupado: boolean;
}

const fraccion = (idioma: Idioma, valor: number | null) =>
  cifraIndicador(idioma, 'fraccion', valor) ?? t(idioma, 'panel.sinDatos');

/** El informe ya cargado: tarjetas de recompra y lista de señales agrupadas por tipo. */
export function VistaRetencion({
  idioma,
  informe,
  actuar,
}: {
  idioma: Idioma;
  informe: InformeRetencion;
  actuar?: Actuar;
}) {
  return (
    <>
      <ul className="indicadores">
        {informe.recompra.map((r) => (
          <li key={r.dias} className="indicador">
            <h4 className="indicador__nombre">{t(idioma, 'panel.recompraDias', { n: r.dias })}</h4>
            <p className="indicador__cifra">{fraccion(idioma, r.valor)}</p>
            {r.cohorte > 0 && (
              <p className="detalle">{t(idioma, 'panel.deTotal', { n: r.vuelven, total: r.cohorte })}</p>
            )}
          </li>
        ))}
        <li className="indicador">
          <h4 className="indicador__nombre">{t(idioma, 'panel.dosOMas')}</h4>
          <p className="indicador__cifra">{fraccion(idioma, informe.dosOMas.valor)}</p>
          {informe.dosOMas.clientes > 0 && (
            <p className="detalle">
              {t(idioma, 'panel.deTotal', { n: informe.dosOMas.conDosOMas, total: informe.dosOMas.clientes })}
            </p>
          )}
        </li>
      </ul>
      <h4>{t(idioma, 'panel.senalesFuga')}</h4>
      {actuar?.acciones && (
        <p className="detalle">{t(idioma, 'panel.accionesAyuda', { dias: actuar.acciones.diasEntreAcciones })}</p>
      )}
      {informe.senales.length === 0 ? (
        <p className="detalle">{t(idioma, 'panel.sinSenales')}</p>
      ) : (
        TIPOS_SENAL.map((tipo) => {
          const lista = informe.senales.filter((s) => s.tipo === tipo);
          if (lista.length === 0) return null;
          return (
            <section key={tipo} aria-label={t(idioma, `panel.senal.${tipo}`)}>
              <h5>
                {t(idioma, `panel.senal.${tipo}`)} ({lista.length})
              </h5>
              <ul className="senales">
                {lista.map((s) => (
                  <li key={`${s.tipo}-${s.clienteId ?? ''}-${s.prestadorId}`} className="senal">
                    {s.tipo === 'caida_disponibilidad'
                      ? t(idioma, 'panel.senalDetalleCaida', {
                          prestador: idCorto(s.prestadorId) ?? '',
                          disponibles: s.horasSemana?.disponibles ?? 0,
                          trabajadas: s.horasSemana?.trabajadas ?? 0,
                          fecha: horaCuba(s.ultimo),
                        })
                      : t(idioma, 'panel.senalDetalle', {
                          cliente: idCorto(s.clienteId) ?? '',
                          prestador: idCorto(s.prestadorId) ?? '',
                          n: s.cuenta,
                          fecha: horaCuba(s.ultimo),
                        })}
                    {actuar?.acciones && <BotonesSenal idioma={idioma} senal={s} actuar={actuar} />}
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}
      {actuar?.acciones && <BandejaTareas idioma={idioma} actuar={actuar} />}
      {informe.embudo && <VistaEmbudo idioma={idioma} embudo={informe.embudo} />}
    </>
  );
}

/** Botones de una señal; los ya hechos salen como texto, no como botón. */
function BotonesSenal({ idioma, senal, actuar }: { idioma: Idioma; senal: SenalFuga; actuar: Actuar }) {
  const importe = usd(Math.round((actuar.acciones?.creditoPorDefectoUsd ?? 0) * 100));
  return (
    <span className="acciones-senal">
      {accionesDeSenal(senal, actuar.acciones).map(({ tipo, hecha }) =>
        hecha ? (
          <span key={tipo} className="detalle">
            {' · '}
            {t(idioma, `panel.accionHecha.${tipo}`)}
          </span>
        ) : (
          <Boton
            key={tipo}
            variante="secundario"
            disabled={actuar.ocupado}
            onClick={() => actuar.onAccion(tipo, senal)}
          >
            {t(idioma, `panel.accionRetencion.${tipo}`, { importe })}
          </Boton>
        ),
      )}
    </span>
  );
}

/** Tareas abiertas de coordinación (llamar o revisar con el prestador), de la más antigua a la más nueva. */
function BandejaTareas({ idioma, actuar }: { idioma: Idioma; actuar: Actuar }) {
  const tareas = actuar.acciones?.tareas ?? [];
  return (
    <section aria-labelledby="titulo-tareas-retencion">
      <h4 id="titulo-tareas-retencion">{t(idioma, 'panel.tareasRetencion', { n: tareas.length })}</h4>
      {tareas.length === 0 ? (
        <p className="detalle">{t(idioma, 'panel.sinTareas')}</p>
      ) : (
        <ul>
          {tareas.map((a) => (
            <li key={a.id}>
              {t(idioma, 'panel.tareaDetalle', {
                senal: t(idioma, `panel.senal.${a.senal.tipo}`),
                cliente: idCorto(a.senal.clienteId) ?? '—',
                prestador: idCorto(a.senal.prestadorId) ?? '',
                fecha: horaCuba(a.creadaEn),
              })}
              {a.nota && <span className="detalle"> · {a.nota}</span>}{' '}
              <Boton variante="secundario" disabled={actuar.ocupado} onClick={() => actuar.onCerrar(a.id)}>
                {t(idioma, 'panel.marcarHecha')}
              </Boton>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Embudo de solicitudes creadas en el periodo: cada paso con su conversión desde el anterior, y las salidas. */
function VistaEmbudo({ idioma, embudo }: { idioma: Idioma; embudo: EmbudoSolicitudes }) {
  return (
    <section aria-labelledby="titulo-embudo">
      <h4 id="titulo-embudo">{t(idioma, 'panel.embudo')}</h4>
      <p className="detalle">{t(idioma, 'panel.embudoAyuda')}</p>
      <ol>
        {embudo.pasos.map((p) => (
          <li key={p.paso}>
            {t(idioma, 'panel.embudoPaso', { paso: t(idioma, `panel.pasoEmbudo.${p.paso}`), n: p.cuenta })}
            {p.conversion !== null && (
              <span className="detalle">
                {' · '}
                {t(idioma, 'panel.embudoConversion', { valor: fraccion(idioma, p.conversion) })}
              </span>
            )}
          </li>
        ))}
      </ol>
      <ul>
        {embudo.salidas.map((p) => (
          <li key={p.paso} className="detalle">
            {t(idioma, 'panel.embudoPaso', { paso: t(idioma, `panel.pasoEmbudo.${p.paso}`), n: p.cuenta })}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Carga el informe de retención del mismo periodo que los indicadores. */
export function Retencion({
  api,
  idioma,
  dias,
  version,
  puedeActuar = false,
}: {
  api: Api;
  idioma: Idioma;
  dias: number;
  version: number;
  puedeActuar?: boolean;
}) {
  const [informe, setInforme] = useState<InformeRetencion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [acciones, setAcciones] = useState<AccionesRetencion | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [errorAccion, setErrorAccion] = useState<string | null>(null);
  const codigo = (e: unknown) => (e instanceof ErrorApi ? e.codigo : 'desconocido');

  const cargarAcciones = useCallback(() => {
    if (!puedeActuar) return Promise.resolve();
    return api
      .pedir<AccionesRetencion>('GET', RUTA_ACCIONES_RETENCION)
      .then(setAcciones)
      .catch(() => setAcciones(null));
  }, [api, puedeActuar]);

  useEffect(() => {
    void cargarAcciones();
  }, [cargarAcciones, version]);

  const hacer = (peticion: () => Promise<unknown>) => {
    setOcupado(true);
    setErrorAccion(null);
    peticion()
      .then(cargarAcciones)
      .catch((e: unknown) => setErrorAccion(codigo(e)))
      .finally(() => setOcupado(false));
  };

  const actuar: Actuar | undefined = puedeActuar
    ? {
        acciones,
        ocupado,
        onAccion: (tipo, senal) => {
          if (
            tipo === 'credito_regreso' &&
            !window.confirm(
              t(idioma, 'panel.confirmarCredito', {
                importe: usd(Math.round((acciones?.creditoPorDefectoUsd ?? 0) * 100)),
                cliente: idCorto(senal.clienteId) ?? '',
              }),
            )
          )
            return;
          hacer(() =>
            api.pedir('POST', RUTA_ACCIONES_RETENCION, {
              tipo,
              senal: { tipo: senal.tipo, clienteId: senal.clienteId, prestadorId: senal.prestadorId },
            }),
          );
        },
        onCerrar: (id) => hacer(() => api.pedir('POST', rutaCerrarTareaRetencion(id), {})),
      }
    : undefined;

  useEffect(() => {
    setError(null);
    api
      .pedir<InformeRetencion>('GET', rutaRetencion(dias))
      .then(setInforme)
      .catch((e: unknown) => setError(e instanceof ErrorApi ? e.codigo : 'desconocido'));
  }, [api, dias, version]);

  return (
    <section aria-labelledby="titulo-retencion">
      <h3 id="titulo-retencion">{t(idioma, 'panel.retencion')}</h3>
      <p className="detalle">{t(idioma, 'panel.retencionAyuda')}</p>
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      {!informe && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
      {errorAccion && <Aviso tipo="peligro">{t(idioma, 'panel.accionError', { codigo: errorAccion })}</Aviso>}
      {informe && <VistaRetencion idioma={idioma} informe={informe} actuar={actuar} />}
    </section>
  );
}
