// Reading computed CSS values into the snapshot's units. Pure; the browser only reports the raw strings.

/** @param {number} n a channel from 0 to 255 */
const hex2 = (n) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0').toUpperCase();

/**
 * A computed color as #RRGGBB, or #RRGGBBAA when not opaque.
 * @param {string} value e.g. "rgb(31, 111, 235)", "rgba(0, 0, 0, 0)", "rgb(31 111 235 / 0.5)", "color(srgb 1 0 0)"
 * @returns {string | null} null for a color it cannot read (another color space, a keyword)
 */
export function parseColor(value) {
  const v = value.trim().toLowerCase();
  /** @type {number[] | null} */
  let rgb = null;
  let alpha = 1;
  const legacy = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+%?)\s*)?\)$/.exec(v);
  const modern = /^rgba?\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+%?)\s*)?\)$/.exec(v);
  const srgb = /^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+%?)\s*)?\)$/.exec(v);
  const match = legacy ?? modern;
  if (match) rgb = match.slice(1, 4).map(Number);
  else if (srgb) rgb = srgb.slice(1, 4).map((c) => Number(c) * 255);
  const a = (match ?? srgb)?.[4];
  if (a !== undefined) alpha = a.endsWith('%') ? Number(a.slice(0, -1)) / 100 : Number(a);
  if (!rgb || rgb.some(Number.isNaN) || Number.isNaN(alpha)) return null;
  return `#${rgb.map(hex2).join('')}${alpha < 1 ? hex2(alpha * 255) : ''}`;
}

/**
 * @param {string} value e.g. "16px"; "normal" and "0" read as 0 for gaps
 * @returns {number | null} null for anything not in px (a percentage, two values)
 */
export function parsePx(value) {
  const v = value.trim();
  if (v === '0' || v === 'normal') return 0;
  const m = /^(-?[\d.]+)px$/.exec(v);
  return m ? Number(m[1]) : null;
}

/**
 * The first family of a computed font-family list, unquoted.
 * @param {string} value e.g. '"Inter Var", Inter, sans-serif'
 */
export function firstFamily(value) {
  const m = /^\s*(?:"([^"]*)"|'([^']*)'|([^,]*))/.exec(value);
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
}

/** @typedef {{ inset: boolean, x: number, y: number, blur: number, spread: number, color: string }} CssShadow */

/**
 * The shadows of a computed box-shadow that show, first on top: "rgba(0, 0, 0, 0.1) 0px 4px 8px 0px inset, …".
 * @param {string} value
 * @returns {CssShadow[] | null} null when one cannot be read (a color in another space)
 */
export function parseShadows(value) {
  if (value.trim() === 'none') return [];
  /** @type {CssShadow[]} */
  const shadows = [];
  for (const part of value.split(/,(?![^(]*\))/)) {
    const m = /^(.*?)\s*(-?[\d.]+)px (-?[\d.]+)px (-?[\d.]+)px (-?[\d.]+)px( inset)?$/.exec(part.trim());
    if (!m) return null;
    const color = parseColor(m[1]);
    if (color === null) return null;
    const [x, y, blur, spread] = m.slice(2, 6).map(Number);
    // Frameworks leave empty ones behind: no size, or transparent.
    if (/^#[0-9A-F]{6}00$/.test(color) || (x === 0 && y === 0 && blur === 0 && spread === 0)) continue;
    shadows.push({ inset: m[6] !== undefined, x, y, blur, spread, color });
  }
  return shadows;
}
