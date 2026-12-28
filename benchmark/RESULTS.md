# Benchmark results

Written by `npm run bench` (benchmark/run.js); the cases are in benchmark/cases.js. The page is benchmark/login.html,
against test/fixtures/snapshots/login-desktop.recorded.json (recorded from Figma), with the snapshot's unsupported
values left out (hero-image fill, legal-text text). Measured in Chromium 161.0.8219.4 on darwin arm64, at the default
tolerance of 3px.

## Cases

| Kind | Change | Must be caught by | Caught by | As expected |
|---|---|---|---|---|
| mutation | the email field's side padding 16→32 | layout | layout | yes |
| mutation | the card's gap 24→16 | layout | box, layout | yes |
| mutation | the sign-in button removed | element | box, element | yes |
| mutation | the sign-in button transparent (opacity: 0) | element | element | yes |
| mutation | the card's children in a row | layout | box, layout | yes |
| mutation | the title's font 24→20px | text | text | yes |
| mutation | the title's color #111827→#1F2937 | text | text | yes |
| mutation | the web font not loaded (its @font-face rules gone) | text | text | yes |
| mutation | the web font's 600 face left out | text | text | yes |
| mutation | the button's color one step off, #1F6FEB→#1F6FEC | fill | fill | yes |
| mutation | the title on a yellow background, where the design paints none | fill | fill | yes |
| mutation | the button's color covered by a red gradient | fill | fill | yes |
| mutation | the button's radius 8→6 | radius | radius | yes |
| mutation | the card 4px right | box | box | yes |
| mutation | the desktop breakpoint missing (1024→1600px) | box | box, layout, radius | yes |
| mutation | the legal text cut by overflow: hidden | clipping | clipping | yes |
| mutation | the button pulled over the links | overlap | box, overlap | yes |
| mutation | the hero wider than the page | overflow | box, overflow | yes |
| mutation | the button pushed past the card, which clips | overflow | box, overflow, clipping | yes |
| mutation | the button 16px high | touch-target | box, text, layout, touch-target | yes |
| mutation | the field's border gone | border | border | yes |
| mutation | a shadow on the card, where the design draws none | shadow | shadow | yes |
| mutation | the button at 60% opacity | opacity | opacity | yes |
| mutation | the card blurred | effect | effect | yes |
| mutation | the title's letters 0.5px apart | text | text | yes |
| mutation | the title centered | text | text | yes |
| mutation | the title underlined | text | text | yes |
| mutation | an unnamed banner over the button | covered | covered | yes |
| mutation | a picture in the hero that does not load | image | image | yes |
| benign | other words in the title, placeholder and legal text | nothing | nothing | yes |
| benign | the badge drawn over the hero as its sibling, overlap allowed | nothing | nothing | yes |
| benign | the title and links given the card's white, which the design shows behind them | nothing | nothing | yes |
| benign | the field's border drawn as a shadow ring inside | nothing | nothing | yes |
| benign | the card 1px right | nothing | nothing | yes |
| benign | the card 1.5px down | nothing | nothing | yes |
| benign | the card 3px right | nothing | nothing | yes |
| benign | a 2x screen (device scale factor 2) | nothing | nothing | yes |
| benign | a page long enough to scroll | nothing | nothing | yes |
| limit | another label in the button | box | box | yes |
| limit | an unnamed notice between the button and the links | nothing | nothing | yes |

- another label in the button: the button hugs its label, so its width follows the words; the design's width is the sample label's.
- an unnamed notice between the button and the links: only named elements are checked: something the page adds is seen only where it moves or covers one. A person sees it in the review image.

## The unchanged page at tolerance 0

| Value | Design | Page | Off |
|---|---|---|---|
| login-button box.width | 101 | 100.41 | -0.59 |

## Texts Figma sizes to their content: Figma's width against the browser's

| Text | Font | Figma | Browser | Off |
|---|---|---|---|---|
| you@example.com | 400 16px Inter | 143 | 144.25 | 1.25 |
| Sign in | 600 16px Inter | 53 | 52.4 | -0.6 |
| Forgot password? | 400 14px Inter | 119 | 118.36 | -0.64 |
| Sign up | 400 14px Inter | 50 | 50.02 | 0.02 |
| NEW | 700 12px Inter | 29 | 28.89 | -0.11 |

## By provider

What each design tool's reading (`figma snapshot`, `penpot snapshot`) was tried on, and with what result.

### Figma

| Tried on | Result |
|---|---|
| The recorded frame "Login / Desktop" (test/fixtures/figma/login-desktop.recorded.nodes.json, 8 elements), which benchmark/login.html builds | 40 of 40 cases as expected; 1 box value off at tolerance 0 (the tables above) |

Not tried: other Figma files. A GRID auto layout is read from Figma's REST spec only; no file with one was recorded.

### Penpot

| Tried on | Result |
|---|---|
| The recorded board "Login / Desktop" (test/fixtures/penpot/login-desktop.recorded.page.json, 8 elements), drawn for the tests | the snapshot read from it is the one it was drawn to give |
| The recorded board "Grid / Desktop" (test/fixtures/penpot/grid.recorded.page.json, 6 elements), drawn for the tests | the snapshot read from it is the one it was drawn to give |
| Penpot's own CSS export of "Grid / Desktop" (test/fixtures/pages/penpot-grid.html), against that snapshot at tolerance 0 | 68 values compared, none off |
| 4 of Penpot's own templates (60 pages, 438 boards, 24517 visible shapes), each shape read as an element | 0 crashes, 0 invalid snapshots |

The templates, cloned from Penpot's catalogue (clone-template) and measured 2026-12-20 on Penpot 2.20.1 by
benchmark/penpot/compare.js, every value compared with what Penpot's own CSS export (generateStyle) writes for the
same shape:

| Template | Pages | Boards | Shapes |
|---|---|---|---|
| Flex Layout Playground v2.0 | 13 | 59 | 5589 |
| Black-&-White-Mobile-Templates | 3 | 14 | 956 |
| Pencil \| Penpot Design System | 41 | 345 | 16223 |
| Plants-app | 3 | 20 | 1749 |

| Value | Compared | Same as Penpot's CSS |
|---|---|---|
| fill | 13160 | 13160 |
| radius | 13516 | 13516 |
| layout.padding | 7435 | 7435 |
| layout.mode | 7435 | 7435 |
| layout.gap | 3656 | 3656 |
| box.width | 13531 | 13531 |
| box.height | 13426 | 13426 |
| text.fontFamily | 3968 | 3968 |
| text.fontSize | 3968 | 3968 |
| text.fontWeight | 3968 | 3968 |
| text.lineHeight | 3968 | 3968 |
| text.color | 3919 | 3919 |
| radius (CSS with r3 and r4 swapped) | 369 | 369 |
| layout.crossGap | 21 | 21 |

- radius (CSS with r3 and r4 swapped): Penpot's CSS export writes r3 as the bottom-left corner and r4 as the
  bottom-right; Penpot draws r3 at the bottom right (attrs.cljs), as the provider reads it.
- Not compared: fills Penpot's CSS draws as SVG (paths, ellipses, shapes with strokes), sizes of turned shapes,
  text in mixed styles. A simple padding in these files always stores the same p3 and p4 as p1 and p2, so they
  cannot tell which the provider reads. No template has a grid layout with shapes in it: grids are tried on
  "Grid / Desktop" only.

| Left unsupported (cannot be compared) | Shapes |
|---|---|
| fill: gradient fill | 434 |
| fill: image fill | 153 |
| text: mixed text styles | 77 |
| text.color: 2 visible fills | 25 |
| text.color: gradient fill | 11 |
| fill: 2 visible fills | 8 |
| fill: 3 visible fills | 3 |
