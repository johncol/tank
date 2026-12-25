/** @typedef {import("./actions/results.js").ActionResult} ActionResult */

import { existsSync } from "node:fs";
import path from "node:path";
import { getErrorMessage } from "./error.js";
import { runGit } from "./git.js";
import { MANIFEST_FILE_NAME } from "./manifest.js";

/**
 * How each committed action reads in a commit message.
 * @type {Record<string, string>}
 */
const PAST_TENSES = {
  fetch: "fetched",
  pull: "pulled",
  push: "pushed",
  create: "created",
  delete: "deleted",
};

/**
 * Commits the files a sync run changed, when the project turns auto-commit
 * on (CONVENTIONS.md "Commits"). Only the successful results' files and the
 * tool's manifest are committed, so anything else already staged stays
 * staged, and other local edits stay uncommitted.
 *
 * @param {string} rootDir The tool's folder, named after the tool. Result
 *   paths are relative to it.
 * @param {ActionResult[]} results The run's results.
 * @param {string} [message] The commit message. Defaults to one describing
 *   the changes.
 * @returns {ActionResult | undefined} The commit's result, or undefined when no
 *   file changed.
 */
export function commitSyncedChanges(rootDir, results, message) {
  const syncedResults = /** @type {(ActionResult & { path: string })[]} */ (
    results.filter((result) => {
      return result.status === "success" && result.path;
    })
  );

  if (syncedResults.length === 0) {
    return undefined;
  }

  const filePaths = [
    ...new Set([
      MANIFEST_FILE_NAME,
      ...syncedResults.flatMap((result) => {
        return result.movedFrom
          ? [result.path, result.movedFrom]
          : [result.path];
      }),
    ]),
  ];

  try {
    stageFiles(rootDir, filePaths);
    const changedPaths = listStagedPaths(rootDir, filePaths);

    if (changedPaths.length === 0) {
      return undefined;
    }

    runGit(rootDir, [
      "commit",
      "--only",
      "-m",
      message ?? buildCommitMessage(path.basename(rootDir), syncedResults),
      "--",
      ...changedPaths,
    ]);

    const commitId = runGit(rootDir, ["rev-parse", "--short", "HEAD"]);

    return {
      action: "commit",
      status: "success",
      message: `Committed ${changedPaths.length} ${changedPaths.length === 1 ? "file" : "files"} as ${commitId}.`,
    };
  } catch (error) {
    return {
      action: "commit",
      status: "failed",
      message: `The changes are synced, but committing them failed. Fix the problem, then commit them yourself. ${getErrorMessage(error)}`,
    };
  }
}

/**
 * Stages the files, including deleted ones.
 *
 * @param {string} rootDir
 * @param {string[]} filePaths Relative to rootDir.
 */
function stageFiles(rootDir, filePaths) {
  const existingPaths = filePaths.filter((filePath) => {
    return existsSync(path.join(rootDir, filePath));
  });
  const removedPaths = filePaths.filter((filePath) => {
    return !existingPaths.includes(filePath);
  });

  if (existingPaths.length > 0) {
    runGit(rootDir, ["add", "--", ...existingPaths]);
  }

  if (removedPaths.length > 0) {
    runGit(rootDir, [
      "rm",
      "--cached",
      "--ignore-unmatch",
      "--quiet",
      "--",
      ...removedPaths,
    ]);
  }
}

/**
 * Lists the files whose staged version differs from the last commit.
 *
 * @param {string} rootDir
 * @param {string[]} filePaths Relative to rootDir.
 * @returns {string[]} The staged paths, relative to rootDir.
 */
function listStagedPaths(rootDir, filePaths) {
  const stagedOutput = runGit(rootDir, [
    "diff",
    "--cached",
    "--name-only",
    "--relative",
    "--no-renames",
    "-z",
    "--",
    ...filePaths,
  ]);

  return stagedOutput.split("\0").filter((stagedPath) => {
    return stagedPath !== "";
  });
}

/**
 * Describes the changes, e.g. "datadog monitor synced/monitors/cpu.json was
 * pulled". When several artifacts changed, the subject counts them and the
 * body lists each one.
 *
 * @param {string} toolName
 * @param {ActionResult[]} syncedResults
 * @returns {string}
 */
export function buildCommitMessage(toolName, syncedResults) {
  const changeLines = syncedResults.map((result) => {
    return `${toolName} ${result.kind} ${result.path} was ${PAST_TENSES[result.action]}`;
  });

  if (changeLines.length === 1) {
    return changeLines[0];
  }

  const subject = `${toolName}: ${changeLines.length} artifacts were ${PAST_TENSES[syncedResults[0].action]}`;

  return `${subject}\n\n${changeLines
    .map((line) => {
      return `- ${line}`;
    })
    .join("\n")}`;
}
