// Safety check: fails when a file holds something that must not be public.
//
//   node tools/check-no-private.mjs [--root <folder>] [--words <file>]
//
// It always looks for: private keys, access tokens, passwords written in code, email addresses,
// network addresses and paths into somebody's home folder.
// It also looks for every word listed in the words file, when that file exists
// (default: .internal/private-words.txt, which is never part of the public copy).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const argValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};

const root = resolve(argValue('--root') || join(here, '..'));
const wordsFile = resolve(argValue('--words') || join(here, '..', '.internal', 'private-words.txt'));

const SKIP_DIRS = new Set([
  'node_modules', 'dist', 'build', '.git', '.internal', 'test-results', 'playwright-report', 'coverage',
  '__pycache__', '.pytest_cache', '.ruff_cache', '.venv', '.vite',
]);
const SKIP_DIR_SUFFIXES = ['.egg-info'];
const BINARY = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|pdf|zip|gz|tgz|whl|pyc|map)$/i;
// Lock files are lists of public package names and checksums. Only the private words are looked for there.
const WORDS_ONLY = new Set(['package-lock.json']);
const MAX_BYTES = 3 * 1024 * 1024;

// Addresses that are fine to publish.
const EMAIL_OK = [
  /@users\.noreply\.github\.com$/i,
  /^noreply@github\.com$/i,
  /^git@github\.com$/i,
  /@example\.(com|org|net)$/i,
];
const IP_OK = new Set(['127.0.0.1', '0.0.0.0', '255.255.255.255']);

const RULES = [
  { name: 'private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: 'AWS access key', re: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: 'GitHub token', re: /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/g },
  { name: 'npm token', re: /\bnpm_[A-Za-z0-9]{30,}\b/g },
  { name: 'PyPI token', re: /\bpypi-[A-Za-z0-9_-]{40,}\b/g },
  { name: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: 'Telegram bot token', re: /\b\d{8,10}:AA[0-9A-Za-z_-]{30,}\b/g },
  {
    name: 'password or secret written in code',
    re: /\b(pass(word|wd)?|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\b["']?\s*[:=]\s*["'][^"'\s]{8,}["']/gi,
  },
  { name: 'address with a password in it', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@"']+:[^\s/@"']+@/gi },
  {
    name: 'email address',
    re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g,
    allow: (hit) => EMAIL_OK.some((ok) => ok.test(hit)) || /\.(png|jpg|svg|js|css)$/i.test(hit),
  },
  {
    name: 'network address',
    re: /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g,
    allow: (hit) => IP_OK.has(hit) || hit.split('.').some((part) => Number(part) > 255),
  },
  { name: 'path into a home folder', re: /\b[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"']+|\/(home|Users)\/[a-z][\w.-]+\//g },
];

function loadWords(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// A word made only of letters, digits and underscores must stand alone ("cat" does not match "catalog").
// Anything else (a path, a host name) is matched wherever it appears.
function wordRule(word) {
  const plain = /^\w+$/.test(word);
  const body = escapeRegExp(word);
  return { name: `private word "${word}"`, re: new RegExp(plain ? `(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])` : body, 'gi') };
}

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || SKIP_DIR_SUFFIXES.some((s) => entry.name.endsWith(s))) continue;
      yield* walk(full);
    } else if (entry.isFile()) {
      yield full;
    }
  }
}

const words = loadWords(wordsFile);
const wordRules = words.map(wordRule);
const problems = [];
let filesChecked = 0;

for (const file of walk(root)) {
  const rel = relative(root, file).split(sep).join('/');
  if (BINARY.test(file)) continue;
  if (statSync(file).size > MAX_BYTES) {
    problems.push({ rel, line: 0, name: 'file too large to check (over 3 MB)', hit: '' });
    continue;
  }
  const text = readFileSync(file, 'utf8');
  filesChecked += 1;
  const base = rel.split('/').pop();
  const rules = WORDS_ONLY.has(base) ? wordRules : [...RULES, ...wordRules];

  // File and folder names count too.
  for (const rule of wordRules) {
    rule.re.lastIndex = 0;
    if (rule.re.test(rel)) problems.push({ rel, line: 0, name: `${rule.name} in the file name`, hit: rel });
  }

  const lines = text.split(/\r?\n/);
  lines.forEach((lineText, index) => {
    if (lineText.includes('check-no-private: allow')) return;
    for (const rule of rules) {
      rule.re.lastIndex = 0;
      let match;
      while ((match = rule.re.exec(lineText)) !== null) {
        const hit = match[0];
        if (!rule.allow || !rule.allow(hit)) {
          problems.push({ rel, line: index + 1, name: rule.name, hit: hit.length > 60 ? `${hit.slice(0, 57)}...` : hit });
        }
        if (match.index === rule.re.lastIndex) rule.re.lastIndex += 1;
      }
    }
  });
}

if (problems.length) {
  console.error(`check-no-private: ${problems.length} problem(s) in ${root}\n`);
  for (const p of problems) {
    console.error(`  ${p.rel}${p.line ? `:${p.line}` : ''}  ${p.name}${p.hit ? `  ->  ${p.hit}` : ''}`);
  }
  console.error('\nRemove each one. If a line is a false alarm, end it with a comment that says: check-no-private: allow');
  process.exit(1);
}

console.log(
  `check-no-private: ${filesChecked} files clean`
  + (words.length ? ` (built-in checks + ${words.length} private words)` : ' (built-in checks; no private word list here)'),
);
