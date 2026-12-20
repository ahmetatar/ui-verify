// Runs the benchmark: each case of benchmark/cases.js on benchmark/login.html against the recorded snapshot, how far
// the page's text widths are from Figma's, and what each provider was tried on (Penpot's templates: penpot/).
// `npm run bench` writes benchmark/RESULTS.md.

import { readFileSync, writeFileSync } from 'node:fs';
import { platform, arch } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { checkLayout, DEFAULT_TOLERANCE } from '../src/layout.js';
import { buildSnapshot } from '../src/penpot/extract.js';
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

const fixture = (/** @type {string} */ path) => JSON.parse(readFileSync(new URL(`../test/fixtures/${path}`, import.meta.url), 'utf8'));

/**
 * The Penpot boards recorded for the tests: whether each snapshot read from its page is the one the board was drawn
 * to give, and Penpot's own CSS export of the grid board checked against the grid's snapshot.
 * @param {import('@playwright/test').Browser} browser
 */
export async function penpotResults(browser) {
  const FILE = '250bbed6-231d-8173-8009-1fe4d97fb123';
  const fetchedAt = '2026-12-20T09:00:00Z';
  const boards = [
    { name: 'Login / Desktop', page: 'login-desktop.recorded.page.json', board: '09d22670-2fa9-804b-8009-1fe73fb13c09', snapshot: 'penpot-login-desktop.recorded.json' },
    { name: 'Grid / Desktop', page: 'grid.recorded.page.json', board: '5a3fc5a9-7674-8034-8009-1fec67415b55', snapshot: 'penpot-grid.recorded.json' },
  ].map((b) => {
    const expected = fixture(`snapshots/${b.snapshot}`);
    const read = buildSnapshot(fixture(`penpot/${b.page}`), { fileId: FILE, boardId: b.board, ids: Object.keys(expected.elements), fetchedAt });
    return { name: b.name, page: b.page, elements: Object.keys(expected.elements).length, same: isDeepStrictEqual(read, expected) };
  });
  const page = await browser.newPage({ viewport: { width: 800, height: 900 } });
  try {
    await page.goto(new URL('../test/fixtures/pages/penpot-grid.html', import.meta.url).href);
    const { checked, findings } = await checkLayout(page, fixture('snapshots/penpot-grid.recorded.json'), { tolerance: 0, frame: 'grid-board' });
    return { boards, gridExport: { checked, findings: findings.map((f) => `${f.status} ${f.message}`) } };
  } finally {
    await page.close();
  }
}

/** Penpot's templates against Penpot's CSS, as penpot/compare.js last measured them. */
export const TEMPLATES = JSON.parse(readFileSync(new URL('penpot/templates.json', import.meta.url), 'utf8'));

/** @param {import('@playwright/test').Browser} browser */
export async function runBenchmark(browser) {
  /** @type {CaseResult[]} */
  const cases = [];
  for (const c of CASES) cases.push(await runCase(browser, c));
  return { cases, deviations: await boxDeviations(browser), texts: await textWidths(browser), penpot: await penpotResults(browser) };
}

/**
 * @param {Awaited<ReturnType<typeof runBenchmark>>} result
 * @param {{ browser: string, platform: string }} where
 */
export function formatResults({ cases, deviations, texts, penpot }, where) {
  const cell = (/** @type {string} */ s) => s.replace(/\|/g, '\\|');
  const T = TEMPLATES;
  /** @type {Record<string, { compared: number, agree: number }>} */
  const compared = T.compared;
  const sum = (/** @type {'pages' | 'boards' | 'elements'} */ k) => T.templates.reduce((/** @type {number} */ n, /** @type {any} */ t) => n + t[k], 0);
  const asExpected = cases.filter((r) => r.ok).length;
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
    '## By provider',
    '',
    'What each design tool\'s reading (`figma snapshot`, `penpot snapshot`) was tried on, and with what result.',
    '',
    '### Figma',
    '',
    '| Tried on | Result |',
    '|---|---|',
    `| The recorded frame "Login / Desktop" (test/fixtures/figma/login-desktop.recorded.nodes.json, 8 elements), which benchmark/login.html builds | ${asExpected} of ${cases.length} cases as expected; ${deviations.length} box value${deviations.length === 1 ? '' : 's'} off at tolerance 0 (the tables above) |`,
    '',
    'Not tried: other Figma files. A GRID auto layout is read from Figma\'s REST spec only; no file with one was recorded.',
    '',
    '### Penpot',
    '',
    '| Tried on | Result |',
    '|---|---|',
    ...penpot.boards.map((b) => `| The recorded board "${b.name}" (test/fixtures/penpot/${b.page}, ${b.elements} elements), drawn for the tests | the snapshot read from it ${b.same ? 'is' : '**is not**'} the one it was drawn to give |`),
    `| Penpot's own CSS export of "Grid / Desktop" (test/fixtures/pages/penpot-grid.html), against that snapshot at tolerance 0 | ${penpot.gridExport.checked} values compared, ${penpot.gridExport.findings.length === 0 ? 'none off' : `**${penpot.gridExport.findings.length} off**`} |`,
    `| ${T.templates.length} of Penpot's own templates (${sum('pages')} pages, ${sum('boards')} boards, ${sum('elements')} visible shapes), each shape read as an element | ${T.crashes} crashes, ${T.invalid} invalid snapshots |`,
    '',
    ...(penpot.gridExport.findings.length === 0 ? [] : [...penpot.gridExport.findings.map((/** @type {string} */ f) => `- ${f}`), '']),
    `The templates, cloned from Penpot\'s catalogue (clone-template) and measured ${T.measured} on Penpot ${T.penpot} by`,
    'benchmark/penpot/compare.js, every value compared with what Penpot\'s own CSS export (generateStyle) writes for the',
    'same shape:',
    '',
    '| Template | Pages | Boards | Shapes |',
    '|---|---|---|---|',
    ...T.templates.map((/** @type {any} */ t) => `| ${cell(t.name)} | ${t.pages} | ${t.boards} | ${t.elements} |`),
    '',
    '| Value | Compared | Same as Penpot\'s CSS |',
    '|---|---|---|',
    ...Object.entries(compared).map(([k, v]) => `| ${k} | ${v.compared} | ${v.agree} |`),
    '',
    '- radius (CSS with r3 and r4 swapped): Penpot\'s CSS export writes r3 as the bottom-left corner and r4 as the',
    '  bottom-right; Penpot draws r3 at the bottom right (attrs.cljs), as the provider reads it.',
    '- Not compared: fills Penpot\'s CSS draws as SVG (paths, ellipses, shapes with strokes), sizes of turned shapes,',
    '  text in mixed styles. A simple padding in these files always stores the same p3 and p4 as p1 and p2, so they',
    '  cannot tell which the provider reads. No template has a grid layout with shapes in it: grids are tried on',
    '  "Grid / Desktop" only.',
    '',
    '| Left unsupported (cannot be compared) | Shapes |',
    '|---|---|',
    ...Object.entries(/** @type {Record<string, number>} */ (T.unsupported)).sort((a, b) => b[1] - a[1]).map(([k, n]) => `| ${k} | ${n} |`),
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
