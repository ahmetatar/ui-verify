# Changelog

All notable changes are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.8.0] - 2026-12-28

### Changed

- Snapshots are version 3, and versions 1 and 2 are refused: they do not say which borders, shadows, opacities and layers
  they leave out, so a check passed over them silently. Take each snapshot again.
- `expectLayout` checks `border`, `shadow`, `opacity` and `effect` on every element: a border, shadow or blur the design
  does not draw fails, and one it draws that CSS cannot be compared with (a dashed stroke, a blur) is inconclusive.
- `text` checks letter spacing, italic, underline and strikethrough, and the alignment of a named text layer.
- `expectNoLayoutDefects` fails an element with something unnamed painted over most of it (`covered`; `allowCovered`,
  `compare --allow-covered`) and an image that did not load or is stretched (`image`).

### Added

- The snapshot's `uncovered`: the visible texts, images and graphics of the frame no named layer stands for; `repeats`:
  further instances of a component beside the one that was read. The snapshot commands print both.
- `ui-verify review` and `writeReview`: the design and the page side by side in one PNG for a person to approve, with a
  record of what it shows, written again only when either changes.
- `--tokens` names border and shadow colors.

### Fixed

- A color's alpha from Figma, a 32-bit float, could round one step off the browser's (0.7 as B2, not B3).

## [0.7.0] - 2026-12-20

### Changed

- Snapshots are version 2: `source` names its design tool, `{ "provider": "figma", "file", "node", "revision",
  "fetchedAt" }`, in place of Figma's `fileKey`, `nodeId` and `fileVersion`. The rest of the format is unchanged and
  knows no design tool. `figma snapshot` writes version 2; version 1 snapshots are still valid and checked as before.
  Versions before this one refuse a version 2 snapshot.

### Added

- `figma snapshot --tokens <file> --mode <name>` reads a tokens file that gives colors per mode (`"$value": { "light":
  …, "dark": … }`, as acproof-design writes it) in the mode named; aliases to such tokens resolve in the same mode.
  Before, such a file exited 2. A per-mode file without `--mode`, a token without the mode, or `--mode` with no
  per-mode colors exits 2.
- `penpot snapshot (--link <url> | --file <id> --page <id> --board <id>) --ids <a,b,c> --out <file>` writes the snapshot
  of a Penpot board (`PENPOT_TOKEN`, `PENPOT_URL` for a self-hosted instance), in the same format as `figma snapshot`.
  Layers are named with the same `#<id>` markers; colors carry the names of the Penpot tokens applied to them.
- Grid layouts: the snapshot's `layout` can be `{ "mode": "GRID", "columns", "rows", "columnGap", "rowGap",
  "padding" }`, read from a Penpot grid board or a Figma `GRID` auto layout (before: unsupported). `expectLayout`
  checks the gaps, and the track counts from the page's CSS grid, or from where the children start.
- `penpot snapshot` reads a font weight written as `"bold"` or `"normal"` (older files) as 700 and 400.
- benchmark/RESULTS.md says what each provider was tried on: Penpot on its recorded boards, its own CSS export of a
  grid board, and four of its own templates against its CSS export (benchmark/penpot/).
- `figma image --file <key> --node <id> [--scale <n>] --out <png>` writes Figma's render of a node, a PNG of its own
  box, to look at beside the page; it is never a pass or fail.

## [0.6.0] - 2026-12-19

### Changed

- `fill` is checked on every element: where the design paints no fill (a text layer, a frame without one), the page's
  background must be transparent, or the color the design shows behind the element. Another background now fails.

### Added

- `figma snapshot` writes `backdrop` on an element with no fill: the one opaque solid color seen behind it in the
  design, when there is one. `--tokens` names it too. A snapshot without it (written by 0.5.0 or before) still
  works; the page's background must then be transparent. Versions before this one refuse a snapshot that has it.
- `layout` checks the direction of an auto layout (row or column), read from where the element's children sit;
  `layout.direction` fails when they run the other way.

### Fixed

- An element with `opacity: 0`, on itself or an ancestor, was measured as shown; it is now not rendered
  (inconclusive), in `expectLayout` and in `expectNoLayoutDefects`.
- `fill` passed on `background-color` while a `background-image` covered it; it is now inconclusive.
- A run that compared nothing passed: an empty `options.only` or `options.checks` is now an `OptionError`, and
  options that leave no value the snapshot holds are inconclusive.
- `expectLayout` and `checkLayout` called without options threw a `TypeError`; the options may be left out, as their
  defaults say.

## [0.5.0] - 2026-12-18

### Added

- `figma snapshot --tokens <tokens.json>` names the snapshot's colors from a design tokens file (W3C format): the
  token carrying the color's Figma variable id in `$extensions["com.figma"].variableId`, else the one token with its
  value. Colors several tokens could name stay unnamed and are listed; so are tokens whose value differs from the
  design's. A failing `fill` or `text.color` names its token.

## [0.4.0] - 2026-12-18

### Added

- A benchmark (`npm run bench`, benchmark/RESULTS.md): a login page built the way a developer would, against the
  snapshot recorded from Figma, with changes each check must catch and changes it must not fail.
- `text` fails when the page shows the text in a fallback font: a family the browser does not have, or a web font
  with no face for the weight (the browser would draw another weight).

### Changed

- `tolerance` is optional: `DEFAULT_TOLERANCE` is 3px, the smallest whole px over the largest difference the benchmark
  measured between Figma's and the browser's width of the same text (1.25px on macOS, 2px on Linux, where Chromium
  lays text out in whole px). `compare --tolerance` is optional too.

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
