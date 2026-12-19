# Figma fixtures

## `login-desktop.recorded.nodes.json`: recorded

`GET /v1/files/Az2U56YXCbfdgvOud3JvQf/nodes?ids=1:2`, recorded 2026-12-18 from a frame drawn for this test with the
layers below (the same names and values). The frame sits at (-2000.5, 100.25) on the canvas, so every box is
measured relative to it. `thumbnailUrl` is replaced; nothing else is changed. Its snapshot is
`../snapshots/login-desktop.recorded.json`.

What the recording showed that the types leave open:

- A text with fixed size (`NONE`, Figma's default) has no `textAutoResize` field at all.
- Four equal corners come as `cornerRadius`, not `rectangleCornerRadii`.
- Default values are left out: an auto layout with no gap or padding has no `itemSpacing` or `padding*` fields.
- Mixed styles: `characterStyleOverrides` holds a style index per character (0 = the base style), and
  `styleOverrideTable` maps the other indexes to the overriding fields.

## `errors.recorded.json`: recorded

Figma's answers, recorded 2026-12-18, to a wrong token (403), a file key that does not exist (404), a malformed node
id (400), a node id the file does not have (200 with the node `null`), and a rate limit (429, with the headers
`Retry-After`, `X-Figma-Plan-Tier` and `X-Figma-Rate-Limit-Type`; the Starter-plan file had used up its file-nodes calls
and Figma asked for 390521 seconds, about four and a half days).

## `login-desktop.nodes.json`: written by hand

A response written by hand from the types in `@figma/rest-api-spec` 0.47.0, for what the recording does not have:
float noise in a box, a hidden paint under a visible one, and the two-marker layer.

What it holds, and what each part tests:

| Layer | Tests |
|---|---|
| `Login / Desktop` at (-2000, 100) | boxes are relative to the frame, not the canvas |
| `Hero #hero-image` | an IMAGE fill is unsupported; per-corner radii |
| `Badge #promo-badge` | a hidden paint is ignored; paint opacity becomes the hex alpha; a container's one text |
| `Card #login-card` | vertical auto layout; several texts inside give no `text`; its white is the `backdrop` of the title, footer and legal text |
| `Title #login-title` | text style; float noise in x; `HEIGHT` auto-resize is not a fixed height |
| `Email #email-field` | equal `rectangleCornerRadii` collapse to one number; `INTRINSIC_%` line height is `normal` |
| `Old #login-button` (hidden) | hidden layers do not count, so `#login-button` is not doubled |
| `Primary CTA #login-button` | a bound color variable; a hidden text inside does not count |
| `Footer #footer-links` | `SPACE_BETWEEN` has no gap; wrap gives `crossGap`; no fills, no radius field gives 0 |
| `Legal #legal-text` | mixed text styles are unsupported; `NONE` auto-resize is a fixed height |
| `Divider #a #b` | a layer with two markers is an error only when an id it marks is asked for |
