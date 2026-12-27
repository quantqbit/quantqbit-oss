import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const fromRoot = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));

// The demo reads the libraries' source directly, so it always shows the current code and
// needs no build of the packages first.
export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@quantqbit/chart': fromRoot('libs/chart/js/src/index.js'),
      '@quantqbit/drawings': fromRoot('libs/drawings/js/src/index.js'),
      '@quantqbit/pattern-overlays': fromRoot('libs/patterns/js/src/index.js'),
      '@samples': fromRoot('libs/patterns/spec/samples'),
    },
  },
  server: { port: 4173, strictPort: true, fs: { allow: [fromRoot('.')] } },
  preview: { port: 4173, strictPort: true },
});
