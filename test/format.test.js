import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateSnapshot } from '../src/snapshot/format.js';
import { fixture } from './helpers.js';

/** @param {(s: any) => void} edit @returns {string[]} */
const errorsAfter = (edit) => {
  const snapshot = fixture('snapshots/login-desktop.json');
  edit(snapshot);
  return validateSnapshot(snapshot);
};
const BTN = '$.elements["login-button"]';

test('the example snapshot is valid', () => {
  assert.deepEqual(validateSnapshot(fixture('snapshots/login-desktop.json')), []);
});

test('the top level', () => {
  assert.deepEqual(validateSnapshot(null), ['$: must be an object']);
  assert.deepEqual(validateSnapshot([]), ['$: must be an object']);
  assert.deepEqual(errorsAfter((s) => { s.version = 3; }), ['$.version: must be 2 (or 1, the earlier format)']);
  assert.deepEqual(errorsAfter((s) => { delete s.frame; }), ['$.frame: is missing', '$.frame: must be an object']);
  assert.deepEqual(errorsAfter((s) => { s.extra = 1; }), ['$.extra: is not part of the format']);
});

test('source and frame', () => {
  assert.deepEqual(errorsAfter((s) => { s.source.file = ''; }), ['$.source.file: must be a non-empty string']);
  assert.deepEqual(errorsAfter((s) => { delete s.source.provider; }), ['$.source.provider: is missing']);
  assert.deepEqual(errorsAfter((s) => { delete s.source.revision; }), []);
  assert.deepEqual(errorsAfter((s) => { s.source.revision = 7; }), ['$.source.revision: must be a non-empty string']);
  assert.deepEqual(errorsAfter((s) => { s.source.fileKey = 'AbC123'; }), ['$.source.fileKey: is not part of the format']);
  assert.deepEqual(errorsAfter((s) => { s.source.fetchedAt = '2026-12-18'; }), ['$.source.fetchedAt: must be an ISO 8601 UTC time']);
  assert.deepEqual(errorsAfter((s) => { s.source.fetchedAt = '2026-12-18T09:00:00.123Z'; }), []);
  assert.deepEqual(errorsAfter((s) => { s.frame.width = 0; }), ['$.frame.width: must be 1 or more']);
  assert.deepEqual(errorsAfter((s) => { s.frame.height = '900'; }), ['$.frame.height: must be a number']);
});

test('version 1 (0.6.0 and before) is still valid, with its Figma source', () => {
  /** @param {any} s */
  const toV1 = (s) => {
    s.version = 1;
    s.source = { fileKey: 'AbC123', nodeId: '12:1', fileVersion: '2154887960', fetchedAt: '2026-12-18T09:00:00Z' };
  };
  assert.deepEqual(errorsAfter(toV1), []);
  assert.deepEqual(errorsAfter((s) => { toV1(s); s.source.fileVersion = ''; }), ['$.source.fileVersion: must be a non-empty string']);
  assert.deepEqual(errorsAfter((s) => { toV1(s); s.source.provider = 'figma'; }), ['$.source.provider: is not part of the format']);
  assert.deepEqual(errorsAfter((s) => { s.source = { fileKey: 'AbC123', nodeId: '12:1', fileVersion: '1', fetchedAt: '2026-12-18T09:00:00Z' }; }).length > 0, true);
});

test('elements: at least one, ids without whitespace', () => {
  assert.deepEqual(errorsAfter((s) => { s.elements = {}; }), ['$.elements: must name at least one element']);
  assert.deepEqual(errorsAfter((s) => { s.elements = []; }), ['$.elements: must be an object']);
  assert.deepEqual(errorsAfter((s) => { s.elements['login button'] = s.elements['login-button']; }), ['$.elements["login button"]: the id must not be empty or hold whitespace']);
});

test('element: nodeId and box are required; unknown keys fail', () => {
  assert.deepEqual(errorsAfter((s) => { delete s.elements['login-button'].box; }), [`${BTN}.box: is missing`, `${BTN}.box: must be an object`]);
  assert.deepEqual(errorsAfter((s) => { delete s.elements['login-button'].nodeId; }), [`${BTN}.nodeId: is missing`, `${BTN}.nodeId: must be a non-empty string`]);
  assert.deepEqual(errorsAfter((s) => { s.elements['login-button'].colour = {}; }), [`${BTN}.colour: is not part of the format`]);
});

test('box', () => {
  assert.deepEqual(errorsAfter((s) => { s.elements['login-button'].box.width = -1; }), [`${BTN}.box.width: must be 0 or more`]);
  assert.deepEqual(errorsAfter((s) => { s.elements['login-button'].box.x = -40; }), []);
  assert.deepEqual(errorsAfter((s) => { s.elements['login-button'].box.heightFixed = 'yes'; }), [`${BTN}.box.heightFixed: must be true or false`]);
});

test('colors', () => {
  const fill = (/** @type {any} */ v) => errorsAfter((s) => { s.elements['login-button'].fill = v; });
  assert.deepEqual(fill({ value: '#1f6feb' }), [`${BTN}.fill.value: must be #RRGGBB or #RRGGBBAA, upper case`]);
  assert.deepEqual(fill({ value: '#1F6' }), [`${BTN}.fill.value: must be #RRGGBB or #RRGGBBAA, upper case`]);
  assert.deepEqual(fill({ value: '#1F6FEB80', token: 'color.accent' }), []);
  assert.deepEqual(fill({ value: '#1F6FEB', variableId: '' }), [`${BTN}.fill.variableId: must be a non-empty string`]);
});

test('backdrop: a color, only on an element with no fill', () => {
  assert.deepEqual(errorsAfter((s) => { s.elements['login-title'].backdrop = { value: '#F3F4F6', token: 'color.surface' }; }), []);
  assert.deepEqual(errorsAfter((s) => { s.elements['login-title'].backdrop = { value: 'white' }; }), [`$.elements["login-title"].backdrop.value: must be #RRGGBB or #RRGGBBAA, upper case`]);
  assert.deepEqual(errorsAfter((s) => { s.elements['login-button'].backdrop = { value: '#FFFFFF' }; }), [`${BTN}.backdrop: is only for an element with no fill`]);
});

test('unsupported stands in for any property but needs a reason', () => {
  assert.deepEqual(errorsAfter((s) => { s.elements['login-button'].box = { unsupported: 'no bounding box' }; }), []);
  assert.deepEqual(errorsAfter((s) => { s.elements['login-button'].fill = { unsupported: '' }; }), [`${BTN}.fill.unsupported: must be a non-empty string`]);
  assert.deepEqual(errorsAfter((s) => { s.elements['login-button'].fill = { unsupported: 'x', value: '#FFFFFF' }; }), [`${BTN}.fill.value: is not part of the format`]);
});

test('radius: a number or four', () => {
  const radius = (/** @type {any} */ v) => errorsAfter((s) => { s.elements['login-button'].radius = v; });
  assert.deepEqual(radius([8, 8, 0, 0]), []);
  assert.deepEqual(radius([8, 8, 0]), [`${BTN}.radius: must be an array of 4 numbers`]);
  assert.deepEqual(radius(-1), [`${BTN}.radius: must be 0 or more`]);
});

test('text', () => {
  const text = (/** @type {(t: any) => void} */ edit) => errorsAfter((s) => edit(s.elements['login-button'].text));
  assert.deepEqual(text((t) => { t.fontWeight = 0; }), [`${BTN}.text.fontWeight: must be a number from 1 to 1000`]);
  assert.deepEqual(text((t) => { t.fontWeight = 1001; }), [`${BTN}.text.fontWeight: must be a number from 1 to 1000`]);
  assert.deepEqual(text((t) => { t.fontWeight = 1000; }), []);
  assert.deepEqual(text((t) => { t.lineHeight = 'auto'; }), [`${BTN}.text.lineHeight: must be a number`]);
  assert.deepEqual(text((t) => { t.color = { value: 'white' }; }), [`${BTN}.text.color.value: must be #RRGGBB or #RRGGBBAA, upper case`]);
  assert.deepEqual(text((t) => { delete t.fontFamily; }), [`${BTN}.text.fontFamily: is missing`, `${BTN}.text.fontFamily: must be a non-empty string`]);
});

test('layout', () => {
  const layout = (/** @type {(l: any) => void} */ edit) => errorsAfter((s) => edit(s.elements['login-button'].layout));
  assert.deepEqual(layout((l) => { l.mode = 'WRAP'; }), [`${BTN}.layout.mode: must be HORIZONTAL, VERTICAL or GRID`]);
  // A grid has its tracks and its own gaps, not a flex layout's.
  const grid = (/** @type {object} */ g) => layout((l) => { for (const k of Object.keys(l)) delete l[k]; Object.assign(l, { mode: 'GRID', columns: 2, rows: 1, padding: [0, 0, 0, 0] }, g); });
  assert.deepEqual(grid({}), []);
  assert.deepEqual(grid({ columnGap: 8, rowGap: 0 }), []);
  assert.deepEqual(grid({ columns: 0, rows: 1.5 }), [`${BTN}.layout.columns: must be a whole number from 1`, `${BTN}.layout.rows: must be a whole number from 1`]);
  assert.deepEqual(grid({ gap: 8 }).length, 1);
  assert.deepEqual(grid({ rowGap: -1 }), [`${BTN}.layout.rowGap: must be 0 or more`]);
  assert.deepEqual(layout((l) => { l.padding = [1, 2]; }), [`${BTN}.layout.padding: must be an array of 4 numbers`]);
  assert.deepEqual(layout((l) => { l.gap = -2; }), [`${BTN}.layout.gap: must be 0 or more`]);
  assert.deepEqual(layout((l) => { delete l.gap; l.crossGap = 4; }), []);
});
