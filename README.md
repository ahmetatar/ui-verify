# ui-verify

Checks that a running UI matches its Figma design: the elements a test names are where the design puts them, with the
sizes, colors, type and radii the design gives, and without layout defects (overflow, clipping, unwanted overlap).

> **Status:** early. This release has the package and the command only; the checks come next. See [PLAN.md](PLAN.md).

## How it works

- **The reference is committed.** `ui-verify figma snapshot` reads a Figma frame once, with the REST API and a
  personal access token, and writes a JSON snapshot into the repository. Tests and CI never talk to Figma.
- **Only named elements.** A Figma layer whose name holds `#login-button` is checked against the element with
  `data-testid="login-button"`. Nothing else on the screen is inferred.
- **Deterministic.** Every failure is a measured difference with one reason ("`login-button` width 180, expected 160
  ±2"). A similarity percentage is never a verdict.
- **Cannot pass what it could not check.** A named element missing from the page or the snapshot fails as
  inconclusive; it is never skipped.

## Install

```sh
npm install --save-dev --save-exact @ahmetatar/ui-verify
```

Node 20 or later. `@playwright/test` is a peer dependency, needed for the checks in tests and for `compare`.

## Command

```sh
ui-verify --help
```

Exit codes: 0 pass, 1 fail (a measured difference), 2 could not run, 3 inconclusive.

## Development

```sh
npm ci
npm test
npm run typecheck
```

Plain ESM JavaScript with JSDoc types; no build step. `npm pack` emits the `.d.ts` files into `types/`.

Releases: add entries under `## [Unreleased]` in CHANGELOG.md, then `gh workflow run bump.yml`. It sets the
version, tags it and starts `release.yml`, which publishes to npm with trusted publishing.

## License

MIT
