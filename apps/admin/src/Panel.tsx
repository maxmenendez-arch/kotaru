import type { Idioma } from '@e24/config';
import { type ClaveTexto, idiomaPreferido, t } from '@e24/textos';
import { Boton } from '@e24/ui';
import { useEffect, useMemo, useState } from 'react';
import { Acceso } from './Acceso';
import { Auditoria } from './Auditoria';
import { Catalogo } from './Catalogo';
import { Finanzas } from './Finanzas';
import { Incidencias } from './Incidencias';
import { Indicadores } from './Indicadores';
import { Sistema } from './Sistema';
import { Api } from './api';
import {
  puedeAsignarAMano,
  puedeDarDeAlta,
  puedeEditarConfiguracion,
  puedeVerAsignacion,
  puedeVerAuditoria,
  puedeVerConfiguracion,
  puedeVerPanel,
  puedeEditarCatalogo,
  puedeVerCatalogo,
  puedeVerFinanzas,
  puedeVerIncidencias,
  puedeVerIndicadores,
  puedeVerSistema,
  puedeVerVerificacion,
} from './logica';
import { AltaTelefono, Cola, Monitor } from './Operaciones';
import { Asignacion, Configuracion } from './Panel2';
import { Verificacion } from './Verificacion';

type Yo = { usuarioId: string; roles: string[]; mfa: boolean };
type Vista =
  | 'monitor'
  | 'cola'
  | 'alta'
  | 'asignacion'
  | 'verificacion'
  | 'catalogo'
  | 'configuracion'
  | 'incidencias'
  | 'finanzas'
  | 'indicadores'
  | 'sistema'
  | 'auditoria';

const idiomaNavegador = idiomaPreferido(typeof navigator === 'undefined' ? undefined : navigator.languages);

/** Pestañas del panel según el rol (la API vuelve a comprobarlo en cada llamada). */
export function vistasPara(roles: readonly string[]): Vista[] {
  const vistas: Vista[] = ['monitor', 'cola'];
  if (puedeDarDeAlta(roles)) vistas.push('alta');
  if (puedeVerAsignacion(roles)) vistas.push('asignacion');
  if (puedeVerVerificacion(roles)) vistas.push('verificacion');
  if (puedeVerCatalogo(roles)) vistas.push('catalogo');
  if (puedeVerConfiguracion(roles)) vistas.push('configuracion');
  if (puedeVerIncidencias(roles)) vistas.push('incidencias');
  if (puedeVerFinanzas(roles)) vistas.push('finanzas');
  if (puedeVerIndicadores(roles)) vistas.push('indicadores');
  if (puedeVerSistema(roles)) vistas.push('sistema');
  if (puedeVerAuditoria(roles)) vistas.push('auditoria');
  return vistas;
}

const TITULO: Record<Vista, ClaveTexto> = {
  monitor: 'panel.monitor',
  cola: 'panel.cola',
  alta: 'panel.altaTelefono',
  asignacion: 'panel.asignacion',
  verificacion: 'panel.verificacion',
  catalogo: 'panel.catalogo',
  configuracion: 'panel.configuracion',
  incidencias: 'panel.incidencias',
  finanzas: 'panel.finanzas',
  indicadores: 'panel.indicadores',
  sistema: 'panel.sistema',
  auditoria: 'panel.auditoria',
};

/** Panel de operaciones: solo personal con doble factor (F1-32). */
export function Panel({ api: apiInicial, idioma = idiomaNavegador }: { api?: Api; idioma?: Idioma }) {
  const api = useMemo(() => apiInicial ?? new Api(), [apiInicial]);
  const [yo, setYo] = useState<Yo | null>(null);
  const [comprobando, setComprobando] = useState(api.conSesion);
  const [vista, setVista] = useState<Vista>('monitor');
  const [solicitudElegida, setSolicitudElegida] = useState('');

  const comprobar = () => {
    if (!api.conSesion) {
      setYo(null);
      setComprobando(false);
      return;
    }
    setComprobando(true);
    api
      .pedir<Yo>('GET', '/yo')
      .then(setYo)
      .catch(() => setYo(null))
      .finally(() => setComprobando(false));
  };
  useEffect(comprobar, [api]);

  const salir = async () => {
    await api.salir();
    setYo(null);
  };

  const dentro = puedeVerPanel(yo);
  return (
    <main className="pagina pagina--panel" lang={idioma}>
      <header className="cabecera-panel">
        <h1>{t(idioma, 'panel.titulo')}</h1>
        {dentro && (
          <Boton variante="texto" onClick={() => void salir()}>
            {t(idioma, 'panel.salir')}
          </Boton>
        )}
      </header>
      {comprobando && <p role="status">{t(idioma, 'comun.cargando')}</p>}
      {!comprobando && !dentro && <Acceso api={api} idioma={idioma} alEntrar={comprobar} />}
      {!comprobando && dentro && yo && (
        <>
          <nav aria-label={t(idioma, 'panel.titulo')} className="pestanas">
            {vistasPara(yo.roles).map((v) => (
              <button
                key={v}
                type="button"
                className={v === vista ? 'pestana pestana--activa' : 'pestana'}
                aria-current={v === vista ? 'page' : undefined}
                onClick={() => setVista(v)}
              >
                {t(idioma, TITULO[v])}
              </button>
            ))}
          </nav>
          {vista === 'monitor' && <Monitor api={api} idioma={idioma} />}
          {vista === 'cola' && (
            <Cola
              api={api}
              idioma={idioma}
              alVerAsignacion={
                puedeVerAsignacion(yo.roles)
                  ? (id) => {
                      setSolicitudElegida(id);
                      setVista('asignacion');
                    }
                  : undefined
              }
            />
          )}
          {vista === 'alta' && puedeDarDeAlta(yo.roles) && <AltaTelefono api={api} idioma={idioma} />}
          {vista === 'asignacion' && puedeVerAsignacion(yo.roles) && (
            <Asignacion
              key={solicitudElegida}
              api={api}
              idioma={idioma}
              puedeAsignar={puedeAsignarAMano(yo.roles)}
              solicitudInicial={solicitudElegida}
            />
          )}
          {vista === 'verificacion' && puedeVerVerificacion(yo.roles) && (
            <Verificacion api={api} idioma={idioma} roles={yo.roles} />
          )}
          {vista === 'catalogo' && puedeVerCatalogo(yo.roles) && (
            <Catalogo api={api} idioma={idioma} editable={puedeEditarCatalogo(yo.roles)} />
          )}
          {vista === 'configuracion' && puedeVerConfiguracion(yo.roles) && (
            <Configuracion api={api} idioma={idioma} editable={puedeEditarConfiguracion(yo.roles)} />
          )}
          {vista === 'incidencias' && puedeVerIncidencias(yo.roles) && <Incidencias api={api} idioma={idioma} />}
          {vista === 'finanzas' && puedeVerFinanzas(yo.roles) && (
            <Finanzas api={api} idioma={idioma} roles={yo.roles} usuarioId={yo.usuarioId} />
          )}
          {vista === 'indicadores' && puedeVerIndicadores(yo.roles) && (
            <Indicadores api={api} idioma={idioma} roles={yo.roles} />
          )}
          {vista === 'sistema' && puedeVerSistema(yo.roles) && <Sistema api={api} idioma={idioma} />}
          {vista === 'auditoria' && puedeVerAuditoria(yo.roles) && <Auditoria api={api} idioma={idioma} />}
        </>
      )}
    </main>
  );
}
