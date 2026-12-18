import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSnapshot, colorOf, DesignError, markersIn, normalizeNodeId, toHex } from '../src/figma/extract.js';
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

test('elements come in the order of --ids', () => {
  assert.deepEqual(Object.keys(build(undefined, ['legal-text', 'login-card'])), ['version', 'source', 'frame', 'elements']);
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

test('layout: GRID is unsupported, NONE gives none', () => {
  assert.deepEqual(build((doc) => { find(doc, '12:2').layoutMode = 'GRID'; }).elements['login-card'].layout, { unsupported: 'GRID layout' });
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
