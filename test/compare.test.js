import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compare, CouldNotRun } from '../src/compare.js';
import { LOGIN_HTML, LOGIN_URL } from './browser.js';

const BIN = fileURLToPath(new URL('../bin/ui-verify.js', import.meta.url));
const SNAPSHOT = fileURLToPath(new URL('fixtures/snapshots/login-desktop.recorded.json', import.meta.url));
const INTENDED = ['--skip', 'hero-image:fill,legal-text:text', '--allow-overlap', 'hero-image:promo-badge'];

/** @param {...string} args @returns {Promise<{ status: number | null, stdout: string, stderr: string }>} */
const run = (...args) => new Promise((resolve) => {
  const child = spawn(process.execPath, [BIN, 'compare', ...args]);
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  child.on('close', (status) => resolve({ status, stdout, stderr }));
});

/** @param {string} css @returns {string} the URL of the login page with `css` added */
const changedPage = (css) => {
  const file = join(mkdtempSync(join(tmpdir(), 'ui-verify-')), 'login.html');
  // The base keeps the page's relative font URLs pointing at the fixture's.
  writeFileSync(file, LOGIN_HTML.replace('<head>', `<head><base href="${LOGIN_URL}">`).replace('</style>', `${css}\n</style>`));
  return pathToFileURL(file).href;
};

test('compare: the page as designed passes once the intended gaps are named', async () => {
  const r = await run('--url', LOGIN_URL, '--snapshot', SNAPSHOT, '--tolerance', '0', ...INTENDED);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout, [
    'layout: 0 failed, 0 inconclusive, in 8 elements of "Login / Desktop" (117 values compared)',
    'defects: 0 failed, 0 inconclusive, in the page',
    'PASS',
    '',
  ].join('\n'));
});

test('compare: what the snapshot cannot compare is inconclusive, exit 3', async () => {
  const r = await run('--url', LOGIN_URL, '--snapshot', SNAPSHOT, '--tolerance', '0', '--allow-overlap', 'hero-image:promo-badge');
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /INCONCLUSIVE {2}hero-image fill: the snapshot cannot compare it \(IMAGE fill\)/);
  assert.match(r.stdout, /\nINCONCLUSIVE\n$/);
});

test('compare: a measured difference or a defect fails, exit 1', async () => {
  const color = await run('--url', changedPage('button { background: #000000; }'), '--snapshot', SNAPSHOT, '--tolerance', '0', ...INTENDED);
  assert.equal(color.status, 1);
  assert.match(color.stdout, /FAIL {10}login-button fill: #000000, expected #1F6FEB/);
  const overlap = await run('--url', LOGIN_URL, '--snapshot', SNAPSHOT, '--tolerance', '0', '--skip', 'hero-image:fill,legal-text:text');
  assert.equal(overlap.status, 1);
  assert.match(overlap.stdout, /FAIL {10}overlap: hero-image and promo-badge overlap by 80×24px/);
});

test('compare --json: one finding per element and property, with expected and actual; the default tolerance is 3', async () => {
  const r = await run('--url', changedPage('button { margin-left: 12px; }'), '--snapshot', SNAPSHOT, '--only', 'login-button', '--json', '--allow-overlap', 'hero-image:promo-badge');
  assert.equal(r.status, 1);
  const json = JSON.parse(r.stdout);
  assert.equal(json.result, 'fail');
  assert.deepEqual(json.layout.findings, [{
    id: 'login-button', property: 'box.x', status: 'fail', message: 'login-button box.x: 564, expected 552 ±3 (12 off)', expected: 552, actual: 564,
  }]);
  assert.deepEqual(json.defects.findings, []);
});

test('compare: at another --width, boxes are inconclusive and the page\'s sideways scroll still fails', async () => {
  // The hero is 1440px wide, so at 1280 the page scrolls; that check runs whatever --root says.
  const r = await run('--url', LOGIN_URL, '--snapshot', SNAPSHOT, '--tolerance', '0', '--width', '1280', '--only', 'login-button', '--root', 'login-card');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /INCONCLUSIVE {2}login-button box: the page is 1280px wide; the frame "Login \/ Desktop" is 1440px/);
  assert.match(r.stdout, /FAIL {10}overflow: the page scrolls sideways: content 1440px wide in a 1280px viewport/);
});

/** @returns {Promise<number>} a local port nothing listens on */
const closedPort = () => new Promise((resolve) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
    server.close(() => resolve(port));
  });
});

test('compare: what keeps it from running exits 2', async () => {
  const closed = `http://127.0.0.1:${await closedPort()}/`;
  const cases = [
    [['--url', LOGIN_URL], /compare needs --snapshot/],
    [['--url', LOGIN_URL, '--snapshot', SNAPSHOT, '--tolerance', 'two'], /--tolerance takes a number of px/],
    [['--url', LOGIN_URL, '--snapshot', SNAPSHOT, '--tolerance', '0', '--only', 'nope'], /not in the snapshot: nope/],
    [['--url', LOGIN_URL, '--snapshot', SNAPSHOT, '--tolerance', '0', '--skip', 'login-button:colour'], /--skip: unknown check "colour"/],
    [['--url', LOGIN_URL, '--snapshot', SNAPSHOT, '--tolerance', '0', '--allow-overlap', 'a'], /--allow-overlap takes a:b pairs/],
    [['--url', LOGIN_URL, '--snapshot', '/no/such.json', '--tolerance', '0'], /cannot read the snapshot \/no\/such\.json/],
    [['--url', closed, '--snapshot', SNAPSHOT, '--tolerance', '0'], /cannot open http:\/\/127\.0\.0\.1:\d+\/: .*ERR_CONNECTION_REFUSED/],
    [['--url', `${LOGIN_URL}.missing`, '--snapshot', SNAPSHOT, '--tolerance', '0'], /cannot open file:.*ERR_FILE_NOT_FOUND/],
  ];
  for (const [args, message] of /** @type {[string[], RegExp][]} */ (cases)) {
    const r = await run(...args);
    assert.equal(r.status, 2, `${args.join(' ')}\n${r.stderr}`);
    assert.match(r.stderr, /** @type {RegExp} */ (message));
  }
});

test('compare: without Playwright it cannot run', async () => {
  await assert.rejects(
    compare({ url: LOGIN_URL, snapshot: SNAPSHOT, tolerance: 0 }, { out() {}, err() {} }, { loadPlaywright: () => Promise.reject(new Error('Cannot find package')) }),
    (/** @type {any} */ e) => e instanceof CouldNotRun && /compare needs Playwright: npm install --save-dev @playwright\/test/.test(e.message),
  );
});

test('compare: a URL that answers an HTTP error cannot be checked', async () => {
  const server = createHttpServer((req, res) => { res.statusCode = 404; res.end('not here'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  try {
    const r = await run('--url', `http://127.0.0.1:${port}/login`, '--snapshot', SNAPSHOT, '--tolerance', '0');
    assert.equal(r.status, 2);
    assert.equal(r.stderr, `ui-verify: http://127.0.0.1:${port}/login answered 404\n`);
  } finally {
    server.close();
  }
});
