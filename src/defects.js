// expectNoLayoutDefects: overflow, clipping, overlap and touch targets among the named elements (PLAN.md "The checks").

import { defectsInPage } from './browser.js';
import { describeAbsent, OptionError } from './layout.js';
import { formatReport } from './report.js';

/**
 * @typedef {import('./layout.js').Finding} Finding
 * @typedef {'overflow' | 'clipping' | 'overlap' | 'touch-target'} Defect
 * @typedef {{ root?: string, checks?: Defect[], allowOverlap?: [string, string][], minTarget?: number }} DefectOptions
 */

export const DEFECTS = /** @type {const} */ (['overflow', 'clipping', 'overlap', 'touch-target']);

/** WCAG 2.2 success criterion 2.5.8 Target Size (Minimum), level AA: 24 by 24 CSS px. */
export const MIN_TARGET = 24;

/** @param {number} n */
const round = (n) => Math.round(n * 100) / 100;

/**
 * Looks for defects; never throws for one.
 * @param {import('@playwright/test').Page} page
 * @param {DefectOptions} [options]
 * @returns {Promise<{ findings: Finding[], scope: string }>}
 */
export async function checkLayoutDefects(page, options = {}) {
  const { root, checks = [...DEFECTS], allowOverlap = [], minTarget = MIN_TARGET } = options;
  if (checks.length === 0) throw new OptionError('options.checks is empty: name at least one check, or leave it out to run them all');
  const unknown = checks.filter((c) => !DEFECTS.includes(c));
  if (unknown.length > 0) throw new OptionError(`unknown defect checks: ${unknown.join(', ')}; known: ${DEFECTS.join(', ')}`);
  if (typeof minTarget !== 'number' || !(minTarget >= 0)) throw new OptionError('options.minTarget must be a number of px, 0 or more');
  if (!allowOverlap.every((pair) => Array.isArray(pair) && pair.length === 2)) throw new OptionError('options.allowOverlap holds pairs of test ids');

  const raw = await page.evaluate(defectsInPage, { root: root ?? null, minTarget, allow: allowOverlap });
  const scope = root ? `data-testid="${root}"` : 'the page';
  /** @type {Finding[]} */
  const findings = [];
  /** @param {string | null} id @param {Defect} property @param {string} message */
  const fail = (id, property, message) => findings.push({ id, property, status: 'fail', message: `${property}: ${message}` });

  if (raw.root.status !== 'ok') {
    findings.push({ id: root ?? null, property: 'root', status: 'inconclusive', message: `root: the element with data-testid="${root}" is ${describeAbsent(raw.root)}` });
  }
  const on = new Set(checks);
  if (on.has('overflow')) {
    if (raw.page.scrollWidth > raw.page.clientWidth) {
      fail(null, 'overflow', `the page scrolls sideways: content ${raw.page.scrollWidth}px wide in a ${raw.page.clientWidth}px viewport`);
    }
    for (const o of raw.outside) fail(o.id, 'overflow', `${o.id} sticks out ${round(o.by)}px past the ${o.side} of ${o.ancestor}, which clips it`);
  }
  if (on.has('clipping')) {
    for (const c of raw.clipped) {
      const where = c.element === `[data-testid="${c.id}"]` ? '' : ` in ${c.element}`;
      fail(c.id, 'clipping', `${c.id} cuts its content${where}: ${c.content}px of content in ${c.box}px ${c.axis === 'x' ? 'wide' : 'high'}`);
    }
  }
  if (on.has('overlap')) {
    for (const o of raw.overlaps) fail(o.a, 'overlap', `${o.a} and ${o.b} overlap by ${round(o.width)}×${round(o.height)}px`);
  }
  if (on.has('touch-target')) {
    for (const s of raw.small) fail(s.id, 'touch-target', `${s.id} is ${round(s.width)}×${round(s.height)}px, under ${minTarget}×${minTarget}px`);
  }
  return { findings, scope };
}

/**
 * Asserts that the page has no layout defects among its named elements.
 * @param {import('@playwright/test').Page} page
 * @param {DefectOptions} [options]
 */
export async function expectNoLayoutDefects(page, options) {
  const { findings, scope } = await checkLayoutDefects(page, options);
  if (findings.length > 0) throw new Error(formatReport('expectNoLayoutDefects', findings, scope));
}
