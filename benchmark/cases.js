// The benchmark's cases (PLAN.md phase 3): changes to benchmark/login.html that a check must catch, changes it must
// not fail, and limits: what it does that a reader might not expect.

/**
 * @typedef {import('../src/layout.js').LayoutOptions} LayoutOptions
 * @typedef {import('../src/defects.js').DefectOptions} DefectOptions
 * @typedef {{
 *   name: string,
 *   kind: 'mutation' | 'benign' | 'limit',
 *   css?: string,
 *   html?: (html: string) => string,
 *   script?: string,
 *   layout?: Partial<LayoutOptions>,
 *   defects?: DefectOptions,
 *   deviceScaleFactor?: number,
 *   catches?: string,
 *   why?: string,
 * }} Case
 *   catches: the check that must report it (a mutation, or a limit that is caught); none: nothing may fail.
 *   Checks are those of expectLayout (box, fill, radius, text, layout; element for a missing one) and of
 *   expectNoLayoutDefects (overflow, clipping, overlap, touch-target).
 */

/** @type {Case[]} */
export const CASES = [
  // Mutations: each check is shown to catch one.
  { kind: 'mutation', name: 'the email field\'s side padding 16→32', css: 'input { padding: 12px 32px; }', catches: 'layout' },
  { kind: 'mutation', name: 'the card\'s gap 24→16', css: '.card { gap: 16px; }', catches: 'layout' },
  { kind: 'mutation', name: 'the sign-in button removed', script: "document.querySelector('button').remove()", catches: 'element' },
  { kind: 'mutation', name: 'the sign-in button transparent (opacity: 0)', css: 'button { opacity: 0; }', catches: 'element' },
  { kind: 'mutation', name: 'the card\'s children in a row', css: '.card { flex-direction: row; }', catches: 'layout' },
  { kind: 'mutation', name: 'the title\'s font 24→20px', css: 'h1 { font-size: 20px; }', catches: 'text' },
  { kind: 'mutation', name: 'the title\'s color #111827→#1F2937', css: 'h1 { color: #1F2937; }', catches: 'text' },
  {
    kind: 'mutation', name: 'the web font not loaded (its @font-face rules gone)', catches: 'text',
    html: (html) => html.replace(/^ {2}@font-face .*\n/gm, ''),
  },
  {
    kind: 'mutation', name: 'the web font\'s 600 face left out', catches: 'text',
    html: (html) => html.replace(/^ {2}@font-face .*font-weight: 600.*\n/m, ''),
  },
  { kind: 'mutation', name: 'the button\'s color one step off, #1F6FEB→#1F6FEC', css: 'button { background: #1F6FEC; }', catches: 'fill' },
  { kind: 'mutation', name: 'the title on a yellow background, where the design paints none', css: 'h1 { background: #FEF08A; }', catches: 'fill' },
  { kind: 'mutation', name: 'the button\'s color covered by a red gradient', css: 'button { background-image: linear-gradient(red, red); }', catches: 'fill' },
  { kind: 'mutation', name: 'the button\'s radius 8→6', css: 'button { border-radius: 6px; }', catches: 'radius' },
  { kind: 'mutation', name: 'the card 4px right', css: '.card { position: relative; left: 4px; }', catches: 'box' },
  {
    kind: 'mutation', name: 'the desktop breakpoint missing (1024→1600px)', catches: 'box',
    html: (html) => html.replace('(min-width: 1024px)', '(min-width: 1600px)'),
  },
  {
    kind: 'mutation', name: 'the legal text cut by overflow: hidden', catches: 'clipping',
    css: '.legal { overflow: hidden; }',
    script: "document.querySelector('.legal').append(' Read the privacy notice, the cookie notice and the terms of use before you go on.')",
  },
  { kind: 'mutation', name: 'the button pulled over the links', css: 'button { margin-bottom: -30px; }', catches: 'overlap' },
  { kind: 'mutation', name: 'the hero wider than the page', css: '.hero { width: 1600px; }', catches: 'overflow' },
  { kind: 'mutation', name: 'the button pushed past the card, which clips', css: '.card { overflow: hidden; } button { margin-left: 330px; }', catches: 'overflow' },
  { kind: 'mutation', name: 'the button 16px high', css: 'button { padding: 0 24px; line-height: 16px; }', catches: 'touch-target' },

  // Benign: nothing may fail.
  {
    kind: 'benign', name: 'other words in the title, placeholder and legal text',
    script: "document.querySelector('h1').textContent = 'Welcome back'; document.querySelector('input').placeholder = 'name@company.com'; document.querySelector('.legal').textContent = 'Terms apply.'",
  },
  {
    kind: 'benign', name: 'the badge drawn over the hero as its sibling, overlap allowed',
    script: "document.body.prepend(document.querySelector('.badge'))", css: '.badge { position: absolute; }',
    defects: { allowOverlap: [['hero-image', 'promo-badge']] },
  },
  { kind: 'benign', name: 'the title and links given the card\'s white, which the design shows behind them', css: 'h1, nav { background: #FFFFFF; }' },
  { kind: 'benign', name: 'the card 1px right', css: '.card { position: relative; left: 1px; }' },
  { kind: 'benign', name: 'the card 1.5px down', css: '.card { position: relative; top: 1.5px; }' },
  { kind: 'benign', name: 'the card 3px right', css: '.card { position: relative; left: 3px; }' },
  { kind: 'benign', name: 'a 2x screen (device scale factor 2)', deviceScaleFactor: 2 },
  { kind: 'benign', name: 'a page long enough to scroll', css: 'body { min-height: 3000px; }' },

  // Limits.
  {
    kind: 'limit', name: 'another label in the button', catches: 'box', script: "document.querySelector('button').textContent = 'Continue'",
    why: 'the button hugs its label, so its width follows the words; the design\'s width is the sample label\'s',
  },

];
