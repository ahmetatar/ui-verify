// @acproof/ui-verify: the library a UI's tests call.

/**
 * @typedef {import('./snapshot/format.js').Snapshot} Snapshot
 * @typedef {import('./snapshot/format.js').SnapshotV1} SnapshotV1
 * @typedef {import('./snapshot/format.js').Source} Source
 * @typedef {import('./snapshot/format.js').Element} Element
 * @typedef {import('./layout.js').Finding} Finding
 * @typedef {import('./layout.js').LayoutOptions} LayoutOptions
 * @typedef {import('./defects.js').DefectOptions} DefectOptions
 */
export { SNAPSHOT_VERSION, validateSnapshot } from './snapshot/format.js';
export { checkLayout, DEFAULT_TOLERANCE, expectLayout } from './layout.js';
export { checkLayoutDefects, expectNoLayoutDefects, MIN_TARGET } from './defects.js';
