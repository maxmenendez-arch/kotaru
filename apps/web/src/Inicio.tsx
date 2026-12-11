import { idiomaPreferido, t } from '@e24/textos';
import { marca } from '@e24/config';

const idioma = idiomaPreferido(typeof navigator === 'undefined' ? undefined : navigator.languages);

/**
 * Vista previa privada. Los textos públicos definitivos (servicios, precios, garantías) se
 * editarán desde el panel y los revisará el abogado antes del lanzamiento: el Decreto-Ley
 * 91/2024 sanciona publicitar actividades no autorizadas. Aquí solo hay texto neutro.
 */
export function Inicio({ ruta }: { ruta: string }) {
  const enApp = ruta.startsWith('/app');
  return (
    <main className="pagina" lang={idioma}>
      <p className="aviso" role="note">
        {t(idioma, 'comun.vistaPrevia')}
      </p>
      <h1>{marca.nombre}</h1>
      {enApp ? (
        <section>
          <h2>{t(idioma, 'app.titulo')}</h2>
          <p>{t(idioma, 'app.descripcion')}</p>
          <p>{t(idioma, 'comun.enConstruccion')}</p>
        </section>
      ) : (
        <section>
          <p className="entrada">{t(idioma, 'sitio.entrada')}</p>
          <a className="boton" href="/app">
            {t(idioma, 'sitio.entrarApp')}
          </a>
        </section>
      )}
      <footer>{t(idioma, 'sitio.pie')}</footer>
    </main>
  );
}
