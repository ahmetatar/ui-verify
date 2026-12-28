// Colors as the snapshot writes them. Shared by the providers and the tokens reader; knows no design tool.

/**
 * @param {number} c a channel from 0 to 1. Figma sends 32-bit floats (0.7 as 0.699999988), which would round 178.5 down
 *   where the browser rounds it up, so the float noise goes first.
 */
const hex2 = (c) => Math.round(Number((Math.min(1, Math.max(0, c)) * 255).toFixed(4))).toString(16).padStart(2, '0').toUpperCase();

/**
 * @param {{ r: number, g: number, b: number, a: number }} color sRGB channels and alpha, each from 0 to 1
 * @param {number} [opacity] multiplied into the alpha (a paint's own opacity)
 * @returns {string} #RRGGBB, or #RRGGBBAA when not opaque
 */
export function toHex({ r, g, b, a }, opacity = 1) {
  const alpha = a * opacity;
  return `#${hex2(r)}${hex2(g)}${hex2(b)}${alpha < 1 ? hex2(alpha) : ''}`;
}
