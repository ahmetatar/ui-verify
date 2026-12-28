// The Figma provider: turns a Figma "GET /v1/files/:key/nodes" response into a snapshot (PLAN.md "The snapshot"). Pure:
// no network, no clock; the caller passes both in.

import { toHex } from '../color.js';
import { contains, coverageOf, DesignError, findMarked, intersect, round, roundedCovers, touches } from '../snapshot/design.js';
import { SNAPSHOT_VERSION } from '../snapshot/format.js';

export { DesignError, markersIn } from '../snapshot/design.js';

/**
 * The fields of a Figma node this module reads (see @figma/rest-api-spec, api_types.ts).
 * @typedef {{ r: number, g: number, b: number, a: number }} FigmaRGBA
 * @typedef {{ type: string, visible?: boolean, opacity?: number, color?: FigmaRGBA,
 *   boundVariables?: { color?: { id: string } } }} FigmaPaint
 * @typedef {{ x: number, y: number, width: number, height: number }} FigmaRect
 * @typedef {{ fontFamily?: string, fontWeight?: number, fontSize?: number, lineHeightPx?: number,
 *   lineHeightUnit?: string, textAutoResize?: string, letterSpacing?: number, italic?: boolean, textDecoration?: string,
 *   textAlignHorizontal?: string }} FigmaTypeStyle
 * @typedef {{ type: string, visible?: boolean, color?: FigmaRGBA, blendMode?: string, offset?: { x: number, y: number },
 *   radius?: number, spread?: number, boundVariables?: { color?: { id: string } } }} FigmaEffect
 * @typedef {{ id: string, name: string, type: string, visible?: boolean, children?: FigmaNode[],
 *   absoluteBoundingBox?: FigmaRect | null, fills?: FigmaPaint[], cornerRadius?: number,
 *   rectangleCornerRadii?: number[], layoutMode?: string, gridColumnCount?: number, gridRowCount?: number,
 *   gridColumnGap?: number, gridRowGap?: number, layoutWrap?: string, primaryAxisAlignItems?: string,
 *   itemSpacing?: number, counterAxisSpacing?: number, paddingTop?: number, paddingRight?: number,
 *   paddingBottom?: number, paddingLeft?: number, layoutPositioning?: string, style?: FigmaTypeStyle,
 *   characterStyleOverrides?: number[], styleOverrideTable?: Record<string, unknown>,
 *   absoluteRenderBounds?: FigmaRect | null, clipsContent?: boolean, opacity?: number, blendMode?: string,
 *   rotation?: number, isMask?: boolean, strokes?: FigmaPaint[], strokeWeight?: number,
 *   individualStrokeWeights?: { top: number, right: number, bottom: number, left: number }, strokeDashes?: number[],
 *   effects?: FigmaEffect[], characters?: string, componentId?: string }} FigmaNode
 * @typedef {{ version: string, nodes: Record<string, { document: FigmaNode } | null> }} FigmaNodesResponse
 * @typedef {import('../snapshot/format.js').Snapshot} Snapshot
 * @typedef {import('../snapshot/format.js').Element} Element
 * @typedef {import('../snapshot/format.js').Color} Color
 * @typedef {import('../snapshot/format.js').Unsupported} Unsupported
 */

/** Node types that have corner radii (CornerTrait). */
const CORNER_TYPES = new Set(['FRAME', 'GROUP', 'RECTANGLE', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE']);

/**
 * Figma node ids are `12:34`; URLs write them `12-34`.
 * @param {string} id
 */
export const normalizeNodeId = (id) => id.replace(/^(\d+)-(\d+)$/, '$1:$2');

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

/** @type {Record<string, import('../snapshot/format.js').Text['decoration']>} */
const DECORATIONS = { NONE: 'none', UNDERLINE: 'underline', STRIKETHROUGH: 'line-through' };

/** @type {Record<string, import('../snapshot/format.js').Text['textAlign']>} */
const ALIGNS = { LEFT: 'left', CENTER: 'center', RIGHT: 'right', JUSTIFIED: 'justify' };

/**
 * How a text layer aligns its lines, where that shows: a layer as wide as its one line draws every alignment the same.
 * @param {FigmaNode} node a TEXT node
 */
function alignOf(node) {
  const { textAutoResize, textAlignHorizontal = 'LEFT' } = node.style ?? {};
  if (textAutoResize === 'WIDTH_AND_HEIGHT' && !/[\n\u2028]/.test((node.characters ?? '').trim())) return undefined;
  return ALIGNS[textAlignHorizontal];
}

/**
 * @param {FigmaNode} node a TEXT node
 * @returns {import('../snapshot/format.js').Text | Unsupported}
 */
function textOf(node) {
  if ((node.characterStyleOverrides ?? []).some((n) => n !== 0) || Object.keys(node.styleOverrideTable ?? {}).length > 0) {
    return { unsupported: 'mixed text styles' };
  }
  const { fontFamily, fontSize, fontWeight, lineHeightPx, lineHeightUnit, textDecoration = 'NONE' } = node.style ?? {};
  const normal = lineHeightUnit === 'INTRINSIC_%';
  if (!fontFamily || fontSize === undefined || fontWeight === undefined || (!normal && lineHeightPx === undefined)) {
    return { unsupported: 'text style without font family, size, weight or line height' };
  }
  const decoration = DECORATIONS[textDecoration];
  if (!decoration) return { unsupported: `${textDecoration} text decoration` };
  /** @type {import('../snapshot/format.js').Text} */
  const text = {
    fontFamily, fontSize: round(fontSize), fontWeight, lineHeight: normal ? 'normal' : round(lineHeightPx ?? 0),
    letterSpacing: round(node.style?.letterSpacing ?? 0), italic: node.style?.italic ?? false, decoration,
  };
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
  const { paddingTop: t = 0, paddingRight: r = 0, paddingBottom: b = 0, paddingLeft: l = 0 } = node;
  /** @type {[number, number, number, number]} */
  const padding = [round(t), round(r), round(b), round(l)];
  if (mode === 'GRID') {
    // gridColumnCount, gridRowCount, gridColumnGap, gridRowGap: Figma's REST spec (figma/rest-api-spec at af027cd,
    // 2026-10-30); not recorded from a file yet. A gap shows only between two tracks.
    const { gridColumnCount: columns, gridRowCount: rows } = node;
    if (!Number.isInteger(columns) || !Number.isInteger(rows) || !columns || !rows || columns < 1 || rows < 1) return { unsupported: 'GRID layout without column or row counts' };
    /** @type {import('../snapshot/format.js').GridLayout} */
    const grid = { mode: 'GRID', columns, rows, padding };
    if (columns >= 2) grid.columnGap = round(node.gridColumnGap ?? 0);
    if (rows >= 2) grid.rowGap = round(node.gridRowGap ?? 0);
    return grid;
  }
  if (mode !== 'HORIZONTAL' && mode !== 'VERTICAL') return { unsupported: `${mode} layout` };
  /** @type {import('../snapshot/format.js').FlexLayout} */
  const layout = { mode, padding };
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
    if (r > 0 && !roundedCovers(b, r, box)) return undefined;
    const fill = colorOf(node.fills);
    return fill && !('unsupported' in fill) && fill.value.length === 7 ? fill : undefined;
  }
  return undefined;
}

/**
 * The line a node draws around its box. Where Figma puts it (inside, centered, outside) is not recorded: CSS can draw
 * each as a border, an outline or a shadow ring.
 * @param {FigmaNode} node
 * @returns {import('../snapshot/format.js').Border | Unsupported | undefined}
 */
function borderOf(node) {
  const strokes = (node.strokes ?? []).filter(isVisible);
  const sides = node.individualStrokeWeights;
  const [t, r, b, l] = (sides ? [sides.top, sides.right, sides.bottom, sides.left] : Array(4).fill(node.strokeWeight ?? 1)).map(round);
  if (strokes.length === 0 || t + r + b + l === 0) return undefined;
  if (!BOX_TYPES.has(node.type)) return { unsupported: `stroke on a ${node.type} layer` };
  if ((node.strokeDashes ?? []).length > 0) return { unsupported: 'dashed stroke' };
  const color = /** @type {Color | Unsupported} */ (colorOf(strokes));
  if ('unsupported' in color) return { unsupported: color.unsupported.replace(/fill/, 'stroke') };
  return { width: t === r && r === b && b === l ? t : [t, r, b, l], color };
}

/**
 * The shadows a node draws, as CSS's box-shadow. Without a fill of its own, its drop shadow is its content's.
 * @param {FigmaNode} node
 * @returns {import('../snapshot/format.js').Shadow[] | Unsupported | undefined}
 */
function shadowOf(node) {
  const shadows = (node.effects ?? []).filter((e) => e.visible !== false && SHADOWS.has(e.type));
  if (shadows.length === 0) return undefined;
  if (!BOX_TYPES.has(node.type)) return { unsupported: `shadow of a ${node.type} layer` };
  if (!(node.fills ?? []).some(isVisible)) return { unsupported: 'shadow of a layer with no fill, which its content casts' };
  const blended = shadows.find((e) => !['NORMAL', undefined].includes(e.blendMode));
  if (blended) return { unsupported: `${blended.blendMode} shadow` };
  if (shadows.some((e) => !e.color)) return { unsupported: 'shadow without a color' };
  return shadows.map((e) => {
    /** @type {Color} */
    const color = { value: toHex(/** @type {FigmaRGBA} */ (e.color)) };
    const variableId = e.boundVariables?.color?.id;
    if (variableId) color.variableId = variableId;
    return {
      ...(e.type === 'INNER_SHADOW' ? { inset: /** @type {const} */ (true) } : {}),
      x: round(e.offset?.x ?? 0), y: round(e.offset?.y ?? 0), blur: round(e.radius ?? 0), spread: round(e.spread ?? 0), color,
    };
  });
}

/** Effects that are shadows; any other (a blur, noise, glass) has no CSS value to compare. */
const SHADOWS = new Set(['DROP_SHADOW', 'INNER_SHADOW']);

/** @param {FigmaNode} node @returns {Unsupported | undefined} */
function effectOf(node) {
  const others = (node.effects ?? []).filter((e) => e.visible !== false && !SHADOWS.has(e.type));
  return others.length > 0 ? { unsupported: others.map((e) => e.type).join(', ') } : undefined;
}

/**
 * How opaque a node shows: its own opacity and that of every layer around it, up to the frame.
 * @param {FigmaNode[]} path the layers from the frame's child to the node
 * @returns {number | Unsupported | undefined} undefined when it is opaque
 */
function opacityOf(path) {
  const blended = path.find((n) => !['NORMAL', 'PASS_THROUGH', undefined].includes(n.blendMode));
  if (blended) return { unsupported: `${blended.blendMode} blend mode` };
  const opacity = round(path.reduce((product, n) => product * (n.opacity ?? 1), 1));
  return opacity === 1 ? undefined : opacity;
}

/**
 * The layers from the frame's child down to `target`.
 * @param {FigmaNode} node @param {FigmaNode} target @returns {FigmaNode[] | null}
 */
function pathTo(node, target) {
  for (const child of node.children ?? []) {
    if (child === target) return [child];
    const rest = pathTo(child, target);
    if (rest) return [child, ...rest];
  }
  return null;
}

/** Node types that draw a shape: an icon, a line, a dot. */
const GRAPHIC_TYPES = new Set(['VECTOR', 'BOOLEAN_OPERATION', 'STAR', 'LINE', 'ELLIPSE', 'REGULAR_POLYGON']);
/** Paints that show a picture. */
const PICTURES = new Set(['IMAGE', 'VIDEO']);

/**
 * The visible layers under `node`, as coverageOf reads them.
 * @param {FigmaNode} node @param {FigmaRect} clip what of the frame its parents let through
 * @returns {import('../snapshot/design.js').CoverLayer}
 */
function coverLayer(node, clip) {
  const box = node.absoluteBoundingBox;
  const shows = !box || touches(clip, box);
  const fills = (node.fills ?? []).filter(isVisible);
  const kind = !shows ? 'other'
    : node.type === 'TEXT' ? ((node.characters ?? 'x').trim() === '' ? 'other' : 'text')
      : fills.some((f) => PICTURES.has(f.type)) ? 'image'
        : GRAPHIC_TYPES.has(node.type) && paints(node) ? 'graphic' : 'other';
  const inner = node.clipsContent && box ? intersect(clip, box) : clip;
  const children = GRAPHIC_TYPES.has(node.type) || !inner ? [] : (node.children ?? [])
    .filter((c) => c.visible !== false && c.opacity !== 0 && !c.isMask).map((c) => coverLayer(c, inner));
  return {
    id: node.id, name: node.name, kind, paintsBox: BOX_TYPES.has(node.type) && paints(node), children,
    ...(node.componentId ? { component: node.componentId } : {}),
  };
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
    const align = alignOf(node);
    if (align && !('unsupported' in element.text)) element.text.textAlign = align;
    drawnOn(element, node);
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
  drawnOn(element, node);
  return element;
}

/** Adds what a node draws beside its fill: its border, shadow and effect. @param {Element} element @param {FigmaNode} node */
function drawnOn(element, node) {
  const border = borderOf(node);
  if (border) element.border = border;
  const shadow = shadowOf(node);
  if (shadow) element.shadow = shadow;
  const effect = effectOf(node);
  if (effect) element.effect = effect;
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

  const found = findMarked(descendants(frame), ids, frame.name);

  return {
    version: SNAPSHOT_VERSION,
    source: { provider: 'figma', file: fileKey, node: nodeId, revision: response.version, fetchedAt },
    frame: { name: frame.name, width: round(frameBox.width), height: round(frameBox.height) },
    elements: Object.fromEntries(ids.map((id) => {
      const node = /** @type {FigmaNode} */ (found.get(id));
      const element = elementOf(node, frameBox);
      // Where the design paints no fill, the color behind it lets the page paint that same color instead.
      if (!element.fill) {
        const backdrop = backdropOf(frame, node);
        if (backdrop) element.backdrop = backdrop;
      }
      const opacity = opacityOf(/** @type {FigmaNode[]} */ (pathTo(frame, node)));
      if (opacity !== undefined) element.opacity = opacity;
      return [id, element];
    })),
    ...coverageOf(coverLayer(frame, frameBox), new Set([...found.values()].map((n) => n.id))),
  };
}
