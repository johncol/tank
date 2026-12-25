/**
 * @typedef {import("./adapter.js").Adapter} Adapter
 * @typedef {import("./results.js").ActionResult} ActionResult
 * @typedef {import("../manifest.js").ManifestDocument} ManifestDocument
 */

import {
  findEntryById,
  isPathTracked,
  listManifestEntries,
  updateManifestEntry,
} from "../manifest.js";
import { getErrorMessage } from "../error.js";
import { parseFileName } from "./file-name.js";
import { fileExists, resolveFilePath, writeLocalFile } from "./local-files.js";
import { buildTrackedByAnotherEntryMessage } from "./messages.js";
import {
  buildFailedResults,
  buildResult,
  buildUnsupportedResult,
} from "./results.js";
import { buildEntryFields, getRemoteOrNull } from "./sync-state.js";

/**
 * @param {Adapter} adapter
 * @param {ManifestDocument} document
 * @param {{ artifactPath: string, force: boolean }} target
 * @returns {Promise<string | null>} Why the path can't be fetched into.
 */
async function findFetchPathProblem(
  adapter,
  document,
  { artifactPath, force }
) {
  if (isPathTracked(document, artifactPath)) {
    return buildTrackedByAnotherEntryMessage(document, artifactPath);
  }

  if (!force && (await fileExists(resolveFilePath(adapter, artifactPath)))) {
    return `${artifactPath} already exists and isn't tracked in the manifest. Remove or rename it, or use --force to overwrite it.`;
  }

  return null;
}

/**
 * --fetch: starts tracking an existing remote artifact. `fileName` names
 * the new file, for adapters that allow it.
 *
 * @param {Adapter} adapter
 * @param {any} client
 * @param {ManifestDocument} document
 * @param {string} id
 * @param {{ force?: boolean, fileName?: string,
 *   followUpAdapter?: Adapter }} [options] `followUpAdapter` is the adapter
 *   of `adapter.followUpKind`, passed on to `afterFetch`.
 * @returns {Promise<ActionResult[]>} The fetch result, followed by any
 *   follow-up results.
 */
export async function fetchOne(
  adapter,
  client,
  document,
  id,
  { force = false, fileName, followUpAdapter } = {}
) {
  const action = "fetch";
  /**
   * @param {string} message
   * @param {string} [artifactPath]
   */
  const fail = (message, artifactPath) => {
    return buildFailedResults(adapter, action, id, artifactPath, message);
  };

  if (!adapter.actions.includes(action)) {
    return [buildUnsupportedResult(adapter, id, undefined, action)];
  }

  if (fileName !== undefined && !adapter.allowsFileName) {
    return fail(`A file name isn't supported for ${adapter.kind}.`);
  }

  const { parsedFileName, failure: fileNameFailure } = parseFileName(
    adapter,
    fileName
  );

  if (fileNameFailure !== null) {
    return fail(fileNameFailure);
  }

  let artifactPath;

  try {
    const existingEntry = findEntryById(
      listManifestEntries(document),
      adapter.kind,
      id
    );

    if (existingEntry) {
      return fail(
        `${adapter.label} ${id} is already tracked at ${existingEntry.path}. Use --pull to refresh it instead.`,
        existingEntry.path
      );
    }

    const remote = await getRemoteOrNull(adapter, client, id);

    if (remote === null) {
      return fail(
        `${adapter.label} ${id} doesn't exist in ${adapter.systemName}.`
      );
    }

    artifactPath = await adapter.buildFetchPath({
      client,
      document,
      id,
      remote,
      fileName: parsedFileName,
    });
    const filePath = resolveFilePath(adapter, artifactPath);
    const pathFailure = await findFetchPathProblem(adapter, document, {
      artifactPath,
      force,
    });

    if (pathFailure !== null) {
      return fail(pathFailure, artifactPath);
    }

    const description = adapter.describeRemote(remote);

    await writeLocalFile(filePath, description.content);
    updateManifestEntry(
      document,
      artifactPath,
      buildEntryFields(adapter, id, description, description.content)
    );

    const followUpResults = adapter.afterFetch
      ? await adapter.afterFetch(client, document, remote, {
          force: false,
          followUpAdapter: /** @type {Adapter} */ (followUpAdapter),
        })
      : [];

    return [
      buildResult({
        kind: adapter.kind,
        id,
        path: artifactPath,
        action,
        status: "success",
        remoteVersion: description.remoteVersion,
      }),
      ...followUpResults,
    ];
  } catch (error) {
    return fail(getErrorMessage(error), artifactPath);
  }
}
