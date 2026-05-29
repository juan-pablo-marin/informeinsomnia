import { defineConfig } from 'vitest/config';
import preact from '@preact/preset-vite';

// Configuracion de Vitest para tests unitarios y property-based.
// - Entorno jsdom: necesario para renderizar componentes Preact y para
//   ejercitar APIs del navegador (localStorage, FileReader) en pruebas.
// - globals: expone `describe`, `it`, `expect`, etc. sin importarlos.
// - setupFiles: extiende `expect` con matchers de @testing-library/jest-dom
//   y registra helpers globales (ver src/test/setup.ts).
export default defineConfig({
  plugins: [preact()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.{test,spec,property.test}.{ts,tsx}'],
    exclude: ['node_modules', 'dist', 'tests/e2e/**', 'tests/smoke/**'],
    css: false,
    clearMocks: true,
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.{test,spec,property.test}.{ts,tsx}',
        'src/test/**',
        'src/main.tsx',
      ],
    },
  },
});
