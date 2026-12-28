// expectLayout: the named elements against the snapshot (PLAN.md "The checks").

import { readFile } from 'node:fs/promises';
import { measureInPage } from './browser.js';
import { firstFamily, parseColor, parsePx, parseShadows } from './css.js';
import { formatReport } from './report.js';
import { validateSnapshot } from './snapshot/format.js';

/**
 * @typedef {import('./snapshot/format.js').Snapshot} Snapshot
 * @typedef {import('./snapshot/format.js').Element} Element
 * @typedef {'box' | 'fill' | 'radius' | 'text' | 'layout' | 'border' | 'shadow' | 'opacity' | 'effect'} Check
 * @typedef {{ id: string | null, property: string, status: 'fail' | 'inconclusive', message: string,
 *   expected?: unknown, actual?: unknown, token?: string }} Finding
 * @typedef {{ tolerance?: number, frame?: string, only?: readonly string[], checks?: readonly Check[],
 *   skip?: Record<string, readonly Check[]> }} LayoutOptions
 * @typedef {{ findings: Finding[], checked: number, elements: number, frame: string }} LayoutResult
 */

export const CHECKS = /** @type {const} */ (['box', 'fill', 'radius', 'text', 'layout', 'border', 'shadow', 'opacity', 'effect']);

/**
 * The px a box may differ from the design unless the test says otherwise: the smallest whole px over the largest
 * difference the benchmark measured between Figma and the browser for the same text, on any platform measured
 * (benchmark/RESULTS.md; 2px on Linux, where Chromium lays text out in whole px).
 */
export const DEFAULT_TOLERANCE = 3;

/** Computed values are floats; differences below this are float noise, not a different value. */
const NOISE = 0.01;

/** @param {number} n */
const round = (n) => Math.round(n * 100) / 100;
/** @param {unknown} v */
const show = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
/** @param {{ unsupported?: string } | object} v @returns {v is { unsupported: string }} */
const isUnsupported = (v) => 'unsupported' in v;

/**
 * Whether a font face's CSS weight (`400`, `bold`, a variable font's range `100 900`) includes `weight`.
 * @param {string} faceWeight @param {number} weight
 */
export function covers(faceWeight, weight) {
  const named = { normal: '400', bold: '700' };
  const [low, high = low] = faceWeight.trim().split(/\s+/).map((w) => Number(named[/** @type {'normal'} */ (w)] ?? w));
  return weight >= low - NOISE && weight <= high + NOISE;
}

/** Chromium lays out in 1/64 px units; smaller differences are rounding, not layout. */
const LAYOUT_EPS = 1 / 64;

/**
 * How neighbouring children sit: `row` counts the pairs side by side, `column` the pairs stacked. A pair that is
 * neither (diagonal, as where a wrapping layout starts its next line, or overlapping) counts for neither.
 * @param {import('./browser.js').Rect[]} children in document order
 */
export function runs(children) {
  let row = 0;
  let column = 0;
  for (let i = 1; i < children.length; i++) {
    const a = children[i - 1];
    const b = children[i];
    const acrossX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
    const acrossY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    if (acrossX <= LAYOUT_EPS && acrossY > LAYOUT_EPS) row++;
    else if (acrossY <= LAYOUT_EPS && acrossX > LAYOUT_EPS) column++;
  }
  return { row, column };
}

/**
 * How many tracks a grid has, from its computed grid-template-columns or -rows: on a grid the browser lists every
 * track's size, after any line names in brackets. Null when the element is not a grid, or lists no tracks.
 * @param {string} display @param {string} template
 */
export function tracks(display, template) {
  if (display !== 'grid' && display !== 'inline-grid') return null;
  const sizes = template.replace(/\[[^\]]*\]/g, ' ').trim();
  if (sizes === '' || sizes === 'none') return null;
  // A size may hold spaces inside parentheses, as minmax(0px, 1fr); those are not separate tracks.
  let depth = 0;
  let count = 0;
  let inToken = false;
  for (const ch of sizes) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (/\s/.test(ch) && depth === 0) inToken = false;
    else if (!inToken) { inToken = true; count++; }
  }
  return count;
}

/** How many different positions `values` holds, those within Chromium's layout unit of each other counting as one. */
export function distinct(/** @type {number[]} */ values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.filter((v, i) => i === 0 || v - sorted[i - 1] > LAYOUT_EPS).length;
}

/** Whether a color #RRGGBB(AA) shows at all. @param {string} color */
const shows = (color) => !/^#[0-9A-F]{6}00$/.test(color);

/** @typedef {{ widths: number[], color: string, style: string }} Line widths top, right, bottom, left */

/**
 * The line an element draws around its box: its border, else its outline, else a shadow ring (no offset, no blur) when
 * the design has a line there. Null when it draws none.
 * @param {import('./browser.js').RawElement} actual
 * @param {import('./css.js').CssShadow[] | null} shadows
 * @param {boolean} wanted whether the design draws a line
 * @returns {{ line: Line | null, ring?: import('./css.js').CssShadow } | { unreadable: string }}
 */
export function lineOf(actual, shadows, wanted) {
  const sides = actual.borders.map((b) => ({ width: parsePx(b.width) ?? 0, style: b.style, color: parseColor(b.color), raw: b.color }))
    .map((b) => (['none', 'hidden'].includes(b.style) ? { ...b, width: 0 } : b));
  const unread = sides.find((b) => b.width > 0 && b.color === null);
  if (unread) return { unreadable: unread.raw };
  const drawn = sides.filter((b) => b.width > 0 && shows(/** @type {string} */ (b.color)));
  if (drawn.length > 0) {
    return { line: {
      widths: sides.map((b) => (drawn.includes(b) ? b.width : 0)),
      color: [...new Set(drawn.map((b) => b.color))].join(', '),
      style: [...new Set(drawn.map((b) => b.style))].join(', '),
    } };
  }
  // `auto` is the browser's own focus ring.
  const { width, style, color } = actual.outline;
  if (!['none', 'auto'].includes(style) && (parsePx(width) ?? 0) > 0) {
    const value = parseColor(color);
    if (value === null) return { unreadable: color };
    if (shows(value)) return { line: { widths: Array(4).fill(parsePx(width)), color: value, style } };
  }
  const ring = wanted ? shadows?.find((s) => s.x === 0 && s.y === 0 && s.blur === 0 && s.spread > 0) : undefined;
  if (ring) return { line: { widths: Array(4).fill(ring.spread), color: ring.color, style: 'solid' }, ring };
  return { line: null };
}

/** A shadow as CSS writes it. @param {{ inset?: boolean, x: number, y: number, blur: number, spread: number }} s @param {string} color */
const shadowText = (s, color) => `${s.inset ? 'inset ' : ''}${[s.x, s.y, s.blur, s.spread].map((n) => `${round(n)}px`).join(' ')} ${color}`;

/**
 * Whether the text's lines sit as `want` says. Read from where they are, whatever CSS puts them there; where no line
 * leaves room, every alignment draws the same.
 * @param {import('./browser.js').RawText} t @param {'left' | 'center' | 'right' | 'justify'} want @param {number} tolerance
 * @returns {{ ok: boolean, actual: string }}
 */
export function alignment(t, want, tolerance) {
  const rtl = t.direction === 'rtl';
  const css = { start: rtl ? 'right' : 'left', end: rtl ? 'left' : 'right' }[t.textAlign] ?? t.textAlign.replace('-webkit-', '');
  if (want === 'justify' || !t.slack) return { ok: css === want, actual: css };
  const { left, right } = t.slack;
  if (left + right <= tolerance) return { ok: true, actual: want };
  const ok = { left: left <= tolerance, right: right <= tolerance, center: Math.abs(left - right) <= tolerance }[want];
  return { ok, actual: ok ? want : `${round(left)}px of room on the left and ${round(right)}px on the right` };
}

/** The failure for a bad option: a mistake in the test, not in the UI. */
export class OptionError extends TypeError {}

/**
 * @param {Snapshot} snapshot @param {LayoutOptions} [options]
 * @returns {{ tolerance: number, ids: readonly string[], checks: Set<Check>, skip: Record<string, readonly Check[]> }}
 */
function readOptions(snapshot, options) {
  const { tolerance = DEFAULT_TOLERANCE, only, checks = [...CHECKS], skip = {} } = options ?? {};
  if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance < 0) {
    throw new OptionError('options.tolerance is the px a box may differ from the design: a number, 0 or more');
  }
  if (only && only.length === 0) throw new OptionError('options.only is empty: name at least one element, or leave it out to check them all');
  if (checks.length === 0) throw new OptionError('options.checks is empty: name at least one check, or leave it out to run them all');
  const known = Object.keys(snapshot.elements);
  const unknownIds = [...(only ?? []), ...Object.keys(skip)].filter((id) => !known.includes(id));
  if (unknownIds.length > 0) throw new OptionError(`not in the snapshot: ${unknownIds.join(', ')}`);
  const unknownChecks = [...checks, ...Object.values(skip).flat()].filter((c) => !CHECKS.includes(c));
  if (unknownChecks.length > 0) throw new OptionError(`unknown checks: ${unknownChecks.join(', ')}; known: ${CHECKS.join(', ')}`);
  return { tolerance, ids: only ?? known, checks: new Set(checks), skip };
}

/**
 * Compares one element's raw measurement with its snapshot.
 * @param {string} id
 * @param {Element} expected
 * @param {import('./browser.js').RawElement} actual
 * @param {{ tolerance: number, checks: Set<Check>, boxReadable: string | null }} how boxReadable: why boxes cannot be
 *   compared on this page, or null when they can
 * @returns {{ findings: Finding[], checked: number }}
 */
export function compareElement(id, expected, actual, { tolerance, checks, boxReadable }) {
  /** @type {Finding[]} */
  const findings = [];
  let checked = 0;
  /** @param {string} property @param {string} message @param {object} [values] */
  const fail = (property, message, values) => findings.push({ id, property, status: 'fail', message: `${id} ${property}: ${message}`, ...values });
  /** @param {string} property @param {string} message */
  const inconclusive = (property, message) => findings.push({ id, property, status: 'inconclusive', message: `${id} ${property}: ${message}` });
  /** @param {string} property @param {number} actualValue @param {number} expectedValue */
  const exact = (property, actualValue, expectedValue) => {
    checked++;
    if (Math.abs(actualValue - expectedValue) > NOISE) fail(property, `${round(actualValue)}, expected ${expectedValue}`, { expected: expectedValue, actual: round(actualValue) });
  };
  /** @param {string} property @param {string} raw @param {{ value: string, token?: string }} color */
  const sameColor = (property, raw, color) => {
    const value = parseColor(raw);
    if (value === null) return inconclusive(property, `cannot read the color ${JSON.stringify(raw)}`);
    checked++;
    const token = color.token ? ` (${color.token})` : '';
    if (value !== color.value) fail(property, `${value}, expected ${color.value}${token}`, { expected: color.value, actual: value, ...(color.token ? { token: color.token } : {}) });
  };

  if (checks.has('box')) {
    const box = expected.box;
    if (isUnsupported(box)) inconclusive('box', `the snapshot cannot compare it (${box.unsupported})`);
    else if (boxReadable) inconclusive('box', boxReadable);
    else {
      const sides = /** @type {const} */ (['x', 'y', 'width', 'height']).filter((k) => k !== 'height' || box.heightFixed !== false);
      for (const k of sides) {
        checked++;
        const off = actual.box[k] - box[k];
        if (Math.abs(off) > tolerance + NOISE) {
          fail(`box.${k}`, `${round(actual.box[k])}, expected ${box[k]} ±${tolerance} (${round(Math.abs(off))} off)`, { expected: box[k], actual: round(actual.box[k]) });
        }
      }
    }
  }

  if (checks.has('fill')) {
    const fill = expected.fill;
    if (fill && isUnsupported(fill)) inconclusive('fill', `the snapshot cannot compare it (${fill.unsupported})`);
    else if (actual.backgroundImage !== 'none') {
      inconclusive('fill', fill ? `a background image is drawn over the color (${actual.backgroundImage})` : `a background image is drawn (${actual.backgroundImage}); the design paints no fill`);
    } else if (fill) sameColor('fill', actual.backgroundColor, fill);
    else {
      // No fill in the snapshot: the design paints nothing there, so the page's background must be transparent, or
      // the color seen behind the element in the design (the snapshot's backdrop), which draws the same.
      const value = parseColor(actual.backgroundColor);
      const behind = expected.backdrop;
      if (value === null) inconclusive('fill', `cannot read the color ${JSON.stringify(actual.backgroundColor)}`);
      else {
        checked++;
        if (!/^#[0-9A-F]{6}00$/.test(value) && value !== behind?.value) {
          const also = behind ? `, or ${behind.value}${behind.token ? ` (${behind.token})` : ''} as behind it in the design` : '';
          fail('fill', `${value}, expected none${also} (the design paints no fill)`, { expected: behind ? ['none', behind.value] : 'none', actual: value });
        }
      }
    }
  }

  if (checks.has('radius') && expected.radius !== undefined) {
    const radius = expected.radius;
    if (typeof radius === 'object' && !Array.isArray(radius)) inconclusive('radius', `the snapshot cannot compare it (${radius.unsupported})`);
    else {
      const corners = actual.radii.map(parsePx);
      if (corners.some((c) => c === null)) inconclusive('radius', `cannot read ${JSON.stringify(actual.radii.join(' '))} in px`);
      else {
        const want = Array.isArray(radius) ? radius : [radius, radius, radius, radius];
        const got = /** @type {number[]} */ (corners);
        checked++;
        if (got.some((c, i) => Math.abs(c - want[i]) > NOISE)) {
          const gotShown = got.every((c) => c === got[0]) ? got[0] : got;
          fail('radius', `${show(gotShown)}, expected ${show(radius)}`, { expected: radius, actual: gotShown });
        }
      }
    }
  }

  if (checks.has('text') && expected.text) {
    const text = expected.text;
    if (isUnsupported(text)) inconclusive('text', `the snapshot cannot compare it (${text.unsupported})`);
    else if (actual.texts.length !== 1) {
      inconclusive('text', actual.texts.length === 0 ? 'the element shows no text' : `the element shows ${actual.texts.length} texts; the design has one`);
    } else {
      const t = actual.texts[0];
      const family = firstFamily(t.fontFamily);
      checked++;
      if (family.toLowerCase() !== text.fontFamily.toLowerCase()) fail('text.fontFamily', `${JSON.stringify(family)}, expected ${JSON.stringify(text.fontFamily)}`, { expected: text.fontFamily, actual: family });
      else if (t.fontAvailable === false) fail('text.fontFamily', `the browser does not have ${JSON.stringify(family)}; the text shows in a fallback font`, { expected: text.fontFamily, actual: 'a fallback font' });
      const size = parsePx(t.fontSize);
      if (size === null) inconclusive('text.fontSize', `cannot read ${JSON.stringify(t.fontSize)}`);
      else exact('text.fontSize', size, text.fontSize);
      exact('text.fontWeight', Number(t.fontWeight), text.fontWeight);
      const weight = Number(t.fontWeight);
      if (t.fontAvailable !== false && t.faceWeights && Math.abs(weight - text.fontWeight) <= NOISE && !t.faceWeights.some((w) => covers(w, weight))) {
        const has = t.faceWeights.length > 0 ? `it has ${t.faceWeights.join(', ')}` : 'none loaded';
        fail('text.fontWeight', `the page has no ${weight} face of ${JSON.stringify(family)} (${has}); the text shows in another weight`, { expected: text.fontWeight, actual: 'another weight' });
      }
      if (text.lineHeight === 'normal' || t.lineHeight === 'normal') {
        checked++;
        if (text.lineHeight !== t.lineHeight) fail('text.lineHeight', `${t.lineHeight === 'normal' ? 'normal' : round(parsePx(t.lineHeight) ?? NaN)}, expected ${text.lineHeight}`, { expected: text.lineHeight, actual: t.lineHeight });
      } else {
        const lh = parsePx(t.lineHeight);
        if (lh === null) inconclusive('text.lineHeight', `cannot read ${JSON.stringify(t.lineHeight)}`);
        else exact('text.lineHeight', lh, text.lineHeight);
      }
      const spacing = parsePx(t.letterSpacing);
      if (spacing === null) inconclusive('text.letterSpacing', `cannot read ${JSON.stringify(t.letterSpacing)}`);
      else exact('text.letterSpacing', spacing, text.letterSpacing);
      checked += 2;
      const italic = t.fontStyle !== 'normal';
      if (italic !== text.italic) fail('text.italic', `${italic ? 'italic' : 'upright'}, expected ${text.italic ? 'italic' : 'upright'}`, { expected: text.italic, actual: italic });
      const decoration = t.decoration.join(' ') || 'none';
      if (decoration !== text.decoration) fail('text.decoration', `${decoration}, expected ${text.decoration}`, { expected: text.decoration, actual: decoration });
      if (text.textAlign) {
        checked++;
        const align = alignment(t, text.textAlign, tolerance);
        if (!align.ok) fail('text.textAlign', `${align.actual}, expected ${text.textAlign}`, { expected: text.textAlign, actual: align.actual });
      }
      if (text.color) {
        if (isUnsupported(text.color)) inconclusive('text.color', `the snapshot cannot compare it (${text.color.unsupported})`);
        else sameColor('text.color', t.color, text.color);
      }
    }
  }

  const shadows = parseShadows(actual.boxShadow);
  const line = lineOf(actual, shadows, expected.border !== undefined);
  if (checks.has('border')) {
    const border = expected.border;
    if (border && isUnsupported(border)) inconclusive('border', `the snapshot cannot compare it (${border.unsupported})`);
    else if ('unreadable' in line) inconclusive('border', `cannot read the color ${JSON.stringify(line.unreadable)}`);
    else {
      checked++;
      const shown = (/** @type {number[]} */ w) => `${show(w.every((n) => n === w[0]) ? round(w[0]) : w.map(round))}px`;
      const got = line.line && `${shown(line.line.widths)} ${line.line.style} ${line.line.color}`;
      if (!border) {
        if (got) fail('border', `${got}, expected none`, { expected: 'none', actual: got });
      } else {
        const want = Array.isArray(border.width) ? border.width : /** @type {number[]} */ (Array(4).fill(border.width));
        const expectedText = `${shown(want)} solid ${border.color.value}`;
        // The browser draws a border in whole device pixels: 1.5px as 1px on a 1x screen.
        const same = (/** @type {number} */ g, /** @type {number} */ w) => Math.abs(g - w) <= NOISE || (!Number.isInteger(w) && g === Math.floor(w)) || (w > 0 && w < 1 && g === 1);
        const ok = line.line && line.line.widths.every((g, i) => same(g, want[i])) && line.line.style === 'solid' && line.line.color === border.color.value;
        const token = border.color.token;
        if (!ok) fail('border', `${got ?? 'none'}, expected ${expectedText}${token ? ` (${token})` : ''}`, { expected: expectedText, actual: got ?? 'none', ...(token ? { token } : {}) });
      }
    }
  }

  if (checks.has('shadow')) {
    const shadow = expected.shadow;
    if (shadow && isUnsupported(shadow)) inconclusive('shadow', `the snapshot cannot compare it (${shadow.unsupported})`);
    else if (shadows === null) inconclusive('shadow', `cannot read ${JSON.stringify(actual.boxShadow)}`);
    else if (actual.filter.includes('drop-shadow(')) inconclusive('shadow', `the page draws it with a filter (${actual.filter}); box-shadow can be compared`);
    else {
      checked++;
      const ring = 'ring' in line ? line.ring : undefined;
      // Their order only shows where two overlap in different colors, and the design tools and CSS list them differently.
      const got = shadows.filter((s) => s !== ring).map((s) => shadowText(s, s.color)).sort();
      const want = (shadow ?? []).map((s) => shadowText(s, s.color.value)).sort();
      if (got.join() !== want.join()) {
        const tokens = [...new Set((shadow ?? []).map((s) => s.color.token).filter(Boolean))];
        const [gotText, wantText] = [got, want].map((l) => l.join(', ') || 'none');
        fail('shadow', `${gotText}, expected ${wantText}${tokens.length > 0 ? ` (${tokens.join(', ')})` : ''}`, { expected: wantText, actual: gotText });
      }
    }
  }

  if (checks.has('opacity')) {
    const opacity = expected.opacity ?? 1;
    if (typeof opacity !== 'number') inconclusive('opacity', `the snapshot cannot compare it (${opacity.unsupported})`);
    else exact('opacity', actual.opacity, opacity);
  }

  if (checks.has('effect')) {
    // A drop-shadow() is the shadow check's.
    const filters = [actual.filter.replace(/drop-shadow\((?:[^()]|\([^()]*\))*\)/g, '').trim(), actual.backdropFilter].filter((f) => f !== 'none' && f !== '');
    if (expected.effect) inconclusive('effect', `the snapshot cannot compare it (${expected.effect.unsupported})`);
    else {
      checked++;
      if (filters.length > 0) fail('effect', `${filters.join(', ')}, expected none`, { expected: 'none', actual: filters.join(', ') });
    }
  }

  if (checks.has('layout') && expected.layout) {
    const layout = expected.layout;
    if (isUnsupported(layout)) inconclusive('layout', `the snapshot cannot compare it (${layout.unsupported})`);
    else {
      const padding = actual.padding.map(parsePx);
      if (padding.some((p) => p === null)) inconclusive('layout.padding', `cannot read ${JSON.stringify(actual.padding.join(' '))} in px`);
      else {
        checked++;
        const got = /** @type {number[]} */ (padding);
        if (got.some((p, i) => Math.abs(p - layout.padding[i]) > NOISE)) fail('layout.padding', `${show(got.map(round))}, expected ${show(layout.padding)}`, { expected: layout.padding, actual: got.map(round) });
      }
      /** @param {string} property @param {string} raw @param {number | undefined} want */
      const gapIs = (property, raw, want) => {
        if (want === undefined) return;
        const gap = parsePx(raw);
        if (gap === null) inconclusive(property, `cannot read ${JSON.stringify(raw)} in px`);
        else exact(property, gap, want);
      };
      if (layout.mode === 'GRID') {
        gapIs('layout.columnGap', actual.columnGap, layout.columnGap);
        gapIs('layout.rowGap', actual.rowGap, layout.rowGap);
        for (const [property, template, axis, want] of /** @type {const} */ ([
          ['layout.columns', actual.gridColumns, 'x', layout.columns], ['layout.rows', actual.gridRows, 'y', layout.rows]])) {
          const count = tracks(actual.display, template);
          if (count !== null) {
            checked++;
            if (count !== want) fail(property, `${count}, expected ${want}`, { expected: want, actual: count });
            continue;
          }
          // Not a CSS grid: the children still show the tracks, each starting at one. Fewer starts than tracks can be
          // empty tracks, so only more starts than tracks is a difference.
          const starts = distinct(actual.children.map((c) => c[axis]));
          if (starts < want) inconclusive(property, `not a CSS grid, and its children start at ${starts} ${axis === 'x' ? 'column' : 'row'} position${starts === 1 ? '' : 's'}; the design has ${want} tracks, some may be empty`);
          else {
            checked++;
            if (starts > want) fail(property, `not a CSS grid, and its children start at ${starts} ${axis === 'x' ? 'column' : 'row'} positions, expected ${want}`, { expected: want, actual: starts });
          }
        }
        return { findings, checked };
      }
      // The gap runs along the layout's direction: column-gap for a row, row-gap for a column.
      const [main, cross] = layout.mode === 'HORIZONTAL' ? [actual.columnGap, actual.rowGap] : [actual.rowGap, actual.columnGap];
      gapIs('layout.gap', main, layout.gap);
      gapIs('layout.crossGap', cross, layout.crossGap);
      // A gap is recorded only between two or more laid-out children, so only then does the direction show. It is
      // read from where the children sit, whatever CSS lays them out.
      if (layout.gap !== undefined || layout.crossGap !== undefined) {
        /** @type {['row' | 'column', 'row' | 'column']} */
        const [want, other] = layout.mode === 'HORIZONTAL' ? ['row', 'column'] : ['column', 'row'];
        const count = runs(actual.children);
        if (count.row + count.column === 0) {
          inconclusive('layout.direction', actual.children.length < 2 ? 'fewer than two laid-out children to read it from' : 'no two neighbouring children sit side by side or stacked');
        } else if (count[want] === 0) {
          checked++;
          fail('layout.direction', `the children run in a ${other}, expected a ${want} (${layout.mode})`, { expected: want, actual: other });
        } else if (count[other] > 0 && layout.crossGap === undefined) {
          inconclusive('layout.direction', `the children run both in a row and in a column; the design's layout does not wrap`);
        } else checked++;
      }
    }
  }
  return { findings, checked };
}

/**
 * Measures the page and compares it with the snapshot; never throws for a difference.
 * @param {import('@playwright/test').Page} page
 * @param {Snapshot | string} snapshotOrPath a snapshot, or the path of its JSON file
 * @param {LayoutOptions} [options]
 * @returns {Promise<LayoutResult>}
 */
export async function checkLayout(page, snapshotOrPath, options) {
  const snapshot = typeof snapshotOrPath === 'string' ? JSON.parse(await readFile(snapshotOrPath, 'utf8')) : snapshotOrPath;
  const errors = validateSnapshot(snapshot);
  if (errors.length > 0) throw new OptionError(`not a valid snapshot:\n${errors.join('\n')}`);
  const { tolerance, ids, checks, skip } = readOptions(snapshot, options);

  const raw = await page.evaluate(measureInPage, { ids: [...ids], frame: options?.frame ?? null });
  /** @type {Finding[]} */
  const findings = [];
  let checked = 0;
  let boxReadable = null;
  if (raw.frame && raw.frame.status !== 'ok') {
    boxReadable = `the frame element ${JSON.stringify(options?.frame)} is ${describeAbsent(raw.frame)}`;
  } else if (Math.abs(raw.viewportWidth - snapshot.frame.width) > NOISE) {
    boxReadable = `the page is ${raw.viewportWidth}px wide; the frame "${snapshot.frame.name}" is ${snapshot.frame.width}px`;
  }
  for (const id of ids) {
    const actual = raw.elements[id];
    if (actual.status !== 'ok') {
      findings.push({ id, property: 'element', status: 'inconclusive', message: `${id}: the element with data-testid="${id}" is ${describeAbsent(actual)}` });
      continue;
    }
    const elementChecks = new Set([...checks].filter((c) => !(skip[id] ?? []).includes(c)));
    const result = compareElement(id, snapshot.elements[id], actual, { tolerance, checks: elementChecks, boxReadable });
    findings.push(...result.findings);
    checked += result.checked;
  }
  // A pass needs something compared: options the snapshot holds no value for would otherwise pass on nothing.
  if (checked === 0 && findings.length === 0) {
    findings.push({ id: null, property: 'checked', status: 'inconclusive', message: `nothing was compared for ${ids.join(', ')}: the snapshot holds no value for the checks the options leave` });
  }
  return { findings, checked, elements: ids.length, frame: snapshot.frame.name };
}

/** @param {import('./browser.js').Absent} absent */
export function describeAbsent(absent) {
  if (absent.status === 'many') return `on the page ${absent.count} times`;
  return absent.status === 'hidden' ? 'on the page but not rendered' : 'not on the page';
}

/**
 * Asserts that the page matches the snapshot: one error listing every failing and inconclusive element and property.
 * @param {import('@playwright/test').Page} page
 * @param {Snapshot | string} snapshot a snapshot, or the path of its JSON file
 * @param {LayoutOptions} [options]
 * @returns {Promise<LayoutResult>} when nothing failed and nothing was inconclusive
 */
export async function expectLayout(page, snapshot, options) {
  const result = await checkLayout(page, snapshot, options);
  if (result.findings.length > 0) {
    throw new Error(formatReport('expectLayout', result.findings, `${result.elements} element${result.elements === 1 ? '' : 's'} of "${result.frame}"`));
  }
  return result;
}
