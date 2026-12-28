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

/** Whether `b` shows inside `a`; a line has no height or no width. @param {Rect} a @param {Rect} b */
export const touches = (a, b) => b.x < a.x + a.width && b.x + b.width > a.x - (b.width === 0 ? 1 : 0)
  && b.y < a.y + a.height && b.y + b.height > a.y - (b.height === 0 ? 1 : 0);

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

/**
 * A layer as the coverage reads it, whatever the design tool. Only visible layers, inside the frame and its clips.
 * `paintsBox`: it paints its own box (a fill, a stroke, a shadow), so it is more than the graphics in it.
 * `component`: the component it is an instance of.
 * @typedef {{ id: string, name: string, kind: 'text' | 'image' | 'graphic' | 'other', paintsBox: boolean,
 *   component?: string, children: CoverLayer[] }} CoverLayer
 */

/**
 * The visible texts, images and graphics of a frame that no named layer stands for. A named layer stands for itself;
 * for its text when it holds exactly one (the snapshot has that text's style); and for its graphics when it is the
 * graphic (an icon: nothing but graphics, and no paint of its own). It does not stand for whatever else it contains: a
 * named card says nothing about an unnamed title in it. Graphics that belong together (an icon's paths) are one entry,
 * the outermost layer that holds only them.
 *
 * Of several instances of one component beside each other (the rows of a list), only one is read: the first with a
 * named layer, else the first. The others that name nothing are its repeats.
 * @param {CoverLayer} frame @param {Set<string>} named the ids of the layers the snapshot has
 * @returns {{ uncovered: import('./format.js').Uncovered[], repeats: import('./format.js').Repeat[] }}
 */
export function coverageOf(frame, named) {
  /** @param {CoverLayer} layer @returns {CoverLayer[]} the layer and everything in it */
  const all = (layer) => [layer, ...layer.children.flatMap(all)];
  /** @param {CoverLayer} layer */
  const holdsNamed = (layer) => all(layer).some((l) => named.has(l.id));
  /** @param {CoverLayer} layer whether graphics are all it shows */
  const isGraphic = (layer) => {
    const kinds = new Set(all(layer).map((l) => l.kind));
    return kinds.has('graphic') && !kinds.has('text') && !kinds.has('image');
  };
  /** @type {Set<string>} texts a named container stands for */
  const read = new Set();
  /** @type {import('./format.js').Repeat[]} */
  const repeats = [];

  /** @param {CoverLayer} layer @returns {import('./format.js').Uncovered[]} */
  const visit = (layer) => {
    const entry = (/** @type {'text' | 'image' | 'graphic'} */ kind) => ({ nodeId: layer.id, name: layer.name, kind });
    if (named.has(layer.id)) {
      if (isGraphic(layer) && !layer.paintsBox && !layer.children.some(holdsNamed)) return [];
      const texts = all(layer).filter((l) => l.kind === 'text');
      if (texts.length === 1) read.add(texts[0].id);
      return children(layer);
    }
    if (layer.kind === 'text') return read.has(layer.id) ? [] : [entry('text')];
    if (layer !== frame && isGraphic(layer) && !holdsNamed(layer)) return [entry('graphic')];
    return [...(layer.kind === 'image' ? [entry('image')] : []), ...children(layer)];
  };

  /** @param {CoverLayer} layer */
  const children = (layer) => layer.children.flatMap((child) => {
    const same = child.component === undefined ? [child] : layer.children.filter((c) => c.component === child.component);
    const first = same.find(holdsNamed) ?? same[0];
    const before = repeats.length;
    const found = visit(child);
    if (child === first || holdsNamed(child) || found.length === 0) return found;
    repeats.length = before; // the repeats inside a repeat are part of it
    repeats.push({ nodeId: child.id, name: child.name, of: first.id });
    return [];
  });

  const uncovered = visit(frame);
  return { uncovered, repeats };
}
