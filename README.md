# ui-verify

Checks that a running UI matches its Figma design: the elements a test names are where the design puts them, with the
sizes, colors, type and radii the design gives, and without layout defects (overflow, clipping, unwanted overlap).

> **Status:** early. Snapshots can be made and checked; the Playwright checks come next. See [PLAN.md](PLAN.md).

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
npm install --save-dev --save-exact @acproof/ui-verify
```

Node 20 or later. `@playwright/test` is a peer dependency, needed for the checks in tests and for `compare`.

## Commands

```sh
# Name the layers in Figma with a marker: "Primary CTA #login-button".
export FIGMA_TOKEN=…   # a personal access token with the file_content:read scope; never commit it, CI needs none
ui-verify figma snapshot --file AbC123 --node 12:1 --ids login-button,email-field --out e2e/design/login.json

ui-verify check e2e/design/*.json
```

`--file` is the key in the Figma URL (`figma.com/design/<key>/…`), `--node` the frame's id (`node-id=12-1` in the URL;
both `12-1` and `12:1` work). Commit the snapshot; tests read it, never Figma.

A property the snapshot cannot compare with CSS (an image fill, mixed text styles) is written as
`{ "unsupported": "<reason>" }`; a check that meets it is inconclusive, never a pass.

Exit codes: 0 pass, 1 fail (a measured difference, an invalid snapshot, a layer the design lacks), 2 could not run,
3 inconclusive.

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
