import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { Inicio } from './Inicio';
import '@e24/ui/estilos.css';
import './estilos.css';

// El prototipo va en su propio fragmento: no pesa en la primera carga del sitio.
const Prototipo = lazy(() => import('./prototipo').then((m) => ({ default: m.Prototipo })));
const ruta = window.location.pathname;

createRoot(document.getElementById('raiz')!).render(
  <StrictMode>
    {ruta.startsWith('/prototipo') ? (
      <Suspense fallback={<p role="status">Cargando…</p>}>
        <Prototipo />
      </Suspense>
    ) : (
      <Inicio ruta={ruta} />
    )}
  </StrictMode>,
);
