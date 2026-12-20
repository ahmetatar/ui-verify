// What every provider shares when it reads a design: the `#<id>` markers in layer names (PLAN.md "The snapshot",
// "Which layers"), the error for a design that does not name its elements, and the box arithmetic of `backdrop`.
// Knows no design tool.

/** A marker `#<id>`: preceded by the start or whitespace, running to whitespace or the end. */
const MARKER = /(?:^|\s)#(\S+)/g;

/** A design that does not meet the contract: a named element missing, doubled or ambiguous. */
export class DesignError extends Error {
  /** @param {string[]} problems */
  constructor(problems) {
    super(problems.join('\n'));
    this.name = 'DesignError';
    this.problems = problems;
  }
}

/** @param {string} name @returns {string[]} the ids the layer name marks */
export const markersIn = (name) => [...name.matchAll(MARKER)].map((m) => m[1]);

/** @param {number} n rounded to 2 decimals, which hides a design tool's float noise */
export const round = (n) => Math.round(n * 100) / 100;

/**
 * The layer each id marks among the visible layers of a frame.
 * @template {{ id: string, name: string }} Layer
 * @param {Iterable<Layer>} layers the frame's visible layers, the frame itself left out
 * @param {string[]} ids
 * @param {string} frameName for the messages
 * @returns {Map<string, Layer>}
 * @throws {DesignError} when an id marks no layer or several, or a layer asked for holds two markers
 */
export function findMarked(layers, ids, frameName) {
  /** @type {Map<string, Layer[]>} */
  const found = new Map(ids.map((id) => [id, []]));
  /** @type {string[]} */
  const problems = [];
  for (const layer of layers) {
    const marks = markersIn(layer.name);
    if (marks.length > 1 && marks.some((m) => found.has(m))) {
      problems.push(`layer "${layer.name}" (${layer.id}) holds ${marks.length} markers; a layer is one element`);
      continue;
    }
    if (marks.length === 1) found.get(marks[0])?.push(layer);
  }
  for (const [id, layers] of found) {
    if (layers.length === 0) problems.push(`no visible layer in "${frameName}" is named with #${id}`);
    if (layers.length > 1) problems.push(`#${id} names ${layers.length} layers: ${layers.map((l) => `"${l.name}" (${l.id})`).join(', ')}`);
  }
  if (problems.length > 0) throw new DesignError(problems);
  return new Map([...found].map(([id, layers]) => [id, layers[0]]));
}

/** @typedef {{ x: number, y: number, width: number, height: number }} Rect */

/** @param {Rect} a @param {Rect} b @returns {Rect | null} */
export function intersect(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** @param {Rect} outer @param {Rect} inner */
export const contains = (outer, inner) => inner.x >= outer.x && inner.y >= outer.y
  && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

/**
 * Whether a box with rounded corners of at most `r` covers `inner`: the corners cut it unless it lies within the box
 * less r on the left and right, or less r on the top and bottom.
 * @param {Rect} box @param {number} r @param {Rect} inner
 */
export function roundedCovers(box, r, inner) {
  if (!contains(box, inner)) return false;
  if (r <= 0) return true;
  const across = { x: box.x + r, y: box.y, width: box.width - 2 * r, height: box.height };
  const down = { x: box.x, y: box.y + r, width: box.width, height: box.height - 2 * r };
  return contains(across, inner) || contains(down, inner);
}
