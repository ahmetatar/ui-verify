import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toHex } from '../src/color.js';
import { buildSnapshot, colorOf, DesignError, markersIn, normalizeNodeId } from '../src/figma/extract.js';
import { validateSnapshot } from '../src/snapshot/format.js';
import { fixture, IDS } from './helpers.js';

const OPTIONS = { fileKey: 'AbC123', nodeId: '12:1', ids: IDS, fetchedAt: '2026-12-18T09:00:00Z' };

/** @param {(doc: any) => void} [edit] changes the frame document before building */
const build = (edit, ids = IDS) => {
  const response = fixture('figma/login-desktop.nodes.json');
  edit?.(response.nodes['12:1'].document);
  return buildSnapshot(response, { ...OPTIONS, ids });
};

/** @param {any} node @param {string} id @returns {any} */
const find = (node, id) => (node.id === id ? node : (node.children ?? []).map((/** @type {any} */ c) => find(c, id)).find(Boolean));

test('the fixture frame gives the hand-computed snapshot', () => {
  assert.deepEqual(build(), fixture('snapshots/login-desktop.json'));
});

test('a recorded Figma response gives the snapshot its design describes', () => {
  // The frame was drawn for this test (test/fixtures/figma/README.md); every value below is the design's own.
  const snapshot = buildSnapshot(fixture('figma/login-desktop.recorded.nodes.json'), {
    fileKey: 'Az2U56YXCbfdgvOud3JvQf', nodeId: '1:2', ids: IDS, fetchedAt: '2026-12-18T09:00:00Z',
  });
  assert.deepEqual(snapshot, fixture('snapshots/login-desktop.recorded.json'));
});

test('the built snapshot is valid', () => {
  assert.deepEqual(validateSnapshot(build()), []);
});

test('backdrop: the one opaque solid color behind an element with no fill, or none', () => {
  /** @param {(doc: any) => void} [edit] @param {string} [id] */
  const behind = (edit, id = 'login-title') => /** @type {any} */ (build(edit).elements[id]).backdrop;
  const card = (/** @type {any} */ doc) => find(doc, '12:2');
  const solid = (/** @type {number} */ r, /** @type {number} */ a = 1) => ({ type: 'SOLID', color: { r, g: 0, b: 0, a } });
  // The card's white is behind the title, the footer and the legal text; an element with a fill has none.
  assert.deepEqual(behind(), { value: '#FFFFFF' });
  assert.deepEqual(behind(undefined, 'footer-links'), { value: '#FFFFFF' });
  assert.equal(behind(undefined, 'login-card'), undefined);
  // The card's paint, as the color would show: one opaque solid, its variable id kept.
  assert.deepEqual(behind((d) => { card(d).fills = [{ ...solid(1), boundVariables: { color: { id: 'VariableID:2:2' } } }]; }), { value: '#FF0000', variableId: 'VariableID:2:2' });
  assert.equal(behind((d) => { card(d).fills = [solid(1, 0.5)]; }), undefined);
  assert.equal(behind((d) => { card(d).fills = [{ type: 'GRADIENT_LINEAR' }]; }), undefined);
  assert.equal(behind((d) => { card(d).fills = [solid(1), solid(0)]; }), undefined);
  // The layer drawn: translucent (itself or a parent), blended, rotated, stroked, with an effect, or a mask.
  assert.equal(behind((d) => { card(d).opacity = 0.9; }), undefined);
  assert.equal(behind((d) => { d.opacity = 0.9; }), undefined);
  assert.equal(behind((d) => { card(d).blendMode = 'MULTIPLY'; }), undefined);
  assert.equal(behind((d) => { card(d).rotation = 0.1; }), undefined);
  assert.equal(behind((d) => { card(d).strokes = [solid(0)]; }), undefined);
  assert.deepEqual(behind((d) => { card(d).strokes = [solid(0)]; card(d).strokeWeight = 0; }), { value: '#FFFFFF' });
  assert.equal(behind((d) => { card(d).effects = [{ type: 'DROP_SHADOW' }]; }), undefined);
  assert.deepEqual(behind((d) => { card(d).effects = [{ type: 'DROP_SHADOW', visible: false }]; }), { value: '#FFFFFF' });
  assert.equal(behind((d) => { card(d).isMask = true; }), undefined);
  // Rounded corners: the title sits 32px in from the card's corner, so a radius over 32 cuts its box.
  assert.deepEqual(behind((d) => { card(d).cornerRadius = 32; }), { value: '#FFFFFF' });
  assert.equal(behind((d) => { card(d).cornerRadius = 40; }), undefined);
  // With nothing painted by the card, the frame's own fill is behind.
  assert.deepEqual(behind((d) => { card(d).fills = []; d.fills = [solid(0)]; }), { value: '#000000' });
  // A layer drawn between: covering the whole box, its color; part of it, or glyphs, none.
  const layer = (/** @type {any} */ box, type = 'RECTANGLE') => (/** @type {any} */ d) => {
    card(d).children.unshift({ id: '9:9', name: 'Panel', type, absoluteBoundingBox: box, fills: [solid(0)] });
  };
  assert.deepEqual(behind(layer({ x: -1460, y: 320, width: 360, height: 60 })), { value: '#000000' });
  assert.equal(behind(layer({ x: -1460, y: 320, width: 100, height: 60 })), undefined);
  assert.equal(behind(layer({ x: -1460, y: 320, width: 360, height: 60 }, 'TEXT')), undefined);
  assert.equal(behind(layer({ x: -1460, y: 320, width: 360, height: 60 }, 'ELLIPSE')), undefined);
  // A layer drawn after the element is in front of it, not behind.
  assert.deepEqual(behind((d) => { card(d).children.push({ id: '9:9', name: 'Over', type: 'RECTANGLE', absoluteBoundingBox: { x: -1460, y: 320, width: 360, height: 60 }, fills: [solid(0)] }); }), { value: '#FFFFFF' });
  // A layer cut off by a parent that clips does not reach the element.
  assert.deepEqual(behind((d) => {
    card(d).children.unshift({ id: '9:8', name: 'Clip', type: 'FRAME', clipsContent: true, absoluteBoundingBox: { x: -1460, y: 650, width: 10, height: 10 }, fills: [],
      children: [{ id: '9:9', name: 'Panel', type: 'RECTANGLE', absoluteBoundingBox: { x: -1460, y: 320, width: 360, height: 300 }, fills: [solid(0)] }] });
  }), { value: '#FFFFFF' });
});

test('elements come in the order of --ids', () => {
  assert.deepEqual(Object.keys(build(undefined, ['legal-text', 'login-card'])), ['version', 'source', 'frame', 'elements', 'uncovered', 'repeats']);
  assert.deepEqual(Object.keys(build(undefined, ['legal-text', 'login-card']).elements), ['legal-text', 'login-card']);
});

test('markers: # after whitespace or at the start, up to whitespace', () => {
  assert.deepEqual(markersIn('#login-button'), ['login-button']);
  assert.deepEqual(markersIn('Primary CTA #login-button'), ['login-button']);
  assert.deepEqual(markersIn('Icon #a (old)'), ['a']);
  assert.deepEqual(markersIn('Divider #a #b'), ['a', 'b']);
  assert.deepEqual(markersIn('Item#3'), []);
  assert.deepEqual(markersIn('login-button'), []);
});

test('node ids in URL form are normalized', () => {
  assert.equal(normalizeNodeId('12-1'), '12:1');
  assert.equal(normalizeNodeId('12:1'), '12:1');
  assert.equal(normalizeNodeId('I12:34;8:4'), 'I12:34;8:4');
});

test('colors: channels to hex, alpha only when not opaque', () => {
  assert.equal(toHex({ r: 1, g: 0, b: 0, a: 1 }), '#FF0000');
  assert.equal(toHex({ r: 0, g: 0, b: 0, a: 0.5 }), '#00000080');
  assert.equal(toHex({ r: 0, g: 0, b: 0, a: 1 }, 0.25), '#00000040');
  assert.equal(toHex({ r: 0.5, g: 0.5, b: 0.5, a: 1 }), '#808080');
});

test('fills: none painted, one solid, several, non-solid', () => {
  const solid = (/** @type {any} */ extra = {}) => ({ type: 'SOLID', color: { r: 0, g: 0, b: 1, a: 1 }, ...extra });
  assert.equal(colorOf(undefined), undefined);
  assert.equal(colorOf([]), undefined);
  assert.equal(colorOf([solid({ visible: false })]), undefined);
  assert.equal(colorOf([solid({ opacity: 0 })]), undefined);
  assert.deepEqual(colorOf([solid()]), { value: '#0000FF' });
  assert.deepEqual(colorOf([solid(), solid()]), { unsupported: '2 visible fills' });
  assert.deepEqual(colorOf([{ type: 'GRADIENT_LINEAR' }]), { unsupported: 'GRADIENT_LINEAR fill' });
});

test('a missing id is a design error naming it', () => {
  assert.throws(() => build(undefined, ['login-card', 'signup-link']), (/** @type {any} */ e) => {
    assert.ok(e instanceof DesignError);
    assert.deepEqual(e.problems, ['no visible layer in "Login / Desktop" is named with #signup-link']);
    return true;
  });
});

test('an id on two visible layers is a design error naming both', () => {
  assert.throws(() => build((doc) => { delete find(doc, '12:30').visible; }, ['login-button']), (/** @type {any} */ e) => {
    assert.deepEqual(e.problems, ['#login-button names 2 layers: "Old #login-button" (12:30), "Primary CTA #login-button" (12:34)']);
    return true;
  });
});

test('a layer inside a hidden layer does not count', () => {
  assert.throws(() => build((doc) => { find(doc, '12:2').visible = false; }, ['login-title']), DesignError);
});

test('two markers on a layer are an error only when an id it marks is asked for', () => {
  assert.doesNotThrow(() => build(undefined, ['login-card']));
  assert.throws(() => build(undefined, ['a']), (/** @type {any} */ e) => {
    assert.deepEqual(e.problems, [
      'layer "Divider #a #b" (12:80) holds 2 markers; a layer is one element',
      'no visible layer in "Login / Desktop" is named with #a',
    ]);
    return true;
  });
});

test('a frame id the response lacks is a design error', () => {
  assert.throws(() => buildSnapshot(fixture('figma/login-desktop.nodes.json'), { ...OPTIONS, nodeId: '99:9' }), /the file has no node 99:9/);
});

test('layout: GRID gives its tracks, padding and gaps where two tracks meet; NONE gives none', () => {
  const grid = (/** @type {object} */ fields) => build((doc) => { Object.assign(find(doc, '12:2'), { layoutMode: 'GRID', gridColumnGap: 8, gridRowGap: 4 }, fields); }).elements['login-card'].layout;
  assert.deepEqual(grid({ gridColumnCount: 2, gridRowCount: 3 }), { mode: 'GRID', columns: 2, rows: 3, padding: [32, 32, 32, 32], columnGap: 8, rowGap: 4 });
  assert.deepEqual(grid({ gridColumnCount: 1, gridRowCount: 1 }), { mode: 'GRID', columns: 1, rows: 1, padding: [32, 32, 32, 32] });
  assert.deepEqual(grid({ gridColumnCount: 2 }), { unsupported: 'GRID layout without column or row counts' });
  assert.deepEqual(build((doc) => { find(doc, '12:2').layoutMode = 'MASONRY'; }).elements['login-card'].layout, { unsupported: 'MASONRY layout' });
  assert.equal(build((doc) => { find(doc, '12:2').layoutMode = 'NONE'; }).elements['login-card'].layout, undefined);
});

test('text: a missing style field is unsupported; no auto-resize field is a fixed height', () => {
  const el = build((doc) => {
    const title = find(doc, '12:3');
    delete title.style.fontSize;
    delete title.style.textAutoResize;
  }).elements['login-title'];
  assert.deepEqual(el.text, { unsupported: 'text style without font family, size, weight or line height' });
  assert.equal(/** @type {any} */ (el.box).heightFixed, true);
});

test('text: TRUNCATE is a fixed height, WIDTH_AND_HEIGHT is not', () => {
  const box = (/** @type {string} */ mode) => /** @type {any} */ (build((doc) => { find(doc, '12:3').style.textAutoResize = mode; }).elements['login-title'].box).heightFixed;
  assert.equal(box('TRUNCATE'), true);
  assert.equal(box('WIDTH_AND_HEIGHT'), false);
});

test('a node without a bounding box has an unsupported box', () => {
  assert.deepEqual(build((doc) => { find(doc, '12:2').absoluteBoundingBox = null; }).elements['login-card'].box, { unsupported: 'no bounding box' });
});

test('corner radii of another length are unsupported', () => {
  assert.deepEqual(build((doc) => { find(doc, '12:50').rectangleCornerRadii = [1, 2]; }).elements['hero-image'].radius, { unsupported: '2 corner radii' });
});
