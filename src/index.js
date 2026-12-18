// @acproof/ui-verify: the library a UI's tests call. expectLayout and expectNoLayoutDefects arrive in phase 2
// (PLAN.md); until then it exports the snapshot format.

/**
 * @typedef {import('./snapshot/format.js').Snapshot} Snapshot
 * @typedef {import('./snapshot/format.js').Element} Element
 */
export { SNAPSHOT_VERSION, validateSnapshot } from './snapshot/format.js';
