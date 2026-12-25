import path from "node:path";
import { ManifestSaveError, runAction } from "./actions/run-action.js";
import { assertValidCapabilities } from "./adapter-capabilities.js";
import { UsageError, parseCliArguments } from "./cli-arguments.js";
import { buildUsage } from "./cli-usage.js";
import {
  MANIFEST_FILE_NAME,
  loadManifest as loadManifestFile,
  saveManifest as saveManifestFile,
} from "./manifest.js";
import { commitSyncedChanges } from "./commit.js";
import {
  AUTO_COMMIT_VARIABLE,
  PROJECT_ENV_FILE_NAME,
  getProjectRoot,
  isAutoCommitEnabled,
} from "./config.js";
import { getErrorMessage } from "./error.js";
import { openUrl as openUrlInBrowser } from "./open-url.js";
import {
  buildSummary,
  isHelpRequest,
  reportHelp,
  reportSummary,
} from "./summary.js";

/**
 * Runs a sync tool's command line the same way for every tool and kind:
 * parses and validates the flags (CONVENTIONS.md "Flags"), dispatches to
 * the shared action engine, prints exactly one JSON summary to stdout, and
 * sets the exit code. Every kind-specific rule comes from the selected
 * kind's adapter (`actions`, `allowsFileName`, `assignsIdOnCreate`,
 * `parent`, `findEntriesByName`, `buildOpenUrl`), never from a branch on
 * the kind here.
 *
 * @typedef {import("./cli-arguments.js").KindDefinition} KindDefinition
 * @typedef {import("./manifest.js").ManifestDocument} ManifestDocument
 * @typedef {import("./manifest.js").ManifestEntry} ManifestEntry
 * @typedef {import("./actions/results.js").ActionResult} ActionResult
 * @typedef {import("./summary.js").Summary} Summary
 */

/** The tool's manifest doesn't exist, e.g. in a project initialized before
 * the tool was added to tank. Its message is reported without a stack. */
export class MissingManifestError extends Error {
  /**
   * @param {string} rootDir The tool's folder.
   * @param {ErrorOptions} [options]
   */
  constructor(rootDir, options) {
    const manifestPath = `${path.basename(rootDir)}/${MANIFEST_FILE_NAME}`;

    super(
      `${manifestPath} is missing. Run "tank upgrade" to create it, then run this command again.`,
      options
    );
    this.name = "MissingManifestError";
  }
}

/**
 * Loads the manifest in the tool's folder.
 * @param {string} rootDir The tool's folder.
 * @throws {MissingManifestError} When the manifest doesn't exist.
 */
export async function loadToolManifest(rootDir) {
  try {
    return await loadManifestFile(path.join(rootDir, MANIFEST_FILE_NAME));
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") {
      throw new MissingManifestError(rootDir, { cause: error });
    }

    throw error;
  }
}

/**
 * Runs a sync tool's command line: validates every flag before touching the
 * manifest, the credentials, or the network, then runs the action. Prints
 * exactly one JSON summary to stdout, including on `--help` and invalid
 * flags (with the usage text on stderr) and unexpected errors, and sets the exit code to 0
 * when nothing failed, or 1 otherwise.
 *
 * @param {Object} tool
 * @param {Object<string, KindDefinition>} tool.kinds The tool's kinds,
 *   keyed by manifest `kind`.
 * @param {string} tool.command How the tool is run (e.g. "tank datadog"),
 *   for the usage text, which is built from the kinds' capabilities.
 * @param {() => any} tool.createClient Creates the API client. Called only
 *   once the flags are valid, since it reads the credentials.
 * @param {string[]} [tool.openVariables] The user variables the kinds'
 *   `buildOpenUrl` reads (e.g. "DATADOG_SITE"). Read only by --open, from
 *   the user's credentials file.
 * @param {(url: string) => Promise<void>} [tool.openUrl] Opens a URL in the
 *   browser. Defaults to the system's default browser.
 * @param {string} tool.rootDir The tool's folder, holding its manifest.
 *   Manifest paths are relative to it, so it's given to every adapter.
 * @param {() => Promise<{ document: ManifestDocument,
 *   entries: ManifestEntry[] }>} [tool.loadManifest] Defaults to loading the
 *   manifest in `rootDir`.
 * @param {(document: ManifestDocument) => Promise<void>}
 *   [tool.saveManifest] Defaults to saving the manifest in `rootDir`.
 * @param {string[]} [tool.argv] Defaults to the process's arguments.
 * @param {() => boolean} [tool.readAutoCommit] Whether to commit the
 *   files a successful run changed (the project's TANK_AUTO_COMMIT). Read
 *   only once the flags are parsed, so --help works outside a project.
 * @param {(rootDir: string, results: ActionResult[], message?: string) =>
 *   ActionResult | undefined} [tool.commitChanges] Commits the run's changes and
 *   returns the commit's result. Defaults to committing with git.
 * @returns {Promise<Summary>}
 */
export async function runCli({
  kinds,
  command,
  createClient,
  openVariables = [],
  openUrl = openUrlInBrowser,
  rootDir,
  loadManifest = () => {
    return loadToolManifest(rootDir);
  },
  saveManifest = (document) => {
    return saveManifestFile(document, path.join(rootDir, MANIFEST_FILE_NAME));
  },
  argv = process.argv.slice(2),
  readAutoCommit = () => {
    return false;
  },
  commitChanges = commitSyncedChanges,
}) {
  assertValidCapabilities(kinds);

  const usage = buildUsage({ command, kinds });

  if (isHelpRequest(argv)) {
    return reportHelp(usage);
  }

  let summary;

  try {
    const options = parseCliArguments(argv, kinds);
    const autoCommit = readAutoCommit();

    if (options.commitMessage !== undefined && !autoCommit) {
      throw new UsageError(
        `--commit-message needs ${AUTO_COMMIT_VARIABLE}=true in ${PROJECT_ENV_FILE_NAME}.`
      );
    }

    const results = await runAction(options, {
      kinds,
      rootDir,
      createClient,
      openVariables,
      openUrl,
      loadManifest,
      saveManifest,
    });

    if (autoCommit && options.action !== "open") {
      const commitResult = commitChanges(
        rootDir,
        results,
        options.commitMessage
      );

      if (commitResult) {
        results.push(commitResult);
      }
    }

    summary = buildSummary(results);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`${error.message}\n\n${usage}`);
    } else if (error instanceof MissingManifestError) {
      console.error(error.message);
    } else {
      console.error(error);
    }

    summary = buildSummary(
      error instanceof ManifestSaveError ? error.results : [],
      getErrorMessage(error)
    );
  }

  reportSummary(summary);

  return summary;
}

/**
 * Runs a registered tool's command (`tank <name>`), on its folder at the
 * project root and the manifest in it.
 * @param {import("../project/tools.js").Tool} tool
 * @param {string[]} argv The arguments after the tool's name.
 * @returns {Promise<Summary>}
 */
export function runToolCli(tool, argv) {
  return runCli({
    kinds: tool.kinds,
    command: `tank ${tool.name}`,
    createClient: tool.createClient,
    openVariables: tool.openVariables,
    rootDir: path.join(getProjectRoot(), tool.name),
    argv,
    readAutoCommit: () => {
      return isAutoCommitEnabled();
    },
  });
}
