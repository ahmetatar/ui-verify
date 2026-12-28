import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSnapshot } from '../src/figma/extract.js';
import { buildSnapshot as buildPenpot } from '../src/penpot/extract.js';
import { fixture } from './helpers.js';

let n = 0;
/** @param {string} type @param {string} name @param {object} [fields] @param {any[]} [children] */
const layer = (type, name, fields = {}, children = []) => ({
  id: `1:${++n}`, name, type, absoluteBoundingBox: { x: 10, y: 10, width: 20, height: 20 }, fills: [], characters: 'words', children, ...fields,
});
const solid = [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }];
const image = [{ type: 'IMAGE' }];
const text = (/** @type {string} */ name, fields = {}) => layer('TEXT', name, { fills: solid, ...fields });
const vector = (/** @type {string} */ name) => layer('VECTOR', name, { fills: solid });

/** What the snapshot of a frame with `children` says it leaves out. @param {any[]} children @param {string[]} ids */
const coverage = (children, ids) => {
  const frame = { id: '0:1', name: 'Frame', type: 'FRAME', clipsContent: true, fills: solid, absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 }, children };
  const { uncovered, repeats } = buildSnapshot(/** @type {any} */ ({ version: '1', nodes: { '0:1': { document: frame } } }), { fileKey: 'k', nodeId: '0:1', ids, fetchedAt: '2026-12-28T00:00:00Z' });
  return { uncovered: uncovered.map((u) => `${u.kind} ${u.name}`), repeats: repeats.map((r) => r.name) };
};

test('a named container does not stand for the texts, images and icons in it', () => {
  const card = layer('FRAME', 'Card #card', { fills: solid }, [text('Title'), text('Body #body'), layer('RECTANGLE', 'Photo', { fills: image }), layer('FRAME', 'Icon', {}, [vector('a'), vector('b')])]);
  assert.deepEqual(coverage([card, text('Outside')], ['card', 'body']).uncovered, ['text Title', 'image Photo', 'graphic Icon', 'text Outside']);
});

test('a named layer stands for its one text, and an icon for its paths', () => {
  const button = () => layer('FRAME', 'Button #button', { fills: solid }, [text('Label')]);
  assert.deepEqual(coverage([button()], ['button']).uncovered, []);
  assert.deepEqual(coverage([layer('FRAME', 'Search #search', {}, [vector('a'), vector('b')])], ['search']).uncovered, []);
  // A painted button is more than the icon in it.
  assert.deepEqual(coverage([layer('FRAME', 'Button #button', { fills: solid }, [text('Label'), layer('FRAME', 'Arrow', {}, [vector('a')])])], ['button']).uncovered, ['graphic Arrow']);
  // A marker that was not asked for is not in the snapshot.
  assert.deepEqual(coverage([button(), text('Note #note')], ['button']).uncovered, ['text Note #note']);
});

test('what the design does not show is not listed', () => {
  const far = { absoluteBoundingBox: { x: 200, y: 0, width: 20, height: 20 } };
  assert.deepEqual(coverage([
    text('A #a'), text('Hidden', { visible: false }), text('Clear', { opacity: 0 }), text('Blank', { characters: ' \n' }), text('Outside', far),
    layer('FRAME', 'Clips', { clipsContent: true }, [text('Cut off', { absoluteBoundingBox: { x: 60, y: 60, width: 9, height: 9 } })]),
    layer('VECTOR', 'Unpainted'), layer('RECTANGLE', 'Mask', { fills: image, isMask: true }), layer('RECTANGLE', 'Panel', { fills: solid }),
  ], ['a']).uncovered, []);
  // A line has no height, and shows.
  assert.deepEqual(coverage([text('A #a'), layer('LINE', 'Divider', { strokes: solid, strokeWeight: 1, absoluteBoundingBox: { x: 0, y: 50, width: 100, height: 0 } })], ['a']).uncovered, ['graphic Divider']);
});

test('of a component repeated beside itself only one is read: the one that names layers', () => {
  const row = (/** @type {string} */ name, title = 'Title', componentId = '5:5') => layer('INSTANCE', name, { componentId }, [text(title), text('Date')]);
  const found = coverage([layer('FRAME', 'List', {}, [row('Row 1'), row('Row 2', 'Title #row-title'), row('Row 3')])], ['row-title']);
  assert.deepEqual(found, { uncovered: ['text Date'], repeats: ['Row 1', 'Row 3'] });
  // Another component, or the same one elsewhere, is read on its own.
  assert.deepEqual(coverage([row('Row 1', 'Title #row-title'), row('Other', 'Name', '6:6'), layer('FRAME', 'Aside', {}, [row('Row')])], ['row-title']).uncovered,
    ['text Date', 'text Name', 'text Date', 'text Title', 'text Date']);
  // A row that names something is read too.
  assert.deepEqual(coverage([row('Row 1', 'Title #one'), row('Row 2', 'Title #two')], ['one', 'two']), { uncovered: ['text Date', 'text Date'], repeats: [] });
});

test('Penpot: the same reading of its shapes', () => {
  const page = fixture('penpot/login-desktop.page.json');
  const id = (/** @type {number} */ i) => `a0000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
  const add = (/** @type {any} */ shape, parent = 1) => {
    page.objects[shape.id] = { selrect: { x: 0, y: 0, width: 9, height: 9 }, ...page.objects[id(1)].selrect && { selrect: page.objects[id(1)].selrect }, fills: [], strokes: [], ...shape };
    page.objects[id(parent)].shapes.push(shape.id);
  };
  const fill = [{ fillColor: '#000000', fillOpacity: 1 }];
  add({ id: id(900), name: 'Arrow', type: 'group', shapes: [id(901), id(902)] });
  page.objects[id(901)] = { ...page.objects[id(900)], id: id(901), name: 'p1', type: 'path', fills: fill, shapes: undefined };
  page.objects[id(902)] = { ...page.objects[id(901)], id: id(902), name: 'p2' };
  add({ id: id(903), name: 'Photo', type: 'rect', fills: [{ fillOpacity: 1, fillImage: { id: 'x' } }] });
  add({ id: id(904), name: 'Gone', type: 'path', fills: fill, hidden: true });
  const { uncovered } = buildPenpot(page, { fileId: 'f', boardId: id(1), ids: ['login-button'], fetchedAt: '2026-12-28T00:00:00Z' });
  const kinds = uncovered.map((u) => `${u.kind} ${u.name}`);
  assert.ok(kinds.includes('graphic Arrow') && kinds.includes('image Photo') && kinds.includes('text Title #login-title'), kinds.join());
  assert.ok(!kinds.some((k) => /p1|p2|Gone|Label/.test(k)), kinds.join());
});
