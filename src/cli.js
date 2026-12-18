import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

/** Exit codes, as PLAN.md "CLI" gives them. */
export const EXIT = Object.freeze({ pass: 0, fail: 1, couldNotRun: 2, inconclusive: 3 });

const USAGE = `Usage: ui-verify <command> [options]

Checks that a running UI matches its Figma design.

Commands: none yet (figma snapshot and check come in the next release).

Options:
  -h, --help     show this help
  -v, --version  show the version

Exit codes: 0 pass, 1 fail, 2 could not run, 3 inconclusive.
`;

/** @returns {string} */
const version = () => JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

/**
 * Runs the CLI.
 * @param {string[]} argv the arguments after the program name
 * @param {{ out: (text: string) => void, err: (text: string) => void }} io
 * @returns {Promise<number>} the exit code
 */
export async function main(argv, io) {
  /** @type {ReturnType<typeof parseArgs>} */
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: { help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    io.err(`ui-verify: ${/** @type {Error} */ (error).message}\n\n${USAGE}`);
    return EXIT.couldNotRun;
  }
  const { values, positionals } = parsed;
  if (values.version) {
    io.out(`${version()}\n`);
    return EXIT.pass;
  }
  if (values.help || positionals.length === 0) {
    io.out(USAGE);
    return values.help ? EXIT.pass : EXIT.couldNotRun;
  }
  io.err(`ui-verify: unknown command ${JSON.stringify(positionals[0])}\n\n${USAGE}`);
  return EXIT.couldNotRun;
}
