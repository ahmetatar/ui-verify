// ui-verify compare: opens a URL in Chromium at the frame's width and runs both checks (PLAN.md "CLI");
// review opens it the same way.

import { readFile } from 'node:fs/promises';
import { checkLayoutDefects } from './defects.js';
import { checkLayout } from './layout.js';
import { formatReport } from './report.js';
import { recordPath, ReviewError, writeReview } from './review.js';
import { validateSnapshot } from './snapshot/format.js';

/**
 * @typedef {{ url: string, snapshot: string, tolerance?: number, width?: number, frame?: string, only?: string[],
 *   skip?: Record<string, import('./layout.js').Check[]>, root?: string, allowOverlap?: [string, string][],
 *   allowCovered?: string[], minTarget?: number, json?: boolean }} CompareOptions
 * @typedef {{ out: (text: string) => void, err: (text: string) => void }} IO
 */

/** A reason compare could not run: exit 2. */
export class CouldNotRun extends Error {}

/** @returns {Promise<{ chromium: import('@playwright/test').BrowserType }>} */
const loadPlaywright = () => import('@playwright/test');

/**
 * Opens `url` in Chromium at the snapshot's frame size and runs `use` on the page.
 * @template T
 * @param {{ url: string, snapshot: string, width?: number }} options
 * @param {string} command for the messages
 * @param {(page: import('@playwright/test').Page, snapshot: import('./snapshot/format.js').Snapshot) => Promise<T>} use
 * @param {{ loadPlaywright?: typeof loadPlaywright }} [deps]
 * @returns {Promise<T>}
 * @throws {CouldNotRun}
 */
async function onPage(options, command, use, deps = {}) {
  /** @type {import('./snapshot/format.js').Snapshot} */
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
    throw new CouldNotRun(`${command} needs Playwright: npm install --save-dev @playwright/test && npx playwright install chromium`);
  }
  let browser;
  try {
    browser = await playwright.chromium.launch();
  } catch (error) {
    throw new CouldNotRun(`cannot start Chromium (npx playwright install chromium): ${firstLine(error)}`);
  }
  try {
    const page = await browser.newPage({ viewport: { width: Math.round(options.width ?? snapshot.frame.width), height: Math.round(snapshot.frame.height) } });
    try {
      const response = await page.goto(options.url, { waitUntil: 'load' });
      if (response && !response.ok()) throw new CouldNotRun(`${options.url} answered ${response.status()}`);
    } catch (error) {
      if (error instanceof CouldNotRun) throw error;
      throw new CouldNotRun(`cannot open ${options.url}: ${firstLine(error)}`);
    }
    return await use(page, snapshot);
  } finally {
    await browser.close();
  }
}

/**
 * ui-verify review: the design beside the page at `url`, for a person (review.js).
 * @param {{ url: string } & import('./review.js').ReviewOptions} options @param {IO} io
 * @param {{ loadPlaywright?: typeof loadPlaywright }} [deps]
 * @returns {Promise<number>} 0 written, or already up to date
 * @throws {CouldNotRun}
 */
export async function review(options, io, deps = {}) {
  return onPage(options, 'review', async (page) => {
    try {
      const { changed } = await writeReview(page, options);
      io.out(changed ? `wrote ${options.out} and ${recordPath(options.out)}: a person has to look at it\n` : `unchanged ${options.out}: it already shows this design and this page\n`);
      return 0;
    } catch (error) {
      if (error instanceof ReviewError) throw new CouldNotRun(error.message);
      throw error;
    }
  }, deps);
}

/**
 * @param {CompareOptions} options
 * @param {IO} io
 * @param {{ loadPlaywright?: typeof loadPlaywright }} [deps]
 * @returns {Promise<number>} 0 pass, 1 fail, 3 inconclusive
 * @throws {CouldNotRun}
 */
export async function compare(options, io, deps = {}) {
  return onPage(options, 'compare', async (page, snapshot) => {
    const layout = await checkLayout(page, snapshot, {
      tolerance: options.tolerance,
      frame: options.frame,
      only: options.only,
      skip: options.skip,
    });
    const defects = await checkLayoutDefects(page, { root: options.root, allowOverlap: options.allowOverlap, allowCovered: options.allowCovered, minTarget: options.minTarget });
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
  }, deps);
}

/** @param {unknown} error */
const firstLine = (error) => String(/** @type {Error} */ (error).message ?? error).split('\n')[0];
