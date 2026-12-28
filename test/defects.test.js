import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkLayoutDefects, expectNoLayoutDefects } from '../src/index.js';
import { useBrowser } from './browser.js';

const browser = useBrowser();
const ALLOW = /** @type {[string, string][]} */ ([['hero-image', 'promo-badge']]);

/**
 * The findings for the login page changed by `css` (and `script`).
 * @param {string} css @param {import('../src/defects.js').DefectOptions} [options] @param {object} [pageOptions]
 */
async function findings(css, options = { allowOverlap: ALLOW }, pageOptions = {}) {
  const page = await browser.page(css, pageOptions);
  try {
    return (await checkLayoutDefects(page, options)).findings.map((f) => `${f.status} ${f.message}`);
  } finally {
    await page.close();
  }
}

test('the login page has one overlap, the badge on the hero, which the design intends', async () => {
  assert.deepEqual(await findings('', {}), ['fail overlap: hero-image and promo-badge overlap by 80×24px']);
  assert.deepEqual(await findings(''), []);
  const page = await browser.page();
  await expectNoLayoutDefects(page, { allowOverlap: ALLOW });
  await assert.rejects(expectNoLayoutDefects(page), /^Error: expectNoLayoutDefects: 1 failed, 0 inconclusive, in the page\n {2}FAIL {10}overlap: hero-image/);
  await page.close();
});

test('an element inside another does not overlap it', async () => {
  // The card holds the title, field, button, links and legal text; none of those pairs is reported.
  assert.deepEqual(await findings(''), []);
});

test('overflow: the page scrolling sideways', async () => {
  assert.deepEqual(await findings('.hero { width: 1600px; }', { allowOverlap: ALLOW, checks: ['overflow'] }), [
    'fail overflow: the page scrolls sideways: content 1600px wide in a 1440px viewport',
  ]);
});

test('overflow: a named element past the edge of an ancestor that clips it', async () => {
  const got = await findings('.card { overflow: hidden; } button { margin-left: 300px; }', { allowOverlap: ALLOW, checks: ['overflow'] });
  // card: 520 + 400 = 920 on the right; button: 520 + 32 + 300 + 101 = 953
  assert.deepEqual(got, ['fail overflow: login-button sticks out 33px past the right of [data-testid="login-card"], which clips it']);
  assert.deepEqual(await findings('button { margin-left: 300px; }', { allowOverlap: ALLOW, checks: ['overflow'] }), []);
  assert.deepEqual(await findings('.card { overflow: auto; } button { margin-left: 300px; }', { allowOverlap: ALLOW, checks: ['overflow'] }), []);
});

test('clipping: text cut by overflow and ellipsis, or by a line clamp', async () => {
  const long = "document.querySelector('h1').textContent = 'Sign in to your account with your email address and password'";
  const ellipsis = await findings('h1 { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }', { allowOverlap: ALLOW, checks: ['clipping'] }, { script: long });
  assert.equal(ellipsis.length, 1);
  assert.match(ellipsis[0], /^fail clipping: login-title cuts its content: \d+px of content in 336px wide$/);
  const clamp = await findings('.legal { overflow: hidden; }', { allowOverlap: ALLOW, checks: ['clipping'] }, { script: "document.querySelector('.legal').textContent = 'x '.repeat(400)" });
  assert.equal(clamp.length, 1);
  assert.match(clamp[0], /^fail clipping: legal-text cuts its content: \d+px of content in 40px high$/);
  assert.deepEqual(await findings('h1 { overflow: hidden; }', { allowOverlap: ALLOW, checks: ['clipping'] }), []);
});

test('clipping: a text inside a named element is reported under that element', async () => {
  const got = await findings('button span { display: block; width: 20px; overflow: hidden; white-space: nowrap; }', { allowOverlap: ALLOW, checks: ['clipping'] }, {
    script: "document.querySelector('button').innerHTML = '<span>Sign in</span>'",
  });
  assert.equal(got.length, 1);
  assert.match(got[0], /^fail clipping: login-button cuts its content in <span>: \d+px of content in 20px wide$/);
});

test('touch-target: a named control under the minimum', async () => {
  // The button's padding (12px 24px) would keep its border box at 48×24, so it goes.
  assert.deepEqual(await findings('button { width: 20px; height: 20px; padding: 0; }', { allowOverlap: ALLOW, checks: ['touch-target'] }), [
    'fail touch-target: login-button is 20×20px, under 24×24px',
  ]);
  assert.deepEqual(await findings('button { width: 24px; height: 24px; padding: 0; }', { allowOverlap: ALLOW, checks: ['touch-target'] }), []);
  assert.deepEqual(await findings('button { width: 23px; height: 30px; padding: 0; }', { allowOverlap: ALLOW, checks: ['touch-target'] }), [
    'fail touch-target: login-button is 23×30px, under 24×24px',
  ]);
  assert.deepEqual(await findings('button { width: 20px; height: 20px; padding: 0; }', { allowOverlap: ALLOW, checks: ['touch-target'], minTarget: 16 }), []);
  // A named element that is not a control has no minimum.
  assert.deepEqual(await findings('.badge { width: 10px; height: 10px; }', { allowOverlap: ALLOW, checks: ['touch-target'] }), []);
});

test('only named, rendered elements count', async () => {
  assert.deepEqual(await findings('.badge { display: none; }', {}), []);
  assert.deepEqual(await findings('', {}, { script: "document.querySelector('.badge').removeAttribute('data-testid')" }), []);
});

test('options.root scopes the check; a missing root is inconclusive', async () => {
  assert.deepEqual(await findings('', { root: 'login-card' }), []);
  assert.deepEqual(await findings('', { root: 'nope' }), ['inconclusive root: the element with data-testid="nope" is not on the page']);
});

test('options.checks picks the checks', async () => {
  assert.deepEqual(await findings('button { width: 20px; height: 20px; padding: 0; }', { checks: ['overflow', 'clipping'] }), []);
});

test('bad options are a TypeError', async () => {
  const page = await browser.page();
  await assert.rejects(checkLayoutDefects(page, { checks: /** @type {any} */ (['overlaps']) }), { name: 'TypeError', message: /unknown defect checks: overlaps/ });
  await assert.rejects(checkLayoutDefects(page, { checks: [] }), { name: 'TypeError', message: /options.checks is empty/ });
  await assert.rejects(checkLayoutDefects(page, { minTarget: -1 }), { name: 'TypeError' });
  await assert.rejects(checkLayoutDefects(page, { allowOverlap: /** @type {any} */ (['hero-image']) }), { name: 'TypeError' });
  await page.close();
});

test('covered: an unnamed element painted over a named one', async () => {
  const over = (/** @type {string} */ css, parent = 'body') => ({ script: `{ const d = document.createElement('div'); d.id = 'veil'; d.style.cssText = ${JSON.stringify(`position: absolute; ${css}`)}; document.querySelector('${parent}').append(d); }` });
  const button = 'left: 552px; top: 357px; width: 101px; height: 48px;';
  assert.deepEqual(await findings('', undefined, over(`${button} background: white;`)), ['fail covered: login-button is covered by <div#veil> at 5 of 5 points']);
  // Paint covers whatever the pointer does; what paints nothing covers nothing.
  assert.deepEqual(await findings('', undefined, over(`${button} background: white; pointer-events: none;`)), ['fail covered: login-button is covered by <div#veil> at 5 of 5 points']);
  assert.deepEqual(await findings('button { pointer-events: none; }', undefined, over(`${button} background: white;`)), ['fail covered: login-button is covered by <div#veil> at 5 of 5 points']);
  assert.deepEqual(await findings('', undefined, over(button)), []);
  assert.deepEqual(await findings('', undefined, over(`${button} background: white; opacity: 0;`)), []);
  // Less than half of it is not covered.
  assert.deepEqual(await findings('', undefined, over('left: 552px; top: 357px; width: 30px; height: 48px; background: white;')), []);
  assert.deepEqual(await findings('', { allowOverlap: ALLOW, allowCovered: ['login-button'] }, over(`${button} background: white;`)), []);
  // Inside the card that holds the button too, whether from an element or a pseudo-element.
  assert.deepEqual(await findings('form::after { content: ""; position: absolute; left: 32px; top: 157px; width: 101px; height: 48px; background: #FFFFFF; }'), ['fail covered: login-button is covered by [data-testid="login-card"] at 5 of 5 points']);
});

test('covered: below the fold it scrolls there, and back', async () => {
  const css = 'body { height: 3000px; } .card { top: 2000px; }';
  assert.deepEqual(await findings(css), []);
  const page = await browser.page(`${css} #veil { position: absolute; left: 520px; top: 2000px; width: 400px; height: 400px; background: white; }`, {
    script: "{ const d = document.createElement('div'); d.id = 'veil'; document.body.append(d); window.scrollTo(0, 40); }",
  });
  const { findings: found } = await checkLayoutDefects(page, { allowOverlap: ALLOW });
  assert.deepEqual(found.map((f) => f.id), ['login-card', 'login-title', 'email-field', 'login-button', 'footer-links', 'legal-text']);
  assert.equal(await page.evaluate(() => window.scrollY), 40);
  assert.equal(await page.evaluate(() => document.querySelectorAll('head style').length), 2); // the page's and the test's
  await page.close();
});

test('covered: behind a modal dialog nothing can be tried, which is inconclusive', async () => {
  const script = "{ const d = document.createElement('dialog'); d.innerHTML = '<p data-testid=note>Hello</p>'; document.body.append(d); d.showModal(); }";
  const found = await findings('', { checks: ['covered'] }, { script });
  assert.match(found.join('\n'), /^inconclusive covered: hero-image is not on the screen at any point tried/);
  assert.doesNotMatch(found.join('\n'), /note/);
});

test('image: one that did not load, or is stretched', async () => {
  const image = (/** @type {string} */ style, src = '') => ({ script: `(async () => {
    const c = document.createElement('canvas'); c.width = 100; c.height = 50; c.getContext('2d').fillRect(0, 0, 100, 50);
    const i = document.createElement('img'); i.dataset.testid = 'logo'; i.style.cssText = ${JSON.stringify(`position: absolute; left: 0; top: 300px; ${style}`)};
    i.src = ${JSON.stringify(src)} || c.toDataURL(); document.body.append(i); await i.decode().catch(() => {}); })()` });
  assert.deepEqual(await findings('', undefined, image('width: 200px; height: 100px;')), []);
  assert.deepEqual(await findings('', undefined, image('width: 100px; height: 100px;')), ['fail image: logo is stretched: drawn 100×100px, the image is 100×50px (object-fit keeps its proportions)']);
  assert.deepEqual(await findings('', undefined, image('width: 100px; height: 100px; object-fit: cover;')), []);
  assert.deepEqual(await findings('', undefined, image('width: 100px; height: 100px;', 'data:image/png;base64,AAAA')), ['fail image: logo shows no image: it did not load']);
  // An SVG fits itself into its box.
  const svg = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"/>')}`;
  assert.deepEqual(await findings('', undefined, image('width: 100px; height: 100px;', svg)), []);
});
