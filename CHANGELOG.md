# Changelog

All notable changes are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
