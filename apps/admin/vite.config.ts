import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Presupuesto: primera carga < 300 KB comprimidos (ver docs/DECISIONES.md, D-07).
export default defineConfig({
  plugins: [react()],
  build: { target: 'es2020', sourcemap: false, assetsInlineLimit: 2048, chunkSizeWarningLimit: 250 },
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
});
