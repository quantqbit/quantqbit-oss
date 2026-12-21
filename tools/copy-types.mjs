// Copies a package's hand-written type file into dist/: once for `import`, and once more for
// `require` when the package has a `require` build (dist/index.cjs).
// Run from the package folder: node ../../../tools/copy-types.mjs
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const src = resolve('src/index.d.ts');
if (!existsSync(src)) {
  console.error(`No src/index.d.ts in ${process.cwd()}`);
  process.exit(1);
}
mkdirSync(resolve('dist'), { recursive: true });
copyFileSync(src, resolve('dist/index.d.ts'));
if (existsSync(resolve('dist/index.cjs'))) copyFileSync(src, resolve('dist/index.d.cts'));
console.log('types copied to dist/');
