import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/preact';

// Limpia el DOM despues de cada test para evitar fugas de estado entre
// renders sucesivos cuando se ejercitan componentes Preact.
afterEach(() => {
  cleanup();
  // localStorage se reinicia por test para que las pruebas de
  // Persistencia_Local sean independientes entre si.
  if (typeof localStorage !== 'undefined') {
    localStorage.clear();
  }
});

// Polyfill defensivo de crypto.subtle en jsdom: jsdom expone `crypto` con
// `getRandomValues` pero no siempre `subtle`. El Hasher (SHA-256) lo
// necesita, asi que delegamos en el modulo `node:crypto.webcrypto` cuando
// jsdom no lo provee.
if (globalThis.crypto?.subtle === undefined) {
  // Importacion diferida para no penalizar entornos donde ya existe.
  const { webcrypto } = await import('node:crypto');
  Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    configurable: true,
  });
}
