import { marca } from '@e24/config';

/**
 * Vista previa privada. Los textos públicos definitivos (servicios, precios, garantías) se
 * editarán desde el panel y los revisará el abogado antes del lanzamiento: el Decreto-Ley
 * 91/2024 sanciona publicitar actividades no autorizadas. Aquí solo hay texto neutro.
 */
export function Inicio({ ruta }: { ruta: string }) {
  const enApp = ruta.startsWith('/app');
  return (
    <main className="pagina">
      <p className="aviso" role="note">
        Vista previa privada · en construcción
      </p>
      <h1>{marca.nombre}</h1>
      {enApp ? (
        <section>
          <h2>Web app de cliente</h2>
          <p>Aquí podrás pedir una enfermera, un enfermero o un cuidador para tu familiar en menos de 3 minutos.</p>
          <p>Esta parte se está construyendo.</p>
        </section>
      ) : (
        <section>
          <p className="entrada">
            Cuidados básicos de enfermería y cuidado de personas en Cuba, con prestadores verificados, asignación justa
            y una bitácora del cuidado para toda la familia.
          </p>
          <a className="boton" href="/app">
            Entrar a la web app
          </a>
        </section>
      )}
      <footer>
        {marca.nombre} es una plataforma de {marca.empresa}. No da consejo médico ni sustituye a los servicios de
        emergencia.
      </footer>
    </main>
  );
}
