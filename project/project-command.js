/** @typedef {import("../shared/actions/results.js").ActionResult} ActionResult */

import { UsageError } from "../shared/cli-arguments.js";
import {
  buildSummary,
  isHelpRequest,
  reportHelp,
  reportSummary,
} from "../shared/summary.js";
import { getProjectRoot } from "../shared/config.js";
import { getErrorMessage } from "../shared/error.js";

/**
 * Runs "tank init", "tank upgrade", "tank status", or "tank docs" from the
 * command line: they take no arguments but `--help` (and, for "tank init",
 * its project setting flags), and get the project root (which "tank docs"
 * ignores). Prints exactly one JSON summary to stdout, with the results
 * gathered so far when the run stops with an error, and sets the exit code,
 * the same way as the sync tools' runCli.
 *
 * @template Options
 * @param {Object} command
 * @param {string[]} command.argv The arguments after the command's name.
 * @param {string} command.usage The usage text printed on --help or an
 *   invalid argument.
 * @param {(argv: string[]) => Options} command.parseArguments Parses the
 *   command's flags before it runs, throwing a UsageError on invalid ones.
 *   A command that takes no arguments passes `rejectArguments`.
 * @param {(rootDir: string, results: ActionResult[], options: Options) => Promise<unknown>}
 *   command.run Runs the command, pushing each result into `results` as it
 *   goes.
 * @returns {Promise<import("../shared/summary.js").Summary>}
 */
export async function runProjectCommand({ argv, usage, parseArguments, run }) {
  if (isHelpRequest(argv)) {
    return reportHelp(usage);
  }

  /** @type {ActionResult[]} */
  const results = [];
  let summary;

  try {
    const options = parseArguments(argv);

    await run(getProjectRoot(), results, options);
    summary = buildSummary(results);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`${error.message}\n\n${usage}`);
    } else {
      console.error(error);
    }

    summary = buildSummary(results, getErrorMessage(error));
  }

  reportSummary(summary);

  return summary;
}

/**
 * The `parseArguments` of a command that takes no arguments.
 *
 * @param {string[]} argv
 * @returns {undefined}
 * @throws {UsageError} When there's any argument.
 */
export function rejectArguments(argv) {
  if (argv.length > 0) {
    throw new UsageError(`Unexpected argument "${argv[0]}".`);
  }

  return undefined;
}
