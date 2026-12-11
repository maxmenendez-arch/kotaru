import { defineConfig } from 'vitest/config';

// Solo la lógica pura (sin React Native): las pantallas se prueban en el simulador web de Expo.
export default defineConfig({ test: { include: ['src/**/*.test.ts'], environment: 'node' } });
