import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkLayout, DEFAULT_TOLERANCE, expectLayout } from '../src/index.js';
import { covers, distinct, runs, tracks } from '../src/layout.js';
import { LOGIN_HTML, useBrowser } from './browser.js';
import { fixture } from './helpers.js';

const browser = useBrowser();
const SNAPSHOT = fixture('snapshots/login-desktop.recorded.json');
const SNAPSHOT_PATH = fileURLToPath(new URL('fixtures/snapshots/login-desktop.recorded.json', import.meta.url));
/** What the snapshot itself cannot compare: an image fill and mixed text styles. */
const SKIP = { 'hero-image': /** @type {const} */ (['fill']), 'legal-text': /** @type {const} */ (['text']) };

/**
 * The findings for the login page changed by `css` (and `script`).
 * @param {string} css @param {object} [options] @param {object} [pageOptions]
 */
async function findings(css, options = {}, pageOptions = {}) {
  const page = await browser.page(css, pageOptions);
  try {
    const result = await checkLayout(page, SNAPSHOT, { tolerance: 0, skip: SKIP, ...options });
    return result.findings.map((f) => `${f.status} ${f.message}`);
  } finally {
    await page.close();
  }
}

test('the page built from the design matches the recorded snapshot, but for what the snapshot cannot compare', async () => {
  const page = await browser.page();
  const result = await checkLayout(page, SNAPSHOT, { tolerance: 0 });
  assert.deepEqual(result.findings.map((f) => `${f.status} ${f.message}`), [
    'inconclusive hero-image fill: the snapshot cannot compare it (IMAGE fill)',
    'inconclusive legal-text text: the snapshot cannot compare it (mixed text styles)',
  ]);
  // Per element, the comparisons the snapshot holds (box sides, fill or none, radius, 5 text values, padding, gaps,
  // direction): card 4+1+1+3, title 3+1+5, email 4+1+1+5+1, button 4+1+1+5+1, footer 4+1+1+3, hero 4+1,
  // badge 4+1+1+5, legal 4+1. Each of the 8 has border, shadow, opacity and effect; the 4 texts letter spacing, italic
  // and decoration too, and the title its alignment.
  assert.equal(result.checked, 9 + 9 + 12 + 12 + 9 + 5 + 11 + 5 + 8 * 4 + 4 * 3 + 1);
  await assert.rejects(expectLayout(page, SNAPSHOT, { tolerance: 0 }), /expectLayout: 0 failed, 2 inconclusive, in 8 elements of "Login \/ Desktop"\n {2}INCONCLUSIVE {2}hero-image fill/);
  await expectLayout(page, SNAPSHOT_PATH, { tolerance: 0, skip: SKIP });
  await page.close();
});

test('options may be left out: the defaults check every element', async () => {
  const page = await browser.page();
  const result = await checkLayout(page, SNAPSHOT);
  assert.equal(result.elements, 8);
  assert.deepEqual(result.findings.map((f) => f.status), ['inconclusive', 'inconclusive']);
  await assert.rejects(expectLayout(page, SNAPSHOT_PATH), /expectLayout: 0 failed, 2 inconclusive, in 8 elements/);
  await page.close();
});

test('box: a shift beyond the tolerance fails with its size; within it passes', async () => {
  const css = '[data-testid=login-button] { margin-left: 12px; }';
  assert.deepEqual(await findings(css), ['fail login-button box.x: 564, expected 552 ±0 (12 off)']);
  assert.deepEqual(await findings(css, { tolerance: 11 }), ['fail login-button box.x: 564, expected 552 ±11 (12 off)']);
  assert.deepEqual(await findings(css, { tolerance: 12 }), []);
});

test('box: without options.tolerance a box may be 3px off the design (DEFAULT_TOLERANCE, from the benchmark)', async () => {
  assert.equal(DEFAULT_TOLERANCE, 3);
  assert.deepEqual(await findings('[data-testid=login-button] { margin-left: 3px; }', { tolerance: undefined }), []);
  assert.deepEqual(await findings('[data-testid=login-button] { margin-left: 4px; }', { tolerance: undefined }), ['fail login-button box.x: 556, expected 552 ±3 (4 off)']);
});

test('box: a text that grows with its content is not held to the design\'s height', async () => {
  const got = await findings('', {}, { script: "document.querySelector('h1').textContent = 'Sign in to your account with your email address and password'" });
  // How many lines it wraps to depends on the font installed; that it grows is enough.
  assert.ok(!got.some((f) => f.includes('login-title')), got.join('\n'));
  assert.ok(got.some((f) => f.startsWith('fail login-card box.height:')), got.join('\n'));
});

test('box: a fixed-height text is held to its height', async () => {
  assert.deepEqual(await findings('.legal { height: 60px; }', { only: ['legal-text'] }), ['fail legal-text box.height: 60, expected 40 ±0 (20 off)']);
});

test('fill: another color, another alpha', async () => {
  assert.deepEqual(await findings('button { background: #1F6FEC; }'), ['fail login-button fill: #1F6FEC, expected #1F6FEB']);
  assert.deepEqual(await findings('.badge { background: rgba(239, 68, 68, 0.6); }'), ['fail promo-badge fill: #EF444499, expected #EF444480']);
  assert.deepEqual(await findings('.badge { background: #EF4444; }'), ['fail promo-badge fill: #EF4444, expected #EF444480']);
  assert.deepEqual(await findings('.card { background: transparent; }'), ['fail login-card fill: #00000000, expected #FFFFFF']);
});

test('fill and text.color: a token the snapshot names is in the message', async () => {
  const named = structuredClone(SNAPSHOT);
  /** @type {any} */ (named.elements['login-button']).fill.token = 'color.accent.default';
  const page = await browser.page('button { background: #000000; }');
  try {
    const { findings } = await checkLayout(page, named, { only: ['login-button'], checks: ['fill'] });
    assert.deepEqual(findings, [{ id: 'login-button', property: 'fill', status: 'fail', message: 'login-button fill: #000000, expected #1F6FEB (color.accent.default)', expected: '#1F6FEB', actual: '#000000', token: 'color.accent.default' }]);
  } finally {
    await page.close();
  }
});

test('fill: a background image drawn over the color is inconclusive: the color shown cannot be read', async () => {
  assert.deepEqual(await findings('button { background-image: linear-gradient(red, red); }'), ['inconclusive login-button fill: a background image is drawn over the color (linear-gradient(rgb(255, 0, 0), rgb(255, 0, 0)))']);
  assert.deepEqual(await findings('h1 { background-image: linear-gradient(red, red); }'), ['inconclusive login-title fill: a background image is drawn (linear-gradient(rgb(255, 0, 0), rgb(255, 0, 0))); the design paints no fill']);
});

test('fill: where the design paints no fill, the page\'s background is transparent or the color behind it in the design', async () => {
  // The snapshot's backdrop: the card's white is behind the title in the design, so a white title draws the same.
  assert.deepEqual(await findings('h1 { background: #FFFFFF; }'), []);
  assert.deepEqual(await findings('h1 { background: rgba(255, 0, 0, 0); }'), []);
  assert.deepEqual(await findings('h1 { background: #F3F4F6; }'), ['fail login-title fill: #F3F4F6, expected none, or #FFFFFF as behind it in the design (the design paints no fill)']);
  assert.deepEqual(await findings('nav { background: rgba(255, 255, 255, 0.5); }'), ['fail footer-links fill: #FFFFFF80, expected none, or #FFFFFF as behind it in the design (the design paints no fill)']);
  // Without a backdrop (an older snapshot, or a design with no one color behind) only transparent passes.
  const bare = structuredClone(SNAPSHOT);
  delete (/** @type {any} */ (bare.elements['login-title'])).backdrop;
  const page = await browser.page('h1 { background: #FFFFFF; }');
  try {
    const { findings: got } = await checkLayout(page, bare, { only: ['login-title'], checks: ['fill'] });
    assert.deepEqual(got.map((f) => f.message), ['login-title fill: #FFFFFF, expected none (the design paints no fill)']);
  } finally {
    await page.close();
  }
  assert.deepEqual(await findings('h1 { background: oklch(0.6 0.2 260); }'), ['inconclusive login-title fill: cannot read the color "oklch(0.6 0.2 260)"']);
});

test('fill: a color it cannot read is inconclusive', async () => {
  assert.deepEqual(await findings('button { background: oklch(0.6 0.2 260); }'), ['inconclusive login-button fill: cannot read the color "oklch(0.6 0.2 260)"']);
});

test('radius: one value or four corners', async () => {
  assert.deepEqual(await findings('button { border-radius: 4px; }'), ['fail login-button radius: 4, expected 8']);
  assert.deepEqual(await findings('.hero { border-radius: 12px; }'), ['fail hero-image radius: 12, expected [12,12,0,0]']);
  assert.deepEqual(await findings('button { border-radius: 8px 8px 8px 0; }'), ['fail login-button radius: [8,8,8,0], expected 8']);
  assert.deepEqual(await findings('button { border-radius: 50%; }'), ['inconclusive login-button radius: cannot read "50% 50% 50% 50%" in px']);
});

test('text: family, size, weight, line height and color', async () => {
  assert.deepEqual(await findings('button { font-family: Roboto, sans-serif; }'), ['fail login-button text.fontFamily: "Roboto", expected "Inter"']);
  assert.deepEqual(await findings('button { font-family: "inter", sans-serif; }'), []);
  assert.deepEqual(await findings('button { font-size: 18px; }'), ['fail login-button text.fontSize: 18, expected 16']);
  assert.deepEqual(await findings('button { font-weight: 700; }'), ['fail login-button text.fontWeight: 700, expected 600']);
  assert.deepEqual(await findings('button { line-height: 20px; }'), ['fail login-button text.lineHeight: 20, expected 24']);
  assert.deepEqual(await findings('button { line-height: normal; }'), ['fail login-button text.lineHeight: normal, expected 24']);
  assert.deepEqual(await findings('input { line-height: 19px; }'), ['fail email-field text.lineHeight: 19, expected normal']);
  assert.deepEqual(await findings('h1 { color: #111111; }'), ['fail login-title text.color: #111111, expected #111827']);
});

test('text: a family the browser lacks shows in a fallback font and fails; one it has, or a generic family, passes', async () => {
  /** @param {string} family */
  const designed = (family) => {
    const s = structuredClone(SNAPSHOT);
    for (const id of ['login-button', 'email-field']) /** @type {any} */ (s.elements[id]).text.fontFamily = family;
    return s;
  };
  /** @param {string} family @param {string} css @param {string} [script] */
  const fonts = async (family, css, script) => {
    const page = await browser.page(css, { script });
    try {
      const result = await checkLayout(page, designed(family), { tolerance: 0, only: ['login-button', 'email-field'], checks: ['text'] });
      return result.findings.map((f) => `${f.status} ${f.message}`);
    } finally {
      await page.close();
    }
  };
  const brand = 'button, input { font-family: "Brand Sans", sans-serif; }';
  const face = (/** @type {string} */ url) => `@font-face { font-family: "Brand Sans"; font-weight: 400 700; src: url(${url}) format("woff2"); }`;
  const inter600 = '../../../node_modules/@fontsource/inter/files/inter-latin-600-normal.woff2';
  assert.deepEqual(await fonts('Brand Sans', brand), [
    'fail login-button text.fontFamily: the browser does not have "Brand Sans"; the text shows in a fallback font',
    'fail email-field text.fontFamily: the browser does not have "Brand Sans"; the text shows in a fallback font',
  ]);
  assert.deepEqual(await fonts('Brand Sans', `${face('missing.woff2')} ${brand}`), [
    'fail login-button text.fontFamily: the browser does not have "Brand Sans"; the text shows in a fallback font',
    'fail email-field text.fontFamily: the browser does not have "Brand Sans"; the text shows in a fallback font',
  ]);
  assert.deepEqual(await fonts('Brand Sans', `${face(inter600)} ${brand}`), []);
  assert.deepEqual(await fonts('sans-serif', 'button, input { font-family: sans-serif; }'), []);
  // A field with no value and no placeholder draws no characters: nothing can show in a fallback.
  assert.deepEqual(await fonts('Brand Sans', `${brand} input { color: #6B7280; }`, "document.querySelector('input').removeAttribute('placeholder')"), [
    'fail login-button text.fontFamily: the browser does not have "Brand Sans"; the text shows in a fallback font',
  ]);
});

test('text: a weight the page loads no face for shows in another weight and fails', async () => {
  const face600 = /^ {2}@font-face .*font-weight: 600.*$/m;
  assert.match(LOGIN_HTML, face600);
  const only = { only: ['login-button'], checks: /** @type {const} */ (['text']) };
  const message = 'fail login-button text.fontWeight: the page has no 600 face of "Inter" (it has 400, 700); the text shows in another weight';
  assert.deepEqual(await findings('', only, { html: LOGIN_HTML.replace(face600, '') }), [message]);
  const broken = LOGIN_HTML.replace(face600, (line) => line.replace(/url\([^)]*\)/, 'url(missing.woff2)'));
  // A face that fails to load leaves the browser no Inter at that weight: it falls back to the next family.
  assert.deepEqual(await findings('', only, { html: broken }), ['fail login-button text.fontFamily: the browser does not have "Inter"; the text shows in a fallback font']);
  const face400 = /^ {2}@font-face .*font-weight: 400.*$/m;
  const without600broken400 = LOGIN_HTML.replace(face600, '').replace(face400, (line) => line.replace(/url\([^)]*\)/, 'url(missing.woff2)'));
  assert.deepEqual(await findings('', only, { html: without600broken400 }), [message.replace('400, 700', '700')]);
  const variable = LOGIN_HTML.replace(face600, (line) => line.replace('font-weight: 600', 'font-weight: 500 650'));
  assert.deepEqual(await findings('', only, { html: variable }), []);
  // A system font is not among the page's faces: its weights cannot be read, so only its family is checked.
  assert.deepEqual(await findings('button { font-family: sans-serif; }', only), ['fail login-button text.fontFamily: "sans-serif", expected "Inter"']);
});

test('covers: a face\'s weight, keyword or variable range', () => {
  assert.equal(covers('600', 600), true);
  assert.equal(covers('700', 600), false);
  assert.equal(covers('normal', 400), true);
  assert.equal(covers('bold', 700), true);
  assert.equal(covers('bold', 600), false);
  assert.equal(covers('100 900', 600), true);
  assert.equal(covers('100 500', 600), false);
  assert.equal(covers('600 900', 599), false);
});

test('text: an empty field is read through its placeholder', async () => {
  assert.deepEqual(await findings('input::placeholder { color: #9CA3AF; }'), ['fail email-field text.color: #9CA3AF, expected #6B7280']);
  assert.deepEqual(await findings('input { color: #000000; }', {}, { script: "document.querySelector('input').value = 'a@b.c'" }), ['fail email-field text.color: #000000, expected #6B7280']);
});

test('text: a container is read through the one text it shows', async () => {
  const label = await findings('button span { font-size: 18px; }', {}, { script: "document.querySelector('button').innerHTML = '<i></i><span>Sign in</span>'" });
  assert.deepEqual(label, ['fail login-button text.fontSize: 18, expected 16']);
  const two = await findings('', {}, { script: "document.querySelector('button').innerHTML = '<span>Sign</span> <span>in</span>'" });
  assert.deepEqual(two, ['inconclusive login-button text: the element shows 2 texts; the design has one']);
  const none = await findings('', {}, { script: "document.querySelector('button').textContent = ''" });
  assert.deepEqual(none, ['inconclusive login-button text: the element shows no text']);
});

test('layout: gap, cross gap and padding', async () => {
  assert.deepEqual(await findings('.card { gap: 32px; }', { checks: ['layout'] }), ['fail login-card layout.gap: 32, expected 24']);
  assert.deepEqual(await findings('nav { row-gap: 8px; }', { checks: ['layout'] }), ['fail footer-links layout.crossGap: 8, expected 4']);
  assert.deepEqual(await findings('button { padding: 12px 32px; }', { checks: ['layout'] }), ['fail login-button layout.padding: [12,32,12,32], expected [12,24,12,24]']);
});

test('layout.direction: read from where the children sit, whatever CSS lays them out', async () => {
  const only = { checks: /** @type {const} */ (['layout']) };
  assert.deepEqual(await findings('.card { flex-direction: row; }', { ...only, only: ['login-card'] }), ['fail login-card layout.direction: the children run in a row, expected a column (VERTICAL)']);
  assert.deepEqual(await findings('nav { flex-direction: column; height: auto; }', { ...only, only: ['footer-links'] }), ['fail footer-links layout.direction: the children run in a column, expected a row (HORIZONTAL)']);
  // A grid that stacks its children with the same gap draws the same column; one that flows them sideways does not.
  assert.deepEqual(await findings('.card { display: grid; }', only), []);
  assert.deepEqual(await findings('.card { display: grid; grid-auto-flow: column; }', { ...only, only: ['login-card'] }), ['fail login-card layout.direction: the children run in a row, expected a column (VERTICAL)']);
  // Some neighbours side by side and some stacked is no one direction, unless the design's layout wraps.
  assert.deepEqual(await findings('.card { display: grid; grid-template-columns: 1fr 1fr; } button, nav, .legal { grid-column: 1 / -1; }', { ...only, only: ['login-card'] }), ['inconclusive login-card layout.direction: the children run both in a row and in a column; the design\'s layout does not wrap']);
  // Out of the flow, a child does not count; with fewer than two left the direction cannot be read.
  assert.deepEqual(await findings('nav a + a { position: absolute; }', { ...only, only: ['footer-links'] }), ['inconclusive footer-links layout.direction: fewer than two laid-out children to read it from']);
  // An element with one laid-out child in the design has no gap, so no direction to check (the button and its label).
  assert.deepEqual(await findings('', { ...only, only: ['login-button'] }, { script: "document.querySelector('button').innerHTML = '<i>→</i><span>Sign in</span>'; document.querySelector('button').style.flexDirection = 'column'" }), []);
});

test('layout of a grid: tracks counted on a CSS grid, else from where the children start; column and row gaps', async () => {
  // The footer as a design's grid of two columns and one row.
  const snapshot = structuredClone(SNAPSHOT);
  snapshot.elements['footer-links'].layout = { mode: 'GRID', columns: 2, rows: 1, columnGap: 8, padding: [0, 0, 0, 0] };
  const grid = async (/** @type {string} */ css) => {
    const page = await browser.page(css);
    try {
      const result = await checkLayout(page, snapshot, { checks: ['layout'], only: ['footer-links'] });
      return [result.checked, ...result.findings.map((f) => `${f.status} ${f.message}`)];
    } finally {
      await page.close();
    }
  };
  const asGrid = 'nav { display: grid; grid-template-columns: auto auto; column-gap: 8px; }';
  // padding, column gap, columns, rows
  assert.deepEqual(await grid(asGrid), [4]);
  assert.deepEqual(await grid(`${asGrid} nav { grid-template-columns: [start] minmax(0px, 1fr) [mid] 1fr [end]; }`), [4]);
  assert.deepEqual(await grid(`${asGrid} nav { grid-template-columns: auto auto auto; }`), [4, 'fail footer-links layout.columns: 3, expected 2']);
  assert.deepEqual(await grid(`${asGrid} nav { column-gap: 12px; }`), [4, 'fail footer-links layout.columnGap: 12, expected 8']);
  // An implicit row is a track too.
  assert.deepEqual(await grid(`${asGrid} nav { grid-template-columns: auto; }`), [4, 'fail footer-links layout.columns: 1, expected 2', 'fail footer-links layout.rows: 2, expected 1']);
  // Not a grid: the page's flex row starts its two links at two x and one y.
  assert.deepEqual(await grid('nav { column-gap: 8px; }'), [4]);
  // Stacked, they start at one x (fewer than the tracks: may be empty columns) and two y (more than the one row).
  assert.deepEqual(await grid('nav { flex-direction: column; height: auto; column-gap: 8px; }'), [3,
    'inconclusive footer-links layout.columns: not a CSS grid, and its children start at 1 column position; the design has 2 tracks, some may be empty',
    'fail footer-links layout.rows: not a CSS grid, and its children start at 2 row positions, expected 1']);
});

test('Penpot\'s own CSS export of a grid board matches the snapshot read from that board', async () => {
  // fixtures/pages/penpot-grid.html is what Penpot itself generates for the board: CSS grids with fr, fixed and
  // spread tracks. The snapshot is read from the same board's data, so the two meet only if both read it alike.
  const html = readFileSync(new URL('fixtures/pages/penpot-grid.html', import.meta.url), 'utf8');
  const page = await browser.page('', { width: 800, html });
  try {
    const result = await checkLayout(page, fixture('snapshots/penpot-grid.recorded.json'), { tolerance: 0, frame: 'grid-board' });
    assert.deepEqual(result.findings.map((f) => `${f.status} ${f.message}`), []);
    // box sides, fill, radius, then the layout: gallery padding, two gaps, columns, rows; spread padding, columns, rows;
    // and border, shadow, opacity and effect for each of the 6
    assert.equal(result.checked, (6 + 5) + (6 + 3) + 4 * 6 + 6 * 4);
  } finally {
    await page.close();
  }
});

test('tracks and distinct: a grid\'s track count, positions within 1/64 px as one', () => {
  assert.equal(tracks('grid', '100px 100px'), 2);
  assert.equal(tracks('inline-grid', '[a b] 10px [c] minmax(0px, 1fr) [d]'), 2);
  assert.equal(tracks('grid', 'none'), null);
  assert.equal(tracks('flex', '100px'), null);
  assert.equal(distinct([0, 0.01, 10, 10, 20]), 3);
  assert.equal(distinct([]), 0);
});

test('runs: neighbours side by side, stacked, or neither', () => {
  const box = (/** @type {number} */ x, /** @type {number} */ y) => ({ x, y, width: 10, height: 10 });
  assert.deepEqual(runs([box(0, 0), box(10, 0), box(25, 2)]), { row: 2, column: 0 });
  assert.deepEqual(runs([box(0, 0), box(0, 10), box(3, 30)]), { row: 0, column: 2 });
  // a wrap to the next line is diagonal; an overlap is neither
  assert.deepEqual(runs([box(0, 0), box(10, 0), box(0, 14), box(5, 16)]), { row: 1, column: 0 });
  assert.deepEqual(runs([box(0, 0)]), { row: 0, column: 0 });
});

test('an element missing, not rendered or doubled is inconclusive, never a pass', async () => {
  assert.deepEqual(await findings('', { only: ['login-button'] }, { script: "document.querySelector('button').remove()" }), ['inconclusive login-button: the element with data-testid="login-button" is not on the page']);
  assert.deepEqual(await findings('button { display: none; }', { only: ['login-button'] }), ['inconclusive login-button: the element with data-testid="login-button" is on the page but not rendered']);
  assert.deepEqual(await findings('button { visibility: hidden; }', { only: ['login-button'] }), ['inconclusive login-button: the element with data-testid="login-button" is on the page but not rendered']);
  assert.deepEqual(await findings('button { opacity: 0; }', { only: ['login-button'] }), ['inconclusive login-button: the element with data-testid="login-button" is on the page but not rendered']);
  assert.deepEqual(await findings('.card { opacity: 0; }', { only: ['login-button'] }), ['inconclusive login-button: the element with data-testid="login-button" is on the page but not rendered']);
  assert.deepEqual(await findings('button { opacity: 0.5; }', { only: ['login-button'], checks: ['box'] }), []);
  const twice = await findings('', { only: ['login-button'] }, { script: "document.querySelector('form').append(document.querySelector('button').cloneNode(true))" });
  assert.deepEqual(twice, ['inconclusive login-button: the element with data-testid="login-button" is on the page 2 times']);
  // (the page's `button { display: flex }` would beat the hidden attribute, so the twin is hidden by style)
  const hiddenTwin = await findings('', { only: ['login-button'] }, { script: "const b = document.querySelector('button').cloneNode(true); b.style.display = 'none'; document.querySelector('form').append(b)" });
  assert.deepEqual(hiddenTwin, []);
});

test('at another width than the frame, boxes are inconclusive and the rest is still checked', async () => {
  const got = await findings('button { background: #000000; }', { only: ['login-button'] }, { width: 1280 });
  assert.deepEqual(got, [
    'inconclusive login-button box: the page is 1280px wide; the frame "Login / Desktop" is 1440px',
    'fail login-button fill: #000000, expected #1F6FEB',
  ]);
});

test('options.frame: boxes relative to a container', async () => {
  const snapshot = structuredClone(SNAPSHOT);
  snapshot.elements['login-button'].box = { x: 32, y: 157, width: 101, height: 48 };
  const page = await browser.page('.card { left: 600px; top: 260px; }');
  const result = await checkLayout(page, snapshot, { tolerance: 0, frame: 'login-card', only: ['login-button'] });
  assert.deepEqual(result.findings, []);
  const missing = await checkLayout(page, snapshot, { tolerance: 0, frame: 'nope', only: ['login-button'], checks: ['box'] });
  assert.deepEqual(missing.findings.map((f) => f.message), ['login-button box: the frame element "nope" is not on the page']);
  await page.close();
});

test('options.checks narrows every element; options.skip one element', async () => {
  assert.deepEqual(await findings('button { margin-left: 12px; background: #000000; }', { checks: ['fill'] }), ['fail login-button fill: #000000, expected #1F6FEB']);
  assert.deepEqual(await findings('button { margin-left: 12px; background: #000000; }', { skip: { ...SKIP, 'login-button': ['box'] } }), ['fail login-button fill: #000000, expected #1F6FEB']);
});

test('nothing compared is inconclusive, never a pass', async () => {
  assert.deepEqual(await findings('', { only: ['hero-image'], checks: ['text'] }), ['inconclusive nothing was compared for hero-image: the snapshot holds no value for the checks the options leave']);
  assert.deepEqual(await findings('', { only: ['hero-image'], skip: { 'hero-image': ['box', 'fill', 'radius', 'border', 'shadow', 'opacity', 'effect'] } }), ['inconclusive nothing was compared for hero-image: the snapshot holds no value for the checks the options leave']);
});

test('bad options and bad snapshots are the test\'s mistake: a TypeError before anything is measured', async () => {
  const page = await browser.page();
  await assert.rejects(checkLayout(page, SNAPSHOT, /** @type {any} */ ({ tolerance: '2' })), { name: 'TypeError', message: /options.tolerance is the px a box may differ/ });
  await assert.rejects(checkLayout(page, SNAPSHOT, { tolerance: -1 }), /options.tolerance is the px a box may differ/);
  await assert.rejects(checkLayout(page, SNAPSHOT, { tolerance: 0, only: ['nope'] }), /not in the snapshot: nope/);
  await assert.rejects(checkLayout(page, SNAPSHOT, { tolerance: 0, skip: { nope: ['box'] } }), /not in the snapshot: nope/);
  await assert.rejects(checkLayout(page, SNAPSHOT, { tolerance: 0, checks: /** @type {any} */ (['colour']) }), /unknown checks: colour/);
  await assert.rejects(checkLayout(page, SNAPSHOT, { only: [] }), { name: 'TypeError', message: /options.only is empty/ });
  await assert.rejects(checkLayout(page, SNAPSHOT, { checks: [] }), { name: 'TypeError', message: /options.checks is empty/ });
  await assert.rejects(checkLayout(page, { ...SNAPSHOT, version: 2 }, { tolerance: 0 }), { name: 'TypeError', message: /not a valid snapshot:\n\$\.version: 2 is an earlier format/ });
  await page.close();
});
