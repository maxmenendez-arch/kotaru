import type { Idioma } from '@e24/config';
import { type ClaveTexto, idiomaPreferido, t } from '@e24/textos';
import { Boton, Marca } from '@e24/ui';
import { useEffect, useMemo, useState } from 'react';
import { Acceso } from './Acceso';
import { Auditoria } from './Auditoria';
import { Catalogo } from './Catalogo';
import { Finanzas } from './Finanzas';
import { Incidencias } from './Incidencias';
import { Indicadores } from './Indicadores';
import { Personal } from './Personal';
import { PruebaPagoReal } from './PruebaPagoReal';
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
  | 'auditoria'
  | 'personal';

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
  if (roles.includes('administrador')) vistas.push('personal');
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
  personal: 'panel.personal.titulo',
};

/** Icono de trazo de cada pestaña (24×24, decorativo: el nombre va siempre escrito). */
const ICONO: Record<Vista, string> = {
  monitor: 'M3 12h4l3-7 4 14 3-7h4',
  cola: 'M4 6h16M4 12h16M4 18h10',
  alta: 'M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11 11 0 0 0 3.5.56 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1L6.6 10.8z',
  asignacion: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm8 0l2 2 4-4',
  verificacion: 'M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3zm-3 9l2 2 4-4',
  catalogo: 'M4 5h7v7H4zM13 5h7v7h-7zM4 14h7v5H4zM13 14h7v5h-7z',
  configuracion: 'M4 7h10M18 7h2M4 17h4M12 17h8M14 4v6M8 14v6',
  incidencias: 'M12 4l9 16H3L12 4zm0 6v4m0 3v.5',
  finanzas: 'M3 7h18v12H3zM3 11h18M7 15h3',
  indicadores: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  sistema: 'M4 5h16v10H4zM8 19h8M12 15v4',
  auditoria: 'M7 3h8l4 4v14H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm2 9h6M9 16h6',
  personal: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-1a6 6 0 0 1 12 0v1M17 11l2 2 4-4',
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
  if (!dentro || !yo)
    return (
      <main className="pagina pagina--acceso" lang={idioma}>
        <div className="acceso-marca">
          <Marca />
        </div>
        <h1 className="acceso-titulo">{t(idioma, 'panel.titulo')}</h1>
        {comprobando && <p role="status">{t(idioma, 'comun.cargando')}</p>}
        {!comprobando && <Acceso api={api} idioma={idioma} alEntrar={comprobar} />}
      </main>
    );
  return (
    <div className="panel" lang={idioma}>
      <aside className="panel-lateral">
        <div className="panel-lateral__marca">
          <Marca claro />
        </div>
        <nav aria-label={t(idioma, 'panel.titulo')} className="pestanas">
          {vistasPara(yo.roles).map((v) => (
            <button
              key={v}
              type="button"
              className={v === vista ? 'pestana pestana--activa' : 'pestana'}
              aria-current={v === vista ? 'page' : undefined}
              onClick={() => setVista(v)}
            >
              <svg
                className="pestana__icono"
                viewBox="0 0 24 24"
                width="20"
                height="20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                focusable="false"
              >
                <path d={ICONO[v]} />
              </svg>
              <span>{t(idioma, TITULO[v])}</span>
            </button>
          ))}
        </nav>
        <Boton variante="texto" className="panel-lateral__salir" onClick={() => void salir()}>
          {t(idioma, 'panel.salir')}
        </Boton>
      </aside>
      <main className="pagina pagina--panel">
        <header className="cabecera-panel">
          <h1>{t(idioma, 'panel.titulo')}</h1>
        </header>
        {comprobando && <p role="status">{t(idioma, 'comun.cargando')}</p>}
        {vista === 'monitor' && <Monitor api={api} idioma={idioma} roles={yo.roles} />}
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
        {vista === 'sistema' && yo.roles.includes('administrador') && <PruebaPagoReal api={api} idioma={idioma} />}
        {vista === 'auditoria' && puedeVerAuditoria(yo.roles) && <Auditoria api={api} idioma={idioma} />}
        {vista === 'personal' && yo.roles.includes('administrador') && (
          <Personal api={api} idioma={idioma} yoId={yo.usuarioId} />
        )}
      </main>
    </div>
  );
}
