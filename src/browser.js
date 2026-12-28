// Functions that run inside the page through page.evaluate. Playwright sends them as source text, so each must be
// self-contained: no imports, no outer variables. They report raw computed values; Node reads and compares them.

/**
 * @typedef {{ x: number, y: number, width: number, height: number }} Rect
 * @typedef {{ fontFamily: string, fontSize: string, fontWeight: string, lineHeight: string, color: string,
 *   fontStyle: string, letterSpacing: string, textAlign: string, direction: string, decoration: string[],
 *   slack: { left: number, right: number } | null,
 *   fontAvailable: boolean | null, faceWeights: string[] | null }} RawText decoration: the lines drawn along the text,
 *   its own and those of the elements around it. slack: the room left and right of the line with the most of it, inside
 *   the named element's content box; null when there are no lines to measure (a field). fontAvailable: whether the browser has the
 *   first family, null when the element shows no characters to try it on. faceWeights: the weights of the page's web
 *   font faces for that family that did not fail to load, null when the page declares none (a font of the system)
 * @typedef {{ status: 'ok', box: Rect, backgroundColor: string, backgroundImage: string, radii: string[],
 *   padding: string[], rowGap: string, columnGap: string, display: string, gridColumns: string, gridRows: string,
 *   borders: { width: string, style: string, color: string }[], outline: { width: string, style: string, color: string },
 *   boxShadow: string, opacity: number, filter: string, backdropFilter: string,
 *   children: Rect[], texts: RawText[] }} RawElement borders: top, right, bottom, left. opacity: the element's and that of
 *   every element around it, multiplied. children: the boxes of its rendered element children in the flow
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
  /** @param {Element} el the lines text-decoration draws along its text: a decoration reaches what is inside, but not
   *   into an inline block, a float or an absolutely positioned element */
  const decorationOf = (el) => {
    /** @type {Set<string>} */
    const lines = new Set();
    for (let a = /** @type {Element | null} */ (el); a; a = a.parentElement) {
      const cs = getComputedStyle(a);
      for (const line of cs.textDecorationLine.split(' ')) if (line !== 'none') lines.add(line);
      if (cs.display.startsWith('inline-') || cs.float !== 'none' || ['absolute', 'fixed'].includes(cs.position)) break;
    }
    return [...lines];
  };
  /** @param {Element} el @param {Element} holder */
  const slackOf = (el, holder) => {
    if (isField(holder)) return null;
    const range = document.createRange();
    range.selectNodeContents(holder);
    /** @type {{ top: number, bottom: number, left: number, right: number }[]} */
    const lines = [];
    for (const r of range.getClientRects()) {
      if (r.width === 0) continue;
      const line = lines.find((l) => Math.min(l.bottom, r.bottom) - Math.max(l.top, r.top) > 0.5 * Math.min(l.bottom - l.top, r.height));
      if (line) {
        line.left = Math.min(line.left, r.left);
        line.right = Math.max(line.right, r.right);
      } else lines.push({ top: r.top, bottom: r.bottom, left: r.left, right: r.right });
    }
    const box = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const left = box.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
    const right = box.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight);
    const slacks = lines.map((l) => ({ left: l.left - left, right: right - l.right }));
    return slacks.length === 0 ? null : slacks.reduce((m, s) => (s.left + s.right > m.left + m.right ? s : m));
  };
  /** @param {Element} named @param {Element} el the element inside it that shows the text */
  const textOf = (named, el) => {
    const cs = getComputedStyle(el);
    const field = /** @type {HTMLInputElement} */ (el);
    // An empty field shows its placeholder, in the placeholder's color.
    const placeholder = isField(el) && !field.value && field.placeholder;
    const color = placeholder ? getComputedStyle(el, '::placeholder').color : cs.color;
    const sample = isField(el)
      ? (field.value || field.placeholder || '')
      : [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim();
    return { fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, lineHeight: cs.lineHeight, color,
      fontStyle: cs.fontStyle, letterSpacing: cs.letterSpacing, textAlign: cs.textAlign, direction: cs.direction,
      decoration: decorationOf(el), slack: slackOf(named, el),
      fontAvailable: hasFont(cs, sample), faceWeights: faceWeights(cs) };
  };

  /** @param {Element} el */
  const opacityOf = (el) => {
    let opacity = 1;
    for (let a = /** @type {Element | null} */ (el); a; a = a.parentElement) opacity *= Number(getComputedStyle(a).opacity);
    return opacity;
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
      borders: [
        { width: cs.borderTopWidth, style: cs.borderTopStyle, color: cs.borderTopColor },
        { width: cs.borderRightWidth, style: cs.borderRightStyle, color: cs.borderRightColor },
        { width: cs.borderBottomWidth, style: cs.borderBottomStyle, color: cs.borderBottomColor },
        { width: cs.borderLeftWidth, style: cs.borderLeftStyle, color: cs.borderLeftColor },
      ],
      outline: { width: cs.outlineWidth, style: cs.outlineStyle, color: cs.outlineColor },
      boxShadow: cs.boxShadow,
      opacity: opacityOf(el),
      filter: cs.filter,
      backdropFilter: cs.backdropFilter,
      display: cs.display,
      gridColumns: cs.gridTemplateColumns,
      gridRows: cs.gridTemplateRows,
      children: [...el.children]
        .filter((c) => rendered(c) && !['absolute', 'fixed'].includes(getComputedStyle(c).position))
        .map((c) => {
          const b = c.getBoundingClientRect();
          return { x: b.x, y: b.y, width: b.width, height: b.height };
        }),
      texts: textHolders(el).map((holder) => textOf(el, holder)),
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
 *   small: { id: string, width: number, height: number }[],
 *   covered: { id: string, by: string, points: number, of: number }[], unreachable: string[],
 *   images: { id: string, element: string, problem: 'broken' | 'pending' | 'distorted', natural: string, drawn: string }[]
 *   }} RawDefects covered: at `points` of the `of` points tried, something else is painted over the element
 */

/**
 * Finds layout defects among the named elements (those with a data-testid) under `root`, plus horizontal scroll of
 * the whole page.
 * @param {{ root: string | null, minTarget: number, allow: string[][], covered: boolean, images: boolean }} args covered,
 *   images: whether to look for these two, which scroll the page (and put it back)
 * @returns {Promise<RawDefects>}
 */
export async function defectsInPage({ root, minTarget, allow, covered, images }) {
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
    covered: [],
    unreachable: [],
    images: [],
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

  /** @type {Map<Element, { left: number, top: number }>} where everything that scrolls was, to put it back */
  const scrolled = new Map();
  /** @param {Element} el */
  const bringIntoView = (el) => {
    for (let a = /** @type {Element | null} */ (el.parentElement); a; a = a.parentElement) {
      if (!scrolled.has(a)) scrolled.set(a, { left: a.scrollLeft, top: a.scrollTop });
    }
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  };

  if (images) {
    for (const el of named) {
      const own = [el, ...el.querySelectorAll('img')].filter((i) => i instanceof HTMLImageElement && rendered(i) && i.closest('[data-testid]') === el);
      for (const img of /** @type {HTMLImageElement[]} */ (own)) {
        if (!img.complete) {
          bringIntoView(img); // a lazy image loads once it is near the viewport
          await Promise.race([
            new Promise((done) => { img.addEventListener('load', done, { once: true }); img.addEventListener('error', done, { once: true }); }),
            new Promise((done) => { setTimeout(done, 5000); }),
          ]);
        }
        const cs = getComputedStyle(img);
        const width = img.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        const height = img.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
        const { naturalWidth: nw, naturalHeight: nh } = img;
        /** @param {'broken' | 'pending' | 'distorted'} problem */
        const report = (problem) => result.images.push({ id: idOf(el), element: describe(img), problem, natural: `${nw}×${nh}`, drawn: `${width}×${height}` });
        if (!img.complete) report('pending');
        else if (nw === 0 || nh === 0) report('broken');
        // An SVG keeps its own proportions inside the box; object-fit other than fill does so for any image.
        else if (cs.objectFit === 'fill' && !/\.svg(?:[?#]|$)|^data:image\/svg/i.test(img.currentSrc) && width > 0 && height > 0) {
          const off = Math.abs(width - (height * nw) / nh);
          if (off > 1 && off / width > 0.02) report('distorted');
        }
      }
    }
  }

  if (covered) {
    // Hit testing passes over pointer-events: none, on what covers and on what is covered; paint does not.
    const style = document.createElement('style');
    style.textContent = '*, *::before, *::after { pointer-events: auto !important; }';
    document.head.append(style);
    /** @param {Element} el whether it paints something at a point in its box */
    const paintsBox = (el) => {
      if (el.matches('img, canvas, video, iframe, object, embed') || el instanceof SVGElement) return true;
      return [getComputedStyle(el), getComputedStyle(el, '::before'), getComputedStyle(el, '::after')].some((cs, i) => {
        if (i > 0 && cs.content === 'none') return false;
        return cs.backgroundImage !== 'none' || !/^(?:rgba\(.*,\s*0\)|.*\/\s*0\)|transparent)$/.test(cs.backgroundColor);
      });
    };
    for (const el of named) {
      let box = el.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) continue;
      if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) {
        bringIntoView(el);
        box = el.getBoundingClientRect();
      }
      let tried = 0;
      /** @type {string[]} */
      const over = [];
      for (const [fx, fy] of [[0.5, 0.5], [0.2, 0.25], [0.8, 0.25], [0.2, 0.75], [0.8, 0.75]]) {
        const stack = document.elementsFromPoint(box.left + box.width * fx, box.top + box.height * fy);
        const at = stack.findIndex((s) => el.contains(s));
        if (at === -1) continue;
        tried++;
        const cover = stack.slice(0, at).find((s) => {
          if (!rendered(s) || !paintsBox(s)) return false;
          // Another named element over this one is an overlap, which has its own check.
          const owner = s.closest('[data-testid]');
          return !owner || owner.contains(el);
        });
        if (cover) over.push(describe(cover));
      }
      if (tried === 0) result.unreachable.push(idOf(el));
      else if (over.length > tried / 2) result.covered.push({ id: idOf(el), by: over[0], points: over.length, of: tried });
    }
    style.remove();
  }
  for (const [el, { left, top }] of scrolled) el.scrollTo({ left, top, behavior: 'instant' });
  return result;
}
