// The Penpot provider on Penpot's own templates, against Penpot's own CSS. `node benchmark/penpot/compare.js <dir>`
// reads, from <dir>, `file-<file id>.json` (get-file) and `page-<file id>-<page id>.json` (get-page) for each template
// cloned into an account (clone-template), after collect.js ran in each file; it writes templates.json, which
// `npm run bench` puts in RESULTS.md. Every visible shape of every top-level board is read as an element (a crash or
// an invalid snapshot is counted), and its values are compared with what generateStyle writes for the same shape:
// box size, fill, corner radii, text style and color, flex and grid layout.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { backdropOf, boxOf, elementOf } from '../../src/penpot/extract.js';
import { validateSnapshot } from '../../src/snapshot/format.js';

/** @typedef {Record<string, string>} Css the values collect.js keeps for a shape */
/** @typedef {{ compared: number, agree: number }} Tally */

/** @param {string | undefined} v */
const px = (v) => { const m = /^(-?[\d.]+)px$/.exec(v ?? ''); return m ? Number(m[1]) : null; };
/** @param {number} a @param {number} b @param {number} [eps] */
const near = (a, b, eps = 0.51) => Math.abs(a - b) <= eps;
/** generateStyle's `#rrggbbAA` as the snapshot writes a color. @param {string | undefined} bg */
const cssHex = (bg) => {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(bg ?? '');
  if (!m) return null;
  const a = (m[2] ?? 'ff').toUpperCase();
  return `#${m[1].toUpperCase()}${a === 'FF' ? '' : a}`;
};
/** @param {string | undefined} c */
const rgbaHex = (c) => {
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(c ?? '');
  if (!m) return null;
  const h = (/** @type {string | number} */ n) => Number(n).toString(16).padStart(2, '0').toUpperCase();
  const a = m[4] === undefined ? 1 : Number(m[4]);
  return `#${h(m[1])}${h(m[2])}${h(m[3])}${a === 1 ? '' : h(Math.round(a * 255))}`;
};
/** @param {string | undefined} t */
const trackCount = (t) => (t ? t.trim().split(/\s+(?![^(]*\))/).length : null);

/**
 * @param {string} dir
 */
export function compareTemplates(dir) {
  const files = readdirSync(dir);
  /** @type {Record<string, Tally>} */
  const compared = {};
  /** @type {Record<string, string[]>} */
  const differences = {};
  /** @type {Record<string, number>} */
  const unsupported = {};
  /** @type {{ name: string, pages: number, boards: number, elements: number }[]} */
  const templates = [];
  let crashes = 0;
  let invalid = 0;
  /** @param {string} prop @param {boolean} ok @param {string} [what] */
  const tally = (prop, ok, what = '') => {
    const t = (compared[prop] ??= { compared: 0, agree: 0 });
    t.compared++;
    if (ok) t.agree++;
    else if ((differences[prop] ??= []).length < 5) differences[prop].push(what);
  };

  for (const fileName of files.filter((f) => f.startsWith('file-'))) {
    const fileId = fileName.slice(5, -5);
    const file = JSON.parse(readFileSync(`${dir}/${fileName}`, 'utf8'));
    const entry = { name: file.name, pages: 0, boards: 0, elements: 0 };
    templates.push(entry);
    for (const pageName of files.filter((f) => f.startsWith(`page-${fileId}-`))) {
      entry.pages++;
      const page = JSON.parse(readFileSync(`${dir}/${pageName}`, 'utf8'));
      /** @type {Record<string, Css>} */
      const facts = JSON.parse(page.pluginData?.['00000000000000000000000000000000']?.uiv ?? 'null');
      if (!facts) throw new Error(`${pageName}: no plugin data "uiv"; run collect.js in the file first`);
      const o = page.objects;
      for (const id of o['00000000-0000-0000-0000-000000000000']?.shapes ?? []) {
        const board = o[id];
        if (!board || board.type !== 'frame' || board.hidden) continue;
        entry.boards++;
        const frameBox = /** @type {import('../../src/penpot/extract.js').Rect} */ (boxOf(board));
        /** @type {Record<string, import('../../src/snapshot/format.js').Element>} */
        const elements = {};
        const stack = [...(board.shapes ?? [])];
        while (stack.length) {
          const s = o[stack.pop()];
          if (!s || s.hidden) continue;
          stack.push(...(s.shapes ?? []));
          entry.elements++;
          /** @type {import('../../src/snapshot/format.js').Element} */
          let el;
          try {
            el = elementOf(s, frameBox, o);
            if (!el.fill) { const b = backdropOf(board, s, o); if (b) el.backdrop = b; }
          } catch {
            crashes++;
            continue;
          }
          elements[`e${entry.elements}`] = el;
          for (const [k, v] of Object.entries(el)) if (v && typeof v === 'object' && 'unsupported' in v) unsupported[`${k}: ${v.unsupported}`] = (unsupported[`${k}: ${v.unsupported}`] ?? 0) + 1;
          if (el.text && !('unsupported' in el.text) && el.text.color && 'unsupported' in el.text.color) {
            unsupported[`text.color: ${el.text.color.unsupported}`] = (unsupported[`text.color: ${el.text.color.unsupported}`] ?? 0) + 1;
          }
          const css = facts[s.id];
          if (!css) continue;
          const what = `"${s.name}" (${s.type}) in ${file.name}`;
          // Box size, where the CSS gives px and the shape is not turned (CSS sizes it before the turn).
          const turned = (s.rotation ?? 0) !== 0 || (s.transform && (Math.abs(s.transform.b) > 1e-9 || Math.abs(s.transform.c) > 1e-9));
          if (!css.tf && !turned && !('unsupported' in el.box)) {
            for (const [k, side] of /** @type {const} */ ([['w', 'width'], ['h', 'height']])) {
              const v = px(css[k]);
              if (v !== null) tally(`box.${side}`, near(v, el.box[side]), `${what}: ${el.box[side]}, CSS ${css[k]}`);
            }
          }
          // Fill, where the CSS paints it as a background: boards and rectangles not drawn as SVG.
          if (['rect', 'frame'].includes(s.type) && !/> svg/.test(css.sel ?? '')) {
            const bg = cssHex(css.bg);
            if (el.fill && !('unsupported' in el.fill)) tally('fill', bg === el.fill.value, `${what}: ${el.fill.value}, CSS ${css.bg}`);
            else if (!el.fill) tally('fill', !bg, `${what}: none, CSS ${css.bg}`);
          }
          // Corner radii. generateStyle writes r3 as the bottom-left corner and r4 as the bottom-right; Penpot draws r3
          // bottom right (attrs.cljs), as the provider reads it, so a swap of the two is counted apart.
          if (typeof el.radius === 'number' || Array.isArray(el.radius)) {
            const want = Array.isArray(el.radius) ? el.radius : [el.radius, el.radius, el.radius, el.radius];
            const got = ['r1', 'r2', 'r3', 'r4'].map((k) => px(css[k]) ?? 0);
            const same = got.every((g, i) => near(g, want[i]));
            const swapped = [want[0], want[1], want[3], want[2]];
            if (!same && got.every((g, i) => near(g, swapped[i]))) tally('radius (CSS with r3 and r4 swapped)', true);
            else tally('radius', same, `${what}: ${JSON.stringify(el.radius)}, CSS ${JSON.stringify(got)}`);
          }
          // Text: the CSS of its first span and paragraph.
          if (el.text && !('unsupported' in el.text) && css.fs) {
            const t = el.text;
            const family = (css.ff ?? '').split(',')[0].replace(/["']/g, '').trim();
            const size = px(css.fs) ?? NaN;
            tally('text.fontFamily', family.toLowerCase() === t.fontFamily.toLowerCase(), `${what}: ${t.fontFamily}, CSS ${css.ff}`);
            tally('text.fontSize', near(size, t.fontSize, 0.01), `${what}: ${t.fontSize}, CSS ${css.fs}`);
            const weight = /** @type {Record<string, number>} */ ({ normal: 400, bold: 700 })[css.fwt] ?? Number(css.fwt);
            tally('text.fontWeight', weight === t.fontWeight, `${what}: ${t.fontWeight}, CSS ${css.fwt}`);
            if (css.lh && t.lineHeight !== 'normal') tally('text.lineHeight', near(Number(css.lh) * size, t.lineHeight, 0.01), `${what}: ${t.lineHeight}, CSS ${css.lh} × ${css.fs}`);
            if (t.color && !('unsupported' in t.color)) tally('text.color', rgbaHex(css.c) === t.color.value, `${what}: ${t.color.value}, CSS ${css.c}`);
          }
          // Layout.
          const L = el.layout;
          if (L && !('unsupported' in L)) {
            const padding = [css.pt, css.pr, css.pb, css.pl].map((v) => px(v) ?? 0);
            tally('layout.padding', padding.every((p, i) => near(p, L.padding[i], 0.01)), `${what}: ${JSON.stringify(L.padding)}, CSS ${JSON.stringify(padding)}`);
            const [gapRow, gapColumn] = css.g ? (css.g.split(/\s+/).length === 2 ? css.g.split(/\s+/) : [css.g, css.g]) : [css.rg, css.cg];
            const rowGap = css.rg ?? gapRow;
            const columnGap = css.cg ?? gapColumn;
            if (L.mode === 'GRID') {
              tally('layout.mode', css.d === 'grid', `${what}: GRID, CSS display ${css.d}`);
              tally('layout.columns', trackCount(css.gc) === L.columns, `${what}: ${L.columns}, CSS ${css.gc}`);
              tally('layout.rows', trackCount(css.gr) === L.rows, `${what}: ${L.rows}, CSS ${css.gr}`);
              if (L.columnGap !== undefined) tally('layout.columnGap', near(px(columnGap) ?? 0, L.columnGap, 0.01), `${what}: ${L.columnGap}, CSS ${columnGap}`);
              if (L.rowGap !== undefined) tally('layout.rowGap', near(px(rowGap) ?? 0, L.rowGap, 0.01), `${what}: ${L.rowGap}, CSS ${rowGap}`);
            } else {
              const row = (css.fd ?? 'row').startsWith('row');
              tally('layout.mode', css.d === 'flex' && row === (L.mode === 'HORIZONTAL'), `${what}: ${L.mode}, CSS ${css.d} ${css.fd}`);
              const [main, cross] = row ? [columnGap, rowGap] : [rowGap, columnGap];
              if (L.gap !== undefined) tally('layout.gap', near(px(main) ?? 0, L.gap, 0.01), `${what}: ${L.gap}, CSS ${main}`);
              if (L.crossGap !== undefined) tally('layout.crossGap', near(px(cross) ?? 0, L.crossGap, 0.01), `${what}: ${L.crossGap}, CSS ${cross}`);
            }
          } else if (css.d === 'flex' || css.d === 'grid') {
            tally('layout.mode', false, `${what}: ${JSON.stringify(L)}, CSS display ${css.d}`);
          }
        }
        if (Object.keys(elements).length > 0) {
          const snapshot = { version: 3, source: { provider: 'penpot', file: fileId, node: id, fetchedAt: '2026-12-20T00:00:00Z' },
            frame: { name: board.name || 'board', width: Math.max(1, frameBox.width), height: Math.max(1, frameBox.height) }, elements, uncovered: [], repeats: [] };
          if (validateSnapshot(snapshot).length > 0) invalid++;
        }
      }
    }
  }
  return { templates, crashes, invalid, unsupported, compared, differences };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: node benchmark/penpot/compare.js <dir of get-file and get-page answers>');
  const result = { measured: process.env.MEASURED ?? new Date().toISOString().slice(0, 10), penpot: process.env.PENPOT_VERSION ?? 'unknown', ...compareTemplates(dir) };
  writeFileSync(new URL('templates.json', import.meta.url), `${JSON.stringify(result, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
