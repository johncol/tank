/**
 * @typedef {import("./adapter.js").Adapter} Adapter
 */

import { rm } from "node:fs/promises";
import path from "node:path";
import {
  isPathTracked,
  removeManifestEntry,
  updateManifestEntry,
} from "../manifest.js";
import { hashContent } from "../hash.js";
import { getErrorMessage } from "../error.js";
import {
  fileExists,
  readLocalFile,
  removeFolderIfEmpty,
  resolveFilePath,
  writeLocalFile,
} from "./local-files.js";
import {
  buildRemoteMissingMessage,
  buildTrackedByAnotherEntryMessage,
  buildUnsyncedLocalChangesMessage,
} from "./messages.js";
import {
  buildFailedResults,
  buildResult,
  buildUnsupportedResult,
} from "./results.js";
import {
  buildEntryFields,
  getRemoteOrNull,
  isLocalContentChanged,
} from "./sync-state.js";

/**
 * --pull: remote to local.
 *
 * @param {Adapter} adapter
 * @param {any} client
 * @param {any} document
 * @param {any} entry
 * @param {{ force?: boolean, followUpAdapter?: Adapter }} [options]
 *   `followUpAdapter` is the adapter of `adapter.followUpKind`, passed on
 *   to `afterPull`.
 * @returns {Promise<Object[]>} The pull result, followed by any follow-up
 *   results.
 */
export async function pullOne(
  adapter,
  client,
  document,
  entry,
  { force = false, followUpAdapter } = {}
) {
  const action = "pull";
  const fail = (message) =>
    buildFailedResults(adapter, action, entry.id, entry.path, message);

  if (!adapter.actions.includes(action)) {
    return [buildUnsupportedResult(adapter, entry.id, entry.path, action)];
  }

  try {
    const remote = await getRemoteOrNull(adapter, client, entry.id);

    if (remote === null) {
      return fail(buildRemoteMissingMessage(adapter, entry.id, action));
    }

    const filePath = resolveFilePath(adapter, entry.path);
    const localContent = await readLocalFile(filePath);

    if (!force && isLocalContentChanged(localContent, entry)) {
      return fail(buildUnsyncedLocalChangesMessage(action));
    }

    const targetPath = adapter.buildPullPath
      ? await adapter.buildPullPath({ client, document, entry, remote })
      : entry.path;
    const targetFilePath = resolveFilePath(adapter, targetPath);
    const isMoving = targetPath !== entry.path;

    if (isMoving && isPathTracked(document, targetPath)) {
      return fail(
        `${adapter.label} should move to ${targetPath}, but ${buildTrackedByAnotherEntryMessage(document, targetPath)} Untrack the other entry first.`
      );
    }

    if (isMoving && !force && (await fileExists(targetFilePath))) {
      return fail(
        `${adapter.label} should move to ${targetPath}, but that file already exists and isn't tracked in the manifest. Remove or rename it, or use --force to overwrite it.`
      );
    }

    const description = adapter.describeRemote(remote);
    const followUpResults = async () =>
      adapter.afterPull
        ? await adapter.afterPull(client, document, remote, {
            force: false,
            followUpAdapter: /** @type {Adapter} */ (followUpAdapter),
          })
        : [];

    const isLocalFileIntact =
      localContent !== null && hashContent(localContent) === entry.contentHash;
    const isRemoteContentUnchanged =
      hashContent(description.content) === entry.contentHash;

    if (!isMoving && isLocalFileIntact && isRemoteContentUnchanged) {
      if (description.remoteVersion === entry.remoteVersion) {
        return [
          buildResult({
            kind: adapter.kind,
            id: entry.id,
            path: entry.path,
            action,
            status: "skipped",
            remoteVersion: entry.remoteVersion,
          }),
          ...(await followUpResults()),
        ];
      }

      // Only the remote's version moved on: the file is already right, so
      // track the new version without rewriting the file.
      updateManifestEntry(document, entry.path, {
        title: description.title,
        remoteVersion: description.remoteVersion,
      });

      return [
        buildResult({
          kind: adapter.kind,
          id: entry.id,
          path: entry.path,
          action,
          status: "success",
          remoteVersion: description.remoteVersion,
        }),
        ...(await followUpResults()),
      ];
    }

    await writeLocalFile(targetFilePath, description.content);

    if (isMoving) {
      await rm(filePath, { force: true });
      await removeFolderIfEmpty(path.dirname(filePath));
      removeManifestEntry(document, entry.path);
    }

    updateManifestEntry(
      document,
      targetPath,
      buildEntryFields(adapter, entry.id, description, description.content)
    );

    return [
      buildResult({
        kind: adapter.kind,
        id: entry.id,
        path: targetPath,
        action,
        status: "success",
        remoteVersion: description.remoteVersion,
        movedFrom: isMoving ? entry.path : undefined,
      }),
      ...(await followUpResults()),
    ];
  } catch (error) {
    return fail(getErrorMessage(error));
  }
}
