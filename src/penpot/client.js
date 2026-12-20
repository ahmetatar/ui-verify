// Penpot's RPC API, read with a personal access token (PLAN.md "The Penpot provider"). Tests pass their own fetch.
// The API is Penpot's backend (`/api/main/methods/<name>`, Penpot 2.12 and later): JSON in, and JSON out with camelCase
// keys when asked for with `Accept: application/json` (transit otherwise).

export const PENPOT_URL = 'https://design.penpot.app';

/** Penpot could not be read: no token, a network error, or an HTTP error. */
export class PenpotError extends Error {
  /** @param {string} message @param {number} [status] */
  constructor(message, status) {
    super(message);
    this.name = 'PenpotError';
    this.status = status;
  }
}

/** @type {Record<number, string>} */
const HINTS = {
  400: 'check the file, page and board ids',
  401: 'the token is missing, invalid or expired; make one in Penpot under Your account > Integrations',
  403: 'the token cannot open this file',
  404: 'no such file, or the token\'s account cannot see it; check the file id',
};

const NO_TOKEN = 'PENPOT_TOKEN is not set: make a personal access token in Penpot under Your account > Integrations';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** @param {string} id */
export const isUuid = (id) => UUID.test(id);

/**
 * The ids in a link Penpot's "Copy link" gives for a selected board:
 * `https://design.penpot.app/?screen=workspace&team-id=…&file-id=…&page-id=…&board-id=…` (Penpot 2.20; recorded
 * 2026-12-20). Older versions put the same parameters after the hash: `…/#/workspace?file-id=…`.
 * @param {string} link
 * @returns {{ api: string, fileId?: string, pageId?: string, boardIds: string[] }} api: the instance the link is on
 * @throws {TypeError} when the link is not a URL
 */
export function parseLink(link) {
  const url = new URL(link);
  const hash = url.hash.replace(/^#/, '');
  const hashQuery = new URLSearchParams(hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '');
  /** @param {string} key */
  const all = (key) => [...url.searchParams.getAll(key), ...hashQuery.getAll(key)];
  return {
    api: `${url.origin}${url.pathname.replace(/\/+$/, '')}`,
    fileId: all('file-id')[0],
    pageId: all('page-id')[0],
    boardIds: all('board-id').flatMap((v) => v.split(',')).filter(Boolean),
  };
}

/**
 * POST /api/main/methods/get-page with the board as `objectId`: the page with only the board and its subtree in
 * `objects`.
 * @param {{ fileId: string, pageId: string, boardId: string, token: string | undefined,
 *   fetch?: typeof globalThis.fetch, api?: string }} options
 * @returns {Promise<import('./extract.js').PenpotPage>}
 * @throws {PenpotError}
 */
export async function getPage({ fileId, pageId, boardId, token, fetch = globalThis.fetch, api = PENPOT_URL }) {
  if (!token) throw new PenpotError(NO_TOKEN);
  /** @type {Response} */
  let response;
  try {
    response = await fetch(`${api}/api/main/methods/get-page`, {
      method: 'POST',
      headers: {
        Authorization: `Token ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        // Instances may require some x-client header (Penpot's client-header-check flag); any value passes.
        'X-Client': 'ui-verify',
      },
      body: JSON.stringify({ fileId, pageId, objectId: boardId }),
    });
  } catch (error) {
    throw new PenpotError(`could not reach Penpot at ${api}: ${/** @type {Error} */ (error).message}`);
  }
  if (!response.ok) {
    const status = response.status;
    const body = await response.text().catch(() => '');
    /** @type {string | undefined} Penpot's own reason: {"type":"authentication","code":"authentication-required","hint":"…"} */
    let reason;
    try {
      const json = JSON.parse(body);
      reason = [json.code, json.hint].filter(Boolean).join(': ') || undefined;
    } catch {
      reason = body.trim().slice(0, 200) || undefined;
    }
    const after = response.headers.get('retry-after');
    const hint = status === 429 ? `rate limited; retry after ${after ? `${after} seconds` : 'a while (Penpot sent no Retry-After)'}` : HINTS[status];
    throw new PenpotError(`Penpot answered ${status}${reason ? ` (${reason})` : ''}${hint ? `: ${hint}` : ''}`, status);
  }
  /** @type {import('./extract.js').PenpotPage} */
  let page;
  try {
    page = await response.json();
  } catch {
    throw new PenpotError('Penpot answered with something that is not JSON');
  }
  if (!page?.objects?.[boardId]) throw new PenpotError(`the page has no board ${boardId}; check the page and board ids`);
  return page;
}
