/**
 * @typedef {import("./adapter.js").Adapter} Adapter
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
 * --delete: deletes the remote artifact and stops tracking it. For kinds
 * with a `parent`, first removes it from the parents it belongs to, which
 * must all be tracked and synced.
 *
 * @param {Adapter} adapter
 * @param {any} client
 * @param {any} document
 * @param {any} entry
 * @param {{ force?: boolean, parentAdapter?: Adapter }} [options]
 *   `parentAdapter` is the adapter of `adapter.parent`'s kind. Without it,
 *   no parent is changed.
 * @returns {Promise<Object[]>} The delete result, followed by one result
 *   per parent it was removed from.
 */
export async function deleteOne(
  adapter,
  client,
  document,
  entry,
  { force = false, parentAdapter } = {}
) {
  const action = "delete";
  const fail = (message) =>
    buildFailedResults(adapter, action, entry.id, entry.path, message);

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

    if (!force && liveRemote === null) {
      return fail(buildRemoteMissingMessage(adapter, entry.id, action));
    }

    if (liveRemote !== null) {
      const liveRemoteVersion =
        adapter.describeRemote(liveRemote).remoteVersion;

      if (!force && liveRemoteVersion !== entry.remoteVersion) {
        return fail(
          buildRemoteChangedMessage(adapter, entry, liveRemoteVersion, action)
        );
      }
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

    const parentResults = [];

    for (const parent of parents) {
      try {
        parentResults.push(
          await updateParentChildren(
            adapter,
            client,
            document,
            parent,
            entry.id,
            action
          )
        );
      } catch (error) {
        return [
          ...fail(
            `Removing it from ${parent.adapter.kind} ${parent.entry.id} failed: ${getErrorMessage(error)} Nothing was deleted. Run --delete again.`
          ),
          ...parentResults,
        ];
      }
    }

    if (liveRemote !== null) {
      try {
        await adapter.deleteRemote(client, entry.id);
      } catch (error) {
        const removedNote =
          parentResults.length > 0
            ? ` It was already removed from its ${parentAdapter?.kind} (see below). Run --delete again.`
            : "";

        return [
          ...fail(`${getErrorMessage(error)}${removedNote}`),
          ...parentResults,
        ];
      }
    }

    await rm(filePath, { force: true });
    await removeFolderIfEmpty(path.dirname(filePath));
    removeManifestEntry(document, entry.path);

    const results = [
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

    return results;
  } catch (error) {
    return fail(getErrorMessage(error));
  }
}
