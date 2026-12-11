import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { Inicio } from './Inicio';
import '@e24/ui/estilos.css';
import './estilos.css';

// El prototipo y la web app van en fragmentos propios: no pesan en la primera carga del sitio.
const Prototipo = lazy(() => import('./prototipo').then((m) => ({ default: m.Prototipo })));
const App = lazy(() => import('./app').then((m) => ({ default: m.App })));
const ruta = window.location.pathname;
const cargando = <p role="status">Cargando…</p>;

// La web app funciona sin red para lo ya visto: service worker solo en /app (ver public/sw.js).
if (ruta.startsWith('/app') && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}

createRoot(document.getElementById('raiz')!).render(
  <StrictMode>
    {ruta.startsWith('/prototipo') ? (
      <Suspense fallback={cargando}>
        <Prototipo />
      </Suspense>
    ) : ruta.startsWith('/app') ? (
      <Suspense fallback={cargando}>
        <App />
      </Suspense>
    ) : (
      <Inicio ruta={ruta} />
    )}
  </StrictMode>,
);
