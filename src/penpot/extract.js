// The Penpot provider: turns the page Penpot's `get-page` answers (the board and its subtree) into a snapshot (PLAN.md
// "The Penpot provider"). Pure: no network, no clock; the caller passes both in.
//
// Field names and meanings are read from Penpot's source (github.com/penpot/penpot, 2026-12-18): the shape schema in
// common/src/app/common/types/shape.cljc, layout.cljc, radius.cljc and text.cljc, the renderer in
// frontend/src/app/main/ui/shapes/, and the render bounds in common/src/app/common/geom/shapes/bounds.cljc. The JSON
// API writes every key in camelCase (`layout-flex-dir` is `layoutFlexDir`) and keyword values as plain strings.

import { toHex } from '../color.js';
import { contains, coverageOf, DesignError, findMarked, intersect, round, roundedCovers, touches } from '../snapshot/design.js';
import { SNAPSHOT_VERSION } from '../snapshot/format.js';

/**
 * @typedef {{ fillColor?: string, fillOpacity?: number, fillColorGradient?: unknown, fillImage?: unknown }} PenpotFill
 * @typedef {{ strokeWidth?: number, strokeWidthTop?: number, strokeWidthRight?: number, strokeWidthBottom?: number,
 *   strokeWidthLeft?: number, strokeOpacity?: number, strokeAlignment?: string, strokeStyle?: string,
 *   strokeColor?: string, strokeColorGradient?: unknown, strokeImage?: unknown, hidden?: boolean }} PenpotStroke
 * @typedef {{ style?: string, offsetX?: number, offsetY?: number, blur?: number, spread?: number, hidden?: boolean,
 *   color?: { color?: string, opacity?: number, gradient?: unknown, image?: unknown } }} PenpotShadow
 * @typedef {{ value?: number, hidden?: boolean }} PenpotBlur
 * @typedef {{ x: number, y: number }} PenpotPoint
 * @typedef {{ x: number, y: number, width: number, height: number }} Rect
 * @typedef {{ type?: string, text?: string, children?: PenpotTextNode[], fills?: PenpotFill[] | null, fillColor?: string,
 *   fillOpacity?: number, fillColorGradient?: unknown, fontFamily?: string, fontSize?: string | number,
 *   fontWeight?: string | number, lineHeight?: string | number, letterSpacing?: string | number, fontStyle?: string,
 *   textDecoration?: string | null, textAlign?: string }} PenpotTextNode
 * @typedef {{ id: string, name: string, type: string, shapes?: string[], points?: PenpotPoint[],
 *   selrect?: Rect, x?: number, y?: number, width?: number, height?: number, hidden?: boolean,
 *   fills?: PenpotFill[], strokes?: PenpotStroke[], shadow?: PenpotShadow[], blur?: PenpotBlur,
 *   backgroundBlur?: PenpotBlur, opacity?: number, blendMode?: string, rotation?: number | null,
 *   flipX?: boolean | null, flipY?: boolean | null, r1?: number, r2?: number, r3?: number, r4?: number, rx?: number,
 *   showContent?: boolean, maskedGroup?: boolean, layout?: string, layoutFlexDir?: string,
 *   layoutGap?: { rowGap?: number, columnGap?: number }, layoutWrapType?: string, layoutPaddingType?: string,
 *   layoutPadding?: { p1?: number, p2?: number, p3?: number, p4?: number }, layoutJustifyContent?: string,
 *   layoutAlignContent?: string, layoutGridColumns?: unknown[], layoutGridRows?: unknown[],
 *   layoutItemAbsolute?: boolean, layoutItemZIndex?: number, growType?: string, content?: PenpotTextNode | null,
 *   componentId?: string, appliedTokens?: { fill?: string, strokeColor?: string } }} PenpotShape
 * @typedef {{ id?: string, name?: string, objects: Record<string, PenpotShape> }} PenpotPage
 * @typedef {import('../snapshot/format.js').Snapshot} Snapshot
 * @typedef {import('../snapshot/format.js').Element} Element
 * @typedef {import('../snapshot/format.js').Color} Color
 * @typedef {import('../snapshot/format.js').Unsupported} Unsupported
 */

/** Shape types with corner radii (radius.cljc `can-get-border-radius?`, plus images, which have r1–r4). */
const CORNER_TYPES = new Set(['rect', 'frame', 'image']);

/** Shape types whose fill paints their whole box (less the rounded corners). */
const BOX_TYPES = new Set(['rect', 'frame']);

/** Text defaults (text.cljc `default-text-attrs`), for what a text node leaves out. */
const TEXT_DEFAULTS = { fontFamily: 'sourcesanspro', fontSize: '14', fontWeight: '400', lineHeight: '1.2' };

/** The CSS keywords for a weight, as older files write it (`"fontWeight": "bold"`); Penpot hands them to CSS as is. */
const WEIGHT_KEYWORDS = { normal: 400, bold: 700 };
/** @param {string | number} weight */
const weightOf = (weight) => WEIGHT_KEYWORDS[/** @type {'normal'} */ (String(weight).trim())] ?? Number(weight);

/**
 * #rgb or #rrggbb (color.cljc `hex-color-rx`) as sRGB channels from 0 to 1.
 * @param {string} hex
 * @returns {{ r: number, g: number, b: number, a: number } | null}
 */
function parseHex(hex) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex);
  if (!m) return null;
  const six = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(six.slice(i, i + 2), 16) / 255);
  return { r, g, b, a: 1 };
}

/** @param {PenpotFill} fill */
const isVisible = (fill) => (fill.fillOpacity ?? 1) !== 0;

/**
 * The one color a fill list paints, as CSS can compare it.
 * @param {PenpotFill[] | null | undefined} fills
 * @param {string} [token] the name of the Penpot token applied to the fill
 * @returns {Color | Unsupported | undefined} undefined when nothing is painted
 */
export function colorOf(fills, token) {
  const visible = (fills ?? []).filter(isVisible);
  if (visible.length === 0) return undefined;
  if (visible.length > 1) return { unsupported: `${visible.length} visible fills` };
  const [fill] = visible;
  if (fill.fillImage) return { unsupported: 'image fill' };
  if (fill.fillColorGradient) return { unsupported: 'gradient fill' };
  const rgb = fill.fillColor === undefined ? null : parseHex(fill.fillColor);
  if (!rgb) return { unsupported: `fill color ${JSON.stringify(fill.fillColor ?? null)}` };
  /** @type {Color} */
  const color = { value: toHex(rgb, fill.fillOpacity ?? 1) };
  if (token) color.token = token;
  return color;
}

/**
 * The axis-aligned box of a shape on the canvas: around its four corners (`points`), so a rotated shape gets the box
 * it covers.
 * @param {PenpotShape} shape
 * @returns {Rect | null}
 */
export function boxOf(shape) {
  const points = shape.points;
  if (Array.isArray(points) && points.length === 4) {
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
  }
  const r = shape.selrect;
  if (r) return { x: r.x, y: r.y, width: r.width, height: r.height };
  return null;
}

/**
 * The children of a shape in the order Penpot draws them, back to front. A shape draws its `shapes` in order; a board
 * with a layout sorts them by `layoutItemZIndex`, then draws the first child last (on top) unless its flex direction
 * is reversed (frame.cljs `frame-shape`, layout.cljc `sort-layout-children-z-index`).
 * @param {PenpotShape} shape @param {Record<string, PenpotShape>} objects
 * @returns {PenpotShape[]}
 */
function drawOrder(shape, objects) {
  const children = (shape.shapes ?? []).map((id) => objects[id]).filter(Boolean);
  if (!shape.layout) return children;
  const reverse = shape.layout === 'flex' && /-reverse$/.test(shape.layoutFlexDir ?? '');
  return children
    .map((child, index) => ({ child, index }))
    .sort((a, b) => ((a.child.layoutItemZIndex ?? 0) - (b.child.layoutItemZIndex ?? 0)) || (reverse ? a.index - b.index : b.index - a.index))
    .map(({ child }) => child);
}

/**
 * Visible descendants (not the shape itself), depth first.
 * @param {PenpotShape} shape @param {Record<string, PenpotShape>} objects
 * @returns {Generator<PenpotShape>}
 */
function* descendants(shape, objects) {
  for (const id of shape.shapes ?? []) {
    const child = objects[id];
    if (!child || child.hidden) continue;
    yield child;
    yield* descendants(child, objects);
  }
}

/**
 * @param {PenpotShape} shape
 * @returns {import('../snapshot/format.js').Radius | undefined}
 */
function radiusOf(shape) {
  if (!CORNER_TYPES.has(shape.type)) return undefined;
  // r1–r4 are top-left, top-right, bottom-right, bottom-left of the unflipped shape; a flip shows them swapped
  // (radius.cljc `set-radius-to-single-corner`). Files from before r1–r4 had one `rx`.
  const legacy = shape.r1 === undefined ? shape.rx ?? 0 : 0;
  const stored = [shape.r1, shape.r2, shape.r3, shape.r4].map((r) => round(r ?? legacy));
  let corners = [0, 1, 2, 3];
  if (shape.flipX) corners = corners.map((i) => [1, 0, 3, 2][i]);
  if (shape.flipY) corners = corners.map((i) => [3, 2, 1, 0][i]);
  const [tl, tr, br, bl] = corners.map((i) => stored[i]);
  return tl === tr && tr === br && br === bl ? tl : [tl, tr, br, bl];
}

/**
 * The text nodes (spans) of a text's content, each with the paragraph it is in.
 * @param {PenpotTextNode} node @param {PenpotTextNode | null} [paragraph]
 * @returns {Generator<{ span: PenpotTextNode, paragraph: PenpotTextNode | null }>}
 */
function* spansOf(node, paragraph = null) {
  for (const child of node.children ?? []) {
    if (typeof child.text === 'string' && !child.children) yield { span: child, paragraph };
    else yield* spansOf(child, child.type === 'paragraph' ? child : paragraph);
  }
}

/**
 * The fills a span draws its glyphs with: the older single color on the span, else its fills, else black
 * (styles.cljs `generate-text-styles`).
 * @param {PenpotTextNode} span
 * @returns {PenpotFill[]}
 */
function spanFills(span) {
  if (span.fillColor !== undefined || span.fillOpacity !== undefined || span.fillColorGradient !== undefined) {
    return [{ fillColor: span.fillColor, fillOpacity: span.fillOpacity, fillColorGradient: span.fillColorGradient }];
  }
  return span.fills ?? [{ fillColor: '#000000', fillOpacity: 1 }];
}

const DECORATIONS = /** @type {const} */ (['none', 'underline', 'line-through']);
const ALIGNS = /** @type {const} */ (['left', 'center', 'right', 'justify']);

/**
 * @param {PenpotShape} shape a text shape
 * @returns {import('../snapshot/format.js').Text | Unsupported}
 */
function textOf(shape) {
  if (!shape.content) return { unsupported: 'text without content' };
  const all = [...spansOf(shape.content)];
  const written = all.filter(({ span }) => span.text !== '');
  const spans = written.length > 0 ? written : all;
  if (spans.length === 0) return { unsupported: 'text without content' };
  const paragraphs = new Set(all.map(({ paragraph }) => paragraph));
  const styles = spans.map(({ span, paragraph }) => {
    // Font attributes are the span's; the line height is the paragraph's, a factor of the font size
    // (styles.cljs `generate-paragraph-styles`).
    const fontFamily = String(span.fontFamily ?? paragraph?.fontFamily ?? TEXT_DEFAULTS.fontFamily);
    const fontSize = Number(span.fontSize ?? paragraph?.fontSize ?? TEXT_DEFAULTS.fontSize);
    const fontWeight = weightOf(span.fontWeight ?? paragraph?.fontWeight ?? TEXT_DEFAULTS.fontWeight);
    const factor = paragraph?.lineHeight === undefined || paragraph.lineHeight === '' ? TEXT_DEFAULTS.lineHeight : paragraph.lineHeight;
    const lineHeight = Number(factor) * fontSize;
    if (!fontFamily || !Number.isFinite(fontSize) || !Number.isFinite(fontWeight) || !Number.isFinite(lineHeight)) return null;
    /** @type {import('../snapshot/format.js').Text} */
    const text = {
      fontFamily, fontSize: round(fontSize), fontWeight, lineHeight: round(lineHeight),
      letterSpacing: round(Number(span.letterSpacing ?? paragraph?.letterSpacing ?? 0) || 0),
      italic: (span.fontStyle ?? paragraph?.fontStyle ?? 'normal') === 'italic',
      decoration: DECORATIONS.find((d) => d === (span.textDecoration ?? paragraph?.textDecoration)) ?? 'none',
    };
    // A text as wide as its one line draws every alignment the same.
    if (shape.growType !== 'auto-width' || paragraphs.size > 1) {
      const align = paragraph?.textAlign ?? 'left';
      text.textAlign = ALIGNS.find((a) => a === align) ?? 'left';
    }
    const color = colorOf(spanFills(span), shape.appliedTokens?.fill);
    if (color) text.color = color;
    return text;
  });
  if (styles.some((s) => s === null)) return { unsupported: 'text style without font family, size, weight or line height' };
  const [first, ...rest] = /** @type {import('../snapshot/format.js').Text[]} */ (styles);
  if (rest.some((s) => JSON.stringify(s) !== JSON.stringify(first))) return { unsupported: 'mixed text styles' };
  return first;
}

/**
 * @param {PenpotShape} shape @param {Record<string, PenpotShape>} objects
 * @returns {import('../snapshot/format.js').Layout | Unsupported | undefined}
 */
function layoutOf(shape, objects) {
  if (!shape.layout) return undefined;
  if (shape.layout === 'grid') return gridOf(shape);
  if (shape.layout !== 'flex') return { unsupported: `${shape.layout} layout` };
  const dir = shape.layoutFlexDir ?? '';
  const row = dir === 'row' || dir === 'row-reverse';
  if (!row && dir !== 'column' && dir !== 'column-reverse') return { unsupported: `flex layout with direction ${JSON.stringify(dir || null)}` };
  /** @type {import('../snapshot/format.js').FlexLayout} */
  const layout = { mode: row ? 'HORIZONTAL' : 'VERTICAL', padding: paddingOf(shape) };
  // As in CSS: a row's gap between items is the column gap, the gap between its wrapped lines the row gap. A gap shows
  // only between two laid-out children; space-between spreads them, so the gap follows the width.
  const laidOut = (shape.shapes ?? []).map((id) => objects[id]).filter((c) => c && !c.hidden && !c.layoutItemAbsolute);
  if (laidOut.length >= 2) {
    const { rowGap = 0, columnGap = 0 } = shape.layoutGap ?? {};
    if (shape.layoutJustifyContent !== 'space-between') layout.gap = round(row ? columnGap : rowGap);
    if (shape.layoutWrapType === 'wrap') layout.crossGap = round(row ? rowGap : columnGap);
  }
  return layout;
}

/**
 * A layout's padding, top, right, bottom, left. A simple padding gives p1 to top and bottom, p2 to right and left
 * (layout.cljc `paddings`).
 * @param {PenpotShape} shape
 * @returns {[number, number, number, number]}
 */
function paddingOf(shape) {
  const { p1 = 0, p2 = 0, p3 = 0, p4 = 0 } = shape.layoutPadding ?? {};
  const padding = shape.layoutPaddingType === 'simple' ? [p1, p2, p1, p2] : [p1, p2, p3, p4];
  return /** @type {[number, number, number, number]} */ (padding.map(round));
}

/** Content distributions that spread the tracks: the gap between them then follows the board's size. */
const SPREAD = new Set(['space-between', 'space-around', 'space-evenly']);

/**
 * A grid layout: its tracks and gaps. Penpot's gaps are CSS's: the column gap between columns, the row gap between
 * rows. Justify-content spreads the columns and align-content the rows, widening their gap (layout_data.cljc
 * `calc-layout-data`), so a spread axis records no gap. A gap shows only between two tracks, empty or not.
 * @param {PenpotShape} shape a board with `layout: "grid"`
 * @returns {import('../snapshot/format.js').GridLayout | Unsupported}
 */
function gridOf(shape) {
  const columns = (shape.layoutGridColumns ?? []).length;
  const rows = (shape.layoutGridRows ?? []).length;
  if (columns === 0 || rows === 0) return { unsupported: 'grid layout without columns or rows' };
  /** @type {import('../snapshot/format.js').GridLayout} */
  const layout = { mode: 'GRID', columns, rows, padding: paddingOf(shape) };
  const { rowGap = 0, columnGap = 0 } = shape.layoutGap ?? {};
  if (columns >= 2 && !SPREAD.has(shape.layoutJustifyContent ?? '')) layout.columnGap = round(columnGap);
  if (rows >= 2 && !SPREAD.has(shape.layoutAlignContent ?? '')) layout.rowGap = round(rowGap);
  return layout;
}

/** @param {PenpotShape} shape */
const visibleStrokes = (shape) => (shape.strokes ?? []).filter((s) => !s.hidden && (s.strokeWidth ?? 1) > 0 && (s.strokeOpacity ?? 1) !== 0);
/** @param {PenpotShape} shape */
const visibleShadows = (shape) => (shape.shadow ?? []).filter((s) => !s.hidden);
/** @param {PenpotBlur | undefined} blur */
const blurs = (blur) => !!blur && !blur.hidden && (blur.value ?? 0) > 0;

/** @param {PenpotShape} shape whether it draws a stroke or an effect (a shadow, a blur) */
const strokesOrEffects = (shape) => visibleStrokes(shape).length > 0 || visibleShadows(shape).length > 0
  || blurs(shape.blur) || blurs(shape.backgroundBlur);
/** @param {PenpotShape} shape whether it paints anything: a fill, a stroke, an effect, glyphs, an image */
const paints = (shape) => ['text', 'image', 'svg-raw'].includes(shape.type) || (shape.fills ?? []).some(isVisible) || strokesOrEffects(shape);

/**
 * The line a shape draws around its box. Where Penpot puts it (inner, center, outer) is not recorded: CSS can draw each
 * as a border, an outline or a shadow ring.
 * @param {PenpotShape} shape
 * @returns {import('../snapshot/format.js').Border | Unsupported | undefined}
 */
function borderOf(shape) {
  const strokes = visibleStrokes(shape).filter((s) => s.strokeStyle !== 'none');
  if (strokes.length === 0) return undefined;
  if (!BOX_TYPES.has(shape.type)) return { unsupported: `stroke on a ${shape.type} layer` };
  if (strokes.length > 1) return { unsupported: `${strokes.length} visible strokes` };
  const [stroke] = strokes;
  if ((stroke.strokeStyle ?? 'solid') !== 'solid') return { unsupported: `${stroke.strokeStyle} stroke` };
  const color = /** @type {Color | Unsupported} */ (colorOf([{
    fillColor: stroke.strokeColor, fillOpacity: stroke.strokeOpacity, fillColorGradient: stroke.strokeColorGradient, fillImage: stroke.strokeImage,
  }], shape.appliedTokens?.strokeColor));
  if ('unsupported' in color) return { unsupported: color.unsupported.replace(/fill/, 'stroke') };
  const all = stroke.strokeWidth ?? 1;
  const [t, r, b, l] = [stroke.strokeWidthTop, stroke.strokeWidthRight, stroke.strokeWidthBottom, stroke.strokeWidthLeft].map((w) => round(w ?? all));
  return { width: t === r && r === b && b === l ? t : [t, r, b, l], color };
}

/**
 * The shadows a shape draws, as CSS's box-shadow. Without a fill of its own, its drop shadow is its content's.
 * @param {PenpotShape} shape
 * @returns {import('../snapshot/format.js').Shadow[] | Unsupported | undefined}
 */
function shadowOf(shape) {
  const shadows = visibleShadows(shape);
  if (shadows.length === 0) return undefined;
  if (!BOX_TYPES.has(shape.type)) return { unsupported: `shadow of a ${shape.type} layer` };
  if (!(shape.fills ?? []).some(isVisible)) return { unsupported: 'shadow of a layer with no fill, which its content casts' };
  /** @type {import('../snapshot/format.js').Shadow[]} */
  const drawn = [];
  for (const s of shadows) {
    const color = colorOf([{ fillColor: s.color?.color, fillColorGradient: s.color?.gradient, fillImage: s.color?.image }]);
    if (!color || 'unsupported' in color) return { unsupported: `shadow color ${JSON.stringify(s.color ?? null)}` };
    const rgb = /** @type {{ r: number, g: number, b: number, a: number }} */ (parseHex(/** @type {string} */ (s.color?.color)));
    drawn.push({
      ...(s.style === 'inner-shadow' ? { inset: /** @type {const} */ (true) } : {}),
      x: round(s.offsetX ?? 0), y: round(s.offsetY ?? 0), blur: round(s.blur ?? 0), spread: round(s.spread ?? 0),
      color: { value: toHex(rgb, s.color?.opacity ?? 1) },
    });
  }
  return drawn;
}

/** @param {PenpotShape} shape @returns {Unsupported | undefined} */
function effectOf(shape) {
  const blur = [...(blurs(shape.blur) ? ['layer blur'] : []), ...(blurs(shape.backgroundBlur) ? ['background blur'] : [])];
  return blur.length > 0 ? { unsupported: blur.join(', ') } : undefined;
}

/**
 * How opaque a shape shows: its own opacity and that of every shape around it, up to the board.
 * @param {PenpotShape[]} path the shapes from the board's child to the shape
 * @returns {number | Unsupported | undefined} undefined when it is opaque
 */
function opacityOf(path) {
  const blended = path.find((s) => (s.blendMode ?? 'normal') !== 'normal');
  if (blended) return { unsupported: `${blended.blendMode} blend mode` };
  const opacity = round(path.reduce((product, s) => product * (s.opacity ?? 1), 1));
  return opacity === 1 ? undefined : opacity;
}

/**
 * The shapes from the board's child down to `target`.
 * @param {PenpotShape} shape @param {PenpotShape} target @param {Record<string, PenpotShape>} objects
 * @returns {PenpotShape[] | null}
 */
function pathTo(shape, target, objects) {
  for (const id of shape.shapes ?? []) {
    const child = objects[id];
    if (!child) continue;
    if (child === target) return [child];
    const rest = pathTo(child, target, objects);
    if (rest) return [child, ...rest];
  }
  return null;
}

/** Shape types that draw a shape: an icon, a line, a dot. */
const GRAPHIC_TYPES = new Set(['path', 'bool', 'circle', 'svg-raw']);

/**
 * The visible shapes under `shape`, as coverageOf reads them.
 * @param {PenpotShape} shape @param {Rect} clip what of the board its parents let through
 * @param {Record<string, PenpotShape>} objects
 * @returns {import('../snapshot/design.js').CoverLayer}
 */
function coverLayer(shape, clip, objects) {
  const box = boxOf(shape);
  const shows = !box || touches(clip, box);
  const blank = shape.type === 'text' && !!shape.content && [...spansOf(shape.content)].every(({ span }) => (span.text ?? '').trim() === '');
  const kind = !shows || blank ? 'other'
    : shape.type === 'text' ? 'text'
      : shape.type === 'image' || (shape.fills ?? []).some((f) => isVisible(f) && f.fillImage) ? 'image'
        : GRAPHIC_TYPES.has(shape.type) && paints(shape) ? 'graphic' : 'other';
  const inner = shape.type === 'frame' && !shape.showContent && box ? intersect(clip, box) : clip;
  // A masked group's first shape is its mask, which is not drawn.
  const ids = GRAPHIC_TYPES.has(shape.type) || !inner ? [] : (shape.shapes ?? []).slice(shape.maskedGroup ? 1 : 0);
  return {
    id: shape.id, name: shape.name, kind, paintsBox: BOX_TYPES.has(shape.type) && paints(shape),
    children: ids.map((id) => objects[id]).filter((c) => c && !c.hidden && c.opacity !== 0)
      .map((c) => coverLayer(c, /** @type {Rect} */ (inner), objects)),
    ...(shape.componentId ? { component: shape.componentId } : {}),
  };
}

/**
 * The area a shape draws on, with its strokes and shadows: Penpot's own render bounds (bounds.cljc
 * `calculate-base-bounds` with the stroke margin).
 * @param {PenpotShape} shape @param {Rect} box
 * @returns {Rect}
 */
function renderBounds(shape, box) {
  const shadows = visibleShadows(shape).filter((s) => (s.style ?? 'drop-shadow') === 'drop-shadow');
  const blurValue = shape.blur?.value ?? 0;
  let { x, y, width, height } = box;
  if ((shape.shadow ?? []).length > 0 || blurValue !== 0) {
    let [x1, y1, x2, y2] = [x, y, x + width, y + height];
    for (const { offsetX = 0, offsetY = 0, blur = 0, spread = 0 } of shadows) {
      const fx = Math.min(x, x + offsetX - spread - blur - 5);
      const fy = Math.min(y, y + offsetY - spread - blur - 5);
      x1 = Math.min(x1, fx);
      y1 = Math.min(y1, fy);
      x2 = Math.max(x2, fx + width + Math.abs(offsetX) + spread * 2 + blur * 2 + 10);
      y2 = Math.max(y2, fy + height + Math.abs(offsetY) + spread * 2 + blur * 2 + 10);
    }
    const d = blurValue * 2;
    [x, y, width, height] = [x1 - d, y1 - d, x2 - x1 + 2 * d, y2 - y1 + 2 * d];
  }
  const strokeWidth = Math.max(0, ...(shape.strokes ?? []).map((s) => {
    const w = s.strokeWidth ?? 0;
    return s.strokeAlignment === 'outer' ? w : s.strokeAlignment === 'inner' ? 0 : w / 2;
  }));
  const strokeMargin = Math.sqrt(2 * strokeWidth * strokeWidth) + (shape.type === 'path' ? strokeWidth : 0);
  /** @param {'offsetX' | 'offsetY'} axis */
  const shadowMargin = (axis) => Math.max(0, ...shadows.map((s) => Math.abs(s[axis] ?? 0) + (s.spread ?? 0) * 2 + (s.blur ?? 0) * 2 + 10));
  const h = Math.ceil(strokeMargin + shadowMargin('offsetX'));
  const v = Math.ceil(strokeMargin + shadowMargin('offsetY'));
  return { x: x - h, y: y - v, width: width + 2 * h, height: height + 2 * v };
}

/**
 * The color seen behind `target` in the design: the topmost shape drawn before it that meets its box, when that shape
 * covers the whole box with one opaque solid fill. Anything else (an image, a gradient, a translucent, blended,
 * rotated or flipped shape, a stroke or effect, a mask, rounded corners over the box, two shapes sharing the area)
 * gives none.
 * @param {PenpotShape} board @param {PenpotShape} target @param {Record<string, PenpotShape>} objects
 * @returns {Color | undefined}
 */
export function backdropOf(board, target, objects) {
  const box = boxOf(target);
  const boardBox = boxOf(board);
  if (!box || !boardBox) return undefined;
  /** @type {{ shape: PenpotShape, shown: Rect, plain: boolean }[]} drawn before the target, back to front */
  const before = [];
  let reached = false;
  /** @param {PenpotShape} shape @param {Rect} clip @param {boolean} plain no translucent, blended or masked parent */
  const walk = (shape, clip, plain) => {
    if (reached) return;
    if (shape === target) {
      reached = true;
      return;
    }
    const own = plain && (shape.opacity ?? 1) === 1 && (shape.blendMode ?? 'normal') === 'normal' && !shape.maskedGroup;
    const bounds = boxOf(shape);
    const shown = bounds && intersect(clip, renderBounds(shape, bounds));
    if (shown) before.push({ shape, shown, plain: own });
    // A board clips its children unless it shows its content (frame.cljs `frame-container`).
    const inner = shape.type === 'frame' && !shape.showContent ? bounds && intersect(clip, bounds) : clip;
    if (!inner) return;
    for (const child of drawOrder(shape, objects)) if (!child.hidden) walk(child, inner, own);
  };
  walk(board, boardBox, true);
  if (!reached) return undefined;
  for (let i = before.length - 1; i >= 0; i--) {
    const { shape, shown, plain } = before[i];
    if (!paints(shape) || !intersect(shown, box)) continue;
    const b = boxOf(shape);
    if (!plain || !b || !BOX_TYPES.has(shape.type) || (shape.rotation ?? 0) !== 0 || shape.flipX || shape.flipY) return undefined;
    if (!contains(shown, box) || strokesOrEffects(shape)) return undefined;
    const r = Math.max(shape.r1 ?? shape.rx ?? 0, shape.r2 ?? 0, shape.r3 ?? 0, shape.r4 ?? 0);
    if (r > 0 && !roundedCovers(b, r, box)) return undefined;
    const fill = colorOf(shape.fills, shape.appliedTokens?.fill);
    return fill && !('unsupported' in fill) && fill.value.length === 7 ? fill : undefined;
  }
  return undefined;
}

/**
 * The snapshot of one element.
 * @param {PenpotShape} shape @param {Rect} frameBox @param {Record<string, PenpotShape>} objects
 * @returns {Element}
 */
export function elementOf(shape, frameBox, objects) {
  const abs = boxOf(shape);
  /** @type {Element} */
  const element = {
    nodeId: shape.id,
    box: abs
      ? { x: round(abs.x - frameBox.x), y: round(abs.y - frameBox.y), width: round(abs.width), height: round(abs.height) }
      : { unsupported: 'no bounding box' },
  };
  if (shape.type === 'text') {
    // A fixed text keeps its height; auto-height and auto-width grow it with the content.
    if ('x' in element.box) element.box.heightFixed = shape.growType === 'fixed' || shape.growType === undefined;
    element.text = textOf(shape);
    drawnOn(element, shape);
    return element;
  }
  const fill = shape.type === 'image' ? { unsupported: 'image' } : colorOf(shape.fills, shape.appliedTokens?.fill);
  if (fill) element.fill = fill;
  const radius = radiusOf(shape);
  if (radius !== undefined) element.radius = radius;
  // A container with exactly one visible text (a button and its label) carries that text's type; with several,
  // each text is its own element.
  const texts = [...descendants(shape, objects)].filter((s) => s.type === 'text');
  if (texts.length === 1) {
    element.text = textOf(texts[0]);
    if (!('unsupported' in element.text)) delete element.text.textAlign;
  }
  const layout = layoutOf(shape, objects);
  if (layout) element.layout = layout;
  drawnOn(element, shape);
  return element;
}

/** Adds what a shape draws beside its fill: its border, shadow and effect. @param {Element} element @param {PenpotShape} shape */
function drawnOn(element, shape) {
  const border = borderOf(shape);
  if (border) element.border = border;
  const shadow = shadowOf(shape);
  if (shadow) element.shadow = shadow;
  const effect = effectOf(shape);
  if (effect) element.effect = effect;
}

/**
 * Builds the snapshot of the board `boardId` for the elements `ids`.
 * @param {PenpotPage} page what `get-page` answers
 * @param {{ fileId: string, boardId: string, ids: string[], fetchedAt: string }} options
 * @returns {Snapshot}
 * @throws {DesignError} when the board is missing, or an id has no layer, several layers, or shares a layer
 */
export function buildSnapshot(page, { fileId, boardId, ids, fetchedAt }) {
  const objects = page?.objects ?? {};
  const board = objects[boardId];
  if (!board) throw new DesignError([`the page has no board ${boardId}`]);
  const frameBox = boxOf(board);
  if (!frameBox) throw new DesignError([`${boardId} ("${board.name}") has no box; is it a board?`]);
  const found = findMarked(descendants(board, objects), ids, board.name);

  return {
    version: SNAPSHOT_VERSION,
    source: { provider: 'penpot', file: fileId, node: boardId, fetchedAt },
    frame: { name: board.name, width: round(frameBox.width), height: round(frameBox.height) },
    elements: Object.fromEntries(ids.map((id) => {
      const shape = /** @type {PenpotShape} */ (found.get(id));
      const element = elementOf(shape, frameBox, objects);
      // Where the design paints no fill, the color behind it lets the page paint that same color instead.
      if (!element.fill) {
        const backdrop = backdropOf(board, shape, objects);
        if (backdrop) element.backdrop = backdrop;
      }
      const opacity = opacityOf(/** @type {PenpotShape[]} */ (pathTo(board, shape, objects)));
      if (opacity !== undefined) element.opacity = opacity;
      return [id, element];
    })),
    ...coverageOf(coverLayer(board, frameBox, objects), new Set([...found.values()].map((s) => s.id))),
  };
}
