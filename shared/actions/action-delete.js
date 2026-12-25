/**
 * @typedef {import("./adapter.js").Adapter} Adapter
 * @typedef {import("./results.js").ActionResult} ActionResult
 * @typedef {import("../manifest.js").ManifestDocument} ManifestDocument
 * @typedef {import("../manifest.js").ManifestEntry} ManifestEntry
 */

import { rm } from "node:fs/promises";
import path from "node:path";
import { removeManifestEntry } from "../manifest.js";
import { getErrorMessage } from "../error.js";
import {
  readLocalFile,
  removeFolderIfEmpty,
  resolveFilePath,
} from "./local-files.js";
import {
  buildRemoteChangedMessage,
  buildRemoteMissingMessage,
  buildUnsyncedLocalChangesMessage,
} from "./messages.js";
import { findParentsToRemoveFrom, updateParentChildren } from "./parents.js";
import {
  buildFailedResults,
  buildResult,
  buildUnsupportedResult,
} from "./results.js";
import { getRemoteOrNull, isLocalContentChanged } from "./sync-state.js";

/**
 * @param {Adapter} adapter
 * @param {ManifestEntry} entry
 * @param {any} liveRemote
 * @returns {string | null} Why the remote, as it is now, can't be deleted
 *   without --force.
 */
function findRemoteProblem(adapter, entry, liveRemote) {
  if (liveRemote === null) {
    return buildRemoteMissingMessage(adapter, entry.id, "delete");
  }

  const liveRemoteVersion = adapter.describeRemote(liveRemote).remoteVersion;

  if (liveRemoteVersion !== entry.remoteVersion) {
    return buildRemoteChangedMessage(
      adapter,
      entry,
      liveRemoteVersion,
      "delete"
    );
  }

  return null;
}

/**
 * Removes the child from each parent, stopping at the first failure.
 *
 * @param {Adapter} adapter The child's adapter.
 * @param {any} client
 * @param {ManifestDocument} document
 * @param {{ adapter: Adapter, entry: ManifestEntry }[]} parents
 * @param {string} childId
 * @returns {Promise<{ parentResults: ActionResult[], failure: string | null }>}
 *   The results of the parents already changed, and why the next one failed.
 */
async function removeFromParents(adapter, client, document, parents, childId) {
  /** @type {ActionResult[]} */
  const parentResults = [];

  for (const parent of parents) {
    try {
      parentResults.push(
        await updateParentChildren(
          adapter,
          client,
          document,
          parent,
          childId,
          "delete"
        )
      );
    } catch (error) {
      return {
        parentResults,
        failure: `Removing it from ${parent.adapter.kind} ${parent.entry.id} failed: ${getErrorMessage(error)} Nothing was deleted. Run --delete again.`,
      };
    }
  }

  return { parentResults, failure: null };
}

/**
 * @param {Adapter} adapter
 * @param {any} client
 * @param {string} id
 * @param {ActionResult[]} parentResults
 * @returns {Promise<string | null>} Why the remote delete failed.
 */
async function deleteRemoteArtifact(adapter, client, id, parentResults) {
  try {
    await /** @type {NonNullable<Adapter["deleteRemote"]>} */ (
      adapter.deleteRemote
    )(client, id);

    return null;
  } catch (error) {
    const removedNote =
      parentResults.length > 0
        ? ` It was already removed from its ${parentResults[0].kind} (see below). Run --delete again.`
        : "";

    return `${getErrorMessage(error)}${removedNote}`;
  }
}

/**
 * --delete: deletes the remote artifact and stops tracking it. For kinds
 * with a `parent`, first removes it from the parents it belongs to, which
 * must all be tracked and synced.
 *
 * @param {Adapter} adapter
 * @param {any} client
 * @param {ManifestDocument} document
 * @param {ManifestEntry} entry
 * @param {{ force?: boolean, parentAdapter?: Adapter }} [options]
 *   `parentAdapter` is the adapter of `adapter.parent`'s kind. Without it,
 *   no parent is changed.
 * @returns {Promise<ActionResult[]>} The delete result, followed by one
 *   result per parent it was removed from.
 */
export async function deleteOne(
  adapter,
  client,
  document,
  entry,
  { force = false, parentAdapter } = {}
) {
  const action = "delete";
  /** @param {string} message */
  const fail = (message) => {
    return buildFailedResults(adapter, action, entry.id, entry.path, message);
  };

  if (!adapter.actions.includes(action) || !adapter.deleteRemote) {
    return [buildUnsupportedResult(adapter, entry.id, entry.path, action)];
  }

  try {
    const filePath = resolveFilePath(adapter, entry.path);
    const localContent = await readLocalFile(filePath);

    if (!force && isLocalContentChanged(localContent, entry)) {
      return fail(buildUnsyncedLocalChangesMessage(action));
    }

    const liveRemote = await getRemoteOrNull(adapter, client, entry.id);
    const remoteFailure = force
      ? null
      : findRemoteProblem(adapter, entry, liveRemote);

    if (remoteFailure !== null) {
      return fail(remoteFailure);
    }

    // Built before anything is deleted, so it can still read what the
    // delete removes (e.g. the suites a synthetic test belongs to).
    const followUpMessage = adapter.deleteFollowUpMessage
      ? await adapter.deleteFollowUpMessage({
          client,
          document,
          entry,
          remote: liveRemote,
        })
      : undefined;

    const { parents, failure } =
      liveRemote === null
        ? { parents: [], failure: null }
        : await findParentsToRemoveFrom(
            adapter,
            client,
            document,
            parentAdapter,
            entry.id
          );

    if (failure) {
      return fail(failure);
    }

    const { parentResults, failure: parentFailure } = await removeFromParents(
      adapter,
      client,
      document,
      parents,
      entry.id
    );

    if (parentFailure !== null) {
      return [...fail(parentFailure), ...parentResults];
    }

    const deleteFailure =
      liveRemote === null
        ? null
        : await deleteRemoteArtifact(adapter, client, entry.id, parentResults);

    if (deleteFailure !== null) {
      return [...fail(deleteFailure), ...parentResults];
    }

    await rm(filePath, { force: true });
    await removeFolderIfEmpty(path.dirname(filePath));
    removeManifestEntry(document, entry.path);

    return [
      buildResult({
        kind: adapter.kind,
        id: entry.id,
        path: entry.path,
        action,
        status: "success",
        message: followUpMessage,
      }),
      ...parentResults,
    ];
  } catch (error) {
    return fail(getErrorMessage(error));
  }
}
