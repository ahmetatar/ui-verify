import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  assert.deepEqual(Object.keys(mod).sort(), ['DEFAULT_TOLERANCE', 'MIN_TARGET', 'SNAPSHOT_VERSION', 'checkLayout', 'checkLayoutDefects', 'expectLayout', 'expectNoLayoutDefects', 'validateSnapshot']);
});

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
  const file = tempFile(JSON.stringify({ ...JSON.parse(readFileSync(SNAPSHOT, 'utf8')), version: 2, extra: true }));
  const r = run('check', SNAPSHOT, file);
  assert.equal(r.status, 1);
  const [head, ...problems] = r.stderr.trimEnd().split('\n');
  assert.equal(head, `invalid ${file}`);
  assert.deepEqual(problems.sort(), ['  $.extra: is not part of the format', '  $.version: must be 1']);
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
  assert.equal(r.out, `wrote ${out}: 8 elements from "Login / Desktop" (1440×900)\n`);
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
  const r = run('figma', 'image');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown command "figma image"/);
});
