import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkLayout, expectLayout } from '../src/index.js';
import { useBrowser } from './browser.js';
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
  // Per element, the comparisons the snapshot holds (box sides, fill, radius, 5 text values, padding and gaps):
  // card 4+1+1+2, title 3+5, email 4+1+1+5+1, button 4+1+1+5+1, footer 4+1+2, hero 4+1, badge 4+1+1+5, legal 4.
  assert.equal(result.checked, 8 + 8 + 12 + 12 + 7 + 5 + 11 + 4);
  await assert.rejects(expectLayout(page, SNAPSHOT, { tolerance: 0 }), /expectLayout: 0 failed, 2 inconclusive, in 8 elements of "Login \/ Desktop"\n {2}INCONCLUSIVE {2}hero-image fill/);
  await expectLayout(page, SNAPSHOT_PATH, { tolerance: 0, skip: SKIP });
  await page.close();
});

test('box: a shift beyond the tolerance fails with its size; within it passes', async () => {
  const css = '[data-testid=login-button] { margin-left: 12px; }';
  assert.deepEqual(await findings(css), ['fail login-button box.x: 564, expected 552 ±0 (12 off)']);
  assert.deepEqual(await findings(css, { tolerance: 11 }), ['fail login-button box.x: 564, expected 552 ±11 (12 off)']);
  assert.deepEqual(await findings(css, { tolerance: 12 }), []);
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

test('an element missing, not rendered or doubled is inconclusive, never a pass', async () => {
  assert.deepEqual(await findings('', { only: ['login-button'] }, { script: "document.querySelector('button').remove()" }), ['inconclusive login-button: the element with data-testid="login-button" is not on the page']);
  assert.deepEqual(await findings('button { display: none; }', { only: ['login-button'] }), ['inconclusive login-button: the element with data-testid="login-button" is on the page but not rendered']);
  assert.deepEqual(await findings('button { visibility: hidden; }', { only: ['login-button'] }), ['inconclusive login-button: the element with data-testid="login-button" is on the page but not rendered']);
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

test('bad options and bad snapshots are the test\'s mistake: a TypeError before anything is measured', async () => {
  const page = await browser.page();
  await assert.rejects(checkLayout(page, SNAPSHOT, /** @type {any} */ ({})), { name: 'TypeError', message: /needs options.tolerance/ });
  await assert.rejects(checkLayout(page, SNAPSHOT, { tolerance: -1 }), /needs options.tolerance/);
  await assert.rejects(checkLayout(page, SNAPSHOT, { tolerance: 0, only: ['nope'] }), /not in the snapshot: nope/);
  await assert.rejects(checkLayout(page, SNAPSHOT, { tolerance: 0, skip: { nope: ['box'] } }), /not in the snapshot: nope/);
  await assert.rejects(checkLayout(page, SNAPSHOT, { tolerance: 0, checks: /** @type {any} */ (['colour']) }), /unknown checks: colour/);
  await assert.rejects(checkLayout(page, { ...SNAPSHOT, version: 2 }, { tolerance: 0 }), { name: 'TypeError', message: /not a valid snapshot:\n\$\.version: must be 1/ });
  await page.close();
});
