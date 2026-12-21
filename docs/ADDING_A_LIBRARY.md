# Adding a library

One library is one folder under `libs/`. Each language it is written in gets its own sub-folder, and each sub-folder is one package with its own README, tests, version and changelog.

```
libs/
  chart/
    js/            npm   @quantqbit/chart
  patterns/
    python/        PyPI  quantqbit-patterns
    js/            npm   @quantqbit/pattern-overlays
    spec/          data format and sample files that both languages read
  <your-library>/
    js/            npm   @quantqbit/<your-library>
    python/        PyPI  quantqbit-<your-library>
```

## 1. Create it

```bash
npm run new-lib -- price-lines js --description "Draggable price lines for a chart"
npm run new-lib -- indicators python --description "Common indicators on price candles"
```

This copies a template into `libs/<name>/<language>` and fills in the names. The package comes with a build, a test, a type check, a README, a changelog and the licence.

| You type | Folder | Package name | How it is imported |
|---|---|---|---|
| `price-lines js` | `libs/price-lines/js` | `@quantqbit/price-lines` | `import ... from '@quantqbit/price-lines'` |
| `indicators python` | `libs/indicators/python` | `quantqbit-indicators` | `import quantqbit_indicators` |

If a package needs a different name from its folder (as `@quantqbit/pattern-overlays` does in `libs/patterns/js`), change `name` in its `package.json` or `pyproject.toml` afterwards.

## 2. Write it

JavaScript:

```bash
npm install          # once, so the workspace knows the new package
npm run check        # lint, types, tests, build and package checks for every package
```

- Source is plain JavaScript in `src/`. Types are written by hand in `src/index.d.ts`.
- Anything the user's app must provide (React, Lightweight Charts, ...) goes in `peerDependencies` and in the `external` list in `vite.config.js`. Add it to the root `devDependencies` too, so tests can run.
- The template builds the package twice: once for `import` and once for `require`. If something it depends on can only be imported (Lightweight Charts 5 is like that), a `require` build could never load. `npm run check` then fails at "check:dist". In that case build for `import` only, as `libs/chart/js` does.

Python:

```bash
cd libs/<name>/python
pip install -e ".[dev]"
ruff check . && pytest
```

## 3. Rules every library follows

- **It stands alone.** No imports from an app, and no imports from another library's files. If it needs another library, depend on the published package.
- **It is quiet.** No console output. Report problems through a callback or an exception.
- **App habits are options.** Time zone, trading hours, number format, colours and names come in through options with neutral defaults. Nothing is fixed to one market, broker or country.
- **Outside text is never written as HTML.**
- **Only made-up data** in tests, samples and demos.
- **Numbers are named honestly.** A hand-set score is a "score", not a "success rate". Limits are stated in the README.
- **A library in two languages shares one data format.** Put the format and sample files in `libs/<name>/spec/`, and make the tests of both languages read the same files. `libs/patterns/spec` is the example.

## 4. Tell people about it

- Add a row to the table in the root `README.md`.
- Add the package to the list in the root `CHANGELOG.md`.
- If it draws something, add it to `examples/demo` and add a check to `examples/demo/e2e/demo.spec.js`.

## 5. What you do not need to touch

- **CI.** It runs `npm run check` for every `libs/*/js` and finds every `libs/*/python` by itself.
- **Release workflows.** They read the library and the language from the tag. See [RELEASING.md](RELEASING.md).

## Checklist before the first release

- [ ] README says what it does, how to install it, a quick start, every option with its default, and its limits
- [ ] Tests cover the behaviour, and the list of exports matches the type file
- [ ] `npm run check` or `ruff check . && pytest` passes
- [ ] The package installs and runs in an empty folder, outside this repository
- [ ] No private names, addresses or keys (`npm run check:private`)
- [ ] Licences of everything it builds on are compatible with MIT, and any credit they ask for is in `NOTICE`
