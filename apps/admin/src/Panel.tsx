import type { Idioma } from '@e24/config';
import { idiomaPreferido, t } from '@e24/textos';
import { Boton } from '@e24/ui';
import { useEffect, useMemo, useState } from 'react';
import { Acceso } from './Acceso';
import { Api } from './api';
import { puedeDarDeAlta, puedeVerPanel } from './logica';
import { AltaTelefono, Cola, Monitor } from './Operaciones';

type Yo = { usuarioId: string; roles: string[]; mfa: boolean };
type Vista = 'monitor' | 'cola' | 'alta';

const idiomaNavegador = idiomaPreferido(typeof navigator === 'undefined' ? undefined : navigator.languages);

/** Pestañas del panel según el rol (la API vuelve a comprobarlo en cada llamada). */
export function vistasPara(roles: readonly string[]): Vista[] {
  return puedeDarDeAlta(roles) ? ['monitor', 'cola', 'alta'] : ['monitor', 'cola'];
}

const TITULO: Record<Vista, 'panel.monitor' | 'panel.cola' | 'panel.altaTelefono'> = {
  monitor: 'panel.monitor',
  cola: 'panel.cola',
  alta: 'panel.altaTelefono',
};

/** Panel de operaciones: solo personal con doble factor (F1-32). */
export function Panel({ api: apiInicial, idioma = idiomaNavegador }: { api?: Api; idioma?: Idioma }) {
  const api = useMemo(() => apiInicial ?? new Api(), [apiInicial]);
  const [yo, setYo] = useState<Yo | null>(null);
  const [comprobando, setComprobando] = useState(api.conSesion);
  const [vista, setVista] = useState<Vista>('monitor');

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
          {vista === 'cola' && <Cola api={api} idioma={idioma} />}
          {vista === 'alta' && puedeDarDeAlta(yo.roles) && <AltaTelefono api={api} idioma={idioma} />}
        </>
      )}
    </main>
  );
}
