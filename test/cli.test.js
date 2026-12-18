import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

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
  const mod = await import('@ahmetatar/ui-verify');
  assert.equal(typeof mod, 'object');
});
