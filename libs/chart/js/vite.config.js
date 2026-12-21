import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  build: {
    lib: {
      entry: 'src/index.js',
      // Import-only: Lightweight Charts 5 can only be imported, so a `require` build could never load.
      formats: ['es'],
      fileName: () => 'index.js',
    },
    rollupOptions: {
      external: ['lightweight-charts', 'react', 'react-dom', 'react/jsx-runtime'],
      output: { exports: 'named' },
    },
    sourcemap: true,
    minify: false,
    target: 'es2020',
  },
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.{js,jsx}'],
  },
});
