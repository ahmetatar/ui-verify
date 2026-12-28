// Token names for the snapshot's colors (PLAN.md "Talking to Figma", decision 2): read from a design tokens file in the
// W3C format (DTCG), matched by the Figma variable id a token carries, then by a value exactly one token has. A color
// may differ by mode, `"$value": { "light": …, "dark": … }` (as acproof-design writes it); one mode is read.

import { parseColor } from './css.js';
import { toHex } from './color.js';

/**
 * @typedef {import('./snapshot/format.js').Snapshot} Snapshot
 * @typedef {import('./snapshot/format.js').Color} Color
 * @typedef {{ name: string, value: string | null, variableId?: string }} ColorToken value: #RRGGBB or #RRGGBBAA, null
 *   when the token's color cannot be compared (another color space)
 * @typedef {{ named: string[], notes: string[] }} NamingReport
 */

/** A tokens file that cannot be read: exit 2. */
export class TokensError extends Error {
  /** @param {string[]} problems */
  constructor(problems) {
    super(`the tokens file cannot be read:\n${problems.map((p) => `  ${p}`).join('\n')}`);
    this.problems = problems;
  }
}

const ALIAS = /^\{([^{}]+)\}$/;

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * A token's color as the snapshot writes it.
 * @param {unknown} value a hex or CSS rgb() string, or the DTCG object { colorSpace, components, alpha }
 * @returns {string | null | undefined} null: a color in another space; undefined: not a color
 */
export function colorOf(value) {
  if (typeof value === 'string') {
    const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value.trim());
    if (!hex) return parseColor(value) ?? undefined;
    let digits = hex[1].toUpperCase();
    if (digits.length <= 4) digits = [...digits].map((d) => d + d).join('');
    return `#${digits.endsWith('FF') && digits.length === 8 ? digits.slice(0, 6) : digits}`;
  }
  if (!isObject(value) || typeof value.colorSpace !== 'string' || !Array.isArray(value.components)) return undefined;
  if (value.colorSpace !== 'srgb') return null;
  const [r, g, b] = value.components.map((c) => (c === 'none' ? 0 : c));
  const a = value.alpha ?? 1;
  if (value.components.length !== 3 || ![r, g, b, a].every((c) => typeof c === 'number' && c >= 0 && c <= 1)) return undefined;
  return toHex({ r, g, b, a });
}

/**
 * A color given per mode: an object of mode names that is no DTCG color object, on a token typed color or untyped.
 * @param {{ value: unknown, type?: string }} token
 * @returns {token is { value: Record<string, unknown>, type?: string }}
 */
const isPerMode = (token) => (token.type === undefined || token.type === 'color') && isObject(token.value) && !('colorSpace' in token.value);

/**
 * The color tokens of a DTCG file: every token whose type (its own or a group's) is color, or that has none and
 * holds a color. Aliases ("{group.token}") resolve to the token they name, in the same mode.
 * @param {unknown} file the parsed JSON
 * @param {{ mode?: string }} [options] mode: the mode whose colors are read where a token gives one per mode; a file
 *   with such tokens needs it, a file without them refuses it
 * @returns {ColorToken[]}
 * @throws {TokensError}
 */
export function readTokens(file, { mode } = {}) {
  if (!isObject(file)) throw new TokensError(['the file must hold a JSON object of groups and tokens']);
  /** @type {Map<string, { value: unknown, type?: string, variableId?: string }>} */
  const all = new Map();
  /** @type {string[]} */
  const problems = [];
  /** @param {Record<string, any>} group @param {string[]} path @param {string | undefined} type */
  const walk = (group, path, type) => {
    const ownType = typeof group.$type === 'string' ? group.$type : type;
    if ('$value' in group) {
      const name = path.join('.');
      const figma = group.$extensions?.['com.figma'];
      const variableId = figma?.variableId;
      if (variableId !== undefined && typeof variableId !== 'string') problems.push(`${name}: $extensions["com.figma"].variableId must be a string`);
      all.set(name, { value: group.$value, type: ownType, variableId: typeof variableId === 'string' ? variableId : undefined });
      return;
    }
    for (const [key, child] of Object.entries(group)) {
      if (key.startsWith('$') || !isObject(child)) continue;
      walk(child, [...path, key], ownType);
    }
  };
  walk(file, [], undefined);

  const perMode = [...all.values()].filter(isPerMode);
  const modes = [...new Set(perMode.flatMap((token) => Object.keys(token.value)))];
  if (perMode.length > 0 && mode === undefined) {
    throw new TokensError([...problems, `${perMode.length === 1 ? '1 token gives' : `${perMode.length} tokens give`} a color per mode (${modes.join(', ')}): choose one with --mode`]);
  }
  if (perMode.length === 0 && mode !== undefined) {
    throw new TokensError([...problems, `--mode ${mode}: no token gives a color per mode`]);
  }

  /** @param {string} name @param {string[]} seen @returns {{ value: unknown, type?: string }} */
  const resolve = (name, seen) => {
    let token = /** @type {{ value: unknown, type?: string }} */ (all.get(name));
    if (isPerMode(token)) {
      if (!Object.hasOwn(token.value, /** @type {string} */ (mode))) throw new Error(`has no ${mode} value (${Object.keys(token.value).join(', ')})`);
      token = { value: token.value[/** @type {string} */ (mode)], type: token.type };
    }
    const alias = typeof token.value === 'string' ? ALIAS.exec(token.value.trim()) : null;
    if (!alias) return token;
    const target = alias[1];
    if (seen.includes(target)) throw new Error(`the aliases loop: ${[...seen, target].join(' → ')}`);
    if (!all.has(target)) throw new Error(`names ${token.value}, which is not a token`);
    const resolved = resolve(target, [...seen, target]);
    return { value: resolved.value, type: token.type ?? resolved.type };
  };

  /** @type {ColorToken[]} */
  const tokens = [];
  for (const [name, token] of all) {
    let resolved;
    try {
      resolved = resolve(name, [name]);
    } catch (error) {
      problems.push(`${name}: ${/** @type {Error} */ (error).message}`);
      continue;
    }
    if (resolved.type !== undefined && resolved.type !== 'color') continue;
    const value = colorOf(resolved.value);
    if (value === undefined) {
      if (resolved.type === 'color') problems.push(`${name}: ${JSON.stringify(resolved.value)} is not a color`);
      continue;
    }
    tokens.push({ name, value, ...(token.variableId ? { variableId: token.variableId } : {}) });
  }
  if (problems.length > 0) throw new TokensError(problems);
  return tokens;
}

/**
 * Writes a token name into each color of the snapshot that one token names: the token carrying the color's Figma
 * variable id, else the one token with its value. Several tokens leave the color without a name.
 * @param {Snapshot} snapshot changed in place
 * @param {ColorToken[]} tokens
 * @returns {NamingReport} named: one line per name written; notes: colors left unnamed, or named by a token whose
 *   value differs from the design's
 */
export function nameColors(snapshot, tokens) {
  /** @type {NamingReport} */
  const report = { named: [], notes: [] };
  for (const [id, element] of Object.entries(snapshot.elements)) {
    /** @type {[string, Color | { unsupported: string } | undefined][]} */
    const colors = [['fill', element.fill], ['backdrop', element.backdrop]];
    if (element.text && !('unsupported' in element.text)) colors.push(['text.color', element.text.color]);
    if (element.border && !('unsupported' in element.border)) colors.push(['border.color', element.border.color]);
    if (Array.isArray(element.shadow)) element.shadow.forEach((s, i) => colors.push([`shadow[${i}].color`, s.color]));
    for (const [property, color] of colors) {
      if (!color || 'unsupported' in color) continue;
      const where = `${id} ${property}`;
      const byId = color.variableId ? tokens.filter((t) => t.variableId === color.variableId) : [];
      if (byId.length > 1) {
        report.notes.push(`${where}: ${byId.length} tokens carry ${color.variableId} (${byId.map((t) => t.name).join(', ')}); no name`);
        continue;
      }
      if (byId.length === 1) {
        const [token] = byId;
        color.token = token.name;
        report.named.push(`${where} ${color.value}: ${token.name} (variable id)`);
        if (token.value !== color.value) {
          report.notes.push(`${where}: ${token.name} holds ${token.value ?? 'a color in another space'}; the design ${color.value}`);
        }
        continue;
      }
      const byValue = tokens.filter((t) => t.value === color.value);
      if (byValue.length === 1) {
        color.token = byValue[0].name;
        report.named.push(`${where} ${color.value}: ${byValue[0].name} (value)`);
      } else if (byValue.length > 1) {
        report.notes.push(`${where} ${color.value}: ${byValue.length} tokens hold it (${byValue.map((t) => t.name).join(', ')}); no name`);
      }
    }
  }
  return report;
}
