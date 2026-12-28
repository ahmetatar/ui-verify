# ui-verify: plan

`@acproof/ui-verify` checks that a running UI matches its design: the elements a test names are where the design puts
them, with the sizes, colors, type and radii the design gives, and without layout defects (overflow, clipping,
unwanted overlap). It is its own product: a library the UI's tests call and a CLI, usable by any agent, CI or person.
acproof uses it through the `ui` extension (`acproof-ui`); ui-verify knows nothing of acproof.

Repository: `ahmetatar/ui-verify`, folder `~/Desktop/Repos/ui-verify`. npm: `@acproof/ui-verify`, in the npm org that
holds acproof's packages; the package does not depend on acproof.

## Principles

- **Deterministic proof only.** A check passes or fails on measured numbers against a committed reference, with one
  reason per failure ("`login-button` is 12px right of the design; width 180, expected 160 ±2"). A similarity
  percentage is never a verdict: a page can be 99% similar with its buy button missing.
- **The reference is committed, not fetched.** Figma is read once, when the reference is made; the snapshot is a JSON
  file in the repository. Tests and CI never talk to Figma and need no Figma credentials.
- **Only named elements.** The design is checked through the elements the test names by `data-testid` (iOS:
  accessibility identifier). Nothing is inferred about the rest of the screen.
- **Cannot pass what it could not check.** A named element missing from the page or from the snapshot, or a property
  it cannot read, fails (CLI: `INCONCLUSIVE`, exit 3); it is never skipped.
- **Advice is not proof.** Pixel diffs and any vision model are artifacts for a human or an evaluator to look at,
  never a pass/fail (later phases).
- Small: plain ESM JavaScript with JSDoc types, `node:test`, Node >= 20, as acproof and its extensions are. No build
  step: `tsc --checkJs` checks the types, and `npm pack` emits `.d.ts` files for consumers (TypeScript is a
  devDependency for that reason). Playwright is a peer dependency. Every other dependency needs a reason: Figma is
  read with Node's `fetch`, arguments with `node:util` `parseArgs`, and the snapshot validator is written by hand.

## Talking to Figma: is an MCP server needed?

**No.** The snapshot is made with Figma's REST API and a personal access token. The Figma MCP server is optional, for an
agent exploring a design while it writes a spec.

What each way gives (checked 2026-12-18 against Figma's docs and the OpenAPI spec `@figma/rest-api-spec` 0.47.0):

| | REST API (personal access token) | Figma MCP server (remote `https://mcp.figma.com/mcp`, or the desktop app's) |
|---|---|---|
| Auth | `X-Figma-Token` header; token made in Figma's account settings with the scope `file_content:read` | browser sign-in ("Allow access") in a client from Figma's MCP catalog; no token option documented |
| Scriptable (Node, CI) | yes | not documented: only catalog clients connect; others are wait-listed |
| Node geometry | `GET /v1/files/:key/nodes?ids=…`: `absoluteBoundingBox`, `absoluteRenderBounds`, auto-layout (`layoutMode`, `itemSpacing`, `paddingLeft`…), fills, strokes, corner radius, text `style` (font family, size, weight, line height), `boundVariables` (variable ids) | `get_metadata`: XML outline with layer ids, names, types, positions and sizes (exact fields undocumented) |
| Variable names | `GET /v1/files/:key/variables/local`: **Enterprise orgs, full members only** (scope `file_variables:read`). Without it, `boundVariables` gives ids, not names | `get_variable_defs`: variables and styles used in the selection, all plans (response schema undocumented) |
| Rendered image | `GET /v1/images/:key?ids=…&scale=…&format=png` (URLs expire after 30 days) | `get_screenshot` (PNG, one node per call) |
| Rate limits | per endpoint tier (file nodes: Tier 1), per token owner and per the file's plan; a Starter-plan file gets Starter limits whoever's token reads it | per seat per Figma's FAQ: View and Collab seats 20 calls a month; Dev seats 200/day (Professional, Organization), 600/day (Enterprise); Full seats 5,000–10,000/day |

Decisions that follow:

1. `ui-verify figma snapshot` uses the REST API with `FIGMA_TOKEN` (an env var, never committed, never in CI). It is
   the only command that needs network or Figma access.
2. Colors, type, spacing and radii are compared by **resolved value** (what the node's JSON holds), on every plan. A
   token name is recorded only when it is known without Enterprise: through `--tokens <tokens.json>`, whose tokens may
   carry the Figma variable id in `$extensions` (`"com.figma": { "variableId": "VariableID:…" }`), or by a resolved
   value that exactly one token has. An ambiguous value records no name; the value check still runs.
3. Claude Code can use the Figma MCP server (it is a catalog client) to find frames, node ids and variable names while
   the human and the agent write a spec. Nothing in ui-verify or acproof requires it.

Sources: [file endpoints](https://developers.figma.com/docs/rest-api/file-endpoints),
[variables endpoints](https://developers.figma.com/docs/rest-api/variables-endpoints),
[scopes](https://developers.figma.com/docs/rest-api/scopes),
[rate limits](https://developers.figma.com/docs/rest-api/rate-limits),
[MCP tools](https://developers.figma.com/docs/figma-mcp-server/tools-and-prompts),
[MCP setup](https://help.figma.com/hc/en-us/articles/32132100833559),
[MCP FAQ and limits](https://help.figma.com/hc/en-us/articles/39252411778583). Figma may change plans and limits; check
again before relying on a number.

## The snapshot

One file per design frame (one viewport). Coordinates are relative to the frame's top-left corner, in CSS px at 1x.

The format knows no design tool. A provider reads one tool and writes this format: Figma (`src/figma/`,
`ui-verify figma snapshot`) and Penpot (`src/penpot/`, `ui-verify penpot snapshot`, see "The Penpot provider"). Each
tool is its own folder and its own `<tool> snapshot` command, writing the same format; the layer markers and the box
arithmetic they share are in `src/snapshot/design.js`; the checks, `compare` and `check` read every snapshot the same way. One shared format, not
one per tool: what the checks compare (box, fill, radius, type, auto layout) is CSS's, not a tool's. A provider maps
what its tool has onto it and writes `{ "unsupported": "<reason>" }` for what does not map.

`source` says where the frame was read: `provider` (`figma`), `file` and `node` (the tool's ids for the file and the
frame), `revision` (the file's version, when the tool has one) and `fetchedAt`. Versions 1 and 2 (0.7.0 and before) are
refused.

```json
{
  "version": 3,
  "source": { "provider": "figma", "file": "AbC123", "node": "12:1", "revision": "…", "fetchedAt": "2026-12-18T09:00:00Z" },
  "frame": { "name": "Login / Desktop", "width": 1440, "height": 900 },
  "elements": {
    "login-button": {
      "nodeId": "12:34",
      "box": { "x": 640, "y": 512, "width": 160, "height": 48 },
      "fill": { "value": "#1F6FEB", "variableId": "VariableID:1:7", "token": "color.accent.default" },
      "radius": 8,
      "text": { "fontFamily": "Inter", "fontSize": 16, "fontWeight": 600, "lineHeight": 24, "letterSpacing": 0, "italic": false, "decoration": "none", "color": { "value": "#FFFFFF" } },
      "layout": { "mode": "HORIZONTAL", "gap": 8, "padding": [12, 24, 12, 24] },
      "border": { "width": 1, "color": { "value": "#1558C0" } },
      "shadow": [{ "x": 0, "y": 1, "blur": 2, "spread": 0, "color": { "value": "#00000040" } }]
    }
  },
  "uncovered": [{ "nodeId": "12:41", "name": "Forgot", "kind": "text" }],
  "repeats": []
}
```

- **Which layers.** `--ids login-button,email-field,…` (the elements the spec names). A layer is the element when its
  name holds the marker `#<id>`: `#` followed by the id, ending at whitespace or the end of the name
  (`Primary CTA #login-button`), so designers keep readable names. None, or more than one, inside the frame is an
  error; so is a layer name with two markers. Figma layer names are the contract between designer and test, as
  `data-testid` is between test and code. Hidden layers, and layers inside them, do not count.
- What a node does not have is left out (a text node has no `layout`); the comparison checks only what the snapshot
  holds, and the test can narrow it (`checks: ['box', 'fill']`).
- What a node has but CSS cannot be compared with is recorded as `{ "unsupported": "<reason>" }` (an image or
  gradient fill, several visible fills, mixed text styles). A check that meets it is inconclusive, so
  the test either narrows its checks or the design changes; it is never skipped silently.
- `fill` is the one visible solid paint, its opacity folded into the hex alpha (`#RRGGBBAA`); none when the node
  paints nothing (a text layer's paint is its `text.color`).
- `backdrop`, on an element with no fill, is the color seen behind it: the topmost layer drawn before it (Figma draws
  children back to front) whose visible area meets its box, when that layer covers the whole box (rounded corners
  included) with one opaque solid paint, and neither it nor a parent is translucent, blended, rotated, stroked, a
  mask or has an effect. Anything else gives no `backdrop`. `radius` is a number,
  or four (top-left, top-right, bottom-right, bottom-left) when the corners differ; 0 for a frame or shape without one.
- `text` comes from a text layer, or from the one visible text inside a container (a button's label); a container
  with several texts has none, and each text is named on its own. A line height Figma sizes from the font
  (`INTRINSIC_%`) is `"normal"`.
- `box.heightFixed` is set on text layers: `false` when Figma grows the text with its content (`HEIGHT`,
  `WIDTH_AND_HEIGHT`), so the height is not compared.
- `layout` gives `gap` (and `crossGap` when the layout wraps) only between two or more laid-out children: with one,
  any gap draws the same. No `gap` for `SPACE_BETWEEN` either (the gap follows the width).
- A grid layout is `{ "mode": "GRID", "columns", "rows", "columnGap", "rowGap", "padding" }`: how many tracks it has,
  and a gap only where two tracks meet and the design does not spread them (CSS's `column-gap` and `row-gap`). The
  track sizes are not recorded; the children's boxes show where the tracks fall. Figma's `GRID` auto layout gives
  `gridColumnCount`, `gridRowCount`, `gridColumnGap`, `gridRowGap` (its REST spec at af027cd; no file with one
  recorded yet).
- `figma snapshot` exits 0 when written, 1 when the design does not name the elements (a missing or doubled id), 2
  when it could not run (no `FIGMA_TOKEN`, a node id the file lacks, Figma unreachable or answering an error, with
  Figma's own reason).

## The Penpot provider

`ui-verify penpot snapshot` reads one board with Penpot's RPC API and a personal access token (`PENPOT_TOKEN`, made
under Your account > Integrations; header `Authorization: Token <token>`). Read from Penpot's source
(github.com/penpot/penpot at 366d8de, 2026-12-18) and its docs, then run against design.penpot.app (Penpot 2.20.1,
2026-12-20) on a board drawn for the test (`test/fixtures/penpot/`): every value in its snapshot is the design's own.

- **Call.** `POST <instance>/api/main/methods/get-page` with `{ "fileId", "pageId", "objectId": <board> }` and
  `Accept: application/json`: the page with only the board and its subtree in `objects`, keys in camelCase.
  `/api/main/methods` is the path since Penpot 2.12 (the older `/api/rpc/command` still answers). `X-Client` is sent
  because an instance may require one (the `client-header-check` flag). Errors come as `{ type, code, hint }`; a rate
  limit sends `Retry-After` in seconds.
- **Ids.** "Copy link" with a board selected gives `https://design.penpot.app/?screen=workspace&team-id=…&file-id=…&page-id=…&board-id=…`
  (recorded; older versions put the same after `#/workspace?`, which is read too); `--link` takes it whole (the
  instance is its origin). Without it, `--file`, `--page`, `--board` (UUIDs) and
  `PENPOT_URL` (default `https://design.penpot.app`).
- **Mapping** onto the format, each from the code that draws or lays out the shape:
  - box: around the shape's four `points` (a rotated shape gets the box it covers), relative to the board's.
  - fill: one visible fill (`fillOpacity` not 0); `fillColor` (`#rgb` or `#rrggbb`) with `fillOpacity` as the alpha;
    a gradient or image fill, or an `image` shape, is unsupported. `appliedTokens.fill` (the Penpot token applied) is
    the color's `token`, on the fill and on a text's color; `--tokens` is not offered.
  - radius: `r1`–`r4` (top-left, top-right, bottom-right, bottom-left) on rects, boards and images, swapped by
    `flipX`/`flipY` as Penpot stores them; `rx` in older files.
  - text: the span's font family, size and weight (strings in Penpot), the paragraph's line height times the font size
    (a span's line height is not drawn), the span's fills (or the older `fillColor` on the span; none: black). Defaults:
    `sourcesanspro`, 14, 400, 1.2. Spans with text that differ in any of these are mixed styles (unsupported).
    `growType` `fixed` (or none) is a fixed height; `auto-width` and `auto-height` are not.
  - layout: `layout: "flex"`; `layoutFlexDir` row or column (reversed too); `layoutPadding` p1–p4, a `simple` padding
    giving p1 to top and bottom and p2 to the sides; as in CSS, a row's `gap` is `columnGap` and its `crossGap` (when
    `layoutWrapType` is `wrap`) `rowGap`, the other way round for a column; no `gap` under `space-between`. Children
    that are hidden or `layoutItemAbsolute` are not laid out. `layout: "grid"`: the counts of `layoutGridColumns` and
    `layoutGridRows`, `layoutGap`'s `columnGap` and `rowGap`; `layoutJustifyContent` spreads the columns and
    `layoutAlignContent` the rows (layout_data.cljc), so `space-between`, `-around` or `-evenly` gives that axis no gap.
    Recorded on a board drawn for it (flex, fixed and spread tracks): its tiles sit where CSS grid puts them, and
    Penpot's own CSS export of the board passes the snapshot read from it.
  - font weight: older files write `"bold"` or `"normal"`, which Penpot hands to CSS as is: 700 and 400.
  - backdrop: the Figma rule on Penpot's terms. Penpot draws a shape's `shapes` in order (the last on top; seen on
    the recorded board: "bring to front" moves a shape to the end), except a board with a layout, which sorts by
    `layoutItemZIndex` and draws its first child on top unless the flex direction is reversed. A flex layout lists its
    children last-in-flow first (recorded). A board clips its children unless `showContent`. A shape's area is Penpot's own render bounds
    (`calculate-base-bounds`: shadows, layer blur and the stroke margin). Opacity, a blend mode other than `normal`, a
    masked group, rotation, a flip, a visible stroke, shadow or blur rule a color out.
- Exit codes as `figma snapshot`: 0 written, 1 the design does not name the elements, 2 could not run (no token, a
  link without one board, ids that are no UUIDs, Penpot's error with its code and hint, a page without the board).
  Recorded answers: a file that does not exist is 404 `object-not-found`; a page the file lacks, or a board the page
  lacks, is 200 with empty `objects`; a malformed id is 400 `params-validation`.
- What the recording showed that the schema leaves open: a `simple` padding still stores all four of p1–p4; font
  attributes and the line height are on both the paragraph and its spans; `positionData` (the renderer's text layout)
  holds other line heights and is not read; `flipX`/`flipY` are `null` when unset.
- Tried on four of Penpot's own templates (24517 shapes) against Penpot's own CSS export (generateStyle): every value
  compared is the same (benchmark/RESULTS.md, "By provider"). Penpot's CSS export writes r3 as the bottom-left corner;
  Penpot draws it at the bottom right, as the provider reads it.

## The checks

**`expectLayout(page, snapshot, options)`** (Playwright): sets nothing itself; the test opens the page at the frame's
width. For each element in the snapshot (or `options.only`), finds `[data-testid=<id>]` and compares:

| Check | Measured | Against |
|---|---|---|
| `box` | `getBoundingClientRect()` relative to the frame's element (`options.frame`: a test id; default: the page) | `box` ± `tolerance` |
| `fill`, `text.color` | computed `background-color` (inconclusive under a `background-image`), `color` (an empty field: its `::placeholder` color) | value, exact; no `fill`: transparent |
| `radius` | computed `border-*-radius` | exact |
| `text` | computed `font-family` (first family in the list), `font-size`, `font-weight`, `line-height` | exact |
| `layout` | computed `padding`; `column-gap` for a row, `row-gap` for a column (the other one for `crossGap`); the direction, from where the laid-out children sit. A grid: `column-gap`, `row-gap`, and its tracks | exact |

- `box` is relative to the page by default. A page whose layout is centered at a max width sits at an offset from the
  frame at any other width; such a test passes `options.frame` (the test id of the container that matches the frame).
- Text boxes whose height depends on rendering: `box` for a text element compares x, y and width; height only when the
  snapshot says the text has a fixed height.
- `tolerance` (px) defaults to 3, set by the benchmark (phase 3): Figma gives a text sized to its content a
  whole-px box, and its Inter is not the web font's, so the same text measures differently. On the benchmark's five such
  texts Chromium was 0.64px narrower to 1.25px wider than Figma on macOS, and 2px narrower to 2px wider on Linux (whole
  px text); 3 is the smallest whole px over the largest. A
  box that hugs its text follows the words: another label changes its width (benchmark/RESULTS.md, limits).
- "Exact" allows 0.01 for float noise in computed values. Font family names compare without case, as CSS does.
- The text of an element is read where it shows: the element itself when it holds text or is a field, else the one
  rendered element inside that holds text (a button's label `span`), the same rule as the snapshot's. With none or
  several, `text` is inconclusive.
- A page at another width than the frame makes every `box` inconclusive; the other checks still run.
- An element is found by `[data-testid=<id>]` among rendered elements (not `display: none`, `visibility: hidden` or
  `opacity: 0`, on itself or an ancestor); none, or more than one, is inconclusive.
- `fill` reads `background-color`; a `background-image` drawn over it hides the color shown, so `fill` is inconclusive.
  Where the snapshot has no `fill`, the design paints nothing, so the background must be transparent (alpha 0), or the
  snapshot's `backdrop`: painting the color the design shows behind the element draws the same.
- `layout.direction` is checked when the snapshot has a `gap` or `crossGap` (two or more laid-out children). It is read
  from the boxes of the element's rendered children in the flow, whatever CSS lays them out (flex, grid, block):
  neighbours side by side run in a row, stacked ones in a column. The other direction fails; fewer than two children,
  or both directions in a layout that does not wrap, is inconclusive.
- A grid's `columns` and `rows` are counted from the computed `grid-template-columns` and `-rows`, which list every
  track, implicit ones too. A page that lays the grid out otherwise (flex wrap) shows its tracks where its children
  start: more starting positions than the design's tracks fails, fewer is inconclusive (some tracks may be empty).
- A pass needs something compared: an empty `options.only` or `options.checks` is the test's mistake (a TypeError), and
  options that leave no value the snapshot holds are inconclusive.
- `options.checks` narrows every element, `options.skip: { id: ['fill'] }` one element: what the snapshot marks
  unsupported is inconclusive until the test leaves it out in its own code.
- `checkLayout` returns the findings without throwing (for `compare` and evaluators); `expectLayout` throws.
- The font is compared by the first family the CSS names, and the text must not show in a fallback: the browser
  must have that family (a family it lacks makes the element's own characters measure, on a canvas, the same as each
  generic family alone), and when the page loads it as a web font, a face that did not fail must cover the weight (or
  the browser draws another weight). Chromium's CDP `getPlatformFontsForNode` was not used: Chromium only, and it
  names the font file's family, not the CSS one. Not caught: a weight a system font lacks, synthesized bold or italic.
  An element that draws no characters (an empty field with no placeholder) cannot show a fallback, so only its family
  name is compared.
- Content (the words, the numbers) is never compared: the design's sample text and the test's seed data differ.
- One assertion error listing every failing element and property, then the test fails.

**`expectNoLayoutDefects(page, options)`**: on the current screen, scoped to `options.root` (a test id) or the page.
Only named, rendered elements (those with a `data-testid`) are checked, so no failure names an element the spec never
named; the one exception is horizontal scroll of the whole page, which is always checked. `options.checks` picks the
checks; `checkLayoutDefects` returns the findings without throwing.

- `overflow`: content wider than the viewport (horizontal scroll), or a named element past the edge of an ancestor
  with `overflow: hidden` or `clip` (a scroll container does not cut; its content can be scrolled to).
- `clipping`: content cut inside a named element or a text inside it (`overflow: hidden` / `clip` with
  scrollWidth > clientWidth or scrollHeight > clientHeight: an ellipsis, a line clamp); a text inside a nested named
  element is reported under that element.
- `overlap`: two named elements' boxes intersect, neither inside the other; `options.allowOverlap:
  [['avatar', 'badge']]` for the intended ones.
- `touch-target`: a named control (link, button, field, a control role, a tabbable element) smaller than
  `options.minTarget`, by default 24×24 CSS px: WCAG 2.2 success criterion 2.5.8 (level AA). Its spacing exception is
  not applied, so a small target with room around it still fails; lower `minTarget` for such a screen.
- Differences under 1/64 px are Chromium's layout rounding, not a defect.

No sibling-alignment, spacing-consistency or visual-hierarchy rules: without a reference they are guesses and would
fail correct screens. With a snapshot, `expectLayout` already checks alignment and spacing.

These run **inside the AC tests**, not as a gate: acproof's gates run on every verification without the app built for
features not yet done, so a gate that drove the app would fail every other feature (the stack contracts forbid it).
The AC test is locked by `acproof approve` and run by its Run, which is the proof acproof already trusts.

### What a layer draws beside its fill (version 3)

- `border`: the one visible solid stroke of a box, its width per side; where Figma or Penpot puts it (inside, centered,
  outside) is not compared. The page may draw it as a border, an outline or a shadow ring. A design width that is not
  whole matches the whole px the browser draws.
- `shadow`: drop and inner shadows as `box-shadow` values, compared in any order. A layer with no fill casts its
  content's shadow, which is unsupported. `opacity`: the layers' product up to the frame against the page's up to the
  root; a blend mode is unsupported. `effect`: any other effect (a blur), always unsupported.
- None recorded means the design draws none, and the page must draw none.
- Text alignment is recorded on a text layer wider than its one line can make it, and read from where the page's lines
  sit. A container's one text has none: the layer beside it (an icon) would decide where it sits.
- `uncovered`, `repeats`: see README. Versions 1 and 2 are refused, since they cannot say what they left out.

### Covered elements and images

- `covered`: 5 points of each named element, hit tested with `pointer-events` turned on everywhere; more than half under
  something that paints (a background, an image) and is not a named element of its own (that is an overlap). An element
  outside the viewport is scrolled to, and the page scrolled back.
- `image`: `naturalWidth` 0 once loaded, or `object-fit: fill` over 2% (and 1px) off the image's proportions. An SVG is
  not held to it: it keeps its own. Background images are not read.

### The review image

A person, not a check, says whether a screen looks right. `review` makes that one look per change: the image is
committed, so a pull request shows it, and its record's hashes leave it alone while the snapshot, the design image and
the page's pixels are the same. A vision model may point at things in it; it decides nothing. No `penpot image`: Penpot's
exporter (exporter/src/app/http.cljs, read 2026-12-28) takes the `auth-token` session cookie, not an access token.

## CLI

```
ui-verify figma snapshot --file <key> --node <frame id> --ids <a,b,c> [--tokens <tokens.json>] --out <file>
ui-verify check <snapshot>...                     the file's format; exit 0 or 1
ui-verify compare --url <url> --snapshot <file> [--tolerance <px>] [--width <px>] [--frame <id>] [--only <ids>]
                  [--skip <id:check,…>] [--root <id>] [--allow-overlap <a:b,…>] [--allow-covered <ids>] [--min-target <px>] [--json]
ui-verify figma image --file <key> --node <id> [--scale <n>] --out <png>
ui-verify review --url <url> --snapshot <file> --design <png> --out <png>
ui-verify penpot snapshot (--link <url> | --file <id> --page <id> --board <id>) --ids <a,b,c> --out <file>
```

`figma image` writes Figma's render of the node (`GET /v1/images/:key`, PNG, `use_absolute_bounds`: the node's own
box, so a frame is its width and height times the scale) for a person or an evaluator to look at; never a verdict.
`--scale` is Figma's 0.01 to 4, default 1 (the snapshot's CSS px). The image URL Figma answers with is downloaded without
the token. Exit 0 written, 2 could not run (no token, Figma's error, a node it renders no image of, a download that
fails or is not a PNG). Its tests run on answers shaped as Figma's docs give them: no image call has been recorded.

`compare` opens the URL in Chromium at the frame's width and height and runs both checks; it is for the evaluator and for a
person, outside the tests. Exit codes: 0 pass, 1 fail (a measured difference), 2 could not run (no browser, URL does
not answer), 3 inconclusive (an element or property it could not read). `--json`: one finding per element and property
with expected, actual and the difference.

## acproof-ui changes (phase 5)

- **Stack contract `web-e2e.md`**: `@acproof/ui-verify` a devDependency at an exact version; snapshots in
  `e2e/acceptance/<feature>/design/<frame>.json`. They are inside the test root, so `acproof approve` locks them with
  the tests (lock.json holds one git object per test root); no new lock is needed. `FIGMA_TOKEN` only on the machine
  that makes a snapshot; CI never has it.
- **ui skill**: when the product has a Figma design: the frame per viewport, the ids the spec's Contracts names as the
  layer names, `ui-verify figma snapshot`, and the AC tests call `expectLayout` and `expectNoLayoutDefects`.
- **notes**: `spec` (Contracts names the frame's snapshot and the test ids checked against it), `spec-reviewer` (an AC
  that says a screen matches the design without a snapshot, or a test id the snapshot lacks), `evaluator`
  (`ui-verify compare` against the running app for doubt beyond the tests; its exit 3 is not a pass).
- **specProblems**: a snapshot the spec names that does not exist, is not valid JSON, or lacks a test id the spec
  checks against it. The extension reads the JSON itself; it never loads ui-verify from the project (acproof loads no
  code from the project).
- The extension stays without npm dependencies.

## Phases

Each phase ends with its tests green and a release.

0. **Repository.** `package.json` (`@acproof/ui-verify`, ESM, `bin: ui-verify`, `engines.node >= 20`,
   `peerDependencies: @playwright/test`), README, CHANGELOG, LICENSE (MIT), CI running `npm test` and the type check,
   `bump.yml` + release workflow with npm trusted publishing (as the acproof repos do).
1. **Snapshot.** The format with its validator (`ui-verify check`), the REST client, `figma snapshot`. Tests run on
   recorded Figma responses in `test/fixtures/`; no network in tests.
2. **Checks.** `expectLayout`, `expectNoLayoutDefects`, the measurement code shared by both, and `compare`. Tests drive
   fixture pages in Chromium.
3. **Benchmark.** A fixture screen and its snapshot, plus mutations each check must catch (padding 16→32, a removed
   element, smaller font, another color, a radius, `overflow: hidden` that clips, an overlap, a missing breakpoint) and
   changes it must not fail (other text content, an allowed overlap, sub-tolerance shifts). Record which are caught; set
   the default tolerance from it. Every check is shown to catch its mutation (the mutation skill).
4. **Token names.** `--tokens`, matching by `$extensions` variable id, then by unique value.
5. **acproof-ui.** The changes above, with tests in acproof-ui against a fixture project.
6. **Later, each its own decision:** `figma image` (done, 2026-12-19) and a pixel-diff PNG as a PR artifact (advice only); iOS (an
   XCUITest helper that writes frames by accessibility identifier, compared by the CLI); Android; a vision model as
   evaluator advice.

## Decided in the first session (2026-12-18)

Phase 2: `minTarget` defaults to WCAG 2.2's 24 px; a container's text is read from the one element inside that shows
it, as the snapshot does.

Phase 3: the benchmark is benchmark/login.html (the login screen built as a developer would: mobile first, Inter as a
web font from `@fontsource/inter`, the button hugging its label) against the recorded snapshot; benchmark/cases.js
holds the changes, `npm run bench` writes benchmark/RESULTS.md, and test/benchmark.test.js holds every case to its
expectation. `tolerance` defaults to 3 px; a fallback font fails `text` (see "The checks").

Phase 4: `--tokens` reads the W3C format (DTCG 2025.10): groups give `$type`, aliases `{group.token}` resolve, colors
are the srgb object or a hex or `rgb()` string (what Figma's sample exporter and older files write); a color in another
space is matched by id only. Only colors get names (the snapshot has no token field for radii or type). Figma documents
no `$extensions` key for a variable id, so `"com.figma": { "variableId": … }` is ui-verify's own convention, checked by
nothing outside it. A color with several candidate tokens gets no name; it, and a token found by id whose value differs
from the design's, are listed on stderr, and the snapshot is still written (exit 0): the value check does not depend on
the name. A tokens file with a broken alias, an alias loop or a color token that is no color exits 2 before Figma is
called. A failing color check names its token. Figma's 429 was recorded on the test file (Starter plan): it asked for
390521 seconds, so a snapshot of a Starter file can be blocked for days.

Phase 5 (acproof-ui): Contracts names a snapshot on one line with the ids checked against it
(`` `e2e/acceptance/login/design/desktop.json`: `login-card`, `login-button` ``): a code span ending in
`design/<file>.json` is a snapshot, and the plain names (no dot or slash, so no token or route) after it in the same
paragraph or table cell are its ids. Besides a missing file, invalid JSON and a missing id, `acproof lint` fails a
snapshot outside the test roots, since approve would not lock it, and one with no ids. The extension reads the
snapshot's `elements` only, through acproof's sdk (its Markdown parser). acproof-design's tokens.json gives a color
per mode (`{ "light": …, "dark": … }`); `figma snapshot --tokens <file> --mode <name>` reads it in one mode (decided
2026-12-20, over acproof-design also writing plain W3C tokens: one repo changes, and a snapshot is one frame drawn in
one mode). Aliases to a per-mode token resolve in the same mode, as acproof-design resolves them. A per-mode file
without `--mode`, a token lacking the mode, and `--mode` on a file with no per-mode colors exit 2. Tried on
acproof-design's templates/tokens.json against the recorded login snapshot (light): its semantic colors alias its
palette, so every semantic color shares its value with a palette token and value matching names almost nothing (white:
`color.palette.gray.0`, `color.surface.base`, `color.text.on-accent`). Its tokens carry no Figma variable id, so only
the id would name them.


- Layer naming: a marker `#<id>` in the layer name (see "The snapshot").
- `box`: relative to the page by default; `options.frame` names a container (see "The checks").
- Fonts: the first computed family, and no fallback (phase 3).
- `expectNoLayoutDefects`: named elements only, plus the page's horizontal scroll.

## Open (2026-12-20)

1. **`--tokens` against real Figma.** Never run end to end: Figma answered 429 with Retry-After 390521 s on
   2026-12-18 (the Starter test file), so not before about 2026-12-23.
2. **Penpot.** `penpot snapshot` ran on a board drawn through the plugin API, not by hand in the editor: a board a
   designer draws may carry fields the script did not set (grid layouts, older files with `rx`, flipped shapes). No
   `penpot image` (its exporter takes no access token; see "The review image").
3. **Phase 6.** `figma image` is done but has never run against real Figma (the 429 above). A pixel-diff PNG, iOS,
   Android, a vision model as evaluator advice: each its own decision, none started.

## Not in scope

Pixel similarity as a verdict; rules that need no reference (alignment, hierarchy) as failures; writing to Figma;
running a coding agent; any cloud service in the check path.
