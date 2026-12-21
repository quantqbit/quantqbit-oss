// Starts a new library from a template.
//
//   npm run new-lib -- <name> <js|python> [--description "One line about it"]
//
// Example:  npm run new-lib -- price-lines js --description "Draggable price lines for a chart"
//   creates libs/price-lines/js   as the npm package  @quantqbit/price-lines
//
// Example:  npm run new-lib -- indicators python
//   creates libs/indicators/python as the PyPI package quantqbit-indicators (import quantqbit_indicators)
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const positional = [];
let description = '';
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--description') {
    description = args[i + 1] || '';
    i += 1;
  } else {
    positional.push(args[i]);
  }
}
const [name, language] = positional;

const fail = (message) => {
  console.error(`${message}\n\nUsage: npm run new-lib -- <name> <js|python> [--description "One line about it"]`);
  process.exit(1);
};

if (!name || !language) fail('A name and a language are needed.');
if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) fail(`"${name}" is not a usable name. Use small letters, digits and single dashes, e.g. price-lines.`);
if (language !== 'js' && language !== 'python') fail(`"${language}" is not a known language. Use js or python.`);

const template = join(root, 'templates', language === 'js' ? 'js-lib' : 'python-lib');
const target = join(root, 'libs', name, language);
if (!existsSync(template)) fail(`Template folder is missing: ${template}`);
if (existsSync(target)) fail(`${target} already exists.`);

const moduleName = `quantqbit_${name.replace(/-/g, '_')}`;
const packageName = language === 'js' ? `@quantqbit/${name}` : `quantqbit-${name}`;
const replacements = {
  __LIB_NAME__: name,
  __PKG_NAME__: packageName,
  __MODULE_NAME__: moduleName,
  __DESCRIPTION__: description || `TODO: one line that says what ${packageName} does.`,
  __TAG_PREFIX__: `${name}-${language}`,
};
const fill = (text) => Object.entries(replacements).reduce((acc, [key, val]) => acc.split(key).join(val), text);

const written = [];
function copyTree(from, to) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const source = join(from, entry.name);
    const dest = join(to, fill(entry.name));
    if (entry.isDirectory()) {
      copyTree(source, dest);
    } else {
      writeFileSync(dest, fill(readFileSync(source, 'utf8')));
      written.push(dest);
    }
  }
}
copyTree(template, target);

// Every package carries its own copy of the licence, because packages are installed on their own.
copyFileSync(join(root, 'LICENSE'), join(target, 'LICENSE'));
written.push(join(target, 'LICENSE'));

console.log(`Created ${packageName} in libs/${name}/${language} (${written.length} files).\n`);
if (language === 'js') {
  console.log(`Next:
  1. npm install                        (links the new package into the workspace)
  2. Write the code in libs/${name}/js/src and its types in src/index.d.ts
  3. npm run check                      (lint, types, tests, build and package checks)
  4. Add the package to the table in the root README.md and to the list in the root CHANGELOG.md
  5. To publish: see docs/RELEASING.md  (tag: ${name}-js-v0.1.0)`);
} else {
  console.log(`Next:
  1. cd libs/${name}/python && pip install -e ".[dev]"
  2. Write the code in src/${moduleName}
  3. ruff check . && pytest
  4. Add the package to the table in the root README.md and to the list in the root CHANGELOG.md
  5. To publish: see docs/RELEASING.md  (tag: ${name}-python-v0.1.0)`);
}
console.log('\nCI finds the new folder by itself. No workflow file needs editing.');
