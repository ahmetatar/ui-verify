// ui-verify review: the design and the running page side by side in one PNG, for a person to approve. Never a pass or
// fail. A record beside it holds the hashes of what it shows, so while neither side changes the file stays as it is
// and nobody is asked to look again.

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pngSize } from './png.js';
import { validateSnapshot } from './snapshot/format.js';

/**
 * @typedef {{ version: 1, snapshot: string, design: string, page: string, image: string }} ReviewRecord sha256 of the
 *   snapshot file, the design's PNG, the page's screenshot and the side by side image
 * @typedef {{ snapshot: string, design: string, out: string }} ReviewOptions paths: the snapshot, the design tool's
 *   render of the same frame, and the image to write
 */

/** The review cannot be made: a file missing or wrong, a page of another size. */
export class ReviewError extends Error {}

/** @param {string | Uint8Array} data */
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** @param {string} out the image's path @returns {string} its record's */
export const recordPath = (out) => out.replace(/\.png$/i, '.json');

/**
 * @param {string} path @param {string} what
 * @returns {Promise<Buffer>}
 */
async function read(path, what) {
  try {
    return await readFile(path);
  } catch (error) {
    throw new ReviewError(`cannot read the ${what} ${path}: ${/** @type {Error} */ (error).message}`);
  }
}

/**
 * Writes the design and the page, as it is now, side by side. The page's viewport must be the frame's size.
 * @param {import('@playwright/test').Page} page
 * @param {ReviewOptions} options
 * @returns {Promise<{ changed: boolean, record: ReviewRecord }>} changed: false when the image there already shows
 *   exactly this, and was left alone
 * @throws {ReviewError}
 */
export async function writeReview(page, { snapshot: snapshotPath, design: designPath, out }) {
  if (!/\.png$/i.test(out)) throw new ReviewError(`the image is a PNG; ${out} does not end in .png`);
  const snapshotFile = await read(snapshotPath, 'snapshot');
  /** @type {import('./snapshot/format.js').Snapshot} */
  let snapshot;
  try {
    snapshot = JSON.parse(snapshotFile.toString('utf8'));
  } catch (error) {
    throw new ReviewError(`${snapshotPath} is not JSON: ${/** @type {Error} */ (error).message}`);
  }
  const errors = validateSnapshot(snapshot);
  if (errors.length > 0) throw new ReviewError(`${snapshotPath} is not a valid snapshot:\n  ${errors.join('\n  ')}`);
  const { name, width, height } = snapshot.frame;

  const design = await read(designPath, 'design image');
  const size = pngSize(design);
  if (!size) throw new ReviewError(`the design image ${designPath} is not a PNG`);
  // At any scale, but of this frame: its proportions, give or take the pixel a render rounds to.
  if (Math.abs(size.height - (size.width * height) / width) > 1 + size.width / width) {
    throw new ReviewError(`the design image ${designPath} is ${size.width}×${size.height}px, not the shape of the frame "${name}" (${width}×${height}): export that frame`);
  }
  const viewport = page.viewportSize();
  if (!viewport || viewport.width !== Math.round(width) || viewport.height !== Math.round(height)) {
    throw new ReviewError(`the page is ${viewport ? `${viewport.width}×${viewport.height}` : 'of no fixed size'}; the frame "${name}" is ${width}×${height}: set the viewport to it`);
  }
  await page.evaluate(async () => { await document.fonts.ready; });
  const shot = await page.screenshot({ animations: 'disabled', scale: 'css' });

  const now = { snapshot: sha256(snapshotFile), design: sha256(design), page: sha256(shot) };
  const before = await readRecord(out);
  if (before && before.snapshot === now.snapshot && before.design === now.design && before.page === now.page) return { changed: false, record: before };

  const image = await sideBySide(page, { name, width, height, design, shot });
  /** @type {ReviewRecord} */
  const record = { version: 1, ...now, image: sha256(image) };
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, image);
  await writeFile(recordPath(out), `${JSON.stringify(record, null, 2)}\n`);
  return { changed: true, record };
}

/**
 * The record of the image at `out`, or null when there is none that still describes it.
 * @param {string} out @returns {Promise<ReviewRecord | null>}
 */
async function readRecord(out) {
  try {
    const record = JSON.parse(await readFile(recordPath(out), 'utf8'));
    return record?.version === 1 && record.image === sha256(await readFile(out)) ? record : null;
  } catch {
    return null;
  }
}

/**
 * @param {import('@playwright/test').Page} page its browser draws the image, in a page of its own
 * @param {{ name: string, width: number, height: number, design: Uint8Array, shot: Uint8Array }} what
 * @returns {Promise<Buffer>}
 */
async function sideBySide(page, { name, width, height, design, shot }) {
  // A context made by browser.newPage() takes no second page; a persistent context has no browser to ask.
  const browser = page.context().browser();
  const canvas = await (browser ? browser.newPage() : page.context().newPage());
  try {
    const url = (/** @type {Uint8Array} */ png) => `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
    await canvas.setContent(`<!doctype html><style>
      body { margin: 0; width: max-content; background: #E5E7EB; font: 600 16px/24px sans-serif; color: #111827; }
      main { display: flex; gap: 24px; padding: 16px 24px 24px; }
      figure { margin: 0; } figcaption { margin-bottom: 8px; }
      img { display: block; width: ${width}px; height: ${height}px; background: #FFFFFF; }
    </style><main><figure><figcaption></figcaption><img></figure><figure><figcaption></figcaption><img></figure></main>`);
    await canvas.evaluate(async ({ captions, images }) => {
      document.querySelectorAll('figcaption').forEach((c, i) => { c.textContent = captions[i]; });
      await Promise.all([...document.querySelectorAll('img')].map((img, i) => {
        img.src = images[i];
        return img.decode();
      }));
    }, { captions: [`Design: ${name}`, 'Page'], images: [url(design), url(shot)] });
    return await canvas.locator('body').screenshot({ scale: 'css' });
  } finally {
    await canvas.close();
  }
}
