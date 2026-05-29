import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// SPA estatica sin backend; el bundle se sirve desde un origen estatico
// (puede ser file:// o cualquier hosting estatico).
export default defineConfig({
  plugins: [preact()],
  build: {
    target: 'es2022',
    sourcemap: true,
    outDir: 'dist',
  },
  server: {
    port: 5173,
    strictPort: false,
    open: false,
    proxy: {
      '/api': {
        target: 'http://localhost:9091',
        changeOrigin: true,
      },
    },
  },
  preview: {
    port: 4173,
    strictPort: false,
  },
});
