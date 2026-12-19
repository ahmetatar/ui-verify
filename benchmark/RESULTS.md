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
| benign | other words in the title, placeholder and legal text | nothing | nothing | yes |
| benign | the badge drawn over the hero as its sibling, overlap allowed | nothing | nothing | yes |
| benign | the title and links given the card's white, which the design shows behind them | nothing | nothing | yes |
| benign | the card 1px right | nothing | nothing | yes |
| benign | the card 1.5px down | nothing | nothing | yes |
| benign | the card 3px right | nothing | nothing | yes |
| benign | a 2x screen (device scale factor 2) | nothing | nothing | yes |
| benign | a page long enough to scroll | nothing | nothing | yes |
| limit | another label in the button | box | box | yes |

- another label in the button: the button hugs its label, so its width follows the words; the design's width is the sample label's.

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
