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

/**
 * GET /v1/files/:key/nodes?ids=<nodeId>: the node and its whole subtree.
 * @param {{ fileKey: string, nodeId: string, token: string | undefined, fetch?: typeof globalThis.fetch,
 *   api?: string }} options
 * @returns {Promise<import('./extract.js').FigmaNodesResponse>}
 * @throws {FigmaError}
 */
export async function getFileNodes({ fileKey, nodeId, token, fetch = globalThis.fetch, api = FIGMA_API }) {
  if (!token) throw new FigmaError('FIGMA_TOKEN is not set: make a personal access token with the file_content:read scope in Figma\'s settings');
  const url = `${api}/v1/files/${encodeURIComponent(fileKey)}/nodes?ids=${encodeURIComponent(nodeId)}`;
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
  /** @type {import('./extract.js').FigmaNodesResponse} */
  let json;
  try {
    json = await response.json();
  } catch {
    throw new FigmaError('Figma answered with something that is not JSON');
  }
  // An id the file does not have comes back as 200 with { nodes: { "<id>": null } }.
  if (!json?.nodes?.[nodeId]) throw new FigmaError(`the file has no node ${nodeId}; check --node`);
  return json;
}
