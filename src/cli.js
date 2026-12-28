import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { getFileNodes, getImage, FigmaError } from './figma/client.js';
import { buildSnapshot, normalizeNodeId } from './figma/extract.js';
import { getPage, isUuid, parseLink, PENPOT_URL, PenpotError } from './penpot/client.js';
import { buildSnapshot as buildPenpotSnapshot } from './penpot/extract.js';
import { DesignError } from './snapshot/design.js';
import { compare, CouldNotRun, review } from './compare.js';
import { CHECKS, OptionError } from './layout.js';
import { validateSnapshot } from './snapshot/format.js';
import { nameColors, readTokens, TokensError } from './tokens.js';

/** Exit codes, as PLAN.md "CLI" gives them. */
export const EXIT = Object.freeze({ pass: 0, fail: 1, couldNotRun: 2, inconclusive: 3 });

const USAGE = `Usage: ui-verify <command> [options]

Checks that a running UI matches its design (Figma or Penpot).

Commands:
  figma snapshot --file <key> --node <frame id> --ids <a,b,c> [--tokens <tokens.json> [--mode <name>]] --out <file>
      Reads the frame from Figma (FIGMA_TOKEN) and writes the snapshot of the layers named #a, #b, #c.
      --tokens names the colors from a design tokens file (W3C format): the token carrying the color's
      Figma variable id in $extensions["com.figma"].variableId, else the one token with its value.
      --mode: the mode the frame is drawn in, for a file giving colors per mode ({ "light": …, "dark": … }).
      Exit 0 written, 1 a layer is missing, doubled or ambiguous, 2 could not run.
  figma image --file <key> --node <id> [--scale <n>] --out <png>
      Writes the node as Figma renders it, a PNG of its own box (FIGMA_TOKEN), for a person to look at; it is
      never a pass or fail. --scale: 0.01 to 4 (default 1, the CSS px of the snapshot). Exit 0 written, 2 could not run.
  penpot snapshot (--link <url> | --file <id> --page <id> --board <id>) --ids <a,b,c> --out <file>
      Reads the board from Penpot (PENPOT_TOKEN) and writes the snapshot of the layers named #a, #b, #c.
      --link: the link Penpot's "Copy link" gives with the board selected; it names the instance, the
      file, the page and the board. Without it, the instance is PENPOT_URL (default ${PENPOT_URL}).
      Colors carry the names of the Penpot tokens applied to them.
      Exit 0 written, 1 a layer is missing, doubled or ambiguous, 2 could not run.
  check <snapshot>...
      Checks the snapshots' format. Exit 0 all valid, 1 any invalid, 2 no file given.
  compare --url <url> --snapshot <file> [options]
      Opens the URL in Chromium at the frame's size and checks the page against the snapshot (expectLayout) and
      for layout defects (expectNoLayoutDefects). Exit 0 pass, 1 fail, 2 could not run, 3 inconclusive.
        --tolerance <px>                the px a box may differ from the design (default 3)
        --width <px>                    the viewport width (default: the frame's)
        --frame <test id>               measure boxes from this element, not the page
        --only <a,b>                    check only these elements
        --skip <id:check,...>           leave out a check for one element (checks: ${CHECKS.join(' ')})
        --root <test id>                look for defects only inside this element
        --allow-overlap <a:b,...>       overlaps the design intends
        --allow-covered <a,b>           elements the design covers with something unnamed
        --min-target <px>               the smallest control (default 24, WCAG 2.2 2.5.8)
        --json                          one finding per element and property, as JSON
  review --url <url> --snapshot <file> --design <png> --out <png>
      Writes the design's image and the page, opened at the frame's size, side by side, for a person to approve, and a
      record of what it shows beside it (<out>.json). Nothing is written while neither side changed. It is never a
      pass or fail. --design: the frame as the design tool renders it (figma image, or a PNG exported from Penpot).
      Exit 0 written or unchanged, 2 could not run.

Options:
  -h, --help     show this help
  -v, --version  show the version

Exit codes: 0 pass, 1 fail, 2 could not run, 3 inconclusive.
`;

/**
 * @typedef {{ out: (text: string) => void, err: (text: string) => void }} IO
 * @typedef {{ fetch?: typeof globalThis.fetch, env?: Record<string, string | undefined>, now?: () => Date }} Deps
 */

/** @returns {string} */
const version = () => JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

/** @param {unknown} error */
const messageOf = (error) => /** @type {Error} */ (error).message;

/**
 * Runs the CLI.
 * @param {string[]} argv the arguments after the program name
 * @param {IO} io
 * @param {Deps} [deps] the network, environment and clock; tests pass their own
 * @returns {Promise<number>} the exit code
 */
export async function main(argv, io, deps = {}) {
  /** @param {string} message */
  const usageError = (message) => {
    io.err(`ui-verify: ${message}\n\n${USAGE}`);
    return EXIT.couldNotRun;
  };
  try {
    const [command, sub] = argv;
    if (command === 'check') return await check(argv.slice(1), io);
    if (command === 'compare') return await compareCommand(argv.slice(1), io);
    if (command === 'review') return await reviewCommand(argv.slice(1), io);
    if (command === 'figma' && sub === 'snapshot') return await figmaSnapshot(argv.slice(2), io, deps);
    if (command === 'figma' && sub === 'image') return await figmaImage(argv.slice(2), io, deps);
    if (command === 'figma') return usageError(sub ? `unknown command "figma ${sub}"` : 'figma needs a subcommand: snapshot or image');
    if (command === 'penpot' && sub === 'snapshot') return await penpotSnapshot(argv.slice(2), io, deps);
    if (command === 'penpot') return usageError(sub ? `unknown command "penpot ${sub}"` : 'penpot needs a subcommand: snapshot');

    const { values, positionals } = parseArgs({
      args: argv,
      options: { help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } },
      allowPositionals: true,
    });
    if (values.version) {
      io.out(`${version()}\n`);
      return EXIT.pass;
    }
    if (values.help) {
      io.out(USAGE);
      return EXIT.pass;
    }
    if (positionals.length === 0) {
      io.out(USAGE);
      return EXIT.couldNotRun;
    }
    return usageError(`unknown command ${JSON.stringify(positionals[0])}`);
  } catch (error) {
    // parseArgs throws TypeErrors with a code for unknown or malformed options.
    if (/** @type {{ code?: string }} */ (error).code?.startsWith('ERR_PARSE_ARGS')) return usageError(messageOf(error));
    throw error;
  }
}

/**
 * ui-verify check <snapshot>...
 * @param {string[]} args @param {IO} io
 */
async function check(args, io) {
  const { positionals } = parseArgs({ args, allowPositionals: true });
  if (positionals.length === 0) {
    io.err(`ui-verify: check needs at least one snapshot file\n\n${USAGE}`);
    return EXIT.couldNotRun;
  }
  let failed = false;
  for (const file of positionals) {
    /** @type {string[]} */
    let errors;
    try {
      errors = validateSnapshot(JSON.parse(await readFile(file, 'utf8')));
    } catch (error) {
      errors = [/** @type {{ code?: string }} */ (error).code === 'ENOENT' ? 'no such file' : messageOf(error)];
    }
    if (errors.length === 0) {
      io.out(`ok ${file}\n`);
    } else {
      failed = true;
      io.err(`invalid ${file}\n${errors.map((e) => `  ${e}\n`).join('')}`);
    }
  }
  return failed ? EXIT.fail : EXIT.pass;
}

/**
 * The element ids of --ids, or null (with the reason written) when it names none or one holds whitespace or #.
 * @param {string} value @param {IO} io
 * @returns {string[] | null}
 */
function idsOf(value, io) {
  const ids = [...new Set(value.split(',').map((s) => s.trim()).filter(Boolean))];
  if (ids.length === 0) {
    io.err('ui-verify: --ids names no element\n');
    return null;
  }
  const bad = ids.filter((id) => /\s|#/.test(id));
  if (bad.length > 0) {
    io.err(`ui-verify: an id holds whitespace or #: ${bad.join(', ')}\n`);
    return null;
  }
  return ids;
}

/**
 * Validates the snapshot a provider built and writes it.
 * @param {import('./snapshot/format.js').Snapshot} snapshot @param {string} out @param {IO} io
 */
async function writeSnapshot(snapshot, out, io) {
  const errors = validateSnapshot(snapshot);
  if (errors.length > 0) throw new Error(`ui-verify built an invalid snapshot (a bug):\n${errors.join('\n')}`);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(snapshot, null, 2)}\n`);
  const n = Object.keys(snapshot.elements).length;
  io.out(`wrote ${out}: ${n} element${n === 1 ? '' : 's'} from "${snapshot.frame.name}" (${snapshot.frame.width}×${snapshot.frame.height})\n`);
  if (snapshot.uncovered.length > 0) {
    io.out(`not in the snapshot, so no test of it checks them (name each layer with #<id>, or say why not):\n${snapshot.uncovered.map((u) => `  ${u.kind} ${JSON.stringify(u.name)} (${u.nodeId})\n`).join('')}`);
  }
  if (snapshot.repeats.length > 0) {
    io.out(`repeats of a component beside them, taken as read:\n${snapshot.repeats.map((r) => `  ${JSON.stringify(r.name)} (${r.nodeId}), as ${r.of}\n`).join('')}`);
  }
}

/** @param {Deps} deps @returns {string} now, to the second */
const fetchedAt = (deps) => (deps.now ?? (() => new Date()))().toISOString().replace(/\.\d+Z$/, 'Z');

/** @param {DesignError} error @param {IO} io */
function designFailed(error, io) {
  io.err(`ui-verify: the design does not name the elements:\n${error.problems.map((p) => `  ${p}\n`).join('')}`);
  return EXIT.fail;
}

/**
 * ui-verify figma snapshot --file <key> --node <id> --ids <a,b,c> --out <file>
 * @param {string[]} args @param {IO} io @param {Deps} deps
 */
async function figmaSnapshot(args, io, deps) {
  const { values } = parseArgs({
    args,
    options: {
      file: { type: 'string' },
      node: { type: 'string' },
      ids: { type: 'string' },
      tokens: { type: 'string' },
      mode: { type: 'string' },
      out: { type: 'string' },
    },
  });
  if (values.mode !== undefined && (!values.tokens || values.mode === '')) {
    io.err(`ui-verify: --mode needs ${values.mode === '' ? 'a mode name' : '--tokens'}\n`);
    return EXIT.couldNotRun;
  }
  const missing = ['file', 'node', 'ids', 'out'].filter((k) => !values[/** @type {keyof typeof values} */ (k)]);
  if (missing.length > 0) {
    io.err(`ui-verify: figma snapshot needs ${missing.map((k) => `--${k}`).join(', ')}\n\n${USAGE}`);
    return EXIT.couldNotRun;
  }
  const fileKey = /** @type {string} */ (values.file);
  const nodeId = normalizeNodeId(/** @type {string} */ (values.node));
  const out = /** @type {string} */ (values.out);
  const ids = idsOf(/** @type {string} */ (values.ids), io);
  if (!ids) return EXIT.couldNotRun;

  /** @type {import('./tokens.js').ColorToken[] | null} */
  let tokens = null;
  if (values.tokens) {
    try {
      tokens = readTokens(JSON.parse(await readFile(values.tokens, 'utf8')), { mode: values.mode });
    } catch (error) {
      const reason = error instanceof TokensError ? error.message : `cannot read ${values.tokens}: ${messageOf(error)}`;
      io.err(`ui-verify: ${reason}\n`);
      return EXIT.couldNotRun;
    }
  }

  const env = deps.env ?? process.env;
  try {
    const response = await getFileNodes({ fileKey, nodeId, token: env.FIGMA_TOKEN, fetch: deps.fetch });
    const snapshot = buildSnapshot(response, { fileKey, nodeId, ids, fetchedAt: fetchedAt(deps) });
    const naming = tokens ? nameColors(snapshot, tokens) : null;
    await writeSnapshot(snapshot, out, io);
    if (naming) {
      io.out(`token names: ${naming.named.length}\n${naming.named.map((line) => `  ${line}\n`).join('')}`);
      if (naming.notes.length > 0) io.err(`ui-verify: colors to look at:\n${naming.notes.map((line) => `  ${line}\n`).join('')}`);
    }
    return EXIT.pass;
  } catch (error) {
    if (error instanceof DesignError) return designFailed(error, io);
    if (error instanceof FigmaError) {
      io.err(`ui-verify: ${error.message}\n`);
      return EXIT.couldNotRun;
    }
    throw error;
  }
}

/**
 * ui-verify penpot snapshot (--link <url> | --file <id> --page <id> --board <id>) --ids <a,b,c> --out <file>
 * @param {string[]} args @param {IO} io @param {Deps} deps
 */
async function penpotSnapshot(args, io, deps) {
  const { values } = parseArgs({
    args,
    options: {
      link: { type: 'string' },
      file: { type: 'string' },
      page: { type: 'string' },
      board: { type: 'string' },
      ids: { type: 'string' },
      out: { type: 'string' },
    },
  });
  const env = deps.env ?? process.env;
  /** @param {string} message */
  const usage = (message) => {
    io.err(`ui-verify: ${message}\n\n${USAGE}`);
    return EXIT.couldNotRun;
  };
  let api = (env.PENPOT_URL || PENPOT_URL).replace(/\/+$/, '');
  let { file: fileId, page: pageId, board: boardId } = values;
  if (values.link) {
    if (fileId || pageId || boardId) return usage('penpot snapshot takes --link or --file, --page and --board, not both');
    /** @type {ReturnType<typeof parseLink>} */
    let link;
    try {
      link = parseLink(values.link);
    } catch {
      return usage(`--link is not a URL: ${JSON.stringify(values.link)}`);
    }
    if (link.boardIds.length !== 1) {
      io.err(`ui-verify: --link names ${link.boardIds.length} boards; select the one board in Penpot and copy its link again\n`);
      return EXIT.couldNotRun;
    }
    if (!link.fileId || !link.pageId) {
      io.err('ui-verify: --link has no file-id or page-id; copy the link from Penpot\'s workspace\n');
      return EXIT.couldNotRun;
    }
    ({ api, fileId, pageId } = link);
    boardId = link.boardIds[0];
  }
  const missing = [...(values.link ? [] : [['file', fileId], ['page', pageId], ['board', boardId]]), ['ids', values.ids], ['out', values.out]]
    .filter(([, v]) => !v).map(([k]) => `--${k}`);
  if (missing.length > 0) return usage(`penpot snapshot needs ${missing.join(', ')} (or --link for the file, page and board)`);
  const notIds = /** @type {[string, string][]} */ ([['file', fileId], ['page', pageId], ['board', boardId]]).filter(([, v]) => !isUuid(v));
  if (notIds.length > 0) {
    io.err(`ui-verify: Penpot ids are UUIDs: ${notIds.map(([k, v]) => `${k} ${JSON.stringify(v)}`).join(', ')}\n`);
    return EXIT.couldNotRun;
  }
  const ids = idsOf(/** @type {string} */ (values.ids), io);
  if (!ids) return EXIT.couldNotRun;
  const ready = { fileId: /** @type {string} */ (fileId), pageId: /** @type {string} */ (pageId), boardId: /** @type {string} */ (boardId) };
  try {
    const page = await getPage({ ...ready, token: env.PENPOT_TOKEN, fetch: deps.fetch, api });
    const snapshot = buildPenpotSnapshot(page, { fileId: ready.fileId, boardId: ready.boardId, ids, fetchedAt: fetchedAt(deps) });
    await writeSnapshot(snapshot, /** @type {string} */ (values.out), io);
    return EXIT.pass;
  } catch (error) {
    if (error instanceof DesignError) return designFailed(error, io);
    if (error instanceof PenpotError) {
      io.err(`ui-verify: ${error.message}\n`);
      return EXIT.couldNotRun;
    }
    throw error;
  }
}

/**
 * ui-verify figma image --file <key> --node <id> [--scale <n>] --out <png>
 * @param {string[]} args @param {IO} io @param {Deps} deps
 */
async function figmaImage(args, io, deps) {
  const { values } = parseArgs({
    args,
    options: { file: { type: 'string' }, node: { type: 'string' }, scale: { type: 'string' }, out: { type: 'string' } },
  });
  const missing = ['file', 'node', 'out'].filter((k) => !values[/** @type {keyof typeof values} */ (k)]);
  if (missing.length > 0) {
    io.err(`ui-verify: figma image needs ${missing.map((k) => `--${k}`).join(', ')}\n\n${USAGE}`);
    return EXIT.couldNotRun;
  }
  const scale = values.scale === undefined ? 1 : Number(values.scale);
  if (!(scale >= 0.01 && scale <= 4)) {
    io.err(`ui-verify: --scale takes a number from 0.01 to 4 (Figma's range); got ${JSON.stringify(values.scale)}\n`);
    return EXIT.couldNotRun;
  }
  const fileKey = /** @type {string} */ (values.file);
  const nodeId = normalizeNodeId(/** @type {string} */ (values.node));
  const out = /** @type {string} */ (values.out);
  const env = deps.env ?? process.env;
  try {
    const image = await getImage({ fileKey, nodeId, scale, token: env.FIGMA_TOKEN, fetch: deps.fetch });
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, image.png);
    io.out(`wrote ${out}: node ${nodeId} at scale ${scale}, ${image.width}×${image.height} px\n`);
    return EXIT.pass;
  } catch (error) {
    if (error instanceof FigmaError) {
      io.err(`ui-verify: ${error.message}\n`);
      return EXIT.couldNotRun;
    }
    throw error;
  }
}

/**
 * @param {string} value e.g. "a:b,c:d"
 * @param {string} option for the error
 * @returns {[string, string][]}
 */
function pairs(value, option) {
  return value.split(',').map((s) => s.trim()).filter(Boolean).map((pair) => {
    const parts = pair.split(':');
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw new UsageError(`${option} takes a:b pairs, got ${JSON.stringify(pair)}`);
    return /** @type {[string, string]} */ ([parts[0], parts[1]]);
  });
}

/** @param {string | undefined} value @param {string} option @returns {number | undefined} */
function px(value, option) {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (value.trim() === '' || !Number.isFinite(n) || n < 0) throw new UsageError(`${option} takes a number of px, 0 or more; got ${JSON.stringify(value)}`);
  return n;
}

/** A mistake in the command line: exit 2. */
class UsageError extends Error {}

/**
 * ui-verify compare --url <url> --snapshot <file> [options]
 * @param {string[]} args @param {IO} io
 */
async function compareCommand(args, io) {
  const { values } = parseArgs({
    args,
    options: {
      url: { type: 'string' },
      snapshot: { type: 'string' },
      tolerance: { type: 'string' },
      width: { type: 'string' },
      frame: { type: 'string' },
      only: { type: 'string' },
      skip: { type: 'string' },
      root: { type: 'string' },
      'allow-overlap': { type: 'string' },
      'allow-covered': { type: 'string' },
      'min-target': { type: 'string' },
      json: { type: 'boolean' },
    },
  });
  try {
    const missing = ['url', 'snapshot'].filter((k) => values[/** @type {'url'} */ (k)] === undefined);
    if (missing.length > 0) throw new UsageError(`compare needs ${missing.map((k) => `--${k}`).join(', ')}`);
    /** @type {Record<string, import('./layout.js').Check[]>} */
    const skip = {};
    for (const [id, check] of values.skip ? pairs(values.skip, '--skip') : []) {
      if (!(/** @type {readonly string[]} */ (CHECKS)).includes(check)) throw new UsageError(`--skip: unknown check ${JSON.stringify(check)}; known: ${CHECKS.join(', ')}`);
      (skip[id] ??= []).push(/** @type {import('./layout.js').Check} */ (check));
    }
    const code = await compare({
      url: /** @type {string} */ (values.url),
      snapshot: /** @type {string} */ (values.snapshot),
      tolerance: px(values.tolerance, '--tolerance'),
      width: px(values.width, '--width'),
      frame: values.frame,
      only: values.only?.split(',').map((s) => s.trim()).filter(Boolean),
      skip,
      root: values.root,
      allowOverlap: values['allow-overlap'] ? pairs(values['allow-overlap'], '--allow-overlap') : undefined,
      allowCovered: values['allow-covered']?.split(',').map((s) => s.trim()).filter(Boolean),
      minTarget: px(values['min-target'], '--min-target'),
      json: values.json,
    }, io);
    return code;
  } catch (error) {
    // UsageError: the command line; CouldNotRun: the browser, the URL or the snapshot file; OptionError: an option
    // the checks refuse (an id not in the snapshot).
    if (error instanceof UsageError || error instanceof CouldNotRun || error instanceof OptionError) {
      io.err(`ui-verify: ${error.message}\n`);
      return EXIT.couldNotRun;
    }
    throw error;
  }
}

/**
 * ui-verify review --url <url> --snapshot <file> --design <png> --out <png>
 * @param {string[]} args @param {IO} io
 */
async function reviewCommand(args, io) {
  const { values } = parseArgs({
    args,
    options: { url: { type: 'string' }, snapshot: { type: 'string' }, design: { type: 'string' }, out: { type: 'string' } },
  });
  const { url, snapshot, design, out } = values;
  try {
    if (!url || !snapshot || !design || !out) {
      const missing = Object.entries({ url, snapshot, design, out }).filter(([, v]) => !v).map(([k]) => `--${k}`);
      throw new CouldNotRun(`review needs ${missing.join(', ')}`);
    }
    return await review({ url, snapshot, design, out }, io);
  } catch (error) {
    if (error instanceof CouldNotRun) {
      io.err(`ui-verify: ${error.message}\n`);
      return EXIT.couldNotRun;
    }
    throw error;
  }
}
