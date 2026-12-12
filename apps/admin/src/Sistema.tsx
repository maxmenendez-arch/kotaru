import type { Idioma } from '@e24/config';
import { t } from '@e24/textos';
import { Aviso, Boton } from '@e24/ui';
import { useCallback, useEffect, useState } from 'react';
import { type Api, ErrorApi } from './api';
import { type EstadoSistema, horaCuba, ordenarAlertas, textoAlertaSistema } from './logica';

/* Panel 3 (F1-41, D-83): estado técnico del sistema. Solo lectura, sin datos personales. */

const codigoDe = (e: unknown) => (e instanceof ErrorApi ? e.codigo : 'desconocido');
const ACTUALIZAR_CADA_MS = 60_000;

/** El informe ya cargado: alertas arriba (en palabras y con su nivel), luego servicios, copia, avisos y peticiones. */
export function InformeSistema({ idioma, estado: s }: { idioma: Idioma; estado: EstadoSistema }) {
  const alertas = ordenarAlertas(s.alertas);
  const p = s.api.peticiones;
  return (
    <>
      <p className="detalle">
        {t(idioma, 'panel.sis.version', { version: s.version, entorno: s.entorno })} ·{' '}
        {t(idioma, 'panel.sis.arrancada', { hora: horaCuba(s.api.arrancadaEn) })}
      </p>
      <h3>{t(idioma, 'panel.sis.alertas')}</h3>
      {alertas.length === 0 ? (
        <Aviso tipo="exito">{t(idioma, 'panel.sis.todoBien')}</Aviso>
      ) : (
        <ul className="alertas-sistema" aria-live="polite">
          {alertas.map((a) => (
            <li key={a.codigo} className={`alerta-sistema alerta-sistema--${a.nivel}`}>
              <strong>{t(idioma, `panel.sis.nivel.${a.nivel}`)}:</strong> {textoAlertaSistema(idioma, a)}
            </li>
          ))}
        </ul>
      )}
      <h3>{t(idioma, 'panel.sis.servicios')}</h3>
      <dl className="datos-sistema">
        <dt>{t(idioma, 'panel.sis.baseDatos')}</dt>
        <dd>{t(idioma, `panel.sis.estado.${s.baseDeDatos}`)}</dd>
        <dt>{t(idioma, 'panel.sis.redis')}</dt>
        <dd>{t(idioma, `panel.sis.estado.${s.redis}`)}</dd>
        <dt>{t(idioma, 'panel.sis.latido')}</dt>
        <dd>{s.ultimoLatido ? horaCuba(s.ultimoLatido) : t(idioma, 'panel.sis.sinLatido')}</dd>
        {s.tareas.length > 0 && (
          <>
            <dt>{t(idioma, 'panel.sis.tareas')}</dt>
            <dd>
              <ul className="tareas-sistema">
                {s.tareas.map((x) => (
                  <li key={x.nombre}>
                    {t(idioma, 'panel.sis.tarea', {
                      nombre: x.nombre,
                      resultado: t(idioma, `panel.sis.resultadoTarea.${x.resultado}`),
                      hora: horaCuba(x.en),
                    })}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
        <dt>{t(idioma, 'panel.sis.copia')}</dt>
        <dd>
          {s.ultimaCopia
            ? t(idioma, 'panel.sis.copiaDe', {
                archivo: s.ultimaCopia.archivo,
                hora: horaCuba(s.ultimaCopia.creadaEn),
                resultado: t(idioma, `panel.sis.restauracion.${s.ultimaCopia.restauracion}`),
              })
            : t(idioma, 'panel.sis.sinCopia')}
        </dd>
        <dt>{t(idioma, 'panel.sis.avisos')}</dt>
        <dd>{s.avisosFallidos24h}</dd>
        {s.redis !== 'sin_configurar' && (
          <>
            <dt>{t(idioma, 'panel.sis.cola')}</dt>
            <dd>
              {s.cola
                ? t(idioma, 'panel.sis.colaDe', {
                    espera: s.cola.espera,
                    activos: s.cola.activos,
                    retrasados: s.cola.retrasados,
                    fallidos: s.cola.fallidos,
                  })
                : t(idioma, 'panel.sis.sinCola')}
            </dd>
          </>
        )}
      </dl>
      <h3>{t(idioma, 'panel.sis.peticiones')}</h3>
      <p>
        {t(idioma, 'panel.sis.clases', {
          total: p.total,
          ok: p['2xx'] + p['3xx'],
          cliente: p['4xx'],
          servidor: p['5xx'],
        })}
      </p>
      {s.api.rutas.length === 0 ? (
        <p className="detalle">{t(idioma, 'panel.sis.sinPeticiones')}</p>
      ) : (
        <div className="tabla-envoltura">
          <table className="tabla">
            <caption>{t(idioma, 'panel.sis.rutas')}</caption>
            <thead>
              <tr>
                <th scope="col">{t(idioma, 'panel.sis.ruta')}</th>
                <th scope="col">{t(idioma, 'panel.sis.numPeticiones')}</th>
                <th scope="col">{t(idioma, 'panel.sis.p50')}</th>
                <th scope="col">{t(idioma, 'panel.sis.p95')}</th>
                <th scope="col">{t(idioma, 'panel.sis.errores5xx')}</th>
              </tr>
            </thead>
            <tbody>
              {s.api.rutas.map((r) => (
                <tr key={r.ruta}>
                  <th scope="row">
                    <code>{r.ruta}</code>
                  </th>
                  <td>{r.peticiones}</td>
                  <td>{r.p50 ?? '–'}</td>
                  <td>{r.p95 ?? '–'}</td>
                  <td>{r.errores5xx}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {s.api.errores.length > 0 && (
        <>
          <h3>{t(idioma, 'panel.sis.erroresRecientes')}</h3>
          <ul>
            {s.api.errores.map((e, i) => (
              <li key={`${e.en}-${i}`}>
                {t(idioma, 'panel.sis.error', { hora: horaCuba(e.en), ruta: e.ruta, estado: e.estado })}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export function Sistema({ api, idioma }: { api: Api; idioma: Idioma }) {
  const [estado, setEstado] = useState<EstadoSistema | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);

  const cargar = useCallback(() => {
    setCargando(true);
    api
      .pedir<EstadoSistema>('GET', '/panel/sistema')
      .then((s) => {
        setEstado(s);
        setError(null);
      })
      .catch((e: unknown) => setError(codigoDe(e)))
      .finally(() => setCargando(false));
  }, [api]);
  useEffect(() => {
    cargar();
    const reloj = setInterval(cargar, ACTUALIZAR_CADA_MS);
    return () => clearInterval(reloj);
  }, [cargar]);

  return (
    <section aria-labelledby="titulo-sistema">
      <h2 id="titulo-sistema">{t(idioma, 'panel.sistema')}</h2>
      <p className="detalle">{t(idioma, 'panel.sis.ayuda')}</p>
      <div className="fila-acciones">
        <Boton variante="secundario" onClick={cargar} cargando={cargando}>
          {t(idioma, 'panel.actualizarAhora')}
        </Boton>
      </div>
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      {!estado && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
      {estado && <InformeSistema idioma={idioma} estado={estado} />}
    </section>
  );
}
