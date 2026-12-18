// Runs the benchmark: each case of benchmark/cases.js on benchmark/login.html against the recorded snapshot, and how
// far the page's text widths are from Figma's. `npm run bench` writes benchmark/RESULTS.md.

import { readFileSync, writeFileSync } from 'node:fs';
import { platform, arch } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkLayout, DEFAULT_TOLERANCE } from '../src/layout.js';
import { checkLayoutDefects } from '../src/defects.js';
import { CASES } from './cases.js';

/** @typedef {import('./cases.js').Case} Case */
/** @typedef {import('../src/layout.js').Finding} Finding */
/** @typedef {{ case: Case, caughtBy: string[], findings: string[], ok: boolean }} CaseResult */

export const PAGE_URL = new URL('login.html', import.meta.url).href;
const PAGE_HTML = readFileSync(new URL('login.html', import.meta.url), 'utf8');
export const SNAPSHOT_PATH = fileURLToPath(new URL('../test/fixtures/snapshots/login-desktop.recorded.json', import.meta.url));
const NODES_PATH = fileURLToPath(new URL('../test/fixtures/figma/login-desktop.recorded.nodes.json', import.meta.url));
/** What the snapshot itself cannot compare: an image fill and mixed text styles. */
const SKIP = { 'hero-image': /** @type {const} */ (['fill']), 'legal-text': /** @type {const} */ (['text']) };

/**
 * @param {import('@playwright/test').Browser} browser
 * @param {{ html?: (html: string) => string, css?: string, script?: string, deviceScaleFactor?: number }} change
 */
async function openPage(browser, { html, css, script, deviceScaleFactor = 1 }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor });
  await page.goto(PAGE_URL);
  if (html) await page.setContent(html(PAGE_HTML));
  if (css) await page.addStyleTag({ content: css });
  if (script) await page.evaluate(script);
  return page;
}

/** @param {Finding} f the check a finding belongs to */
const checkOf = (f) => f.property.split('.')[0];

/**
 * @param {import('@playwright/test').Browser} browser @param {Case} c @param {number} tolerance
 * @returns {Promise<CaseResult>}
 */
export async function runCase(browser, c, tolerance = DEFAULT_TOLERANCE) {
  const page = await openPage(browser, c);
  try {
    const layout = await checkLayout(page, SNAPSHOT_PATH, { tolerance, skip: SKIP, ...c.layout });
    const defects = await checkLayoutDefects(page, c.defects);
    const all = [...layout.findings, ...defects.findings];
    const caughtBy = [...new Set(all.map(checkOf))];
    const ok = c.catches ? caughtBy.includes(c.catches) : all.length === 0;
    return { case: c, caughtBy, findings: all.map((f) => `${f.status} ${f.message}`), ok };
  } finally {
    await page.close();
  }
}

/**
 * The unchanged page at tolerance 0: every box value that differs from the design, and by how much.
 * @param {import('@playwright/test').Browser} browser
 * @returns {Promise<{ value: string, expected: number, actual: number, off: number }[]>}
 */
export async function boxDeviations(browser) {
  const page = await openPage(browser, {});
  try {
    const { findings } = await checkLayout(page, SNAPSHOT_PATH, { tolerance: 0, skip: SKIP, checks: ['box'] });
    return findings.map((f) => {
      const expected = /** @type {number} */ (f.expected);
      const actual = /** @type {number} */ (f.actual);
      return { value: `${f.id} ${f.property}`, expected, actual, off: Math.round((actual - expected) * 100) / 100 };
    });
  } finally {
    await page.close();
  }
}

/**
 * Every text in the Figma frame that Figma sizes to its content: Figma's width against the browser's, in the page's
 * web font. Figma gives such a text a whole-px box; the browser lays text out in fractions.
 * @param {import('@playwright/test').Browser} browser
 * @returns {Promise<{ text: string, font: string, figma: number, browser: number, off: number }[]>}
 */
export async function textWidths(browser) {
  const nodes = JSON.parse(readFileSync(NODES_PATH, 'utf8'));
  /** @type {{ text: string, font: string, figma: number }[]} */
  const texts = [];
  /** @param {any} node */
  const walk = (node) => {
    if (node.visible === false) return;
    if (node.type === 'TEXT' && node.style.textAutoResize === 'WIDTH_AND_HEIGHT') {
      const s = node.style;
      texts.push({ text: node.characters, font: `${s.fontWeight} ${s.fontSize}px ${s.fontFamily}`, figma: node.absoluteBoundingBox.width });
    }
    for (const child of node.children ?? []) walk(child);
  };
  for (const { document } of Object.values(nodes.nodes)) walk(document);

  const page = await openPage(browser, {});
  try {
    const widths = await page.evaluate(async (list) => {
      await document.fonts.ready;
      const ctx = /** @type {CanvasRenderingContext2D} */ (document.createElement('canvas').getContext('2d'));
      const out = [];
      for (const { text, font } of list) {
        await document.fonts.load(font, text);
        ctx.font = font;
        out.push(ctx.measureText(text).width);
      }
      return out;
    }, texts);
    return texts.map((t, i) => ({ ...t, browser: Math.round(widths[i] * 100) / 100, off: Math.round((widths[i] - t.figma) * 100) / 100 }));
  } finally {
    await page.close();
  }
}

/** @param {import('@playwright/test').Browser} browser */
export async function runBenchmark(browser) {
  /** @type {CaseResult[]} */
  const cases = [];
  for (const c of CASES) cases.push(await runCase(browser, c));
  return { cases, deviations: await boxDeviations(browser), texts: await textWidths(browser) };
}

/**
 * @param {Awaited<ReturnType<typeof runBenchmark>>} result
 * @param {{ browser: string, platform: string }} where
 */
export function formatResults({ cases, deviations, texts }, where) {
  const cell = (/** @type {string} */ s) => s.replace(/\|/g, '\\|');
  const lines = [
    '# Benchmark results',
    '',
    'Written by `npm run bench` (benchmark/run.js); the cases are in benchmark/cases.js. The page is benchmark/login.html,',
    'against test/fixtures/snapshots/login-desktop.recorded.json (recorded from Figma), with the snapshot\'s unsupported',
    `values left out (hero-image fill, legal-text text). Measured in ${where.browser} on ${where.platform}, at the default`,
    `tolerance of ${DEFAULT_TOLERANCE}px.`,
    '',
    '## Cases',
    '',
    '| Kind | Change | Must be caught by | Caught by | As expected |',
    '|---|---|---|---|---|',
    ...cases.map((r) => `| ${r.case.kind} | ${cell(r.case.name)} | ${r.case.catches ?? 'nothing'} | ${r.caughtBy.join(', ') || 'nothing'} | ${r.ok ? 'yes' : '**no**'} |`),
    '',
    ...cases.filter((r) => r.case.why).flatMap((r) => [`- ${r.case.name}: ${r.case.why}.`]),
    '',
    '## The unchanged page at tolerance 0',
    '',
    deviations.length === 0 ? 'Every box value matches the design.' : '| Value | Design | Page | Off |',
    ...(deviations.length === 0 ? [] : ['|---|---|---|---|', ...deviations.map((d) => `| ${d.value} | ${d.expected} | ${d.actual} | ${d.off} |`)]),
    '',
    '## Texts Figma sizes to their content: Figma\'s width against the browser\'s',
    '',
    '| Text | Font | Figma | Browser | Off |',
    '|---|---|---|---|---|',
    ...texts.map((t) => `| ${cell(t.text)} | ${t.font} | ${t.figma} | ${t.browser} | ${t.off} |`),
    '',
  ];
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch();
  try {
    const result = await runBenchmark(browser);
    const text = formatResults(result, { browser: `Chromium ${browser.version()}`, platform: `${platform()} ${arch()}` });
    writeFileSync(new URL('RESULTS.md', import.meta.url), text);
    process.stdout.write(text);
    process.exitCode = result.cases.every((r) => r.ok) ? 0 : 1;
  } finally {
    await browser.close();
  }
}
