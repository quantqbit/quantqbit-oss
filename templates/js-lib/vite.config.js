import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    lib: {
      entry: 'src/index.js',
      // If something this package depends on can only be imported (not required), build 'es' only
      // and remove the "require" branch from package.json. `npm run check:dist` tells you.
      formats: ['es', 'cjs'],
      fileName: (format) => (format === 'es' ? 'index.js' : 'index.cjs'),
    },
    // List every package the user's app must provide (peer dependencies) here, so it is not bundled.
    rollupOptions: { external: [], output: { exports: 'named' } },
    sourcemap: true,
    minify: false,
    target: 'es2020',
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.js'],
  },
});
