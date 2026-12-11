import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { presupuesto } from './presupuesto';

// Presupuesto: primera carga < 300 KB comprimidos (D-07); el build falla si se pasa.
export default defineConfig({
  plugins: [react(), presupuesto()],
  build: { target: 'es2020', sourcemap: false, assetsInlineLimit: 2048, chunkSizeWarningLimit: 250 },
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
});
