# Releasing a package

Each package is released on its own. A release is a git tag. Pushing the tag starts the workflow that publishes the package.

| Package | Folder | Tag for version 0.1.0 | Goes to |
|---|---|---|---|
| `@quantqbit/chart` | `libs/chart/js` | `chart-js-v0.1.0` | npm |
| `@quantqbit/pattern-overlays` | `libs/patterns/js` | `patterns-js-v0.1.0` | npm |
| `quantqbit-patterns` | `libs/patterns/python` | `patterns-python-v0.1.0` | PyPI |

The tag is always `<library folder>-<language>-v<version>`. A new library follows the same rule with no changes to the workflows.

A published version can never be changed or reused. If something is wrong, publish a new version.

## Steps for every release

1. **Set the version.**
   - JavaScript: `version` in the package's `package.json`.
   - Python: `version` in `pyproject.toml` **and** `__version__` in `src/<module>/__init__.py`.
2. **Update the package's `CHANGELOG.md`.** Move the lines under "Unreleased" to a new heading with the version.
3. **Check everything.**
   ```bash
   npm ci && npm run check && npm run test:browser
   cd libs/patterns/python && ruff check . && pytest
   ```
4. **Merge to `main`** and wait for CI to pass there.
5. **Tag and push the tag.**
   ```bash
   git tag chart-js-v0.2.0
   git push origin chart-js-v0.2.0
   ```
6. **Watch the workflow** under the repository's Actions tab. It checks that the tag and the package version agree, runs the tests again, builds, and publishes.
7. **Create a GitHub release** from the tag and paste the changelog lines.

Which number to raise: the last one for fixes, the middle one for new features, the first one for changes that break existing use. While a version starts with `0.`, the middle number may also carry breaking changes; say so in the changelog.

## One-time setup

The workflows publish without any stored password. npm and PyPI instead trust this repository's workflow directly ("trusted publishing"). Each registry must be told once.

### GitHub

- Settings → Environments: create `npm` and `pypi`. Adding yourself as a required reviewer on each gives a last confirmation click before anything is published.
- Settings → Pages → Source: "GitHub Actions" (for the demo site; the repository must be public).
- Settings → Rules: protect `main` (require CI to pass), and restrict who can create tags matching `*-v*`.
- Settings → Advanced Security → "Private vulnerability reporting": turn it on. `SECURITY.md` sends people there.

### PyPI (`quantqbit-patterns`)

1. Sign in at pypi.org and turn on two-step sign-in.
2. Account → Publishing → "Add a new pending publisher":
   - PyPI project name: `quantqbit-patterns`
   - Owner: `quantqbit`
   - Repository name: `quantqbit-oss`
   - Workflow name: `release-pypi.yml`
   - Environment name: `pypi`
3. Push the tag `patterns-python-v0.1.0`. The first release creates the project.

### npm (`@quantqbit/chart`, `@quantqbit/pattern-overlays`)

npm can only be told to trust a workflow for a package that already exists. So the first version of each npm package is published by hand, and every later one by the workflow.

1. Sign in at npmjs.com, turn on two-step sign-in, and create the organisation `quantqbit` (free for public packages).
2. First publish, from a clean checkout of `main`:
   ```bash
   npm ci
   npm run check
   npm login
   npm publish --workspace libs/chart/js --access public
   npm publish --workspace libs/patterns/js --access public
   ```
   Each package builds itself just before it is packed (the `prepack` script), so a publish cannot go out without the built files. If the build fails, the publish stops.
3. For each package on npmjs.com: Settings → Trusted Publisher → GitHub Actions:
   - Organization or user: `quantqbit`
   - Repository: `quantqbit-oss`
   - Workflow filename: `release-npm.yml`
   - Environment name: `npm`
4. In the same settings, choose "Require two-factor authentication and disallow tokens", so nothing but the workflow (and you, signed in) can publish.

From then on, pushing a tag such as `chart-js-v0.1.1` publishes that version.

## If a release goes wrong

- **The workflow failed before publishing:** fix the problem, delete the tag (`git push origin :refs/tags/<tag>`), and tag again.
- **A bad version was published:** publish a fixed version with a higher number. On npm, `npm deprecate <package>@<version> "use x.y.z"` warns people off the bad one. On PyPI, "yank" the release from the project page.
- Never try to publish the same version number twice.
