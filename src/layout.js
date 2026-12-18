// expectLayout: the named elements against the snapshot (PLAN.md "The checks").

import { readFile } from 'node:fs/promises';
import { measureInPage } from './browser.js';
import { firstFamily, parseColor, parsePx } from './css.js';
import { formatReport } from './report.js';
import { validateSnapshot } from './snapshot/format.js';

/**
 * @typedef {import('./snapshot/format.js').Snapshot} Snapshot
 * @typedef {import('./snapshot/format.js').Element} Element
 * @typedef {'box' | 'fill' | 'radius' | 'text' | 'layout'} Check
 * @typedef {{ id: string | null, property: string, status: 'fail' | 'inconclusive', message: string,
 *   expected?: unknown, actual?: unknown, token?: string }} Finding
 * @typedef {{ tolerance?: number, frame?: string, only?: readonly string[], checks?: readonly Check[],
 *   skip?: Record<string, readonly Check[]> }} LayoutOptions
 * @typedef {{ findings: Finding[], checked: number, elements: number, frame: string }} LayoutResult
 */

export const CHECKS = /** @type {const} */ (['box', 'fill', 'radius', 'text', 'layout']);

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

  if (checks.has('fill') && expected.fill) {
    if (isUnsupported(expected.fill)) inconclusive('fill', `the snapshot cannot compare it (${expected.fill.unsupported})`);
    else sameColor('fill', actual.backgroundColor, expected.fill);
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
      if (text.color) {
        if (isUnsupported(text.color)) inconclusive('text.color', `the snapshot cannot compare it (${text.color.unsupported})`);
        else sameColor('text.color', t.color, text.color);
      }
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
      // The gap runs along the layout's direction: column-gap for a row, row-gap for a column.
      const [main, cross] = layout.mode === 'HORIZONTAL' ? [actual.columnGap, actual.rowGap] : [actual.rowGap, actual.columnGap];
      for (const [property, raw, want] of /** @type {const} */ ([['layout.gap', main, layout.gap], ['layout.crossGap', cross, layout.crossGap]])) {
        if (want === undefined) continue;
        const gap = parsePx(raw);
        if (gap === null) inconclusive(property, `cannot read ${JSON.stringify(raw)} in px`);
        else exact(property, gap, want);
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
