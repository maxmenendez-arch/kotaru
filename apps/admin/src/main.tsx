import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Panel } from './Panel';
import './estilos.css';

createRoot(document.getElementById('raiz')!).render(
  <StrictMode>
    <Panel />
  </StrictMode>,
);
