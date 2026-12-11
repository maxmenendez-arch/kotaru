import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Inicio } from './Inicio';
import '@e24/ui/estilos.css';
import './estilos.css';

createRoot(document.getElementById('raiz')!).render(
  <StrictMode>
    <Inicio ruta={window.location.pathname} />
  </StrictMode>,
);
