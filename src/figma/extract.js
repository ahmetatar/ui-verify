// Turns a Figma "GET /v1/files/:key/nodes" response into a snapshot (PLAN.md "The snapshot"). Pure: no network, no
// clock; the caller passes both in.

import { SNAPSHOT_VERSION } from '../snapshot/format.js';

/**
 * The fields of a Figma node this module reads (see @figma/rest-api-spec, api_types.ts).
 * @typedef {{ r: number, g: number, b: number, a: number }} FigmaRGBA
 * @typedef {{ type: string, visible?: boolean, opacity?: number, color?: FigmaRGBA,
 *   boundVariables?: { color?: { id: string } } }} FigmaPaint
 * @typedef {{ x: number, y: number, width: number, height: number }} FigmaRect
 * @typedef {{ fontFamily?: string, fontWeight?: number, fontSize?: number, lineHeightPx?: number,
 *   lineHeightUnit?: string, textAutoResize?: string }} FigmaTypeStyle
 * @typedef {{ id: string, name: string, type: string, visible?: boolean, children?: FigmaNode[],
 *   absoluteBoundingBox?: FigmaRect | null, fills?: FigmaPaint[], cornerRadius?: number,
 *   rectangleCornerRadii?: number[], layoutMode?: string, layoutWrap?: string, primaryAxisAlignItems?: string,
 *   itemSpacing?: number, counterAxisSpacing?: number, paddingTop?: number, paddingRight?: number,
 *   paddingBottom?: number, paddingLeft?: number, layoutPositioning?: string, style?: FigmaTypeStyle,
 *   characterStyleOverrides?: number[], styleOverrideTable?: Record<string, unknown>,
 *   absoluteRenderBounds?: FigmaRect | null, clipsContent?: boolean, opacity?: number, blendMode?: string,
 *   rotation?: number, isMask?: boolean, strokes?: FigmaPaint[], strokeWeight?: number,
 *   effects?: { type: string, visible?: boolean }[] }} FigmaNode
 * @typedef {{ version: string, nodes: Record<string, { document: FigmaNode } | null> }} FigmaNodesResponse
 * @typedef {import('../snapshot/format.js').Snapshot} Snapshot
 * @typedef {import('../snapshot/format.js').Element} Element
 * @typedef {import('../snapshot/format.js').Color} Color
 * @typedef {import('../snapshot/format.js').Unsupported} Unsupported
 */

/** Node types that have corner radii (CornerTrait). */
const CORNER_TYPES = new Set(['FRAME', 'GROUP', 'RECTANGLE', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE']);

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

/**
 * Figma node ids are `12:34`; URLs write them `12-34`.
 * @param {string} id
 */
export const normalizeNodeId = (id) => id.replace(/^(\d+)-(\d+)$/, '$1:$2');

/** @param {string} name @returns {string[]} the ids the layer name marks */
export const markersIn = (name) => [...name.matchAll(MARKER)].map((m) => m[1]);

/** @param {number} n rounded to 2 decimals, which hides Figma's float noise */
const round = (n) => Math.round(n * 100) / 100;

/** @param {number} c a channel from 0 to 1 */
const hex2 = (c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0').toUpperCase();

/**
 * @param {FigmaRGBA} color @param {number} [opacity] the paint's opacity
 * @returns {string} #RRGGBB, or #RRGGBBAA when not opaque
 */
export function toHex({ r, g, b, a }, opacity = 1) {
  const alpha = a * opacity;
  return `#${hex2(r)}${hex2(g)}${hex2(b)}${alpha < 1 ? hex2(alpha) : ''}`;
}

/** @param {FigmaPaint} paint */
const isVisible = (paint) => paint.visible !== false && paint.opacity !== 0;

/**
 * The one color a fill list paints, as CSS can compare it.
 * @param {FigmaPaint[] | undefined} fills
 * @returns {Color | Unsupported | undefined} undefined when nothing is painted
 */
export function colorOf(fills) {
  const visible = (fills ?? []).filter(isVisible);
  if (visible.length === 0) return undefined;
  if (visible.length > 1) return { unsupported: `${visible.length} visible fills` };
  const [paint] = visible;
  if (paint.type !== 'SOLID' || !paint.color) return { unsupported: `${paint.type} fill` };
  /** @type {Color} */
  const color = { value: toHex(paint.color, paint.opacity) };
  const variableId = paint.boundVariables?.color?.id;
  if (variableId) color.variableId = variableId;
  return color;
}

/**
 * @param {FigmaNode} node
 * @returns {import('../snapshot/format.js').Radius | Unsupported | undefined}
 */
function radiusOf(node) {
  if (!CORNER_TYPES.has(node.type)) return undefined;
  const corners = node.rectangleCornerRadii;
  if (corners) {
    if (corners.length !== 4) return { unsupported: `${corners.length} corner radii` };
    const [tl, tr, br, bl] = corners.map(round);
    return tl === tr && tr === br && br === bl ? tl : [tl, tr, br, bl];
  }
  return round(node.cornerRadius ?? 0);
}

/**
 * @param {FigmaNode} node a TEXT node
 * @returns {import('../snapshot/format.js').Text | Unsupported}
 */
function textOf(node) {
  if ((node.characterStyleOverrides ?? []).some((n) => n !== 0) || Object.keys(node.styleOverrideTable ?? {}).length > 0) {
    return { unsupported: 'mixed text styles' };
  }
  const { fontFamily, fontSize, fontWeight, lineHeightPx, lineHeightUnit } = node.style ?? {};
  const normal = lineHeightUnit === 'INTRINSIC_%';
  if (!fontFamily || fontSize === undefined || fontWeight === undefined || (!normal && lineHeightPx === undefined)) {
    return { unsupported: 'text style without font family, size, weight or line height' };
  }
  /** @type {import('../snapshot/format.js').Text} */
  const text = { fontFamily, fontSize: round(fontSize), fontWeight, lineHeight: normal ? 'normal' : round(lineHeightPx ?? 0) };
  const color = colorOf(node.fills);
  if (color) text.color = color;
  return text;
}

/**
 * @param {FigmaNode} node
 * @returns {import('../snapshot/format.js').Layout | Unsupported | undefined}
 */
function layoutOf(node) {
  const mode = node.layoutMode;
  if (!mode || mode === 'NONE') return undefined;
  if (mode !== 'HORIZONTAL' && mode !== 'VERTICAL') return { unsupported: `${mode} layout` };
  const { paddingTop: t = 0, paddingRight: r = 0, paddingBottom: b = 0, paddingLeft: l = 0 } = node;
  /** @type {import('../snapshot/format.js').Layout} */
  const layout = { mode, padding: [round(t), round(r), round(b), round(l)] };
  // A gap shows only between two laid-out children; with one, any gap draws the same, so none is recorded.
  // SPACE_BETWEEN spreads the children: the gap follows the width, so there is no fixed gap to compare.
  const laidOut = (node.children ?? []).filter((c) => c.visible !== false && c.layoutPositioning !== 'ABSOLUTE');
  if (laidOut.length >= 2) {
    if (node.primaryAxisAlignItems !== 'SPACE_BETWEEN') layout.gap = round(node.itemSpacing ?? 0);
    if (node.layoutWrap === 'WRAP') layout.crossGap = round(node.counterAxisSpacing ?? 0);
  }
  return layout;
}

/** Node types whose fill paints their whole box (less the rounded corners). */
const BOX_TYPES = new Set(['FRAME', 'RECTANGLE', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE']);

/** @param {FigmaRect} a @param {FigmaRect} b @returns {FigmaRect | null} */
function intersect(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** @param {FigmaRect} outer @param {FigmaRect} inner */
const contains = (outer, inner) => inner.x >= outer.x && inner.y >= outer.y
  && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

/** @param {FigmaNode} node whether it draws a stroke or an effect (a shadow, a blur) */
const strokesOrEffects = (node) => ((node.strokeWeight ?? 1) > 0 && (node.strokes ?? []).some(isVisible))
  || (node.effects ?? []).some((e) => e.visible !== false);
/** @param {FigmaNode} node whether it paints anything: a fill, a stroke, an effect, glyphs */
const paints = (node) => node.type === 'TEXT' || (node.fills ?? []).some(isVisible) || strokesOrEffects(node);

/**
 * The color seen behind `target` in the design: the topmost layer drawn before it that meets its box, when that layer
 * covers the whole box with one opaque solid paint. Anything else (an image, a gradient, a translucent or rotated
 * layer, a stroke or effect, rounded corners over the box, two layers sharing the area) gives none.
 * @param {FigmaNode} frame @param {FigmaNode} target
 * @returns {Color | undefined}
 */
export function backdropOf(frame, target) {
  const box = target.absoluteBoundingBox;
  const frameBox = frame.absoluteBoundingBox;
  if (!box || !frameBox) return undefined;
  /** @type {{ node: FigmaNode, shown: FigmaRect, plain: boolean }[]} drawn before the target, back to front */
  const before = [];
  let reached = false;
  /** @param {FigmaNode} node @param {FigmaRect} clip @param {boolean} plain no translucent or blended ancestor */
  const walk = (node, clip, plain) => {
    if (reached) return;
    if (node === target) {
      reached = true;
      return;
    }
    const own = plain && (node.opacity ?? 1) === 1 && ['NORMAL', 'PASS_THROUGH', undefined].includes(node.blendMode);
    const bounds = node.absoluteRenderBounds ?? node.absoluteBoundingBox;
    const shown = bounds && intersect(clip, bounds);
    if (shown) before.push({ node, shown, plain: own });
    const inner = node.clipsContent && node.absoluteBoundingBox ? intersect(clip, node.absoluteBoundingBox) : clip;
    if (!inner) return;
    for (const child of node.children ?? []) if (child.visible !== false) walk(child, inner, own);
  };
  walk(frame, frameBox, true);
  if (!reached) return undefined;
  for (let i = before.length - 1; i >= 0; i--) {
    const { node, shown, plain } = before[i];
    if (!paints(node) || !intersect(shown, box)) continue;
    const b = node.absoluteBoundingBox;
    if (!plain || !b || !BOX_TYPES.has(node.type) || node.isMask || (node.rotation ?? 0) !== 0) return undefined;
    if (!contains(shown, box) || strokesOrEffects(node)) return undefined;
    const r = Math.max(node.cornerRadius ?? 0, ...(node.rectangleCornerRadii ?? []));
    const across = { x: b.x + r, y: b.y, width: b.width - 2 * r, height: b.height };
    const down = { x: b.x, y: b.y + r, width: b.width, height: b.height - 2 * r };
    if (r > 0 && !contains(across, box) && !contains(down, box)) return undefined;
    const fill = colorOf(node.fills);
    return fill && !('unsupported' in fill) && fill.value.length === 7 ? fill : undefined;
  }
  return undefined;
}

/**
 * Visible descendants (not the node itself), depth first.
 * @param {FigmaNode} node
 * @returns {Generator<FigmaNode>}
 */
function* descendants(node) {
  for (const child of node.children ?? []) {
    if (child.visible === false) continue;
    yield child;
    yield* descendants(child);
  }
}

/**
 * The snapshot of one element.
 * @param {FigmaNode} node @param {FigmaRect} frameBox
 * @returns {Element}
 */
export function elementOf(node, frameBox) {
  const abs = node.absoluteBoundingBox;
  /** @type {Element} */
  const element = {
    nodeId: node.id,
    box: abs
      ? { x: round(abs.x - frameBox.x), y: round(abs.y - frameBox.y), width: round(abs.width), height: round(abs.height) }
      : { unsupported: 'no bounding box' },
  };
  if (node.type === 'TEXT') {
    if (abs && 'x' in element.box) {
      const resize = node.style?.textAutoResize;
      element.box.heightFixed = resize === 'NONE' || resize === 'TRUNCATE' || resize === undefined;
    }
    element.text = textOf(node);
    return element;
  }
  const fill = colorOf(node.fills);
  if (fill) element.fill = fill;
  const radius = radiusOf(node);
  if (radius !== undefined) element.radius = radius;
  // A container with exactly one visible text (a button and its label) carries that text's type; with several,
  // each text is its own element.
  const texts = [...descendants(node)].filter((n) => n.type === 'TEXT');
  if (texts.length === 1) element.text = textOf(texts[0]);
  const layout = layoutOf(node);
  if (layout) element.layout = layout;
  return element;
}

/**
 * Builds the snapshot of the frame `nodeId` for the elements `ids`.
 * @param {FigmaNodesResponse} response
 * @param {{ fileKey: string, nodeId: string, ids: string[], fetchedAt: string }} options
 * @returns {Snapshot}
 * @throws {DesignError} when the frame is missing, or an id has no layer, several layers, or shares a layer
 */
export function buildSnapshot(response, { fileKey, nodeId, ids, fetchedAt }) {
  const frame = response.nodes?.[nodeId]?.document;
  if (!frame) throw new DesignError([`the file has no node ${nodeId}`]);
  const frameBox = frame.absoluteBoundingBox;
  if (!frameBox) throw new DesignError([`node ${nodeId} ("${frame.name}") has no bounding box; is it a frame?`]);

  /** @type {Map<string, FigmaNode[]>} */
  const found = new Map(ids.map((id) => [id, []]));
  /** @type {string[]} */
  const problems = [];
  for (const node of descendants(frame)) {
    const marks = markersIn(node.name);
    if (marks.length > 1 && marks.some((m) => found.has(m))) {
      problems.push(`layer "${node.name}" (${node.id}) holds ${marks.length} markers; a layer is one element`);
      continue;
    }
    if (marks.length === 1) found.get(marks[0])?.push(node);
  }
  for (const [id, nodes] of found) {
    if (nodes.length === 0) problems.push(`no visible layer in "${frame.name}" is named with #${id}`);
    if (nodes.length > 1) problems.push(`#${id} names ${nodes.length} layers: ${nodes.map((n) => `"${n.name}" (${n.id})`).join(', ')}`);
  }
  if (problems.length > 0) throw new DesignError(problems);

  return {
    version: SNAPSHOT_VERSION,
    source: { fileKey, nodeId, fileVersion: response.version, fetchedAt },
    frame: { name: frame.name, width: round(frameBox.width), height: round(frameBox.height) },
    elements: Object.fromEntries(ids.map((id) => {
      const node = /** @type {FigmaNode[]} */ (found.get(id))[0];
      const element = elementOf(node, frameBox);
      // Where the design paints no fill, the color behind it lets the page paint that same color instead.
      if (!element.fill) {
        const backdrop = backdropOf(frame, node);
        if (backdrop) element.backdrop = backdrop;
      }
      return [id, element];
    })),
  };
}
