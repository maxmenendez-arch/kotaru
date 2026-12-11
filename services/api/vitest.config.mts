import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    environment: 'node',
    testTimeout: 30_000,
    // Las pruebas con Postgres comparten la base de pruebas: un archivo cada vez.
    fileParallelism: false,
    hookTimeout: 30_000,
  },
});
