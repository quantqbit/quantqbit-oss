# Contributing

Thank you for helping. Bug reports, fixes, tests and documentation are all welcome.

## Before you start

- For a bug: open an issue with the smallest example that shows it. For the pattern finder, include the candles (made-up data is best).
- For a new feature: open an issue first, so we can agree on the shape before you write code.
- For a security problem: do not open a public issue. See [SECURITY.md](SECURITY.md).

## Set up

You need Node 20 or newer. For the Python package you need Python 3.10 or newer.

```bash
npm ci

cd libs/patterns/python
pip install -e ".[dev]"
```

## Check your change

```bash
# JavaScript: everything, the same as CI runs
npm run check

# Browser test: opens the demo and checks that each feature draws
npx playwright install chromium     # once
npm run test:browser

# Python
cd libs/patterns/python
ruff check .
pytest
```

If you change what the Python finder reports, rebuild the shared sample files, because the JavaScript tests read them too:

```bash
python libs/patterns/spec/make_samples.py
```

## Rules for the code

- **A library never imports from an app or from another library's files.** Depend on a published package instead.
- **No console output from library code.** Report problems through a callback or an exception. ESLint enforces this.
- **Text from outside is never written as HTML.** Use `textContent`.
- **Only made-up data** in tests, samples and the demo. No exchange, broker or vendor data.
- **Say plainly what a number means.** Do not call a score a "success rate" or a "win rate" unless it was measured, and say how.
- **Every change to behaviour comes with a test.**
- Keep JavaScript source as plain JavaScript. Types live in each package's hand-written `src/index.d.ts`, and `npm run typecheck` checks them.

## Pull requests

- Keep a pull request to one subject.
- Add a line to the package's `CHANGELOG.md` under "Unreleased".
- CI must pass.

By contributing you agree that your contribution is released under the MIT licence of this project.
