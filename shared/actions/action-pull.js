/**
 * @typedef {import("./adapter.js").Adapter} Adapter
 * @typedef {import("./adapter.js").RemoteDescription} RemoteDescription
 * @typedef {import("./results.js").ActionResult} ActionResult
 * @typedef {import("../manifest.js").ManifestDocument} ManifestDocument
 * @typedef {import("../manifest.js").ManifestEntry} ManifestEntry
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
 * @param {Adapter} adapter
 * @param {ManifestDocument} document
 * @param {{ targetPath: string, force: boolean }} move
 * @returns {Promise<string | null>} Why the artifact can't move there.
 */
async function findMoveProblem(adapter, document, { targetPath, force }) {
  const move = `${adapter.label} should move to ${targetPath}, but`;

  if (isPathTracked(document, targetPath)) {
    return `${move} ${buildTrackedByAnotherEntryMessage(document, targetPath)} Untrack the other entry first.`;
  }

  if (!force && (await fileExists(resolveFilePath(adapter, targetPath)))) {
    return `${move} that file already exists and isn't tracked in the manifest. Remove or rename it, or use --force to overwrite it.`;
  }

  return null;
}

/**
 * Brings the local file and its entry up to date with the remote, moving
 * them when the artifact belongs at another path now.
 *
 * @param {Adapter} adapter
 * @param {ManifestDocument} document
 * @param {ManifestEntry} entry
 * @param {{ targetPath: string, localContent: string | null,
 *   description: RemoteDescription }} change
 * @returns {Promise<"success" | "skipped">} "skipped" when nothing changed.
 */
async function applyRemote(
  adapter,
  document,
  entry,
  { targetPath, localContent, description }
) {
  const isMoving = targetPath !== entry.path;
  const isLocalFileIntact =
    localContent !== null && hashContent(localContent) === entry.contentHash;
  const isRemoteContentUnchanged =
    hashContent(description.content) === entry.contentHash;

  if (!isMoving && isLocalFileIntact && isRemoteContentUnchanged) {
    if (description.remoteVersion === entry.remoteVersion) {
      return "skipped";
    }

    // Only the remote's version moved on: the file is already right, so
    // track the new version without rewriting the file.
    updateManifestEntry(document, entry.path, {
      title: description.title,
      remoteVersion: description.remoteVersion,
    });

    return "success";
  }

  await writeLocalFile(
    resolveFilePath(adapter, targetPath),
    description.content
  );

  if (isMoving) {
    const filePath = resolveFilePath(adapter, entry.path);

    await rm(filePath, { force: true });
    await removeFolderIfEmpty(path.dirname(filePath));
    removeManifestEntry(document, entry.path);
  }

  updateManifestEntry(
    document,
    targetPath,
    buildEntryFields(adapter, entry.id, description, description.content)
  );

  return "success";
}

/**
 * --pull: remote to local.
 *
 * @param {Adapter} adapter
 * @param {any} client
 * @param {ManifestDocument} document
 * @param {ManifestEntry} entry
 * @param {{ force?: boolean, followUpAdapter?: Adapter }} [options]
 *   `followUpAdapter` is the adapter of `adapter.followUpKind`, passed on
 *   to `afterPull`.
 * @returns {Promise<ActionResult[]>} The pull result, followed by any
 *   follow-up results.
 */
export async function pullOne(
  adapter,
  client,
  document,
  entry,
  { force = false, followUpAdapter } = {}
) {
  const action = "pull";
  /** @param {string} message */
  const fail = (message) => {
    return buildFailedResults(adapter, action, entry.id, entry.path, message);
  };

  if (!adapter.actions.includes(action)) {
    return [buildUnsupportedResult(adapter, entry.id, entry.path, action)];
  }

  try {
    const remote = await getRemoteOrNull(adapter, client, entry.id);

    if (remote === null) {
      return fail(buildRemoteMissingMessage(adapter, entry.id, action));
    }

    const localContent = await readLocalFile(
      resolveFilePath(adapter, entry.path)
    );

    if (!force && isLocalContentChanged(localContent, entry)) {
      return fail(buildUnsyncedLocalChangesMessage(action));
    }

    const targetPath = adapter.buildPullPath
      ? await adapter.buildPullPath({ client, document, entry, remote })
      : entry.path;
    const isMoving = targetPath !== entry.path;

    if (isMoving) {
      const moveFailure = await findMoveProblem(adapter, document, {
        targetPath,
        force,
      });

      if (moveFailure !== null) {
        return fail(moveFailure);
      }
    }

    const description = adapter.describeRemote(remote);
    const status = await applyRemote(adapter, document, entry, {
      targetPath,
      localContent,
      description,
    });
    const followUpResults = adapter.afterPull
      ? await adapter.afterPull(client, document, remote, {
          force: false,
          followUpAdapter: /** @type {Adapter} */ (followUpAdapter),
        })
      : [];

    return [
      buildResult({
        kind: adapter.kind,
        id: entry.id,
        path: targetPath,
        action,
        status,
        remoteVersion: description.remoteVersion,
        movedFrom: isMoving ? entry.path : undefined,
      }),
      ...followUpResults,
    ];
  } catch (error) {
    return fail(getErrorMessage(error));
  }
}
