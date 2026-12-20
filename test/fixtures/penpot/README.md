# Penpot fixtures

## `login-desktop.page.json`: written by hand

A `get-page` answer (`POST /api/main/methods/get-page` with the board as `objectId`, `Accept: application/json`)
written by hand from Penpot's source (github.com/penpot/penpot at 366d8de, 2026-12-18): the shape schema in
`common/src/app/common/types/`, keys in camelCase as the JSON API writes them. No Penpot answer with data has been
recorded yet (PLAN.md "Open"). It draws the same login screen as `../figma/login-desktop.nodes.json`; its snapshot is
`../snapshots/penpot-login-desktop.json`.

| Shape | Tests |
|---|---|
| `Login / Desktop` at (-2000, 100) | boxes are relative to the board, not the canvas; its fill is behind the card |
| `Hero #hero-image` | an image fill is unsupported; r1–r4 differ |
| `Badge #promo-badge` | `fillOpacity` becomes the hex alpha; a fill with opacity 0 is ignored; a container's one text |
| `Card #login-card` | column flex layout; a `simple` padding takes p1 and p2 (p3, p4 ignored); several texts give no `text`; its white is the `backdrop` of the title, footer and legal text |
| `Title #login-title` | text style; the paragraph's line height times the font size; float noise in x; `auto-height` is not a fixed height |
| `Email #email-field` | row layout, `multiple` padding; no line height gives Penpot's 1.2; an empty span is not compared |
| `Old #login-button` (hidden) | hidden shapes do not count, so `#login-button` is not doubled |
| `Primary CTA #login-button` | an applied color token names the fill; a hidden text inside does not count; one laid-out child gives no gap |
| `Footer #footer-links` | `space-between` has no gap; wrap gives `crossGap` (the row gap of a row); a board without r1–r4 has radius 0 |
| `Legal #legal-text` | spans of different weights are mixed styles; `fixed` is a fixed height |
| `Divider #a #b` | a layer with two markers is an error only when an id it marks is asked for |

## `errors.recorded.json`: recorded

design.penpot.app's answer, recorded 2026-12-20, to `get-page` without a token and with a token that is not one: both
401 with `{"type":"authentication","code":"authentication-required",…}`.
