// Loads every built npm package the way a user's program would, in plain Node.
// Run after `npm run build`. It reads each libs/*/js/package.json and, for the main entry:
//   - imports the file promised to `import`
//   - requires the file promised to `require`, when the package promises one
//   - checks that every promised type file exists
// This catches a package that builds fine but cannot be loaded, for example a `require` build
// whose own dependency can only be imported.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const libsDir = join(root, 'libs');

// Follows a package.json "exports" entry down to a file, taking the first branch whose name is wanted.
function pick(entry, wanted) {
  if (typeof entry === 'string') return entry;
  if (!entry || typeof entry !== 'object') return null;
  for (const [condition, target] of Object.entries(entry)) {
    if (wanted.includes(condition)) {
      const found = pick(target, wanted);
      if (found) return found;
    }
  }
  return null;
}

let checked = 0;
const problems = [];

for (const lib of readdirSync(libsDir).sort()) {
  const dir = join(libsDir, lib, 'js');
  const manifest = join(dir, 'package.json');
  if (!existsSync(manifest)) continue;
  const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
  const main = pkg.exports?.['.'] ?? pkg.main;
  const note = (message) => problems.push(`${pkg.name}: ${message}`);
  checked += 1;

  const importFile = pick(main, ['import', 'default']);
  const promisesRequire = typeof main === 'object' && JSON.stringify(main).includes('"require"');
  const requireFile = promisesRequire ? pick(main, ['require', 'default']) : null;
  const typeFiles = new Set([pick(main, ['import', 'types']), promisesRequire ? pick(main, ['require', 'types']) : null, pkg.types]
    .filter((file) => file && /\.d\.[cm]?ts$/.test(file)));

  const loaded = [];
  if (!importFile) {
    note('no file is promised to `import`');
  } else if (!existsSync(join(dir, importFile))) {
    note(`${importFile} is missing. Run "npm run build" first.`);
  } else {
    try {
      const mod = await import(pathToFileURL(join(dir, importFile)).href);
      loaded.push(`import: ${Object.keys(mod).length} exports`);
    } catch (error) {
      note(`import of ${importFile} failed: ${error.message}`);
    }
  }

  if (requireFile) {
    if (!existsSync(join(dir, requireFile))) {
      note(`${requireFile} is missing. Run "npm run build" first.`);
    } else {
      try {
        const mod = createRequire(join(dir, 'package.json'))(join(dir, requireFile));
        loaded.push(`require: ${Object.keys(mod).length} exports`);
      } catch (error) {
        note(`require of ${requireFile} failed: ${String(error.message).split('\n')[0]}`);
      }
    }
  } else {
    loaded.push('import only');
  }

  for (const file of typeFiles) {
    if (!existsSync(join(dir, file))) note(`type file ${file} is missing`);
  }
  console.log(`  ${pkg.name}  ${loaded.join(', ')}`);
}

if (problems.length) {
  console.error(`\ncheck-dist-loads: ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(`check-dist-loads: ${checked} package(s) load`);
