# Penpot fixtures

## `login-desktop.page.json`: written by hand

A `get-page` answer (`POST /api/main/methods/get-page` with the board as `objectId`, `Accept: application/json`)
written by hand from Penpot's source (github.com/penpot/penpot at 366d8de, 2026-12-18): the shape schema in
`common/src/app/common/types/`, keys in camelCase as the JSON API writes them, children in the order the recording
showed. It covers what the recording does not (a simple padding whose p3 and p4 differ, an empty paragraph, float
noise). It draws the same login screen as `../figma/login-desktop.nodes.json`; its snapshot is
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

## `login-desktop.recorded.page.json`: recorded

`get-page` for a board drawn for this test, recorded 2026-12-20 from design.penpot.app (Penpot 2.20.1); nothing is
changed. The board was drawn by `draw-login.js` through Penpot's plugin API: the same screen and values as the Figma
test frame, with Inter from Google Fonts, an applied color token `color.accent.default` on the button, a hidden layer
doubling `#login-button`, a hidden text in the button and two weights in the legal text. Its snapshot is
`../snapshots/penpot-login-desktop.recorded.json`; the card centres the button, which hugs its label.

## `grid.recorded.page.json`: recorded

`get-page` for the board "Grid / Desktop", on the page "Grid" of the same file, recorded 2026-12-20 from
design.penpot.app (2.20.1); nothing is changed. `draw-grid.js` drew it: "Gallery" is a grid of three columns (flex 1,
fixed 160, flex 1) and two rows (fixed 120, flex 1) with gaps 16 and 12 and four paddings, holding four tiles; "Spread"
is two fixed columns spread apart (`space-between`), so it records no column gap. Its snapshot is
`../snapshots/penpot-grid.recorded.json`. `../pages/penpot-grid.html` is Penpot's own export of the same board
(generateMarkup and generateStyle), with only the test ids added; checked against the snapshot, nothing is off.

### Recording again

1. Create an empty file in Penpot (`create-file`, or the dashboard) and open it in the workspace.
2. In the browser console of the workspace, run the script as a plugin:
   `await ɵloadPlugin({ pluginId: '00000000-0000-0000-0000-000000000000', name: 'draw', host: '', code: <draw-login.js as a string>, permissions: ['content:read', 'content:write', 'library:read', 'library:write'] })`.
   That plugin id is the one Penpot grants every permission without installing the plugin; any other id needs the
   plugin installed in the account. It logs `UIV done {"board": …}`. draw-grid.js runs the same way (it adds a page, so nothing
   is removed) and logs `UIV grid {…}`.
3. `ui-verify penpot snapshot --file … --page … --board … --ids … --out …`, and save the raw `get-page` answer here.

## `errors.recorded.json`: recorded

design.penpot.app's answers to `get-page`, recorded 2026-12-20: no token and a token that is not one (both 401
`authentication-required`), a file that does not exist (404 `object-not-found`), a page the file lacks and a board
the page lacks (200 with empty `objects`), a malformed file id (400 `params-validation`; its `explain` field, Penpot's
schema dump, is left out).
