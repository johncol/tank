/**
 * @typedef {import("./adapter.js").Adapter} Adapter
 */

import {
  findEntryById,
  isPathTracked,
  listManifestEntries,
  updateManifestEntry,
} from "../manifest.js";
import { parseKebabCaseName } from "../slug.js";
import { getErrorMessage } from "../error.js";
import { fileExists, resolveFilePath, writeLocalFile } from "./local-files.js";
import {
  buildInvalidFileNameMessage,
  buildTrackedByAnotherEntryMessage,
} from "./messages.js";
import {
  buildFailedResults,
  buildResult,
  buildUnsupportedResult,
} from "./results.js";
import { buildEntryFields, getRemoteOrNull } from "./sync-state.js";

/**
 * --fetch: starts tracking an existing remote artifact. `fileName` names
 * the new file, for adapters that allow it.
 *
 * @param {Adapter} adapter
 * @param {any} client
 * @param {any} document
 * @param {string} id
 * @param {{ force?: boolean, fileName?: string,
 *   followUpAdapter?: Adapter }} [options] `followUpAdapter` is the adapter
 *   of `adapter.followUpKind`, passed on to `afterFetch`.
 * @returns {Promise<Object[]>} The fetch result, followed by any follow-up
 *   results.
 */
export async function fetchOne(
  adapter,
  client,
  document,
  id,
  { force = false, fileName, followUpAdapter } = {}
) {
  const action = "fetch";
  const fail = (message, artifactPath) =>
    buildFailedResults(adapter, action, id, artifactPath, message);

  if (!adapter.actions.includes(action)) {
    return [buildUnsupportedResult(adapter, id, undefined, action)];
  }

  let parsedFileName;

  if (fileName !== undefined) {
    if (!adapter.allowsFileName) {
      return fail(`A file name isn't supported for ${adapter.kind}.`);
    }

    parsedFileName = parseKebabCaseName(fileName, adapter.fileNameSuffix);

    if (parsedFileName === null) {
      return fail(
        buildInvalidFileNameMessage(fileName, adapter.fileNameSuffix)
      );
    }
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

    if (isPathTracked(document, artifactPath)) {
      return fail(
        buildTrackedByAnotherEntryMessage(document, artifactPath),
        artifactPath
      );
    }

    if (!force && (await fileExists(filePath))) {
      return fail(
        `${artifactPath} already exists and isn't tracked in the manifest. Remove or rename it, or use --force to overwrite it.`,
        artifactPath
      );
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
