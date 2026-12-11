import { idiomaPreferido, t } from '@e24/textos';
import { Aviso, Tarjeta } from '@e24/ui';
import { useEffect, useState } from 'react';

interface Salud {
  estado: string;
  version: string;
  entorno: string;
  baseDeDatos: string;
  redis: string;
}

const idioma = idiomaPreferido(typeof navigator === 'undefined' ? undefined : navigator.languages);

/** Panel de operaciones. Acceso restringido con 2FA (pendiente: trabajo F1-03 de la cola). */
export function Panel() {
  const [salud, setSalud] = useState<Salud | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    fetch('/api/v1/salud')
      .then((r) => r.json() as Promise<Salud>)
      .then(setSalud)
      .catch(() => setError(true));
  }, []);

  const filas: Array<[string, string | undefined]> = [
    [t(idioma, 'panel.estado'), salud?.estado],
    [t(idioma, 'panel.version'), salud?.version],
    [t(idioma, 'panel.entorno'), salud?.entorno],
    [t(idioma, 'panel.baseDeDatos'), salud?.baseDeDatos],
    [t(idioma, 'panel.redis'), salud?.redis],
  ];

  return (
    <main className="pagina" lang={idioma}>
      <h1>{t(idioma, 'panel.titulo')}</h1>
      <p>{t(idioma, 'panel.descripcion')}</p>
      <Tarjeta titulo={t(idioma, 'panel.estadoSistema')}>
        {error && <Aviso tipo="peligro">{t(idioma, 'panel.sinApi')}</Aviso>}
        {!salud && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
        {salud && (
          <dl>
            {filas.map(([nombre, valor]) => (
              <div key={nombre} className="fila">
                <dt>{nombre}</dt>
                <dd>{valor}</dd>
              </div>
            ))}
          </dl>
        )}
      </Tarjeta>
    </main>
  );
}
