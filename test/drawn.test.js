// What a layer draws beside its fill, and how it sets its text: border, shadow, opacity, effect, letter spacing,
// italic, decoration and alignment, from the design (both providers) to the page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toHex } from '../src/color.js';
import { parseShadows } from '../src/css.js';
import { buildSnapshot } from '../src/figma/extract.js';
import { checkLayout } from '../src/index.js';
import { buildSnapshot as buildPenpot } from '../src/penpot/extract.js';
import { validateSnapshot } from '../src/snapshot/format.js';
import { nameColors } from '../src/tokens.js';
import { useBrowser } from './browser.js';
import { fixture, IDS } from './helpers.js';

const browser = useBrowser();
const black = { r: 0, g: 0, b: 0, a: 1 };
const solid = { type: 'SOLID', color: black };

/** @param {any} node @param {string} id @returns {any} */
const find = (node, id) => (node.id === id ? node : (node.children ?? []).map((/** @type {any} */ c) => find(c, id)).find(Boolean));

/** An element of the Figma fixture after `edit` of its layers. @param {string} name @param {(at: (id: string) => any) => void} edit @returns {any} */
const figma = (name, edit) => {
  const response = fixture('figma/login-desktop.nodes.json');
  edit((id) => find(response.nodes['12:1'].document, id));
  const snapshot = buildSnapshot(response, { fileKey: 'AbC123', nodeId: '12:1', ids: [name], fetchedAt: '2026-12-18T09:00:00Z' });
  assert.deepEqual(validateSnapshot(snapshot), []);
  return snapshot.elements[name];
};
const CARD = '12:2';
const TITLE = '12:3';

const penpotId = (/** @type {number} */ n) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** The same for the Penpot fixture; shapes by number. @param {string} name @param {(at: (n: number) => any) => void} edit @returns {any} */
const penpot = (name, edit) => {
  const page = fixture('penpot/login-desktop.page.json');
  edit((n) => page.objects[penpotId(n)]);
  const snapshot = buildPenpot(page, { fileId: 'f', boardId: penpotId(1), ids: [name], fetchedAt: '2026-12-18T09:00:00Z' });
  assert.deepEqual(validateSnapshot(snapshot), []);
  return snapshot.elements[name];
};

test('Figma: a stroke is the border; one CSS cannot be compared with is unsupported', () => {
  const border = (/** @type {object} */ fields, id = CARD, name = 'login-card') => figma(name, (at) => { Object.assign(at(id), fields); }).border;
  assert.equal(border({ strokes: [] }), undefined);
  assert.equal(border({ strokes: [{ ...solid, visible: false }], strokeWeight: 2 }), undefined);
  assert.equal(border({ strokes: [solid], strokeWeight: 0 }), undefined);
  assert.deepEqual(border({ strokes: [{ ...solid, opacity: 0.5, boundVariables: { color: { id: 'V:1' } } }], strokeWeight: 2 }), { width: 2, color: { value: '#00000080', variableId: 'V:1' } });
  assert.deepEqual(border({ strokes: [solid], strokeWeight: 1, individualStrokeWeights: { top: 0, right: 0, bottom: 1, left: 0 } }), { width: [0, 0, 1, 0], color: { value: '#000000' } });
  assert.deepEqual(border({ strokes: [solid], strokeWeight: 1, strokeDashes: [4, 4] }), { unsupported: 'dashed stroke' });
  assert.deepEqual(border({ strokes: [{ type: 'GRADIENT_LINEAR' }], strokeWeight: 1 }), { unsupported: 'GRADIENT_LINEAR stroke' });
  assert.deepEqual(border({ strokes: [solid], strokeWeight: 1 }, TITLE, 'login-title'), { unsupported: 'stroke on a TEXT layer' });
});

test('Figma: shadows, blurs, opacity and blend modes', () => {
  const card = (/** @type {object} */ fields) => figma('login-card', (at) => { Object.assign(at(CARD), fields); });
  const drop = { type: 'DROP_SHADOW', visible: true, color: { ...black, a: 0.10000000149011612 }, blendMode: 'NORMAL', offset: { x: 0, y: 4 }, radius: 8, spread: -2 };
  assert.deepEqual(card({ effects: [drop, { ...drop, type: 'INNER_SHADOW', spread: undefined }, { ...drop, visible: false }] }).shadow, [
    { x: 0, y: 4, blur: 8, spread: -2, color: { value: '#0000001A' } },
    { inset: true, x: 0, y: 4, blur: 8, spread: 0, color: { value: '#0000001A' } },
  ]);
  assert.deepEqual(card({ effects: [drop], fills: [] }).shadow, { unsupported: 'shadow of a layer with no fill, which its content casts' });
  assert.deepEqual(card({ effects: [{ ...drop, blendMode: 'MULTIPLY' }] }).shadow, { unsupported: 'MULTIPLY shadow' });
  const blurred = card({ effects: [{ type: 'BACKGROUND_BLUR', radius: 4 }] });
  assert.deepEqual([blurred.shadow, blurred.effect], [undefined, { unsupported: 'BACKGROUND_BLUR' }]);
  // Opacity is the layers' together, up to the frame.
  assert.equal(figma('login-title', (at) => { at(CARD).opacity = 0.5; at(TITLE).opacity = 0.5; }).opacity, 0.25);
  assert.equal(figma('login-title', () => {}).opacity, undefined);
  assert.deepEqual(card({ blendMode: 'MULTIPLY' }).opacity, { unsupported: 'MULTIPLY blend mode' });
});

test('Figma: letter spacing, italic, decoration, and alignment where it shows', () => {
  const title = (/** @type {object} */ style, characters = 'Sign in') => figma('login-title', (at) => { Object.assign(at(TITLE).style, style); at(TITLE).characters = characters; }).text;
  const text = title({ letterSpacing: -0.32, italic: true, textDecoration: 'STRIKETHROUGH', textAlignHorizontal: 'CENTER' });
  assert.deepEqual([text.letterSpacing, text.italic, text.decoration, text.textAlign], [-0.32, true, 'line-through', 'center']);
  assert.equal(title({ textAutoResize: 'WIDTH_AND_HEIGHT', textAlignHorizontal: 'CENTER' }).textAlign, undefined);
  assert.equal(title({ textAutoResize: 'WIDTH_AND_HEIGHT', textAlignHorizontal: 'CENTER' }, 'Two\nlines').textAlign, 'center');
});

test('Penpot: the same from a shape', () => {
  const card = (/** @type {object} */ fields) => penpot('login-card', (at) => { Object.assign(at(2), fields); });
  const stroke = { strokeStyle: 'solid', strokeColor: '#d1d5db', strokeOpacity: 1, strokeWidth: 2 };
  assert.deepEqual(card({ strokes: [stroke], appliedTokens: { strokeColor: 'border.subtle' } }).border, { width: 2, color: { value: '#D1D5DB', token: 'border.subtle' } });
  assert.deepEqual(card({ strokes: [{ ...stroke, strokeWidthTop: 0, strokeWidthRight: 0, strokeWidthBottom: 2, strokeWidthLeft: 0 }] }).border.width, [0, 0, 2, 0]);
  assert.deepEqual(card({ strokes: [{ ...stroke, strokeStyle: 'dotted' }] }).border, { unsupported: 'dotted stroke' });
  assert.deepEqual(card({ strokes: [stroke, stroke] }).border, { unsupported: '2 visible strokes' });
  const shadow = { style: 'drop-shadow', offsetX: 1, offsetY: 2, blur: 3, spread: 4, hidden: false, color: { color: '#000000', opacity: 0.25 } };
  assert.deepEqual(card({ shadow: [shadow, { ...shadow, style: 'inner-shadow' }, { ...shadow, hidden: true }] }).shadow, [
    { x: 1, y: 2, blur: 3, spread: 4, color: { value: '#00000040' } },
    { inset: true, x: 1, y: 2, blur: 3, spread: 4, color: { value: '#00000040' } },
  ]);
  assert.deepEqual(card({ blur: { value: 4 } }).effect, { unsupported: 'layer blur' });
  assert.equal(penpot('login-title', (at) => { at(2).opacity = 0.5; }).opacity, 0.5);
  assert.deepEqual(card({ blendMode: 'multiply' }).opacity, { unsupported: 'multiply blend mode' });
  const { text } = penpot('login-title', (at) => {
    const paragraph = at(3).content.children[0].children[0];
    paragraph.textAlign = 'right';
    for (const span of paragraph.children) Object.assign(span, { letterSpacing: '1.5', fontStyle: 'italic', textDecoration: 'underline' });
  });
  assert.deepEqual([text.letterSpacing, text.italic, text.decoration, text.textAlign], [1.5, true, 'underline', 'right']);
});

test('--tokens names border and shadow colors', () => {
  const snapshot = fixture('snapshots/login-desktop.recorded.json');
  snapshot.elements['login-card'].shadow = [{ x: 0, y: 1, blur: 2, spread: 0, color: { value: '#00000040' } }];
  nameColors(snapshot, [{ name: 'border.subtle', value: '#D1D5DB' }, { name: 'shadow.card', value: '#00000040' }]);
  assert.equal(snapshot.elements['email-field'].border.color.token, 'border.subtle');
  assert.equal(snapshot.elements['login-card'].shadow[0].color.token, 'shadow.card');
});

test('an alpha sent as a 32-bit float rounds as the browser rounds it', () => {
  assert.equal(toHex({ ...black, a: Math.fround(0.7) }), '#000000B3'); // 178.5
  assert.equal(toHex({ ...black, a: Math.fround(0.9) }), '#000000E6'); // 229.5
});

test('parseShadows: several, inset, empty ones left out, unreadable ones null', () => {
  assert.deepEqual(parseShadows('none'), []);
  assert.deepEqual(parseShadows('rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0.1) 0px 4px 6px -1px, rgb(255, 0, 0) 1px 0px 0px 0px inset'), [
    { inset: false, x: 0, y: 4, blur: 6, spread: -1, color: '#0000001A' },
    { inset: true, x: 1, y: 0, blur: 0, spread: 0, color: '#FF0000' },
  ]);
  assert.equal(parseShadows('oklch(0.5 0.1 200) 0px 1px 2px 0px'), null);
});

/**
 * The findings for one element of the login page changed by `css`, against its snapshot changed by `design`.
 * @param {string} id @param {string} css @param {object} [design] @param {object} [text] @param {string} [script]
 */
async function findings(id, css, design = {}, text = undefined, script = undefined) {
  const snapshot = fixture('snapshots/login-desktop.recorded.json');
  Object.assign(snapshot.elements[id], design);
  if (text) Object.assign(snapshot.elements[id].text, text);
  const page = await browser.page(css, { script });
  try {
    const result = await checkLayout(page, snapshot, { tolerance: 3, only: [id], checks: ['border', 'shadow', 'opacity', 'effect', ...(snapshot.elements[id].text && !snapshot.elements[id].text.unsupported ? /** @type {const} */ (['text']) : [])] });
    return result.findings.map((f) => `${f.status} ${f.message}`);
  } finally {
    await page.close();
  }
}
const GRAY = { value: '#D1D5DB' };

test('border: its width, color and style; none where the design draws none', async () => {
  assert.deepEqual(await findings('email-field', ''), []);
  assert.deepEqual(await findings('email-field', 'input { border: 0; }'), ['fail email-field border: none, expected 1px solid #D1D5DB']);
  assert.deepEqual(await findings('email-field', 'input { border-color: #FF0000; }'), ['fail email-field border: 1px solid #FF0000, expected 1px solid #D1D5DB']);
  assert.deepEqual(await findings('email-field', 'input { border-width: 2px; }'), ['fail email-field border: 2px solid #D1D5DB, expected 1px solid #D1D5DB']);
  assert.deepEqual(await findings('email-field', 'input { border-style: dashed; }'), ['fail email-field border: 1px dashed #D1D5DB, expected 1px solid #D1D5DB']);
  assert.deepEqual(await findings('login-card', '.card { border-bottom: 1px solid #D1D5DB; }'), ['fail login-card border: [0,0,1,0]px solid #D1D5DB, expected none']);
  assert.deepEqual(await findings('login-card', '.card { border-bottom: 1px solid #D1D5DB; }', { border: { width: [0, 0, 1, 0], color: GRAY } }), []);
  assert.deepEqual(await findings('login-card', '.card { border: 1px solid transparent; }'), []);
  assert.deepEqual(await findings('login-card', '', { border: { unsupported: 'dashed stroke' } }), ['inconclusive login-card border: the snapshot cannot compare it (dashed stroke)']);
  // A 1.5px border is drawn as 1px on this screen; a 2px one is not 1px.
  assert.deepEqual(await findings('login-card', '.card { border: 1.5px solid #D1D5DB; }', { border: { width: 1.5, color: GRAY } }), []);
  assert.equal((await findings('login-card', '.card { border: 1px solid #D1D5DB; }', { border: { width: 2, color: GRAY } })).length, 1);
});

test('border: an outline or a shadow ring draws the same line', async () => {
  const border = { border: { width: 2, color: GRAY } };
  assert.deepEqual(await findings('login-card', '.card { outline: 2px solid #D1D5DB; }', border), []);
  assert.deepEqual(await findings('login-card', '.card { box-shadow: 0 0 0 2px #D1D5DB; }', border), []);
  // Where the design has no line, a ring is a shadow it does not have either.
  assert.deepEqual(await findings('login-card', '.card { box-shadow: 0 0 0 2px #D1D5DB; }'), ['fail login-card shadow: 0px 0px 0px 2px #D1D5DB, expected none']);
});

test('shadow: every shadow, in any order', async () => {
  const shadow = [{ x: 0, y: 4, blur: 8, spread: 0, color: { value: '#0000001A', token: 'shadow.card' } }, { x: 0, y: 1, blur: 2, spread: 0, color: { value: '#00000040' } }];
  assert.deepEqual(await findings('login-card', '.card { box-shadow: 0 1px 2px rgb(0 0 0 / 0.25), 0 4px 8px rgb(0 0 0 / 0.1); }', { shadow }), []);
  assert.deepEqual(await findings('login-card', '', { shadow: [shadow[0]] }), ['fail login-card shadow: none, expected 0px 4px 8px 0px #0000001A (shadow.card)']);
  assert.deepEqual(await findings('login-card', '.card { box-shadow: 0 4px 9px rgb(0 0 0 / 0.1); }', { shadow: [shadow[0]] }), ['fail login-card shadow: 0px 4px 9px 0px #0000001A, expected 0px 4px 8px 0px #0000001A (shadow.card)']);
  assert.deepEqual(await findings('login-card', '.card { filter: drop-shadow(0 4px 8px rgb(0 0 0 / 0.1)); }', { shadow: [shadow[0]] }), ['inconclusive login-card shadow: the page draws it with a filter (drop-shadow(rgba(0, 0, 0, 0.1) 0px 4px 8px)); box-shadow can be compared']);
});

test('opacity and effect', async () => {
  assert.deepEqual(await findings('login-button', '.card { opacity: 0.5; }'), ['fail login-button opacity: 0.5, expected 1']);
  assert.deepEqual(await findings('login-button', '.card { opacity: 0.5; } button { opacity: 0.5; }', { opacity: 0.25 }), []);
  assert.deepEqual(await findings('login-card', '.card { filter: blur(2px); }'), ['fail login-card effect: blur(2px), expected none']);
  assert.deepEqual(await findings('login-card', '', { effect: { unsupported: 'LAYER_BLUR' } }), ['inconclusive login-card effect: the snapshot cannot compare it (LAYER_BLUR)']);
});

test('text: letter spacing, italic and decoration', async () => {
  assert.deepEqual(await findings('login-title', 'h1 { letter-spacing: 1px; }'), ['fail login-title text.letterSpacing: 1, expected 0']);
  assert.deepEqual(await findings('login-title', 'h1 { font-style: italic; }'), ['fail login-title text.italic: italic, expected upright']);
  assert.deepEqual(await findings('login-title', 'h1 { text-decoration: underline; }'), ['fail login-title text.decoration: underline, expected none']);
  assert.deepEqual(await findings('login-title', '', {}, { decoration: 'underline' }), ['fail login-title text.decoration: none, expected underline']);
  // A decoration reaches the texts inside, though not into an inline block.
  assert.deepEqual(await findings('login-title', '.card { text-decoration: underline; }'), ['fail login-title text.decoration: underline, expected none']);
  assert.deepEqual(await findings('login-title', '.card { text-decoration: underline; } h1 { display: inline-block; float: left; }'), []);
});

test('text.textAlign: where the lines sit, whatever CSS puts them there', async () => {
  assert.deepEqual(await findings('login-title', 'h1 { text-align: center; }', {}, { textAlign: 'center' }), []);
  assert.deepEqual(await findings('login-title', 'h1 { display: flex; justify-content: center; }', {}, { textAlign: 'center' }), []);
  assert.match((await findings('login-title', 'h1 { text-align: center; }')).join(), /^fail login-title text\.textAlign: [\d.]+px of room on the left and [\d.]+px on the right, expected left$/);
  assert.equal((await findings('login-title', '', {}, { textAlign: 'right' })).length, 1);
  assert.deepEqual(await findings('login-title', 'h1 { text-align: end; }', {}, { textAlign: 'right' }), []);
  // Where the words fill the width, every alignment looks the same.
  assert.deepEqual(await findings('login-title', 'h1 { width: max-content; }', {}, { textAlign: 'center' }), []);
});

test('every id of the login page passes the checks with nothing changed', async () => {
  for (const id of IDS.filter((i) => i !== 'legal-text')) assert.deepEqual(await findings(id, ''), [], id);
});
