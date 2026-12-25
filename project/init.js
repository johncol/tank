/**
 * @typedef {import("../shared/actions/results.js").ActionResult} ActionResult
 * @typedef {import("../shared/cli-arguments.js").ArgumentOptions} ArgumentOptions
 */

import { existsSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { UsageError } from "../shared/cli-arguments.js";
import { PROJECT_ENV_FILE_NAME } from "../shared/config.js";
import { getErrorMessage } from "../shared/error.js";
import { MANIFEST_FILE_NAME } from "../shared/manifest.js";
import { isInsideGitWorkTree, runGit } from "../shared/git.js";
import { runProjectCommand } from "./project-command.js";
import {
  PROJECT_ENV_HEADER,
  appendMissingProjectSettings,
  getSettingFlag,
  listProjectSettings,
} from "./project-env.js";
import { appendOnNewLine, writeProjectFile } from "./project-file.js";
import { TOOLS } from "./tools.js";
import { upgradeProject } from "./upgrade.js";

const PROJECT_SETTINGS = listProjectSettings(TOOLS);

/**
 * Setting values are written unquoted to tank.env, so they're limited to
 * characters dotenv reads back as written.
 */
const SETTING_VALUE_PATTERN = /^[\w.-]*$/;

const USAGE = `Usage: tank init [flags]

Makes the current folder a tank project: creates tank.env, .gitignore, each
tool's folder and manifest, and the tank blocks in AGENTS.md and README.md,
then commits them (running "git init" first when the folder isn't in a git
repository). Refuses a folder that's already a project: use "tank upgrade"
there.

Flags (each sets its tank.env setting, which is otherwise left empty):
${formatSettingsUsage()}`;

const ACTION = "init";

const COMMIT_MESSAGE = "Initialize tank project";

/** Lines .gitignore must have, so local files are never committed. */
const GITIGNORE_LINES = [".env", ".DS_Store"];

const ANSI_GREEN = "\x1b[32m";
const ANSI_BOLD_BRIGHT_GREEN = "\x1b[1;92m";
const ANSI_RESET = "\x1b[0m";

/** The banner's lines, each with the color it gets on a color terminal. */
const BANNER_LINES = [
  { text: " ▓▒░ 1 0 ﾊ 1 ﾐ 0 ░▒▓", color: ANSI_GREEN },
  {
    text: " ▓▒░   T A N K   ░▒▓   project initialized",
    color: ANSI_BOLD_BRIGHT_GREEN,
  },
  { text: " ▓▒░ 0 ﾂ 1 ｳ 1 ﾑ ░▒▓", color: ANSI_GREEN },
];

/**
 * Runs "tank init" on the current folder, and prints the banner once every
 * step succeeded.
 * @param {string[]} argv The arguments after "init".
 */
export async function runInit(argv) {
  return runProjectCommand({
    argv,
    usage: USAGE,
    parseArguments: parseInitArguments,
    run: async (rootDir, results, settingValues) => {
      await initProject(rootDir, { results, settingValues });

      if (
        results.every((result) => {
          return result.status !== "failed";
        })
      ) {
        printBanner();
      }
    },
  });
}

/**
 * @returns {string} One line per project setting flag, with what it sets,
 *   for the usage text.
 */
function formatSettingsUsage() {
  const lines = PROJECT_SETTINGS.map((setting) => {
    const flag = getSettingFlag(setting);

    if (setting.isBooleanFlag) {
      return {
        flagUsage: `--${flag}`,
        description: `Sets ${setting.name}=true.`,
      };
    }

    return {
      flagUsage: `--${flag}=<value>`,
      description: `Sets ${setting.name}.`,
    };
  });
  const flagColumnWidth = Math.max(
    ...lines.map((line) => {
      return line.flagUsage.length;
    })
  );

  return lines
    .map((line) => {
      return `  ${line.flagUsage.padEnd(flagColumnWidth)}  ${line.description}`;
    })
    .join("\n");
}

/**
 * Parses "tank init"'s flags: one per project setting, named after it
 * (e.g. --confluence-space-id for CONFLUENCE_SPACE_ID).
 *
 * @param {string[]} argv The arguments after "init".
 * @returns {Record<string, string>} The value of each setting given a flag,
 *   keyed by setting name.
 * @throws {UsageError} On an unknown flag, a positional argument, or a value
 *   tank.env can't hold as written.
 */
function parseInitArguments(argv) {
  let parsedValues;

  try {
    ({ values: parsedValues } = parseArgs({
      args: argv,
      options: buildParseOptions(),
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    throw new UsageError(getErrorMessage(error), { cause: error });
  }

  /** @type {Record<string, string>} */
  const settingValues = {};

  for (const setting of PROJECT_SETTINGS) {
    const flag = getSettingFlag(setting);
    const value = toSettingValue(flag, parsedValues[flag]);

    if (value !== undefined) {
      settingValues[setting.name] = value;
    }
  }

  return settingValues;
}

/** @returns {ArgumentOptions} */
function buildParseOptions() {
  /** @type {ArgumentOptions} */
  const options = {};

  for (const setting of PROJECT_SETTINGS) {
    options[getSettingFlag(setting)] = {
      type: setting.isBooleanFlag ? "boolean" : "string",
    };
  }

  return options;
}

/**
 * @param {string} flag
 * @param {string | boolean | undefined} value The parsed flag value.
 * @returns {string | undefined} The value to write, or undefined when the
 *   flag wasn't given.
 * @throws {UsageError} When tank.env can't hold the value as written.
 */
function toSettingValue(flag, value) {
  if (value === undefined || value === false) {
    return undefined;
  }

  if (value === true) {
    return "true";
  }

  if (!SETTING_VALUE_PATTERN.test(value)) {
    throw new UsageError(
      `--${flag} only takes letters, digits, ".", "_", and "-", but got "${value}".`
    );
  }

  return value;
}

/**
 * Prints the banner to stderr, so stdout keeps only the JSON summary. It's
 * green only when stderr supports color (a terminal, and no NO_COLOR).
 */
function printBanner() {
  const useColor = process.stderr.isTTY && process.stderr.hasColors();
  const lines = BANNER_LINES.map(({ text, color }) => {
    return useColor ? `${color}${text}${ANSI_RESET}` : text;
  });

  console.error(`\n${lines.join("\n")}\n`);
}

/**
 * Makes a folder a tank project, and commits only the files it created or
 * changed, so anything else already staged stays staged:
 * 1. refuses a folder that's already a project, before writing anything;
 * 2. runs "git init" when the folder isn't in a git work tree;
 * 3. adds the lines .gitignore needs;
 * 4. runs the same steps as "tank upgrade" (folders, manifests, AGENTS.md
 *    and README.md);
 * 5. writes tank.env, with each project setting set to its value in
 *    `settingValues`, or left empty;
 * 6. commits.
 *
 * @param {string} rootDir The folder to make a project root.
 * @param {Object} [options]
 * @param {ActionResult[]} [options.results] Where each result is pushed as it
 *   goes, so the caller still has them when a step throws.
 * @param {Record<string, string>} [options.settingValues] Values for
 *   tank.env, keyed by setting name.
 * @returns {Promise<ActionResult[]>} One result per file checked, plus one per
 *   git step.
 * @throws {Error} When the folder is already a project, or a git step
 *   fails (the files stay written).
 */
export async function initProject(
  rootDir,
  { results = [], settingValues = {} } = {}
) {
  assertNotProject(rootDir);

  if (!isInsideGitWorkTree(rootDir)) {
    runGit(rootDir, ["init"]);
    results.push({
      action: ACTION,
      status: "success",
      message: "Initialized a git repository.",
    });
  }

  results.push(
    await writeProjectFile({
      rootDir,
      relativePath: ".gitignore",
      action: ACTION,
      buildContent: (currentContent) => {
        return appendMissingLines(currentContent ?? "", GITIGNORE_LINES);
      },
    })
  );

  // Before tank.env exists, so the upgrade steps leave it to this command.
  await upgradeProject(rootDir, { action: ACTION, results });

  results.push(
    await writeProjectFile({
      rootDir,
      relativePath: PROJECT_ENV_FILE_NAME,
      action: ACTION,
      buildContent: () => {
        return appendMissingProjectSettings(
          PROJECT_ENV_HEADER,
          TOOLS,
          settingValues
        );
      },
    })
  );

  const writtenPaths = results
    .filter((result) => {
      return result.status === "success" && result.path;
    })
    .map((result) => {
      return /** @type {string} */ (result.path);
    });

  results.push(commitFiles(rootDir, writtenPaths));

  return results;
}

/**
 * @param {string} rootDir
 * @throws {Error} When the folder already has tank.env or a tool's
 *   manifest.
 */
function assertNotProject(rootDir) {
  const projectPaths = [
    PROJECT_ENV_FILE_NAME,
    ...TOOLS.map((tool) => {
      return `${tool.name}/${MANIFEST_FILE_NAME}`;
    }),
  ];

  for (const projectPath of projectPaths) {
    if (existsSync(path.join(rootDir, ...projectPath.split("/")))) {
      throw new Error(
        `${projectPath} already exists, so this folder is already a tank project. ` +
          'Run "tank upgrade" instead.'
      );
    }
  }
}

/**
 * @param {string} content
 * @param {string[]} requiredLines
 * @returns {string} The content with each line it lacks appended.
 */
function appendMissingLines(content, requiredLines) {
  const existingLines = content.split("\n").map((line) => {
    return line.trim();
  });
  let updatedContent = content;

  for (const requiredLine of requiredLines) {
    if (!existingLines.includes(requiredLine)) {
      updatedContent = appendOnNewLine(updatedContent, `${requiredLine}\n`);
    }
  }

  return updatedContent;
}

/**
 * Commits only the given files, leaving anything else staged as it is.
 *
 * @param {string} rootDir
 * @param {string[]} filePaths Paths from the project root.
 * @returns {ActionResult} The commit's result.
 * @throws {Error} When git can't commit (e.g. no git identity is set).
 */
function commitFiles(rootDir, filePaths) {
  try {
    runGit(rootDir, ["add", "--", ...filePaths]);
    runGit(rootDir, [
      "commit",
      "--only",
      "-m",
      COMMIT_MESSAGE,
      "--",
      ...filePaths,
    ]);
  } catch (error) {
    throw new Error(
      `The project's files are written, but committing them failed. ` +
        `Fix the problem, then commit them yourself. ${getErrorMessage(error)}`,
      { cause: error }
    );
  }

  const commitId = runGit(rootDir, ["rev-parse", "--short", "HEAD"]);

  return {
    action: ACTION,
    status: "success",
    message: `Committed ${filePaths.length} files as ${commitId}.`,
  };
}
