import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DesignError } from '../src/snapshot/design.js';
import { buildSnapshot, colorOf } from '../src/penpot/extract.js';
import { parseLink } from '../src/penpot/client.js';
import { validateSnapshot } from '../src/snapshot/format.js';
import { fixture, IDS } from './helpers.js';

const BOARD = 'a0000000-0000-4000-8000-000000000001';
const OPTIONS = { fileId: 'f0000000-0000-4000-8000-000000000001', boardId: BOARD, ids: IDS, fetchedAt: '2026-12-18T09:00:00Z' };

/** @param {number} n @returns {string} the fixture's id for shape n */
const id = (n) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CARD = id(2);
const TITLE = id(3);

/** @param {(objects: Record<string, any>) => void} [edit] changes the page's shapes before building */
const build = (edit, ids = IDS) => {
  const page = fixture('penpot/login-desktop.page.json');
  edit?.(page.objects);
  return buildSnapshot(page, { ...OPTIONS, ids });
};
/** @param {(objects: Record<string, any>) => void} edit @param {string} name @returns {any} */
const element = (edit, name) => build(edit, [name]).elements[name];

/**
 * A shape as Penpot keeps it, its corners in `points`.
 * @param {number} n @param {string} type @param {number[]} box x, y, width, height on the canvas @param {object} [extra]
 */
const shape = (n, type, [x, y, width, height], extra = {}) => ({
  id: id(n), name: `Shape ${n}`, type, x, y, width, height, rotation: 0,
  points: [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }],
  selrect: { x, y, width, height }, fills: [], strokes: [], ...extra,
});
/** Adds `child` to `parent` at `index` of its shapes (the end by default). */
const add = (/** @type {any} */ o, /** @type {string} */ parent, /** @type {any} */ child, index = o[parent].shapes.length) => {
  o[child.id] = { ...child, parentId: parent };
  o[parent].shapes.splice(index, 0, child.id);
};
const solid = (/** @type {string} */ fillColor, fillOpacity = 1) => ({ fillColor, fillOpacity });

test('the fixture board gives the hand-computed snapshot', () => {
  assert.deepEqual(build(), fixture('snapshots/penpot-login-desktop.json'));
});

test('a recorded Penpot page gives the snapshot its design describes', () => {
  // The board was drawn for this test through Penpot's plugin API (test/fixtures/penpot/README.md); every value below
  // is the design's own.
  const snapshot = buildSnapshot(fixture('penpot/login-desktop.recorded.page.json'), {
    fileId: '250bbed6-231d-8173-8009-1fe4d97fb123', boardId: '09d22670-2fa9-804b-8009-1fe73fb13c09', ids: IDS, fetchedAt: '2026-12-20T09:00:00Z',
  });
  assert.deepEqual(snapshot, fixture('snapshots/penpot-login-desktop.recorded.json'));
  // A board of two grids, drawn by draw-grid.js: tracks of three kinds, and one whose columns are spread apart.
  const grid = buildSnapshot(fixture('penpot/grid.recorded.page.json'), {
    fileId: '250bbed6-231d-8173-8009-1fe4d97fb123', boardId: '5a3fc5a9-7674-8034-8009-1fec67415b55',
    ids: ['gallery', 'spread', 'tile-a', 'tile-b', 'tile-c', 'tile-d'], fetchedAt: '2026-12-20T09:00:00Z',
  });
  assert.deepEqual(grid, fixture('snapshots/penpot-grid.recorded.json'));
});

test('the built snapshots are valid', () => {
  assert.deepEqual(validateSnapshot(build()), []);
  assert.deepEqual(validateSnapshot(fixture('snapshots/penpot-login-desktop.recorded.json')), []);
  assert.deepEqual(validateSnapshot(fixture('snapshots/penpot-grid.recorded.json')), []);
});

test('layers are named by markers; a missing, doubled or two-marker layer is a design error', () => {
  /** @param {() => unknown} fn @returns {string[]} */
  const problems = (fn) => {
    try {
      fn();
    } catch (error) {
      assert.ok(error instanceof DesignError);
      return error.problems;
    }
    return [];
  };
  assert.deepEqual(problems(() => build(undefined, ['signup-link'])), ['no visible layer in "Login / Desktop" is named with #signup-link']);
  // The hidden "Old #login-button" does not count; shown, it doubles the id.
  assert.deepEqual(problems(() => build((o) => { o[id(30)].hidden = false; }, ['login-button'])),
    [`#login-button names 2 layers: "Primary CTA #login-button" (${id(34)}), "Old #login-button" (${id(30)})`]);
  // A layer inside a hidden one does not count either.
  assert.deepEqual(problems(() => build((o) => { o[id(10)].hidden = true; }, ['email-field'])), ['no visible layer in "Login / Desktop" is named with #email-field']);
  assert.deepEqual(problems(() => build(undefined, ['a'])), [`layer "Divider #a #b" (${id(80)}) holds 2 markers; a layer is one element`,
    'no visible layer in "Login / Desktop" is named with #a']);
  assert.deepEqual(problems(() => buildSnapshot({ objects: {} }, OPTIONS)), [`the page has no board ${BOARD}`]);
});

test('colorOf: one visible solid fill, with its opacity as the alpha and its token', () => {
  assert.equal(colorOf(undefined), undefined);
  assert.equal(colorOf([solid('#ff0000', 0)]), undefined);
  assert.deepEqual(colorOf([solid('#f00')]), { value: '#FF0000' });
  assert.deepEqual(colorOf([solid('#1f6feb', 0.5)], 'color.accent'), { value: '#1F6FEB80', token: 'color.accent' });
  assert.deepEqual(colorOf([solid('#ff0000'), solid('#00ff00')]), { unsupported: '2 visible fills' });
  assert.deepEqual(colorOf([{ fillOpacity: 1, fillColorGradient: { type: 'linear' } }]), { unsupported: 'gradient fill' });
  assert.deepEqual(colorOf([{ fillOpacity: 1, fillImage: { id: 'x' } }]), { unsupported: 'image fill' });
  assert.deepEqual(colorOf([{ fillOpacity: 1 }]), { unsupported: 'fill color null' });
});

test('box: around the corners Penpot gives, so a rotated shape gets the box it covers', () => {
  const box = element((o) => {
    // The card turned 90° about its center: 520 tall and 400 wide on the canvas.
    o[CARD].rotation = 90;
    o[CARD].points = [{ x: -1080, y: 300 }, { x: -1080, y: 820 }, { x: -1480, y: 820 }, { x: -1480, y: 300 }]
      .map(({ x, y }) => ({ x: -1280 - (y - 560), y: 560 + (x + 1280) }));
  }, 'login-card').box;
  assert.deepEqual(box, { x: 460, y: 260, width: 520, height: 400 });
});

test('radius: r1–r4 clockwise from top left, swapped by a flip; rx in older files; none on other shapes', () => {
  const radius = (/** @type {(s: any) => void} */ edit) => element((o) => edit(o[id(50)]), 'hero-image').radius;
  assert.deepEqual(radius(() => {}), [12, 12, 0, 0]);
  assert.deepEqual(radius((s) => Object.assign(s, { r1: 1, r2: 2, r3: 3, r4: 4, flipX: true })), [2, 1, 4, 3]);
  assert.deepEqual(radius((s) => Object.assign(s, { r1: 1, r2: 2, r3: 3, r4: 4, flipY: true })), [4, 3, 2, 1]);
  assert.deepEqual(radius((s) => Object.assign(s, { r1: 1, r2: 2, r3: 3, r4: 4, flipX: true, flipY: true })), [3, 4, 1, 2]);
  assert.equal(radius((s) => { delete s.r1; delete s.r2; delete s.r3; delete s.r4; s.rx = 6; }), 6);
  assert.equal(radius((s) => { s.type = 'circle'; }), undefined);
});

test('text: the span\'s font, the paragraph\'s line height as a factor, the span\'s one fill', () => {
  /** @param {(content: any, s: any) => void} edit */
  const text = (edit) => element((o) => edit(o[TITLE].content, o[TITLE]), 'login-title').text;
  const para = (/** @type {any} */ c) => c.children[0].children[0];
  const span = (/** @type {any} */ c) => para(c).children[0];
  // A line height on the span is not drawn; the paragraph's is.
  assert.equal(text((c) => { span(c).lineHeight = '3'; }).lineHeight, 30);
  assert.equal(text((c) => { delete para(c).lineHeight; }).lineHeight, 28.8);
  // Older files keep one color on the span; with neither, Penpot draws black.
  assert.deepEqual(text((c) => { delete span(c).fills; span(c).fillColor = '#ff0000'; span(c).fillOpacity = 1; }).color, { value: '#FF0000' });
  assert.deepEqual(text((c) => { delete span(c).fills; }).color, { value: '#000000' });
  assert.deepEqual(text((c) => { span(c).fills = [solid('#ff0000'), solid('#00ff00')]; }).color, { unsupported: '2 visible fills' });
  assert.deepEqual(text((_, s) => { s.appliedTokens = { fill: 'color.text' }; }).color, { value: '#111827', token: 'color.text' });
  // Older files write the weight as a CSS keyword.
  assert.equal(text((c) => { span(c).fontWeight = 'bold'; }).fontWeight, 700);
  assert.equal(text((c) => { span(c).fontWeight = 'normal'; }).fontWeight, 400);
  assert.deepEqual(text((c) => { span(c).fontWeight = 'heavy'; }), { unsupported: 'text style without font family, size, weight or line height' });
  assert.deepEqual(text((c) => { span(c).fontSize = 'big'; }), { unsupported: 'text style without font family, size, weight or line height' });
  assert.deepEqual(text((c) => { para(c).children.push({ ...span(c), text: 'more', fontWeight: '400' }); }), { unsupported: 'mixed text styles' });
  assert.deepEqual(text((_, s) => { s.content = null; }), { unsupported: 'text without content' });
  // A fixed text keeps its height; auto-width and auto-height grow it.
  const heightFixed = (/** @type {string | undefined} */ growType) => element((o) => { o[TITLE].growType = growType; }, 'login-title').box.heightFixed;
  assert.deepEqual([heightFixed('fixed'), heightFixed(undefined), heightFixed('auto-width'), heightFixed('auto-height')], [true, true, false, false]);
  // A container's text is its one visible text: none with two.
  assert.equal(element((o) => { o[id(35)].hidden = false; }, 'login-button').text, undefined);
});

test('layout: flex direction, simple and multiple padding, CSS gaps, wrap', () => {
  const layout = (/** @type {(s: any, o: any) => void} */ edit) => element((o) => edit(o[id(40)], o), 'footer-links').layout;
  // Row: the column gap runs between items, the row gap between wrapped lines.
  assert.deepEqual(layout((s) => { s.layoutJustifyContent = 'start'; }), { mode: 'HORIZONTAL', padding: [0, 0, 0, 0], gap: 8, crossGap: 4 });
  assert.deepEqual(layout((s) => { Object.assign(s, { layoutJustifyContent: 'start', layoutFlexDir: 'column-reverse', layoutWrapType: 'nowrap' }); }), { mode: 'VERTICAL', padding: [0, 0, 0, 0], gap: 4 });
  assert.deepEqual(layout((s) => { Object.assign(s, { layoutPaddingType: 'simple', layoutPadding: { p1: 4, p2: 8, p3: 99, p4: 99 } }); }).padding, [4, 8, 4, 8]);
  assert.deepEqual(layout((s) => { Object.assign(s, { layoutPaddingType: 'multiple', layoutPadding: { p1: 1, p2: 2, p3: 3, p4: 4 } }); }).padding, [1, 2, 3, 4]);
  // One laid-out child (the other absolute or hidden): no gap.
  assert.equal(layout((s, o) => { s.layoutJustifyContent = 'start'; o[id(41)].layoutItemAbsolute = true; }).gap, undefined);
  assert.equal(layout((s, o) => { s.layoutJustifyContent = 'start'; o[id(42)].hidden = true; }).gap, undefined);
  assert.deepEqual(layout((s) => { s.layout = 'masonry'; }), { unsupported: 'masonry layout' });
  assert.deepEqual(layout((s) => { delete s.layoutFlexDir; }), { unsupported: 'flex layout with direction null' });
  assert.equal(layout((s) => { delete s.layout; }), undefined);
});

test('layout: a grid gives its track counts, its padding, and a gap where two tracks meet and are not spread', () => {
  const TRACK = { type: 'flex', value: 1 };
  /** @param {object} fields */
  const grid = (fields) => element((o) => {
    Object.assign(o[id(40)], { layout: 'grid', layoutGridColumns: [TRACK, TRACK, TRACK], layoutGridRows: [TRACK, TRACK],
      layoutGap: { rowGap: 4, columnGap: 8 }, layoutJustifyContent: 'start', layoutAlignContent: 'start' }, fields);
  }, 'footer-links').layout;
  // The footer's own padding is simple 0.
  assert.deepEqual(grid({}), { mode: 'GRID', columns: 3, rows: 2, padding: [0, 0, 0, 0], columnGap: 8, rowGap: 4 });
  assert.deepEqual(grid({ layoutPaddingType: 'simple', layoutPadding: { p1: 4, p2: 8, p3: 99, p4: 99 } }).padding, [4, 8, 4, 8]);
  // One track: no gap on that axis. Spread tracks: the gap follows the size (justify for columns, align for rows).
  assert.deepEqual(grid({ layoutGridRows: [TRACK] }), { mode: 'GRID', columns: 3, rows: 1, padding: [0, 0, 0, 0], columnGap: 8 });
  assert.deepEqual(grid({ layoutGridColumns: [TRACK] }), { mode: 'GRID', columns: 1, rows: 2, padding: [0, 0, 0, 0], rowGap: 4 });
  assert.deepEqual(grid({ layoutJustifyContent: 'space-between' }), { mode: 'GRID', columns: 3, rows: 2, padding: [0, 0, 0, 0], rowGap: 4 });
  assert.deepEqual(grid({ layoutAlignContent: 'space-evenly', layoutJustifyContent: 'stretch' }), { mode: 'GRID', columns: 3, rows: 2, padding: [0, 0, 0, 0], columnGap: 8 });
  assert.deepEqual(grid({ layoutGridColumns: [] }), { unsupported: 'grid layout without columns or rows' });
  assert.deepEqual(grid({ layoutGridRows: undefined }), { unsupported: 'grid layout without columns or rows' });
});

test('backdrop: the one opaque solid color behind an element with no fill, or none', () => {
  /** @param {(o: any) => void} [edit] @param {string} [name] */
  const behind = (edit, name = 'login-title') => element((o) => edit?.(o), name).backdrop;
  const card = (/** @type {any} */ o) => o[CARD];
  const WHITE = { value: '#FFFFFF' };
  assert.deepEqual(behind(), WHITE);
  assert.equal(behind(undefined, 'login-card'), undefined);
  assert.deepEqual(behind((o) => { card(o).appliedTokens = { fill: 'color.surface' }; }), { value: '#FFFFFF', token: 'color.surface' });
  // The shape drawn: translucent (itself or a parent), blended, rotated, flipped, stroked, with an effect, a mask.
  assert.equal(behind((o) => { card(o).fills = [solid('#ffffff', 0.5)]; }), undefined);
  assert.equal(behind((o) => { card(o).opacity = 0.9; }), undefined);
  assert.equal(behind((o) => { o[BOARD].opacity = 0.9; }), undefined);
  assert.equal(behind((o) => { card(o).blendMode = 'multiply'; }), undefined);
  assert.equal(behind((o) => { card(o).rotation = 0.1; }), undefined);
  assert.equal(behind((o) => { card(o).flipX = true; }), undefined);
  assert.equal(behind((o) => { card(o).strokes = [{ strokeColor: '#000000', strokeWidth: 1, strokeOpacity: 1 }]; }), undefined);
  assert.deepEqual(behind((o) => { card(o).strokes = [{ strokeColor: '#000000', strokeWidth: 1, hidden: true }]; }), WHITE);
  assert.deepEqual(behind((o) => { card(o).strokes = [{ strokeColor: '#000000', strokeWidth: 0, strokeOpacity: 1 }]; }), WHITE);
  assert.deepEqual(behind((o) => { card(o).strokes = [{ strokeColor: '#000000', strokeWidth: 1, strokeOpacity: 0 }]; }), WHITE);
  assert.equal(behind((o) => { card(o).shadow = [{ style: 'drop-shadow', offsetX: 0, offsetY: 4, blur: 8, spread: 0, hidden: false }]; }), undefined);
  assert.deepEqual(behind((o) => { card(o).shadow = [{ style: 'drop-shadow', offsetX: 0, offsetY: 4, blur: 8, spread: 0, hidden: true }]; }), WHITE);
  assert.equal(behind((o) => { card(o).blur = { type: 'layer-blur', value: 4, hidden: false }; }), undefined);
  // Rounded corners: the title sits 32px in from the card's corner, so a radius over 32 cuts its box.
  assert.deepEqual(behind((o) => { Object.assign(card(o), { r1: 32, r2: 32, r3: 32, r4: 32 }); }), WHITE);
  assert.equal(behind((o) => { Object.assign(card(o), { r1: 40 }); }), undefined);
  // With nothing painted by the card, the board's own fill is behind.
  assert.deepEqual(behind((o) => { card(o).fills = []; }), { value: '#F3F4F6' });
  // A shape the card draws under the title: covering its whole box, its color; part of it, glyphs or a circle, none.
  // The card has a flex layout, so it draws its first child on top: the shape goes after the title in `shapes`, which
  // lists the title (first in the column) last.
  const under = (/** @type {number[]} */ box, type = 'rect') => (/** @type {any} */ o) => add(o, CARD, shape(900, type, box, { fills: [solid('#000000')] }));
  assert.deepEqual(behind(under([-1460, 320, 360, 60])), { value: '#000000' });
  assert.equal(behind(under([-1460, 320, 100, 60])), undefined);
  assert.equal(behind(under([-1460, 320, 360, 60], 'text')), undefined);
  assert.equal(behind(under([-1460, 320, 360, 60], 'circle')), undefined);
  // Listed before the title, it is drawn after it, in front; a higher z-index puts it in front wherever it is listed.
  assert.deepEqual(behind((o) => add(o, CARD, shape(900, 'rect', [-1460, 320, 360, 60], { fills: [solid('#000000')] }), 0)), WHITE);
  assert.deepEqual(behind((o) => add(o, CARD, shape(900, 'rect', [-1460, 320, 360, 60], { fills: [solid('#000000')], layoutItemZIndex: 1 }))), WHITE);
  // A reversed flex direction draws in list order.
  assert.deepEqual(behind((o) => { card(o).layoutFlexDir = 'column-reverse'; add(o, CARD, shape(900, 'rect', [-1460, 320, 360, 60], { fills: [solid('#000000')] }), 0); }), { value: '#000000' });
  // A shape's drop shadow reaching into the box meets it, though the shape does not.
  assert.deepEqual(behind(under([-1460, 270, 360, 30])), WHITE);
  assert.equal(behind((o) => add(o, CARD, shape(900, 'rect', [-1460, 270, 360, 30], { shadow: [{ style: 'drop-shadow', offsetX: 0, offsetY: 8, blur: 4, spread: 0, hidden: false }] }))), undefined);
  // A board clips its children unless it shows its content; a masked group is not plain.
  const clipped = (/** @type {boolean} */ showContent) => (/** @type {any} */ o) => {
    add(o, CARD, shape(901, 'frame', [-1460, 600, 10, 10], { showContent, shapes: [] }));
    add(o, id(901), shape(900, 'rect', [-1460, 320, 360, 300], { fills: [solid('#000000')] }));
  };
  assert.deepEqual(behind(clipped(false)), WHITE);
  assert.deepEqual(behind(clipped(true)), { value: '#000000' });
  assert.equal(behind((o) => {
    add(o, CARD, shape(901, 'group', [-1460, 320, 360, 60], { maskedGroup: true, shapes: [] }));
    add(o, id(901), shape(900, 'rect', [-1460, 320, 360, 60], { fills: [solid('#000000')] }));
  }), undefined);
});

test('parseLink: the instance, file, page and boards of a "Copy link" link', () => {
  // As Penpot 2.20 copies it (recorded 2026-12-20), then the hash form of older versions.
  assert.deepEqual(parseLink(`https://design.penpot.app/?screen=workspace&team-id=t&file-id=f&page-id=p&board-id=${BOARD}`),
    { api: 'https://design.penpot.app', fileId: 'f', pageId: 'p', boardIds: [BOARD] });
  assert.deepEqual(parseLink(`https://design.penpot.app/#/workspace?team-id=t&file-id=f&page-id=p&board-id=${BOARD}`),
    { api: 'https://design.penpot.app', fileId: 'f', pageId: 'p', boardIds: [BOARD] });
  assert.deepEqual(parseLink('https://penpot.example.com/design/#/workspace?file-id=f&page-id=p&board-id=a&board-id=b'),
    { api: 'https://penpot.example.com/design', fileId: 'f', pageId: 'p', boardIds: ['a', 'b'] });
  assert.deepEqual(parseLink('https://design.penpot.app/#/workspace?file-id=f&page-id=p&board-id=a,b').boardIds, ['a', 'b']);
  assert.deepEqual(parseLink('https://design.penpot.app/#/workspace?file-id=f').boardIds, []);
  assert.throws(() => parseLink('not a url'), TypeError);
});
