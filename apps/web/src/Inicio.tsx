import { marca } from '@e24/config';
import { idiomaPreferido, t } from '@e24/textos';
import { Aviso, EnlaceBoton, Tarjeta } from '@e24/ui';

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
      <Aviso tipo="atencion">{t(idioma, 'comun.vistaPrevia')}</Aviso>
      <h1>{marca.nombre}</h1>
      {enApp ? (
        <Tarjeta titulo={t(idioma, 'app.titulo')}>
          <p>{t(idioma, 'app.descripcion')}</p>
          <p>{t(idioma, 'comun.enConstruccion')}</p>
        </Tarjeta>
      ) : (
        <section>
          <p className="entrada">{t(idioma, 'sitio.entrada')}</p>
          <EnlaceBoton href="/app" grande>
            {t(idioma, 'sitio.entrarApp')}
          </EnlaceBoton>
        </section>
      )}
      <footer>{t(idioma, 'sitio.pie')}</footer>
    </main>
  );
}
