# Changelog

All notable changes are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - 2026-12-18

### Added

- `expectLayout(page, snapshot, { tolerance })` for Playwright tests: each named element's box (± tolerance),
  fill, radius, text style and auto layout against the snapshot. One error lists every failure and every
  inconclusive value (an element missing, doubled or not rendered; a value the snapshot cannot compare; a color it
  cannot read). `only`, `checks`, `skip` and `frame` narrow it; `checkLayout` returns the findings instead.
- `expectNoLayoutDefects(page)`: sideways scroll of the page, named elements past a clipping ancestor, cut text,
  overlapping named elements (`allowOverlap`) and controls under 24×24 px (`minTarget`, WCAG 2.2 2.5.8).
  `checkLayoutDefects` returns the findings instead.
- `ui-verify compare --url --snapshot --tolerance`: both checks in Chromium at the frame's size; exit 0 pass,
  1 fail, 2 could not run, 3 inconclusive; `--json` for one finding per element and property.

### Changed

- `figma snapshot` records `gap` and `crossGap` only for an auto layout with two or more laid-out children; with one,
  the gap draws nothing and could not be checked.

## [0.2.0] - 2026-12-18

### Added

- `ui-verify figma snapshot --file <key> --node <frame id> --ids <a,b,c> --out <file>`: reads the frame from
  Figma's REST API with `FIGMA_TOKEN` and writes the snapshot of the layers named `#a`, `#b`, `#c`: box relative to
  the frame, fill, radius, text style and auto layout. What CSS cannot be compared with is recorded as unsupported.
- `ui-verify check <snapshot>...`: checks the snapshots' format.
- `validateSnapshot` and `SNAPSHOT_VERSION` in the library, with the snapshot's types.

## [0.1.0] - 2026-12-18

### Added

- The package and the `ui-verify` command, with `--help` and `--version`. No checks yet: the snapshot (`figma
  snapshot`, `check`) and the Playwright checks (`expectLayout`, `expectNoLayoutDefects`) come in the next releases.
