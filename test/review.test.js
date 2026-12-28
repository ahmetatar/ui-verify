import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { writeReview } from '../src/index.js';
import { pngSize } from '../src/png.js';
import { LOGIN_URL, useBrowser } from './browser.js';

const browser = useBrowser();
const SNAPSHOT = fileURLToPath(new URL('fixtures/snapshots/login-desktop.recorded.json', import.meta.url));
const BIN = fileURLToPath(new URL('../bin/ui-verify.js', import.meta.url));

/** A design image of the frame's shape (the page itself, standing in for the design tool's render), and where to write. */
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'ui-verify-'));
  const page = await browser.page();
  const design = join(dir, 'design.png');
  writeFileSync(design, await page.screenshot());
  return { dir, page, design, out: join(dir, 'review', 'desktop.png') };
}

test('review: the design and the page side by side, written again only when one of them changes', async () => {
  const { page, design, out } = await setup();
  const options = { snapshot: SNAPSHOT, design, out };
  const first = await writeReview(page, options);
  assert.equal(first.changed, true);
  const size = /** @type {{ width: number, height: number }} */ (pngSize(readFileSync(out)));
  assert.ok(size.width > 2 * 1440 && size.height > 900, JSON.stringify(size));
  assert.deepEqual(JSON.parse(readFileSync(out.replace('.png', '.json'), 'utf8')), first.record);
  const written = statSync(out).mtimeMs;
  assert.deepEqual(await writeReview(page, options), { changed: false, record: first.record });
  assert.equal(statSync(out).mtimeMs, written);

  await page.addStyleTag({ content: 'button { background: #000000; }' });
  const second = await writeReview(page, options);
  assert.equal(second.changed, true);
  assert.notEqual(second.record.page, first.record.page);
  assert.equal(second.record.design, first.record.design);
  // An image that is not the one recorded is made again.
  writeFileSync(out, 'something else');
  assert.equal((await writeReview(page, options)).changed, true);
  await page.close();
});

test('review: another page size, another frame\'s image or no PNG is refused', async () => {
  const { dir, page, design, out } = await setup();
  await assert.rejects(writeReview(page, { snapshot: SNAPSHOT, design: SNAPSHOT, out }), /is not a PNG/);
  await assert.rejects(writeReview(page, { snapshot: SNAPSHOT, design: join(dir, 'none.png'), out }), /cannot read the design image/);
  const card = join(dir, 'card.png');
  writeFileSync(card, await page.locator('.card').screenshot());
  await assert.rejects(writeReview(page, { snapshot: SNAPSHOT, design: card, out }), /not the shape of the frame "Login \/ Desktop" \(1440×900\)/);
  await page.setViewportSize({ width: 800, height: 900 });
  await assert.rejects(writeReview(page, { snapshot: SNAPSHOT, design, out }), /the page is 800×900; the frame "Login \/ Desktop" is 1440×900/);
  assert.equal(existsSync(out), false);
  await page.close();
});

test('review: the command', async () => {
  const { page, design, out } = await setup();
  await page.close();
  const run = (/** @type {string[]} */ ...args) => spawnSync(process.execPath, [BIN, 'review', ...args], { encoding: 'utf8' });
  const args = ['--url', LOGIN_URL, '--snapshot', SNAPSHOT, '--design', design, '--out', out];
  const first = run(...args);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /^wrote .*desktop\.png and .*desktop\.json: a person has to look at it\n$/);
  assert.match(run(...args).stdout, /^unchanged .*desktop\.png/);
  const missing = run('--url', LOGIN_URL);
  assert.deepEqual([missing.status, missing.stderr], [2, 'ui-verify: review needs --snapshot, --design, --out\n']);
  assert.equal(run('--url', LOGIN_URL, '--snapshot', SNAPSHOT, '--design', SNAPSHOT, '--out', out).status, 2);
});
