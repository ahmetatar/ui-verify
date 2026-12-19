// The Figma REST API, read with a personal access token (PLAN.md "Talking to Figma"). The only network code in
// ui-verify; tests pass their own fetch.

export const FIGMA_API = 'https://api.figma.com';

/** Figma could not be read: no token, a network error, or an HTTP error. */
export class FigmaError extends Error {
  /** @param {string} message @param {number} [status] */
  constructor(message, status) {
    super(message);
    this.name = 'FigmaError';
    this.status = status;
  }
}

/** @type {Record<number, string>} */
const HINTS = {
  400: 'check the file key and node id',
  403: 'the token is invalid, expired, or lacks the file_content:read scope, or cannot open this file',
  404: 'no such file; check the file key',
};

/**
 * The rate-limit headers Figma lists in Access-Control-Expose-Headers on its API responses.
 * @param {Headers} headers
 */
function rateLimitHint(headers) {
  const after = headers.get('retry-after');
  const tier = headers.get('x-figma-plan-tier');
  const type = headers.get('x-figma-rate-limit-type');
  return [
    `rate limited; retry after ${after ? `${after} seconds` : 'a while (Figma sent no Retry-After)'}`,
    tier && `plan tier ${tier}`,
    type && `limit type ${type}`,
  ].filter(Boolean).join('; ');
}

const NO_TOKEN = 'FIGMA_TOKEN is not set: make a personal access token with the file_content:read scope in Figma\'s settings';

/**
 * GETs a Figma API path with the token and returns its JSON, or throws Figma's own reason.
 * @param {string} url @param {string} token @param {typeof globalThis.fetch} fetch
 * @returns {Promise<any>}
 * @throws {FigmaError}
 */
async function getJson(url, token, fetch) {
  /** @type {Response} */
  let response;
  try {
    response = await fetch(url, { headers: { 'X-Figma-Token': token } });
  } catch (error) {
    throw new FigmaError(`could not reach Figma: ${/** @type {Error} */ (error).message}`);
  }
  if (!response.ok) {
    const status = response.status;
    const body = await response.text().catch(() => '');
    /** @type {string | undefined} Figma's own reason: {"status":403,"err":"Invalid token"} */
    let reason;
    try {
      reason = JSON.parse(body).err;
    } catch {
      reason = body.trim().slice(0, 200) || undefined;
    }
    const hint = status === 429 ? rateLimitHint(response.headers) : HINTS[status];
    throw new FigmaError(`Figma answered ${status}${reason ? ` (${reason})` : ''}${hint ? `: ${hint}` : ''}`, status);
  }
  try {
    return await response.json();
  } catch {
    throw new FigmaError('Figma answered with something that is not JSON');
  }
}

/**
 * GET /v1/files/:key/nodes?ids=<nodeId>: the node and its whole subtree.
 * @param {{ fileKey: string, nodeId: string, token: string | undefined, fetch?: typeof globalThis.fetch,
 *   api?: string }} options
 * @returns {Promise<import('./extract.js').FigmaNodesResponse>}
 * @throws {FigmaError}
 */
export async function getFileNodes({ fileKey, nodeId, token, fetch = globalThis.fetch, api = FIGMA_API }) {
  if (!token) throw new FigmaError(NO_TOKEN);
  const url = `${api}/v1/files/${encodeURIComponent(fileKey)}/nodes?ids=${encodeURIComponent(nodeId)}`;
  /** @type {import('./extract.js').FigmaNodesResponse} */
  const json = await getJson(url, token, fetch);
  // An id the file does not have comes back as 200 with { nodes: { "<id>": null } }.
  if (!json?.nodes?.[nodeId]) throw new FigmaError(`the file has no node ${nodeId}; check --node`);
  return json;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * The size a PNG gives in its IHDR chunk, or null when the bytes are not a PNG.
 * @param {Uint8Array} bytes
 * @returns {{ width: number, height: number } | null}
 */
export function pngSize(bytes) {
  if (bytes.length < 24 || PNG_SIGNATURE.some((b, i) => bytes[i] !== b)) return null;
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * GET /v1/images/:key?ids=<nodeId>&format=png: the node rendered by Figma, then the PNG itself. The node's own box
 * (use_absolute_bounds), so a frame renders at its width and height times the scale, shadows and overflow cut off.
 * The image URL is downloaded without the token: it is not Figma's API.
 * @param {{ fileKey: string, nodeId: string, scale: number, token: string | undefined,
 *   fetch?: typeof globalThis.fetch, api?: string }} options
 * @returns {Promise<{ png: Uint8Array, width: number, height: number }>}
 * @throws {FigmaError}
 */
export async function getImage({ fileKey, nodeId, scale, token, fetch = globalThis.fetch, api = FIGMA_API }) {
  if (!token) throw new FigmaError(NO_TOKEN);
  const query = new URLSearchParams({ ids: nodeId, scale: String(scale), format: 'png', use_absolute_bounds: 'true' });
  const url = `${api}/v1/images/${encodeURIComponent(fileKey)}?${query}`;
  /** @type {{ err?: string | null, images?: Record<string, string | null> }} */
  const json = await getJson(url, token, fetch);
  if (json?.err) throw new FigmaError(`Figma could not render: ${json.err}`);
  // Every id asked for is in the map; null when the render failed (no such node, or nothing visible to draw).
  const imageUrl = json?.images?.[nodeId];
  if (!imageUrl) throw new FigmaError(`Figma rendered no image of node ${nodeId}: the file has no such node, or it is hidden or draws nothing; check --node`);

  /** @type {Response} */
  let response;
  try {
    response = await fetch(imageUrl);
  } catch (error) {
    throw new FigmaError(`could not download the image Figma rendered: ${/** @type {Error} */ (error).message}`);
  }
  if (!response.ok) throw new FigmaError(`could not download the image Figma rendered: it answered ${response.status}`, response.status);
  const png = new Uint8Array(await response.arrayBuffer());
  const size = pngSize(png);
  if (!size) throw new FigmaError('the image Figma rendered is not a PNG');
  return { png, ...size };
}
