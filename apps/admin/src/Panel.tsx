import { marca } from '@e24/config';
import { useEffect, useState } from 'react';

interface Salud {
  estado: string;
  version: string;
  entorno: string;
  baseDeDatos: string;
  redis: string;
}

/** Panel de operaciones. Acceso restringido con 2FA (pendiente: trabajo F1-02 de la cola). */
export function Panel() {
  const [salud, setSalud] = useState<Salud | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    fetch('/api/v1/salud')
      .then((r) => r.json() as Promise<Salud>)
      .then(setSalud)
      .catch(() => setError(true));
  }, []);

  return (
    <main className="pagina">
      <h1>Panel de operaciones · {marca.nombre}</h1>
      <p>Coordinación, verificación de prestadores, soporte, finanzas y configuración. En construcción.</p>
      <section aria-live="polite">
        <h2>Estado del sistema</h2>
        {error && <p>No pude consultar la API.</p>}
        {!salud && !error && <p>Consultando…</p>}
        {salud && (
          <dl>
            <dt>Estado</dt>
            <dd>{salud.estado}</dd>
            <dt>Versión</dt>
            <dd>{salud.version}</dd>
            <dt>Entorno</dt>
            <dd>{salud.entorno}</dd>
            <dt>Base de datos</dt>
            <dd>{salud.baseDeDatos}</dd>
            <dt>Redis</dt>
            <dd>{salud.redis}</dd>
          </dl>
        )}
      </section>
    </main>
  );
}
