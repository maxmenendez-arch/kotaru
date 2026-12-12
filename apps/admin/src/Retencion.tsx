import type { Idioma } from '@e24/config';
import { t } from '@e24/textos';
import { Aviso } from '@e24/ui';
import { useEffect, useState } from 'react';
import { type Api, ErrorApi } from './api';
import {
  type EmbudoSolicitudes,
  type InformeRetencion,
  TIPOS_SENAL,
  cifraIndicador,
  horaCuba,
  idCorto,
  rutaRetencion,
} from './logica';

/* F1-42 (D-85, D-86): recompra a 30, 60 y 90 días, clientes con 2 o más servicios, señales de fuga y embudo. Solo lectura. */

const fraccion = (idioma: Idioma, valor: number | null) =>
  cifraIndicador(idioma, 'fraccion', valor) ?? t(idioma, 'panel.sinDatos');

/** El informe ya cargado: tarjetas de recompra y lista de señales agrupadas por tipo. */
export function VistaRetencion({ idioma, informe }: { idioma: Idioma; informe: InformeRetencion }) {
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
              <ul>
                {lista.map((s) => (
                  <li key={`${s.tipo}-${s.clienteId ?? ''}-${s.prestadorId}`} className="detalle">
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
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}
      {informe.embudo && <VistaEmbudo idioma={idioma} embudo={informe.embudo} />}
    </>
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
export function Retencion({ api, idioma, dias, version }: { api: Api; idioma: Idioma; dias: number; version: number }) {
  const [informe, setInforme] = useState<InformeRetencion | null>(null);
  const [error, setError] = useState<string | null>(null);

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
      {informe && <VistaRetencion idioma={idioma} informe={informe} />}
    </section>
  );
}
