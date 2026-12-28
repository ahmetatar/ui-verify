// The snapshot format (PLAN.md "The snapshot") and its validator. A snapshot is one frame of a design, from any design
// tool: the elements a spec names, each with the values the checks compare. Nothing here knows a design tool; each
// provider (src/figma/) reads its tool and writes this format, naming itself in `source.provider`. A property the
// snapshot could not represent is recorded as { "unsupported": "<reason>" }, so a check that meets it is inconclusive
// instead of silently passing.

/**
 * @typedef {{ unsupported: string }} Unsupported
 * @typedef {{ value: string, variableId?: string, token?: string }} Color
 * @typedef {{ x: number, y: number, width: number, height: number, heightFixed?: boolean }} Box
 * @typedef {number | [number, number, number, number]} Radius corners top-left, top-right, bottom-right, bottom-left
 * @typedef {{ fontFamily: string, fontSize: number, fontWeight: number, lineHeight: number | 'normal',
 *   letterSpacing: number, italic: boolean, decoration: 'none' | 'underline' | 'line-through',
 *   textAlign?: 'left' | 'center' | 'right' | 'justify', color?: Color | Unsupported }} Text textAlign: only on a text
 *   layer wider than its words can make it (elsewhere the alignment shows nothing), never on a container's one text
 * @typedef {{ width: number | [number, number, number, number], color: Color }} Border width top, right, bottom, left
 * @typedef {{ inset?: true, x: number, y: number, blur: number, spread: number, color: Color }} Shadow as CSS's box-shadow
 * @typedef {{ mode: 'HORIZONTAL' | 'VERTICAL', gap?: number, crossGap?: number,
 *   padding: [number, number, number, number] }} FlexLayout padding top, right, bottom, left
 * @typedef {{ mode: 'GRID', columns: number, rows: number, columnGap?: number, rowGap?: number,
 *   padding: [number, number, number, number] }} GridLayout columns, rows: how many tracks the grid has. A gap is
 *   recorded only where two tracks meet and the design does not spread them
 * @typedef {FlexLayout | GridLayout} Layout
 * @typedef {{ nodeId: string, box: Box | Unsupported, fill?: Color | Unsupported, radius?: Radius | Unsupported,
 *   text?: Text | Unsupported, layout?: Layout | Unsupported, backdrop?: Color, border?: Border | Unsupported,
 *   shadow?: Shadow[] | Unsupported, opacity?: number | Unsupported, effect?: Unsupported }} Element backdrop: with no
 *   fill, the color seen behind the element in the design. No border, shadow or effect: the design draws none; no
 *   opacity: it is opaque. opacity: its layers' multiplied, up to the frame. effect: a blur or another effect, which
 *   CSS cannot be compared with
 * @typedef {{ nodeId: string, name: string, kind: 'text' | 'image' | 'graphic' }} Uncovered a visible layer no element
 *   of the snapshot stands for: what a test of this snapshot says nothing about
 * @typedef {{ nodeId: string, name: string, of: string }} Repeat a further instance of the component `of` (a node id)
 *   beside it, such as a list's second row: only the first one's layers are listed as uncovered
 * @typedef {{ provider: string, file: string, node: string, revision?: string, fetchedAt: string }} Source where the
 *   frame was read: the design tool (`figma`), its id for the file and the frame, the file's revision when the tool has
 *   one, and when
 * @typedef {{ version: 3, source: Source, frame: { name: string, width: number, height: number },
 *   elements: Record<string, Element>, uncovered: Uncovered[], repeats: Repeat[] }} Snapshot
 */

export const SNAPSHOT_VERSION = 3;

const HEX = /^#[0-9A-F]{6}([0-9A-F]{2})?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const ID = /^\S+$/;

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} v @returns {v is number} */
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
/** @param {unknown} v @returns {v is string} */
const isText = (v) => typeof v === 'string' && v.length > 0;

/**
 * Checks a parsed snapshot against the format.
 * Versions 1 and 2 (0.7.0 and before) are refused: they do not say which borders, shadows, opacities and layers they
 * left out, so a check of one would pass over them silently.
 * @param {unknown} value
 * @returns {string[]} one message per problem, each starting with the JSON path; empty when the snapshot is valid
 */
export function validateSnapshot(value) {
  /** @type {string[]} */
  const errors = [];
  /** @param {string} path @param {string} message */
  const fail = (path, message) => errors.push(`${path}: ${message}`);

  /**
   * Fails on keys outside `allowed` and on missing `required` keys; returns false when `v` is not an object.
   * @param {string} path @param {unknown} v @param {string[]} required @param {string[]} [optional]
   * @returns {v is Record<string, unknown>}
   */
  const shape = (path, v, required, optional = []) => {
    if (!isObject(v)) {
      fail(path, 'must be an object');
      return false;
    }
    for (const key of required) if (!(key in v)) fail(`${path}.${key}`, 'is missing');
    for (const key of Object.keys(v)) if (!required.includes(key) && !optional.includes(key)) fail(`${path}.${key}`, 'is not part of the format');
    return true;
  };

  /** @param {string} path @param {unknown} v @param {number} [min] */
  const number = (path, v, min = -Infinity) => {
    if (!isNumber(v)) fail(path, 'must be a number');
    else if (v < min) fail(path, `must be ${min} or more`);
  };

  /** @param {string} path @param {unknown} v */
  const text = (path, v) => {
    if (!isText(v)) fail(path, 'must be a non-empty string');
  };

  /** @param {string} path @param {unknown} v @param {string[]} values */
  const oneOf = (path, v, values) => {
    if (typeof v !== 'string' || !values.includes(v)) fail(path, `must be one of ${values.join(', ')}`);
  };

  /** @param {unknown} v @returns {boolean} */
  const isUnsupported = (v) => isObject(v) && 'unsupported' in v;

  /** @param {string} path @param {unknown} v */
  const unsupported = (path, v) => {
    if (shape(path, v, ['unsupported'])) text(`${path}.unsupported`, v.unsupported);
  };

  /**
   * Validates `v` with `check`, or as { unsupported } when it has that key.
   * @param {string} path @param {unknown} v @param {(path: string, v: unknown) => void} check
   */
  const orUnsupported = (path, v, check) => (isUnsupported(v) ? unsupported(path, v) : check(path, v));

  /** @param {string} path @param {unknown} v */
  const color = (path, v) => {
    if (!shape(path, v, ['value'], ['variableId', 'token'])) return;
    if (typeof v.value !== 'string' || !HEX.test(v.value)) fail(`${path}.value`, 'must be #RRGGBB or #RRGGBBAA, upper case');
    if ('variableId' in v) text(`${path}.variableId`, v.variableId);
    if ('token' in v) text(`${path}.token`, v.token);
  };

  /** @param {string} path @param {unknown} v */
  const box = (path, v) => {
    if (!shape(path, v, ['x', 'y', 'width', 'height'], ['heightFixed'])) return;
    number(`${path}.x`, v.x);
    number(`${path}.y`, v.y);
    number(`${path}.width`, v.width, 0);
    number(`${path}.height`, v.height, 0);
    if ('heightFixed' in v && typeof v.heightFixed !== 'boolean') fail(`${path}.heightFixed`, 'must be true or false');
  };

  /** @param {string} path @param {unknown} v */
  const four = (path, v) => {
    if (!Array.isArray(v) || v.length !== 4) fail(path, 'must be an array of 4 numbers');
    else v.forEach((n, i) => number(`${path}[${i}]`, n, 0));
  };

  /** @param {string} path @param {unknown} v */
  const radius = (path, v) => (Array.isArray(v) ? four(path, v) : number(path, v, 0));

  /** @param {string} path @param {unknown} v */
  const textStyle = (path, v) => {
    if (!shape(path, v, ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'italic', 'decoration'], ['textAlign', 'color'])) return;
    number(`${path}.letterSpacing`, v.letterSpacing);
    if (typeof v.italic !== 'boolean') fail(`${path}.italic`, 'must be true or false');
    oneOf(`${path}.decoration`, v.decoration, ['none', 'underline', 'line-through']);
    if ('textAlign' in v) oneOf(`${path}.textAlign`, v.textAlign, ['left', 'center', 'right', 'justify']);
    text(`${path}.fontFamily`, v.fontFamily);
    number(`${path}.fontSize`, v.fontSize, 0);
    if (!isNumber(v.fontWeight) || v.fontWeight < 1 || v.fontWeight > 1000) fail(`${path}.fontWeight`, 'must be a number from 1 to 1000');
    if (v.lineHeight !== 'normal') number(`${path}.lineHeight`, v.lineHeight, 0);
    if ('color' in v) orUnsupported(`${path}.color`, v.color, color);
  };

  /** @param {string} path @param {unknown} v */
  const layout = (path, v) => {
    if (isObject(v) && v.mode === 'GRID') {
      if (!shape(path, v, ['mode', 'columns', 'rows', 'padding'], ['columnGap', 'rowGap'])) return;
      for (const key of ['columns', 'rows']) {
        if (!Number.isInteger(v[key]) || /** @type {number} */ (v[key]) < 1) fail(`${path}.${key}`, 'must be a whole number from 1');
      }
      if ('columnGap' in v) number(`${path}.columnGap`, v.columnGap, 0);
      if ('rowGap' in v) number(`${path}.rowGap`, v.rowGap, 0);
      four(`${path}.padding`, v.padding);
      return;
    }
    if (!shape(path, v, ['mode', 'padding'], ['gap', 'crossGap'])) return;
    if (v.mode !== 'HORIZONTAL' && v.mode !== 'VERTICAL') fail(`${path}.mode`, 'must be HORIZONTAL, VERTICAL or GRID');
    if ('gap' in v) number(`${path}.gap`, v.gap, 0);
    if ('crossGap' in v) number(`${path}.crossGap`, v.crossGap, 0);
    four(`${path}.padding`, v.padding);
  };

  /** @param {string} path @param {unknown} v */
  const border = (path, v) => {
    if (!shape(path, v, ['width', 'color'])) return;
    radius(`${path}.width`, v.width);
    color(`${path}.color`, v.color);
  };

  /** @param {string} path @param {unknown} v */
  const shadows = (path, v) => {
    if (!Array.isArray(v) || v.length === 0) return fail(path, 'must be an array of at least one shadow');
    v.forEach((s, i) => {
      const at = `${path}[${i}]`;
      if (!shape(at, s, ['x', 'y', 'blur', 'spread', 'color'], ['inset'])) return;
      for (const key of ['x', 'y', 'spread']) number(`${at}.${key}`, s[key]);
      number(`${at}.blur`, s.blur, 0);
      color(`${at}.color`, s.color);
      if ('inset' in s && s.inset !== true) fail(`${at}.inset`, 'must be true, or left out');
    });
  };

  /** @param {string} path @param {unknown} v */
  const opacity = (path, v) => {
    if (!isNumber(v) || v < 0 || v > 1) fail(path, 'must be a number from 0 to 1');
  };

  /** @param {string} path @param {unknown} v */
  const element = (path, v) => {
    if (!shape(path, v, ['nodeId', 'box'], ['fill', 'radius', 'text', 'layout', 'backdrop', 'border', 'shadow', 'opacity', 'effect'])) return;
    if ('border' in v) orUnsupported(`${path}.border`, v.border, border);
    if ('shadow' in v) orUnsupported(`${path}.shadow`, v.shadow, shadows);
    if ('opacity' in v) orUnsupported(`${path}.opacity`, v.opacity, opacity);
    if ('effect' in v) unsupported(`${path}.effect`, v.effect);
    text(`${path}.nodeId`, v.nodeId);
    orUnsupported(`${path}.box`, v.box, box);
    if ('fill' in v) orUnsupported(`${path}.fill`, v.fill, color);
    if ('radius' in v) orUnsupported(`${path}.radius`, v.radius, radius);
    if ('text' in v) orUnsupported(`${path}.text`, v.text, textStyle);
    if ('layout' in v) orUnsupported(`${path}.layout`, v.layout, layout);
    if ('backdrop' in v) {
      if ('fill' in v) fail(`${path}.backdrop`, 'is only for an element with no fill');
      else color(`${path}.backdrop`, v.backdrop);
    }
  };

  if (isObject(value) && (value.version === 1 || value.version === 2)) {
    return [`$.version: ${value.version} is an earlier format, which does not record borders, shadows, opacity or the layers it leaves out: take a new snapshot`];
  }
  if (!shape('$', value, ['version', 'source', 'frame', 'elements', 'uncovered', 'repeats'])) return errors;
  const { version, source, frame, elements, uncovered, repeats } = value;
  if (version !== SNAPSHOT_VERSION) fail('$.version', `must be ${SNAPSHOT_VERSION}`);

  if (shape('$.source', source, ['provider', 'file', 'node', 'fetchedAt'], ['revision'])) {
    for (const key of ['provider', 'file', 'node', 'revision']) if (key in source) text(`$.source.${key}`, source[key]);
    if ('fetchedAt' in source && (typeof source.fetchedAt !== 'string' || !ISO_DATE.test(source.fetchedAt))) fail('$.source.fetchedAt', 'must be an ISO 8601 UTC time');
  }
  if (shape('$.frame', frame, ['name', 'width', 'height'])) {
    text('$.frame.name', frame.name);
    number('$.frame.width', frame.width, 1);
    number('$.frame.height', frame.height, 1);
  }
  if (!isObject(elements)) fail('$.elements', 'must be an object');
  else if (Object.keys(elements).length === 0) fail('$.elements', 'must name at least one element');
  else {
    for (const [id, el] of Object.entries(elements)) {
      const path = `$.elements[${JSON.stringify(id)}]`;
      if (!ID.test(id)) fail(path, 'the id must not be empty or hold whitespace');
      element(path, el);
    }
  }
  /** @param {string} path @param {unknown} v @param {(path: string, item: unknown) => void} check */
  const list = (path, v, check) => {
    if (!Array.isArray(v)) fail(path, 'must be an array');
    else v.forEach((item, i) => check(`${path}[${i}]`, item));
  };
  if ('uncovered' in value) {
    list('$.uncovered', uncovered, (path, v) => {
      if (!shape(path, v, ['nodeId', 'name', 'kind'])) return;
      text(`${path}.nodeId`, v.nodeId);
      if (typeof v.name !== 'string') fail(`${path}.name`, 'must be a string');
      oneOf(`${path}.kind`, v.kind, ['text', 'image', 'graphic']);
    });
  }
  if ('repeats' in value) {
    list('$.repeats', repeats, (path, v) => {
      if (!shape(path, v, ['nodeId', 'name', 'of'])) return;
      text(`${path}.nodeId`, v.nodeId);
      if (typeof v.name !== 'string') fail(`${path}.name`, 'must be a string');
      text(`${path}.of`, v.of);
    });
  }
  return errors;
}
