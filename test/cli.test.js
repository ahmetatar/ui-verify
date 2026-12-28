import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { main } from '../src/cli.js';

const BIN = fileURLToPath(new URL('../bin/ui-verify.js', import.meta.url));
const PKG = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

/** @param {...string} args */
const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });

test('--version prints the version in package.json', () => {
  const r = run('--version');
  assert.equal(r.status, 0);
  assert.equal(r.stdout, `${PKG.version}\n`);
});

test('--help prints the usage and exits 0', () => {
  const r = run('--help');
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^Usage: ui-verify <command>/);
  assert.match(r.stdout, /0 pass, 1 fail, 2 could not run, 3 inconclusive/);
});

test('no command prints the usage and exits 2', () => {
  const r = run();
  assert.equal(r.status, 2);
  assert.match(r.stdout, /^Usage: ui-verify/);
});

test('an unknown command names it and exits 2', () => {
  const r = run('frobnicate');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown command "frobnicate"/);
});

test('an unknown option names it and exits 2', () => {
  const r = run('--nope');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--nope/);
});

test('the package entry point loads', async () => {
  const mod = await import('@acproof/ui-verify');
  assert.deepEqual(Object.keys(mod).sort(), ['DEFAULT_TOLERANCE', 'MIN_TARGET', 'SNAPSHOT_VERSION', 'checkLayout', 'checkLayoutDefects', 'expectLayout', 'expectNoLayoutDefects', 'validateSnapshot', 'writeReview']);
});

/** What a snapshot command says above the layers no element stands for. */
const NOT_IN_IT = 'not in the snapshot, so no test of it checks them (name each layer with #<id>, or say why not):\n';

// check

const SNAPSHOT = fileURLToPath(new URL('fixtures/snapshots/login-desktop.json', import.meta.url));

/** @param {string} content @returns {string} a temporary file holding it */
const tempFile = (content) => {
  const dir = mkdtempSync(join(tmpdir(), 'ui-verify-'));
  const file = join(dir, 'snapshot.json');
  writeFileSync(file, content);
  return file;
};

test('check: a valid snapshot exits 0', () => {
  const r = run('check', SNAPSHOT);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, `ok ${SNAPSHOT}\n`);
});

test('check: an invalid snapshot exits 1 with every problem', () => {
  const file = tempFile(JSON.stringify({ ...JSON.parse(readFileSync(SNAPSHOT, 'utf8')), version: 4, extra: true }));
  const r = run('check', SNAPSHOT, file);
  assert.equal(r.status, 1);
  const [head, ...problems] = r.stderr.trimEnd().split('\n');
  assert.equal(head, `invalid ${file}`);
  assert.deepEqual(problems.sort(), ['  $.extra: is not part of the format', '  $.version: must be 3']);
  assert.equal(r.stdout, `ok ${SNAPSHOT}\n`);
});

test('check: a missing file or one that is not JSON exits 1', () => {
  const notJson = tempFile('{ nope');
  const r = run('check', '/no/such/snapshot.json', notJson);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^invalid \/no\/such\/snapshot\.json\n {2}no such file\n/);
  assert.match(r.stderr, new RegExp(`invalid ${notJson}\\n {2}\\S`));
});

test('check: no file exits 2', () => {
  assert.equal(run('check').status, 2);
});

// figma snapshot, with Figma replaced by a recorded response

const NODES = readFileSync(new URL('fixtures/figma/login-desktop.nodes.json', import.meta.url), 'utf8');
const NOW = () => new Date('2026-12-18T09:00:00.456Z');

/**
 * Runs main() against a fake Figma.
 * @param {string[]} argv
 * @param {{ status?: number, body?: string, headers?: Record<string, string>, token?: string | null, throws?: Error }} [figma]
 */
async function snapshot(argv, figma = {}) {
  /** @type {{ url: string, headers: any }[]} */
  const calls = [];
  /** @type {typeof fetch} */
  const fakeFetch = async (url, init) => {
    calls.push({ url: String(url), headers: init?.headers });
    if (figma.throws) throw figma.throws;
    return new Response(figma.body ?? NODES, { status: figma.status ?? 200, headers: figma.headers });
  };
  let out = '';
  let err = '';
  const code = await main(['figma', 'snapshot', ...argv], { out: (t) => { out += t; }, err: (t) => { err += t; } }, {
    fetch: fakeFetch,
    env: figma.token === null ? {} : { FIGMA_TOKEN: figma.token ?? 'figd_test' },
    now: NOW,
  });
  return { code, out, err, calls };
}

const outFile = () => join(mkdtempSync(join(tmpdir(), 'ui-verify-')), 'design', 'login.json');
const ALL = ['--file', 'AbC123', '--node', '12-1', '--ids', 'login-card,login-title,email-field,login-button,footer-links,hero-image,promo-badge,legal-text'];

test('figma snapshot: writes the snapshot, asking Figma for the frame with the token', async () => {
  const out = outFile();
  const r = await snapshot([...ALL, '--out', out]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.calls, [{ url: 'https://api.figma.com/v1/files/AbC123/nodes?ids=12%3A1', headers: { 'X-Figma-Token': 'figd_test' } }]);
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), JSON.parse(readFileSync(SNAPSHOT, 'utf8')));
  assert.equal(r.out, `wrote ${out}: 8 elements from "Login / Desktop" (1440×900)\n${NOT_IN_IT}  text "Forgot" (12:41)\n  text "Sign up" (12:42)\n`);
});

const RECORDED = readFileSync(new URL('fixtures/figma/login-desktop.recorded.nodes.json', import.meta.url), 'utf8');
const TOKENS = fileURLToPath(new URL('fixtures/tokens/login.tokens.json', import.meta.url));
const RECORDED_IDS = ['--file', 'Az2U56YXCbfdgvOud3JvQf', '--node', '1:2', '--ids', 'login-card,login-title,email-field,login-button,footer-links,hero-image,promo-badge,legal-text'];

test('figma snapshot --tokens: names the colors one token names, and lists the ones it leaves', async () => {
  const out = outFile();
  const r = await snapshot([...RECORDED_IDS, '--tokens', TOKENS, '--out', out], { body: RECORDED });
  assert.equal(r.code, 0, r.err);
  const written = JSON.parse(readFileSync(out, 'utf8'));
  assert.deepEqual(written.elements['login-button'].fill, { value: '#1F6FEB', variableId: 'VariableID:1:11', token: 'color.accent.default' });
  assert.deepEqual(written.elements['email-field'].text.color, { value: '#6B7280' });
  assert.match(r.out, /token names: 10\n {2}login-card fill #FFFFFF: color.white \(value\)\n/);
  assert.match(r.out, /login-button fill #1F6FEB: color.accent.default \(variable id\)/);
  assert.equal(r.err, 'ui-verify: colors to look at:\n  email-field text.color #6B7280: 2 tokens hold it (color.gray.500, color.text.muted); no name\n');
  // Without --tokens nothing is named.
  const plain = outFile();
  await snapshot([...RECORDED_IDS, '--out', plain], { body: RECORDED });
  assert.equal(JSON.parse(readFileSync(plain, 'utf8')).elements['login-button'].fill.token, undefined);
});

test('figma snapshot --tokens: a file it cannot read exits 2 before asking Figma', async () => {
  const missing = await snapshot([...RECORDED_IDS, '--tokens', '/no/such.json', '--out', outFile()]);
  assert.equal(missing.code, 2);
  assert.match(missing.err, /cannot read \/no\/such\.json: ENOENT/);
  const broken = await snapshot([...RECORDED_IDS, '--tokens', tempFile('{"a": {"$type": "color", "$value": "{b}"}}'), '--out', outFile()]);
  assert.equal(broken.code, 2);
  assert.equal(broken.err, 'ui-verify: the tokens file cannot be read:\n  a: names {b}, which is not a token\n');
  const notJson = await snapshot([...RECORDED_IDS, '--tokens', tempFile('{'), '--out', outFile()]);
  assert.equal(notJson.code, 2);
  assert.equal([missing, broken, notJson].flatMap((r) => r.calls).length, 0);
});

test('figma snapshot --tokens --mode: reads the mode of a per-mode file; without --tokens or a mode name exits 2', async () => {
  const MODES = fileURLToPath(new URL('fixtures/tokens/login.modes.tokens.json', import.meta.url));
  const out = outFile();
  const r = await snapshot([...RECORDED_IDS, '--tokens', MODES, '--mode', 'light', '--out', out], { body: RECORDED });
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).elements['login-button'].fill.token, 'color.accent.default');
  assert.match(r.out, /token names: 1\n {2}login-button fill #1F6FEB: color.accent.default \(variable id\)\n/);

  const noMode = await snapshot([...RECORDED_IDS, '--tokens', MODES, '--out', outFile()]);
  assert.equal(noMode.code, 2);
  assert.equal(noMode.err, 'ui-verify: the tokens file cannot be read:\n  4 tokens give a color per mode (light, dark): choose one with --mode\n');
  const noTokens = await snapshot([...RECORDED_IDS, '--mode', 'light', '--out', outFile()]);
  assert.equal(noTokens.code, 2);
  assert.equal(noTokens.err, 'ui-verify: --mode needs --tokens\n');
  const empty = await snapshot([...RECORDED_IDS, '--tokens', MODES, '--mode', '', '--out', outFile()]);
  assert.equal(empty.code, 2);
  assert.equal(empty.err, 'ui-verify: --mode needs a mode name\n');
  assert.equal([noMode, noTokens, empty].flatMap((r) => r.calls).length, 0);
});

test('figma snapshot: a missing layer exits 1 and writes nothing', async () => {
  const out = outFile();
  const r = await snapshot(['--file', 'AbC123', '--node', '12:1', '--ids', 'login-card,signup-link', '--out', out]);
  assert.equal(r.code, 1);
  assert.match(r.err, /no visible layer in "Login \/ Desktop" is named with #signup-link/);
  assert.equal(existsSync(out), false);
});

test('figma snapshot: no token exits 2 without calling Figma', async () => {
  const r = await snapshot([...ALL, '--out', outFile()], { token: null });
  assert.equal(r.code, 2);
  assert.match(r.err, /FIGMA_TOKEN is not set/);
  assert.equal(r.calls.length, 0);
});

const ERRORS = JSON.parse(readFileSync(new URL('fixtures/figma/errors.recorded.json', import.meta.url), 'utf8'));

test('figma snapshot: Figma\'s recorded errors exit 2 with its reason and a hint', async () => {
  const cases = [
    [ERRORS.badToken, 'Figma answered 403 (Invalid token): the token is invalid, expired, or lacks the file_content:read scope, or cannot open this file'],
    [ERRORS.unknownFile, 'Figma answered 404 (Not found): no such file; check the file key'],
    [ERRORS.malformedNodeId, 'Figma answered 400 (ID abc is not a valid node_id): check the file key and node id'],
    [{ status: 200, body: JSON.stringify({ name: 'Untitled', version: '1', nodes: ERRORS.unknownNode.nodes }) }, 'the file has no node 12:1; check --node'],
  ];
  for (const [figma, message] of cases) {
    const out = outFile();
    const r = await snapshot([...ALL, '--out', out], figma);
    assert.equal(r.code, 2, message);
    assert.equal(r.err, `ui-verify: ${message}\n`);
    assert.equal(existsSync(out), false);
  }
});

test('figma snapshot: rate limits, other answers and network errors exit 2 with a reason', async () => {
  const cases = [
    [ERRORS.rateLimited, 'Figma answered 429 (Rate limit exceeded): rate limited; retry after 390521 seconds; plan tier starter; limit type high'],
    [{ status: 429, body: '' }, 'Figma answered 429: rate limited; retry after a while (Figma sent no Retry-After)'],
    [{ status: 500, body: 'upstream exploded' }, 'Figma answered 500 (upstream exploded)'],
    [{ status: 502, body: '' }, 'Figma answered 502'],
    [{ body: '<html>' }, 'Figma answered with something that is not JSON'],
    [{ throws: new TypeError('fetch failed') }, 'could not reach Figma: fetch failed'],
  ];
  for (const [figma, message] of cases) {
    const r = await snapshot([...ALL, '--out', outFile()], /** @type {any} */ (figma));
    assert.equal(r.code, 2, String(message));
    assert.equal(r.err, `ui-verify: ${message}\n`);
  }
});

test('figma snapshot: missing options, bad ids and unknown options exit 2', async () => {
  const missing = await snapshot(['--file', 'AbC123']);
  assert.equal(missing.code, 2);
  assert.match(missing.err, /figma snapshot needs --node, --ids, --out/);
  const hash = await snapshot(['--file', 'k', '--node', '1:1', '--ids', '#login-button', '--out', outFile()]);
  assert.equal(hash.code, 2);
  assert.match(hash.err, /an id holds whitespace or #: #login-button/);
  const empty = await snapshot(['--file', 'k', '--node', '1:1', '--ids', ' , ', '--out', outFile()]);
  assert.equal(empty.code, 2);
  const unknown = await snapshot([...ALL, '--out', outFile(), '--theme', 't.json']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.err, /--theme/);
  assert.equal(unknown.calls.length, 0);
});

test('figma: an unknown subcommand exits 2', () => {
  const r = run('figma', 'export');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown command "figma export"/);
});

// figma image, with Figma replaced by answers shaped as its docs give them (GET image, file endpoints): no image
// call has been recorded, since Figma rate-limited the test file (PLAN.md "Open").

/** @param {Buffer} bytes @returns {number} PNG's CRC-32 (zlib.crc32 needs Node 20.15) */
function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

/** @param {number} width @param {number} height @returns {Buffer} a real PNG, white, 8-bit RGB */
function makePng(width, height) {
  /** @param {string} type @param {Buffer} data */
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((1 + width * 3) * height, 0xff);
  for (let y = 0; y < height; y++) rows[y * (1 + width * 3)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const PNG = makePng(3, 2);
const IMAGE_URL = 'https://figma-alpha-api.s3.us-west-2.amazonaws.com/images/abc';

/**
 * Runs main() against a fake Figma: the API answers `api`, the image URL answers `download`.
 * @param {string[]} argv
 * @param {{ api?: { status?: number, body?: string, headers?: Record<string, string> },
 *   download?: { status?: number, body?: Uint8Array | string } | { throws: Error }, token?: string | null }} [figma]
 */
async function image(argv, figma = {}) {
  /** @type {{ url: string, headers: any }[]} */
  const calls = [];
  /** @type {typeof fetch} */
  const fakeFetch = async (url, init) => {
    calls.push({ url: String(url), headers: init?.headers });
    if (String(url).startsWith('https://api.figma.com/')) {
      const api = figma.api ?? {};
      return new Response(api.body ?? JSON.stringify({ err: null, images: { '12:1': IMAGE_URL } }), { status: api.status ?? 200, headers: api.headers });
    }
    const download = figma.download ?? {};
    if ('throws' in download) throw download.throws;
    return new Response(/** @type {BodyInit} */ (download.body ?? PNG), { status: download.status ?? 200 });
  };
  let out = '';
  let err = '';
  const code = await main(['figma', 'image', ...argv], { out: (t) => { out += t; }, err: (t) => { err += t; } }, {
    fetch: fakeFetch,
    env: figma.token === null ? {} : { FIGMA_TOKEN: figma.token ?? 'figd_test' },
  });
  return { code, out, err, calls };
}

const pngOut = () => join(mkdtempSync(join(tmpdir(), 'ui-verify-')), 'design', 'login.png');
const FRAME = ['--file', 'AbC123', '--node', '12-1'];

test('figma image: writes the PNG Figma renders of the node\'s own box, sending the token to Figma only', async () => {
  const out = pngOut();
  const r = await image([...FRAME, '--out', out]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, `wrote ${out}: node 12:1 at scale 1, 3×2 px\n`);
  assert.deepEqual(readFileSync(out), PNG);
  assert.deepEqual(r.calls, [
    { url: 'https://api.figma.com/v1/images/AbC123?ids=12%3A1&scale=1&format=png&use_absolute_bounds=true', headers: { 'X-Figma-Token': 'figd_test' } },
    { url: IMAGE_URL, headers: undefined },
  ]);
});

test('figma image: --scale is passed on, from 0.01 to 4; outside that exits 2 without calling Figma', async () => {
  const r = await image([...FRAME, '--scale', '2', '--out', pngOut()]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.calls[0].url, /&scale=2&/);
  assert.match(r.out, /at scale 2, 3×2 px/);
  for (const scale of ['0', '4.5', 'big', '', '-1']) {
    const bad = await image([...FRAME, `--scale=${scale}`, '--out', pngOut()]);
    assert.equal(bad.code, 2, scale);
    assert.match(bad.err, /--scale takes a number from 0\.01 to 4/);
    assert.equal(bad.calls.length, 0);
  }
  for (const scale of ['0.01', '4']) assert.equal((await image([...FRAME, '--scale', scale, '--out', pngOut()])).code, 0, scale);
});

test('figma image: a node Figma could not render exits 2 and writes nothing', async () => {
  const out = pngOut();
  const r = await image([...FRAME, '--out', out], { api: { body: JSON.stringify({ err: null, images: { '12:1': null } }) } });
  assert.equal(r.code, 2);
  assert.match(r.err, /Figma rendered no image of node 12:1: the file has no such node, or it is hidden or draws nothing/);
  assert.equal(existsSync(out), false);
  assert.equal(r.calls.length, 1);
  const failed = await image([...FRAME, '--out', out], { api: { body: JSON.stringify({ err: 'Render timeout', images: {} }) } });
  assert.equal(failed.code, 2);
  assert.match(failed.err, /Figma could not render: Render timeout/);
});

test('figma image: Figma\'s errors, no token and a failed download exit 2 with a reason, writing nothing', async () => {
  const cases = /** @type {[Parameters<typeof image>[1], RegExp][]} */ ([
    [{ api: ERRORS.badToken }, /Figma answered 403 \(Invalid token\): the token is invalid/],
    [{ api: ERRORS.rateLimited }, /Figma answered 429 \(Rate limit exceeded\): rate limited; retry after 390521 seconds/],
    [{ api: { status: 500, body: '{"status":500,"err":"Unexpected rendering error"}' } }, /Figma answered 500 \(Unexpected rendering error\)/],
    [{ token: null }, /FIGMA_TOKEN is not set/],
    [{ download: { status: 403 } }, /could not download the image Figma rendered: it answered 403/],
    [{ download: { throws: new TypeError('fetch failed') } }, /could not download the image Figma rendered: fetch failed/],
    [{ download: { body: '<Error>AccessDenied</Error>' } }, /the image Figma rendered is not a PNG/],
  ]);
  for (const [figma, message] of cases) {
    const out = pngOut();
    const r = await image([...FRAME, '--out', out], figma);
    assert.equal(r.code, 2, message.source);
    assert.match(r.err, message);
    assert.equal(existsSync(out), false, message.source);
  }
});

test('figma image: missing options and unknown options exit 2', async () => {
  const missing = await image(['--file', 'AbC123']);
  assert.equal(missing.code, 2);
  assert.match(missing.err, /figma image needs --node, --out/);
  const unknown = await image([...FRAME, '--out', pngOut(), '--format', 'svg']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.err, /--format/);
  assert.equal(unknown.calls.length, 0);
});

// penpot snapshot, with Penpot replaced by a page written by hand from its source (test/fixtures/penpot/README.md)

const PAGE = readFileSync(new URL('fixtures/penpot/login-desktop.page.json', import.meta.url), 'utf8');
const PENPOT_SNAPSHOT = JSON.parse(readFileSync(new URL('fixtures/snapshots/penpot-login-desktop.json', import.meta.url), 'utf8'));
const PENPOT_ERRORS = JSON.parse(readFileSync(new URL('fixtures/penpot/errors.recorded.json', import.meta.url), 'utf8'));
const FILE_ID = 'f0000000-0000-4000-8000-000000000001';
const PAGE_ID = 'a0000000-0000-4000-8000-000000001000';
const BOARD_ID = 'a0000000-0000-4000-8000-000000000001';
const PENPOT_IDS = ['--ids', 'login-card,login-title,email-field,login-button,footer-links,hero-image,promo-badge,legal-text'];
const LINK = `https://design.penpot.app/?screen=workspace&team-id=t&file-id=${FILE_ID}&page-id=${PAGE_ID}&board-id=${BOARD_ID}`;

/**
 * Runs main() against a fake Penpot.
 * @param {string[]} argv
 * @param {{ status?: number, body?: string, headers?: Record<string, string>, token?: string | null, throws?: Error,
 *   env?: Record<string, string> }} [penpot]
 */
async function penpotSnapshot(argv, penpot = {}) {
  /** @type {{ url: string, init: any }[]} */
  const calls = [];
  /** @type {typeof fetch} */
  const fakeFetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (penpot.throws) throw penpot.throws;
    return new Response(penpot.body ?? PAGE, { status: penpot.status ?? 200, headers: penpot.headers });
  };
  let out = '';
  let err = '';
  const code = await main(['penpot', 'snapshot', ...argv], { out: (t) => { out += t; }, err: (t) => { err += t; } }, {
    fetch: fakeFetch,
    env: { ...(penpot.token === null ? {} : { PENPOT_TOKEN: penpot.token ?? 'pp_test' }), ...penpot.env },
    now: NOW,
  });
  return { code, out, err, calls };
}

test('penpot snapshot --link: asks the linked instance for the board with the token and writes the snapshot', async () => {
  const out = outFile();
  const r = await penpotSnapshot(['--link', LINK, ...PENPOT_IDS, '--out', out]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.calls.map(({ url, init }) => ({ url, method: init.method, headers: init.headers, body: JSON.parse(init.body) })), [{
    url: 'https://design.penpot.app/api/main/methods/get-page',
    method: 'POST',
    headers: { Authorization: 'Token pp_test', Accept: 'application/json', 'Content-Type': 'application/json', 'X-Client': 'ui-verify' },
    body: { fileId: FILE_ID, pageId: PAGE_ID, objectId: BOARD_ID },
  }]);
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), PENPOT_SNAPSHOT);
  assert.equal(r.out, `wrote ${out}: 8 elements from "Login / Desktop" (1440×900)\n${NOT_IN_IT}${PENPOT_SNAPSHOT.uncovered.map((/** @type {any} */ u) => `  text ${JSON.stringify(u.name)} (${u.nodeId})\n`).join('')}`);
});

test('penpot snapshot --file --page --board: asks PENPOT_URL, else design.penpot.app', async () => {
  const ids = ['--file', FILE_ID, '--page', PAGE_ID, '--board', BOARD_ID, ...PENPOT_IDS];
  const own = await penpotSnapshot([...ids, '--out', outFile()], { env: { PENPOT_URL: 'https://penpot.example.com/' } });
  assert.equal(own.code, 0, own.err);
  assert.equal(own.calls[0].url, 'https://penpot.example.com/api/main/methods/get-page');
  const cloud = await penpotSnapshot([...ids, '--out', outFile()]);
  assert.equal(cloud.calls[0].url, 'https://design.penpot.app/api/main/methods/get-page');
});

test('penpot snapshot: a missing layer exits 1 and writes nothing', async () => {
  const out = outFile();
  const r = await penpotSnapshot(['--link', LINK, '--ids', 'login-card,signup-link', '--out', out]);
  assert.equal(r.code, 1);
  assert.equal(r.err, 'ui-verify: the design does not name the elements:\n  no visible layer in "Login / Desktop" is named with #signup-link\n');
  assert.equal(existsSync(out), false);
});

test('penpot snapshot: no token exits 2 without calling Penpot', async () => {
  const r = await penpotSnapshot(['--link', LINK, ...PENPOT_IDS, '--out', outFile()], { token: null });
  assert.equal(r.code, 2);
  assert.match(r.err, /PENPOT_TOKEN is not set/);
  assert.equal(r.calls.length, 0);
});

test('penpot snapshot: Penpot\'s errors, a page without the board, and network errors exit 2 with a reason', async () => {
  const cases = [
    [PENPOT_ERRORS.badToken, 'Penpot answered 401 (authentication-required: authentication required for this endpoint): the token is missing, invalid or expired; make one in Penpot under Your account > Integrations'],
    [PENPOT_ERRORS.unknownFile, 'Penpot answered 404 (object-not-found: database object not found): no such file, or the token\'s account cannot see it; check the file id'],
    [PENPOT_ERRORS.malformedId, 'Penpot answered 400 (params-validation: invalid params for get-page (file-id)): check the file, page and board ids'],
    [PENPOT_ERRORS.unknownPage, `the page has no board ${BOARD_ID}; check the page and board ids`],
    [PENPOT_ERRORS.unknownBoard, `the page has no board ${BOARD_ID}; check the page and board ids`],
    [{ status: 429, body: '{"type":"rate-limit","code":"request-blocked"}', headers: { 'retry-after': '60' } }, 'Penpot answered 429 (request-blocked): rate limited; retry after 60 seconds'],
    [{ status: 502, body: '' }, 'Penpot answered 502'],
    [{ body: '<html>' }, 'Penpot answered with something that is not JSON'],
    [{ throws: new TypeError('fetch failed') }, 'could not reach Penpot at https://design.penpot.app: fetch failed'],
  ];
  for (const [penpot, message] of cases) {
    const out = outFile();
    const r = await penpotSnapshot(['--link', LINK, ...PENPOT_IDS, '--out', out], /** @type {any} */ (penpot));
    assert.equal(r.code, 2, String(message));
    assert.equal(r.err, `ui-verify: ${message}\n`);
    assert.equal(existsSync(out), false);
  }
});

test('penpot snapshot: a link without one board, ids that are no UUIDs and missing options exit 2 before asking', async () => {
  const cases = [
    [['--link', LINK.replace(/&board-id=.*/, ''), ...PENPOT_IDS, '--out', 'x.json'], /--link names 0 boards; select the one board/],
    [['--link', `${LINK}&board-id=${BOARD_ID.replace(/1$/, '2')}`, ...PENPOT_IDS, '--out', 'x.json'], /--link names 2 boards/],
    [['--link', `https://design.penpot.app/?screen=workspace&board-id=${BOARD_ID}`, ...PENPOT_IDS, '--out', 'x.json'], /--link has no file-id or page-id/],
    [['--link', 'nope', ...PENPOT_IDS, '--out', 'x.json'], /--link is not a URL: "nope"/],
    [['--link', LINK, '--file', FILE_ID, ...PENPOT_IDS, '--out', 'x.json'], /takes --link or --file, --page and --board, not both/],
    [['--file', 'AbC123', '--page', PAGE_ID, '--board', '1:2', ...PENPOT_IDS, '--out', 'x.json'], /Penpot ids are UUIDs: file "AbC123", board "1:2"/],
    [['--file', FILE_ID, '--ids', 'a'], /penpot snapshot needs --page, --board, --out \(or --link/],
    [['--link', LINK, '--ids', '#a', '--out', 'x.json'], /an id holds whitespace or #: #a/],
  ];
  for (const [argv, message] of cases) {
    const r = await penpotSnapshot(/** @type {string[]} */ (argv));
    assert.equal(r.code, 2, String(message));
    assert.match(r.err, /** @type {RegExp} */ (message));
    assert.equal(r.calls.length, 0);
  }
});

test('penpot: an unknown subcommand exits 2', () => {
  const r = run('penpot', 'image');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown command "penpot image"/);
});
