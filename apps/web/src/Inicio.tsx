import { idiomaPreferido, t as traducir, type ClaveTexto } from '@e24/textos';
import { EnlaceBoton, Marca, Tarjeta } from '@e24/ui';

const idioma = idiomaPreferido(typeof navigator === 'undefined' ? undefined : navigator.languages);
const t = (clave: ClaveTexto) => traducir(idioma, clave);

const PILARES = [
  [
    'sitio.pilares.verificados',
    'sitio.pilares.verificadosTexto',
    'M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3zm-3.2 9.2l2.2 2.2 4.4-4.6',
  ],
  [
    'sitio.pilares.justa',
    'sitio.pilares.justaTexto',
    'M12 4v16M5 8h14M7 8l-3 6a3 3 0 0 0 6 0L7 8zm10 0l-3 6a3 3 0 0 0 6 0l-3-6z',
  ],
  [
    'sitio.pilares.bitacora',
    'sitio.pilares.bitacoraTexto',
    'M7 3h8l4 4v14H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm2 8h6M9 15h6M9 7h3',
  ],
] as const;

const PASOS = ['sitio.pasos.uno', 'sitio.pasos.dos', 'sitio.pasos.tres'] as const;

/**
 * Vista previa privada. Los textos públicos definitivos (servicios, precios, garantías) se
 * editarán desde el panel y los revisará el abogado antes del lanzamiento: el Decreto-Ley
 * 91/2024 sanciona publicitar actividades no autorizadas. Aquí solo hay texto neutro, sin precios
 * ni garantías, y todo queda pendiente de validación legal (D-94).
 */
export function Inicio({ ruta }: { ruta: string }) {
  if (ruta.startsWith('/app'))
    return (
      <main className="pagina" lang={idioma}>
        <Marca />
        <Tarjeta titulo={t('app.titulo')}>
          <p>{t('app.descripcion')}</p>
          <p>{t('comun.enConstruccion')}</p>
        </Tarjeta>
      </main>
    );
  return (
    <div className="sitio" lang={idioma}>
      <p className="sitio-previa">{t('comun.vistaPrevia')}</p>
      <header className="sitio-cabecera">
        <div className="sitio-contenedor sitio-cabecera__fila">
          <a href="/" className="sitio-cabecera__marca">
            <Marca />
          </a>
          <a href="/app" className="sitio-cabecera__entrar">
            {t('sitio.entrar')}
          </a>
        </div>
      </header>
      <main>
        <section className="sitio-heroe">
          <div className="sitio-contenedor sitio-heroe__rejilla">
            <div className="sitio-heroe__texto">
              <p className="sitio-etiqueta">{t('sitio.etiqueta')}</p>
              <h1>{t('sitio.titular')}</h1>
              <p className="sitio-entrada">{t('sitio.entrada')}</p>
              <div className="sitio-acciones">
                <EnlaceBoton href="/app" grande>
                  {t('sitio.entrarApp')}
                </EnlaceBoton>
                <a href="#como-funciona" className="sitio-enlace">
                  {t('sitio.comoFunciona')}
                </a>
              </div>
            </div>
            <Muestra />
          </div>
        </section>

        <section className="sitio-contenedor sitio-pilares" aria-label={t('sitio.etiqueta')}>
          {PILARES.map(([titulo, texto, icono]) => (
            <article key={titulo} className="sitio-pilar">
              <span className="sitio-pilar__icono" aria-hidden="true">
                <svg
                  viewBox="0 0 24 24"
                  width="24"
                  height="24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d={icono} />
                </svg>
              </span>
              <h2>{t(titulo)}</h2>
              <p>{t(texto)}</p>
            </article>
          ))}
        </section>

        <section id="como-funciona" className="sitio-contenedor sitio-pasos">
          <h2>{t('sitio.comoFunciona')}</h2>
          <ol>
            {PASOS.map((p, i) => (
              <li key={p}>
                <span className="sitio-pasos__numero" aria-hidden="true">
                  {i + 1}
                </span>
                <p>{t(p)}</p>
              </li>
            ))}
          </ol>
          <EnlaceBoton href="/app" grande>
            {t('sitio.entrarApp')}
          </EnlaceBoton>
        </section>
      </main>
      <footer className="sitio-pie">
        <div className="sitio-contenedor sitio-pie__fila">
          <Marca claro />
          <p>{t('sitio.pie')}</p>
        </div>
      </footer>
    </div>
  );
}

/** Ejemplo ilustrativo de un turno (datos inventados), sin fotos para no gastar datos. */
function Muestra() {
  return (
    <figure className="sitio-muestra" aria-hidden="true">
      <div className="sitio-muestra__tarjeta">
        <div className="sitio-muestra__cabecera">
          <div>
            <p className="sitio-muestra__titulo">{t('sitio.muestra.titulo')}</p>
            <p className="sitio-muestra__horario">{t('sitio.muestra.horario')}</p>
          </div>
          <span className="sitio-muestra__estado">{t('sitio.muestra.estado')}</span>
        </div>
        <ol className="sitio-muestra__linea">
          <li>
            <span className="sitio-muestra__punto sitio-muestra__punto--ok" />
            {t('sitio.muestra.llegada')}
          </li>
          <li>
            <span className="sitio-muestra__punto" />
            {t('sitio.muestra.entrada1')}
          </li>
          <li>
            <span className="sitio-muestra__punto" />
            {t('sitio.muestra.entrada2')}
          </li>
        </ol>
      </div>
      <div className="sitio-muestra__familia">
        <span className="sitio-muestra__avatares">
          <span>M</span>
          <span>A</span>
          <span>L</span>
        </span>
        {t('sitio.muestra.familia')}
      </div>
    </figure>
  );
}
