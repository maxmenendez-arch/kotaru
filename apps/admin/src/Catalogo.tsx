import { type Idioma, localHabana } from '@e24/config';
import { t } from '@e24/textos';
import { Aviso, Boton, Campo } from '@e24/ui';
import { type FormEvent, useEffect, useState } from 'react';
import { type Api, ErrorApi } from './api';
import { type ServicioCatalogo, cuerpoServicio, motivoNoActivable } from './logica';

/* Panel 2 (F1-33): catálogo. Solo la administración cambia; la API no activa nada sin base legal. */

const codigoDe = (e: unknown) => (e instanceof ErrorApi ? e.codigo : 'desconocido');
const ERRORES_ACTIVAR: Record<string, 'panel.faltaBaseLegal' | 'panel.autorizacionVencida'> = {
  falta_base_legal: 'panel.faltaBaseLegal',
  autorizacion_vencida: 'panel.autorizacionVencida',
};

type Mensaje = { tipo: 'exito' | 'peligro'; texto: string } | null;

/** Un servicio del catálogo: estado, base legal y autorización; la administración los edita y lo activa o desactiva. */
export function FichaServicio({
  api,
  idioma,
  servicio,
  editable,
  hoy,
  alGuardar,
}: {
  api: Api;
  idioma: Idioma;
  servicio: ServicioCatalogo;
  editable: boolean;
  hoy: string;
  alGuardar: (s: ServicioCatalogo) => void;
}) {
  const [baseLegal, setBaseLegal] = useState(servicio.baseLegal ?? '');
  const [numero, setNumero] = useState(servicio.autorizacionNumero ?? '');
  const [vence, setVence] = useState(servicio.autorizacionVence ?? '');
  const [mensaje, setMensaje] = useState<Mensaje>(null);
  const [ocupado, setOcupado] = useState(false);
  const noActivable = motivoNoActivable(servicio, hoy);
  const nombre = (idioma === 'en' && servicio.nombre.en) || servicio.nombre['es-CU'];

  const guardar = async (e: FormEvent) => {
    e.preventDefault();
    setMensaje(null);
    const cuerpo = cuerpoServicio(servicio, { baseLegal, autorizacionNumero: numero, autorizacionVence: vence });
    if ('error' in cuerpo) {
      setMensaje({ tipo: 'peligro', texto: t(idioma, `panel.${cuerpo.error}`) });
      return;
    }
    setOcupado(true);
    try {
      alGuardar(await api.pedir<ServicioCatalogo>('PUT', `/catalogo/${servicio.codigo}`, cuerpo));
      setMensaje({ tipo: 'exito', texto: t(idioma, 'panel.servicioGuardado') });
    } catch (err) {
      setMensaje({ tipo: 'peligro', texto: t(idioma, 'panel.errorApi', { codigo: codigoDe(err) }) });
    } finally {
      setOcupado(false);
    }
  };

  const cambiarActivo = async () => {
    setMensaje(null);
    setOcupado(true);
    try {
      const accion = servicio.activo ? 'desactivar' : 'activar';
      alGuardar(await api.pedir<ServicioCatalogo>('POST', `/catalogo/${servicio.codigo}/${accion}`));
      setMensaje({ tipo: 'exito', texto: t(idioma, 'panel.servicioGuardado') });
    } catch (err) {
      const codigo = codigoDe(err);
      const clave = ERRORES_ACTIVAR[codigo];
      setMensaje({ tipo: 'peligro', texto: clave ? t(idioma, clave) : t(idioma, 'panel.errorApi', { codigo }) });
    } finally {
      setOcupado(false);
    }
  };

  return (
    <li className={`ficha-servicio${servicio.activo ? '' : ' ficha-servicio--inactiva'}`}>
      {/* D-106: nombre en negrita, código en gris y el estado en etiquetas con texto y color de grupo. */}
      <div className="ficha-servicio__cabecera">
        <p className="ficha-servicio__nombre">
          <strong>{nombre}</strong> <code>{servicio.codigo}</code>
        </p>
        <p className="explicacion__marcas">
          <span className={`e24-chip estado-panel estado-panel--${servicio.activo ? 'hecho' : 'cerrado'}`}>
            {t(idioma, servicio.activo ? 'panel.activo' : 'panel.inactivo')}
          </span>
          {!servicio.baseLegal && (
            <span className="e24-chip estado-panel estado-panel--atencion">{t(idioma, 'panel.pendienteLegal')}</span>
          )}
        </p>
      </div>
      {servicio.autorizacionVence && (
        <p className="detalle">{t(idioma, 'panel.autorizacionVenceEl', { fecha: servicio.autorizacionVence })}</p>
      )}
      {editable ? (
        <form className="formulario formulario--rejilla" onSubmit={guardar} noValidate>
          <Campo
            etiqueta={t(idioma, 'panel.baseLegal')}
            value={baseLegal}
            onChange={(e) => setBaseLegal(e.target.value)}
          />
          <Campo
            etiqueta={t(idioma, 'panel.autorizacionNumero')}
            value={numero}
            onChange={(e) => setNumero(e.target.value)}
          />
          <Campo
            etiqueta={t(idioma, 'panel.autorizacionVence')}
            inputMode="numeric"
            value={vence}
            onChange={(e) => setVence(e.target.value)}
          />
          <div className="acciones">
            <Boton type="submit" variante="primario" cargando={ocupado}>
              {t(idioma, 'panel.guardar')}
            </Boton>
            <Boton
              variante="secundario"
              cargando={ocupado}
              disabled={!servicio.activo && noActivable !== null}
              onClick={() => void cambiarActivo()}
            >
              {t(idioma, servicio.activo ? 'panel.desactivar' : 'panel.activar')}
            </Boton>
          </div>
          {!servicio.activo && noActivable && <p className="detalle">{t(idioma, `panel.${noActivable}`)}</p>}
        </form>
      ) : (
        servicio.baseLegal && <p className="detalle">{servicio.baseLegal}</p>
      )}
      {mensaje && <Aviso tipo={mensaje.tipo}>{mensaje.texto}</Aviso>}
    </li>
  );
}

/** Pestaña «Catálogo»: la ven coordinación y administración; solo la administración la cambia. */
export function Catalogo({ api, idioma, editable }: { api: Api; idioma: Idioma; editable: boolean }) {
  const [servicios, setServicios] = useState<ServicioCatalogo[] | null>(null);
  const [porVencer, setPorVencer] = useState<ServicioCatalogo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const hoy = localHabana(Date.now()).fecha;

  useEffect(() => {
    api
      .pedir<ServicioCatalogo[]>('GET', '/catalogo/todos')
      .then(setServicios)
      .catch((e: unknown) => setError(codigoDe(e)));
    api
      .pedir<ServicioCatalogo[]>('GET', '/catalogo/por-vencer?dias=30')
      .then(setPorVencer)
      .catch(() => setPorVencer([]));
  }, [api]);
  const reemplazar = (nuevo: ServicioCatalogo) =>
    setServicios((prev) => prev?.map((s) => (s.codigo === nuevo.codigo ? nuevo : s)) ?? prev);

  return (
    <section aria-labelledby="titulo-catalogo">
      <h2 id="titulo-catalogo">{t(idioma, 'panel.catalogo')}</h2>
      <p className="detalle">{t(idioma, 'panel.catalogoAyuda')}</p>
      {!editable && <p className="detalle">{t(idioma, 'panel.catalogoSoloLectura')}</p>}
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      {porVencer.length > 0 && (
        <Aviso tipo="atencion">
          {t(idioma, 'panel.catalogoPorVencer')}:{' '}
          {porVencer.map((s) => `${s.codigo} (${s.autorizacionVence ?? ''})`).join(', ')}
        </Aviso>
      )}
      {!servicios && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
      {servicios && (
        <ul className="fichas-catalogo">
          {servicios.map((s) => (
            <FichaServicio
              key={`${s.codigo}-${String(s.activo)}`}
              api={api}
              idioma={idioma}
              servicio={s}
              editable={editable}
              hoy={hoy}
              alGuardar={reemplazar}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
