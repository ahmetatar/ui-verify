// The benchmark (benchmark/cases.js): every mutation is caught by the check it is meant for, nothing benign fails, and
// each limit behaves as benchmark/RESULTS.md records it.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from '@playwright/test';
import { CASES } from '../benchmark/cases.js';
import { boxDeviations, penpotResults, runCase, textWidths } from '../benchmark/run.js';
import { DEFAULT_TOLERANCE } from '../src/layout.js';

/** @type {import('@playwright/test').Browser} */
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

for (const c of CASES) {
  const expected = c.catches ? `caught by ${c.catches}` : 'passes';
  test(`benchmark ${c.kind}: ${c.name}: ${expected}`, async () => {
    const result = await runCase(browser, c);
    if (c.catches) assert.ok(result.caughtBy.includes(c.catches), `caught by ${result.caughtBy.join(', ') || 'nothing'}`);
    else assert.deepEqual(result.findings, []);
    assert.equal(result.ok, true, 'RESULTS.md would say no');
  });
}

test('a case not as expected is marked so, for RESULTS.md', async () => {
  const missed = await runCase(browser, { kind: 'mutation', name: 'no change at all', catches: 'fill' });
  assert.deepEqual([missed.ok, missed.caughtBy], [false, []]);
  const failed = await runCase(browser, { kind: 'benign', name: 'a radius off', css: 'button { border-radius: 4px; }' });
  assert.deepEqual([failed.ok, failed.caughtBy], [false, ['radius']]);
});

test('every check is the intended catcher of at least one mutation', () => {
  const caught = new Set(CASES.filter((c) => c.kind === 'mutation').map((c) => c.catches));
  for (const check of ['box', 'fill', 'radius', 'text', 'layout', 'element', 'overflow', 'clipping', 'overlap', 'touch-target', 'border', 'shadow', 'opacity', 'effect', 'covered', 'image']) {
    assert.ok(caught.has(check), `no mutation for ${check}`);
  }
});

test('the default tolerance is over how far the browser lays out text from Figma here, by at most 2px', async () => {
  // The default is the smallest whole px over the largest difference on any platform measured: 1.25px on macOS,
  // 2px on Linux (whole-px text), so 3. Each platform's own largest must stay under it.
  const offs = [...(await textWidths(browser)).map((t) => t.off), ...(await boxDeviations(browser)).map((d) => d.off)];
  const largest = Math.max(...offs.map(Math.abs));
  assert.ok(largest < DEFAULT_TOLERANCE, `${largest}px measured; the default is ${DEFAULT_TOLERANCE}`);
  assert.ok(DEFAULT_TOLERANCE <= Math.floor(largest) + 2, `${DEFAULT_TOLERANCE} is more than needed for ${largest}`);
});

test('Penpot, as RESULTS.md reports it: the recorded boards read as drawn, the grid\'s own CSS export none off', async () => {
  const { boards, gridExport } = await penpotResults(browser);
  assert.deepEqual(boards.map((b) => [b.name, b.same]), [['Login / Desktop', true], ['Grid / Desktop', true]]);
  assert.deepEqual(gridExport.findings, []);
  assert.ok(gridExport.checked > 0);
});
