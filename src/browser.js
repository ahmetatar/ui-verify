// Functions that run inside the page through page.evaluate. Playwright sends them as source text, so each must be
// self-contained: no imports, no outer variables. They report raw computed values; Node reads and compares them.

/**
 * @typedef {{ x: number, y: number, width: number, height: number }} Rect
 * @typedef {{ fontFamily: string, fontSize: string, fontWeight: string, lineHeight: string, color: string,
 *   fontAvailable: boolean | null, faceWeights: string[] | null }} RawText fontAvailable: whether the browser has the
 *   first family, null when the element shows no characters to try it on. faceWeights: the weights of the page's web
 *   font faces for that family that did not fail to load, null when the page declares none (a font of the system)
 * @typedef {{ status: 'ok', box: Rect, backgroundColor: string, backgroundImage: string, radii: string[],
 *   padding: string[], rowGap: string, columnGap: string, display: string, gridColumns: string, gridRows: string,
 *   children: Rect[], texts: RawText[] }} RawElement children: the boxes of its rendered element children in the flow
 *   (not absolutely or fixed positioned), in document order. gridColumns, gridRows: grid-template-columns and -rows as
 *   computed, which on a grid lists every track's size
 * @typedef {{ status: 'missing' } | { status: 'hidden' } | { status: 'many', count: number }} Absent
 * @typedef {{ viewportWidth: number, frame: Absent | { status: 'ok' } | null,
 *   elements: Record<string, RawElement | Absent> }} RawMeasurement
 */

/**
 * Measures the elements `ids` by data-testid. Boxes are relative to the element `frame` (a test id) when given,
 * otherwise to the page (document coordinates).
 * @param {{ ids: string[], frame: string | null }} args
 * @returns {Promise<RawMeasurement>}
 */
export async function measureInPage({ ids, frame }) {
  await document.fonts.ready;
  /** @param {Element} el */
  // Shown: it has a box, and neither it nor an ancestor is hidden by display, visibility or opacity 0.
  const rendered = (el) => el.getClientRects().length > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  /** @param {string} id @returns {{ el: Element } | import('./browser.js').Absent} */
  const find = (id) => {
    const all = [...document.querySelectorAll(`[data-testid="${CSS.escape(id)}"]`)];
    const shown = all.filter(rendered);
    if (shown.length === 1) return { el: shown[0] };
    if (shown.length > 1) return { status: 'many', count: shown.length };
    return { status: all.length > 0 ? 'hidden' : 'missing' };
  };
  /** @param {Element} el */
  const isField = (el) => el.matches('input, textarea, select');
  /** @param {Element} el */
  const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '');
  /** @param {Element} el @returns {Element[]} the elements that show its text: itself, or the ones inside */
  const textHolders = (el) => {
    if (isField(el) || ownText(el)) return [el];
    return [...el.querySelectorAll('*')].filter((d) => rendered(d) && (isField(d) || ownText(d)));
  };
  const GENERIC = ['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'math', 'emoji', 'fangsong',
    'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded'];
  const canvas = document.createElement('canvas').getContext('2d');
  /** @param {CSSStyleDeclaration} cs @returns {{ name: string, generic: boolean }} the first family of `cs` */
  const firstFamily = (cs) => {
    const list = cs.fontFamily.trim();
    const quoted = /^(["'])((?:\\.|(?!\1).)*)\1/.exec(list);
    if (quoted) return { name: quoted[2].replace(/\\(.)/g, '$1'), generic: false };
    const name = list.split(',')[0].trim();
    return { name, generic: GENERIC.includes(name.toLowerCase()) };
  };
  /**
   * Whether the browser has the first family of `cs` for `sample`: a family it lacks falls back, so the sample
   * measures the same as with each generic family alone. A family it has differs from at least one of them.
   * @param {CSSStyleDeclaration} cs @param {string} sample
   */
  const hasFont = (cs, sample) => {
    const { name, generic } = firstFamily(cs);
    if (generic) return true;
    if (!canvas || !sample) return null;
    /** @param {string} families */
    const width = (families) => {
      canvas.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${families}`;
      return canvas.measureText(sample).width;
    };
    const family = `"${name.replace(/["\\]/g, '\\$&')}"`;
    return ['monospace', 'serif', 'sans-serif'].some((g) => width(`${family}, ${g}`) !== width(g));
  };
  /** @param {CSSStyleDeclaration} cs */
  const faceWeights = (cs) => {
    const name = firstFamily(cs).name.toLowerCase();
    const faces = [...document.fonts].filter((f) => f.family.replace(/^(["'])(.*)\1$/, '$2').toLowerCase() === name);
    return faces.length === 0 ? null : faces.filter((f) => f.status !== 'error').map((f) => f.weight);
  };
  /** @param {Element} el */
  const textOf = (el) => {
    const cs = getComputedStyle(el);
    const field = /** @type {HTMLInputElement} */ (el);
    // An empty field shows its placeholder, in the placeholder's color.
    const placeholder = isField(el) && !field.value && field.placeholder;
    const color = placeholder ? getComputedStyle(el, '::placeholder').color : cs.color;
    const sample = isField(el)
      ? (field.value || field.placeholder || '')
      : [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim();
    return { fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, lineHeight: cs.lineHeight, color,
      fontAvailable: hasFont(cs, sample), faceWeights: faceWeights(cs) };
  };

  let origin = { x: -window.scrollX, y: -window.scrollY };
  /** @type {RawMeasurement['frame']} */
  let frameStatus = null;
  if (frame !== null) {
    const found = find(frame);
    if ('el' in found) {
      const r = found.el.getBoundingClientRect();
      origin = { x: r.x, y: r.y };
      frameStatus = { status: 'ok' };
    } else {
      frameStatus = found;
    }
  }

  /** @type {RawMeasurement['elements']} */
  const elements = {};
  for (const id of ids) {
    const found = find(id);
    if (!('el' in found)) {
      elements[id] = found;
      continue;
    }
    const el = found.el;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    elements[id] = {
      status: 'ok',
      box: { x: r.x - origin.x, y: r.y - origin.y, width: r.width, height: r.height },
      backgroundColor: cs.backgroundColor,
      backgroundImage: cs.backgroundImage,
      radii: [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius],
      padding: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft],
      rowGap: cs.rowGap,
      columnGap: cs.columnGap,
      display: cs.display,
      gridColumns: cs.gridTemplateColumns,
      gridRows: cs.gridTemplateRows,
      children: [...el.children]
        .filter((c) => rendered(c) && !['absolute', 'fixed'].includes(getComputedStyle(c).position))
        .map((c) => {
          const b = c.getBoundingClientRect();
          return { x: b.x, y: b.y, width: b.width, height: b.height };
        }),
      texts: textHolders(el).map(textOf),
    };
  }
  return { viewportWidth: window.innerWidth, frame: frameStatus, elements };
}

/**
 * @typedef {{ root: import('./browser.js').Absent | { status: 'ok' },
 *   page: { scrollWidth: number, clientWidth: number },
 *   outside: { id: string, ancestor: string, side: string, by: number }[],
 *   clipped: { id: string, element: string, axis: 'x' | 'y', content: number, box: number }[],
 *   overlaps: { a: string, b: string, width: number, height: number }[],
 *   small: { id: string, width: number, height: number }[] }} RawDefects
 */

/**
 * Finds layout defects among the named elements (those with a data-testid) under `root`, plus horizontal scroll of
 * the whole page.
 * @param {{ root: string | null, minTarget: number, allow: string[][] }} args
 * @returns {Promise<RawDefects>}
 */
export async function defectsInPage({ root, minTarget, allow }) {
  await document.fonts.ready;
  // Chromium lays out in 1/64 px units; smaller differences are rounding, not layout.
  const EPS = 1 / 64;
  /** @param {Element} el */
  // Shown: it has a box, and neither it nor an ancestor is hidden by display, visibility or opacity 0.
  const rendered = (el) => el.getClientRects().length > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  /** @param {Element} el */
  const describe = (el) => {
    const id = el.getAttribute('data-testid');
    return id ? `[data-testid="${id}"]` : `<${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}>`;
  };
  /** @param {string} v */
  const clips = (v) => v === 'hidden' || v === 'clip';
  /** @param {Element} el */
  const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '');

  /** @type {RawDefects} */
  const result = {
    root: { status: 'ok' },
    page: { scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth },
    outside: [],
    clipped: [],
    overlaps: [],
    small: [],
  };

  /** @type {Element} */
  let scope = document.documentElement;
  if (root !== null) {
    const all = [...document.querySelectorAll(`[data-testid="${CSS.escape(root)}"]`)];
    const shown = all.filter(rendered);
    if (shown.length !== 1) {
      result.root = shown.length > 1 ? { status: 'many', count: shown.length } : { status: all.length > 0 ? 'hidden' : 'missing' };
      return result;
    }
    scope = shown[0];
  }
  const named = [...scope.querySelectorAll('[data-testid]')].filter(rendered);
  const idOf = (/** @type {Element} */ el) => /** @type {string} */ (el.getAttribute('data-testid'));

  for (const el of named) {
    const r = el.getBoundingClientRect();
    // overflow: outside an ancestor that clips it
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (!clips(cs.overflowX) && !clips(cs.overflowY)) continue;
      const ar = a.getBoundingClientRect();
      const left = ar.left + a.clientLeft;
      const top = ar.top + a.clientTop;
      const sides = [];
      if (clips(cs.overflowX)) sides.push(['left', left - r.left], ['right', r.right - (left + a.clientWidth)]);
      if (clips(cs.overflowY)) sides.push(['top', top - r.top], ['bottom', r.bottom - (top + a.clientHeight)]);
      const [side, by] = /** @type {[string, number]} */ (sides.reduce((m, s) => (s[1] > m[1] ? s : m), ['', 0]));
      if (by > EPS) {
        result.outside.push({ id: idOf(el), ancestor: describe(a), side, by });
        break;
      }
    }
    // clipping: text cut inside the element; a text inside a nested named element is that element's
    const holders = [el, ...el.querySelectorAll('*')].filter((d) => d === el || (rendered(d) && ownText(d) && d.closest('[data-testid]') === el));
    for (const h of holders) {
      const cs = getComputedStyle(h);
      if (clips(cs.overflowX) && h.scrollWidth > h.clientWidth) {
        result.clipped.push({ id: idOf(el), element: describe(h), axis: 'x', content: h.scrollWidth, box: h.clientWidth });
      } else if (clips(cs.overflowY) && h.scrollHeight > h.clientHeight) {
        result.clipped.push({ id: idOf(el), element: describe(h), axis: 'y', content: h.scrollHeight, box: h.clientHeight });
      }
    }
    // touch-target
    if (el.matches('a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [tabindex]:not([tabindex="-1"])')) {
      if (r.width < minTarget - EPS || r.height < minTarget - EPS) result.small.push({ id: idOf(el), width: r.width, height: r.height });
    }
  }

  // overlap: two named elements, neither inside the other
  const allowed = new Set(allow.flatMap(([a, b]) => [`${a}\u0000${b}`, `${b}\u0000${a}`]));
  for (let i = 0; i < named.length; i++) {
    for (let j = i + 1; j < named.length; j++) {
      const a = named[i];
      const b = named[j];
      if (a.contains(b) || b.contains(a) || allowed.has(`${idOf(a)}\u0000${idOf(b)}`)) continue;
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      const width = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const height = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (width > EPS && height > EPS) result.overlaps.push({ a: idOf(a), b: idOf(b), width, height });
    }
  }
  return result;
}
