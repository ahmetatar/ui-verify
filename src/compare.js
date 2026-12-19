// ui-verify compare: opens a URL in Chromium at the frame's width and runs both checks (PLAN.md "CLI").

import { readFile } from 'node:fs/promises';
import { checkLayoutDefects } from './defects.js';
import { checkLayout } from './layout.js';
import { formatReport } from './report.js';
import { validateSnapshot } from './snapshot/format.js';

/**
 * @typedef {{ url: string, snapshot: string, tolerance?: number, width?: number, frame?: string, only?: string[],
 *   skip?: Record<string, import('./layout.js').Check[]>, root?: string, allowOverlap?: [string, string][],
 *   minTarget?: number, json?: boolean }} CompareOptions
 * @typedef {{ out: (text: string) => void, err: (text: string) => void }} IO
 */

/** A reason compare could not run: exit 2. */
export class CouldNotRun extends Error {}

/** @returns {Promise<{ chromium: import('@playwright/test').BrowserType }>} */
const loadPlaywright = () => import('@playwright/test');

/**
 * @param {CompareOptions} options
 * @param {IO} io
 * @param {{ loadPlaywright?: typeof loadPlaywright }} [deps]
 * @returns {Promise<number>} 0 pass, 1 fail, 3 inconclusive
 * @throws {CouldNotRun}
 */
export async function compare(options, io, deps = {}) {
  /** @type {import('./snapshot/format.js').Snapshot | import('./snapshot/format.js').SnapshotV1} */
  let snapshot;
  try {
    snapshot = JSON.parse(await readFile(options.snapshot, 'utf8'));
  } catch (error) {
    throw new CouldNotRun(`cannot read the snapshot ${options.snapshot}: ${/** @type {Error} */ (error).message}`);
  }
  const errors = validateSnapshot(snapshot);
  if (errors.length > 0) throw new CouldNotRun(`${options.snapshot} is not a valid snapshot:\n  ${errors.join('\n  ')}`);

  let playwright;
  try {
    playwright = await (deps.loadPlaywright ?? loadPlaywright)();
  } catch {
    throw new CouldNotRun('compare needs Playwright: npm install --save-dev @playwright/test && npx playwright install chromium');
  }
  let browser;
  try {
    browser = await playwright.chromium.launch();
  } catch (error) {
    throw new CouldNotRun(`cannot start Chromium (npx playwright install chromium): ${firstLine(error)}`);
  }
  try {
    const page = await browser.newPage({ viewport: { width: options.width ?? snapshot.frame.width, height: snapshot.frame.height } });
    try {
      const response = await page.goto(options.url, { waitUntil: 'load' });
      if (response && !response.ok()) throw new CouldNotRun(`${options.url} answered ${response.status()}`);
    } catch (error) {
      if (error instanceof CouldNotRun) throw error;
      throw new CouldNotRun(`cannot open ${options.url}: ${firstLine(error)}`);
    }
    const layout = await checkLayout(page, snapshot, {
      tolerance: options.tolerance,
      frame: options.frame,
      only: options.only,
      skip: options.skip,
    });
    const defects = await checkLayoutDefects(page, { root: options.root, allowOverlap: options.allowOverlap, minTarget: options.minTarget });
    const all = [...layout.findings, ...defects.findings];
    const code = all.some((f) => f.status === 'fail') ? 1 : all.length > 0 ? 3 : 0;
    if (options.json) {
      io.out(`${JSON.stringify({
        result: ['pass', 'fail', 'could not run', 'inconclusive'][code],
        layout: { elements: layout.elements, checked: layout.checked, findings: layout.findings },
        defects: { scope: defects.scope, findings: defects.findings },
      }, null, 2)}\n`);
    } else {
      io.out(`${formatReport('layout', layout.findings, `${layout.elements} element${layout.elements === 1 ? '' : 's'} of "${layout.frame}" (${layout.checked} values compared)`)}\n`);
      io.out(`${formatReport('defects', defects.findings, defects.scope)}\n`);
      io.out(`${['PASS', 'FAIL', '', 'INCONCLUSIVE'][code]}\n`);
    }
    return code;
  } finally {
    await browser.close();
  }
}

/** @param {unknown} error */
const firstLine = (error) => String(/** @type {Error} */ (error).message ?? error).split('\n')[0];
