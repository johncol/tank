/**
 * The parent side of --create and --delete, for kinds with a `parent`.
 *
 * @typedef {import("./adapter.js").Adapter} Adapter
 * @typedef {import("./adapter.js").ParentRelation} ParentRelation
 * @typedef {import("./results.js").ActionResult} ActionResult
 * @typedef {import("../manifest.js").ManifestDocument} ManifestDocument
 * @typedef {import("../manifest.js").ManifestEntry} ManifestEntry
 */

import {
  findEntryById,
  listManifestEntries,
  updateManifestEntry,
} from "../manifest.js";
import { getErrorMessage } from "../error.js";
import {
  readLocalFile,
  resolveFilePath,
  writeLocalFile,
} from "./local-files.js";
import { describeRemoteChange } from "./messages.js";
import { buildResult } from "./results.js";
import {
  buildEntryFields,
  getRemoteOrNull,
  isLocalContentChanged,
} from "./sync-state.js";

/**
 * Checks that a tracked parent matches its remote before --create adds a
 * child to it, or --delete removes one, so changing the parent never
 * overwrites unsynced parent edits.
 * A missing parent file is fine: adding the child rewrites it.
 *
 * @param {any} client
 * @param {{ adapter: Adapter, entry: ManifestEntry }} parent
 * @returns {Promise<string | null>} The failure message, or null.
 */
export async function checkParentIsSynced(client, { adapter, entry }) {
  const localContent = await readLocalFile(
    resolveFilePath(adapter, entry.path)
  );

  if (isLocalContentChanged(localContent, entry)) {
    return `${adapter.label} ${entry.path} has unpushed changes. Push it first.`;
  }

  const liveRemote = await getRemoteOrNull(adapter, client, entry.id);

  if (liveRemote === null) {
    return `${adapter.label} ${entry.id} no longer exists in ${adapter.systemName}.`;
  }

  const liveRemoteVersion = adapter.describeRemote(liveRemote).remoteVersion;

  if (liveRemoteVersion !== entry.remoteVersion) {
    return `${adapter.label} ${entry.path} ${describeRemoteChange(entry, liveRemoteVersion)}. Pull it first.`;
  }

  return null;
}

/**
 * Adds a child to its parent remote, or removes it, then rewrites the
 * parent's file and entry from what the remote returned, as a pull would.
 *
 * @param {Adapter} adapter The child's adapter.
 * @param {any} client
 * @param {ManifestDocument} document
 * @param {{ adapter: Adapter, entry: ManifestEntry }} parent
 * @param {string} childId
 * @param {"create" | "delete"} action Adds the child on create, removes it
 *   on delete.
 * @returns {Promise<ActionResult>} The parent's result. Throws when the parent
 *   remote update fails.
 */
export async function updateParentChildren(
  adapter,
  client,
  document,
  parent,
  childId,
  action
) {
  const { adapter: parentAdapter, entry: parentEntry } = parent;
  const relation = /** @type {ParentRelation} */ (adapter.parent);
  const liveParent = await parentAdapter.getRemote(client, parentEntry.id);
  const updateParent =
    action === "create" ? relation.addChild : relation.removeChild;
  const updatedParent = await updateParent(
    client,
    parentEntry.id,
    liveParent,
    childId
  );
  const description = parentAdapter.describeRemote(updatedParent);

  await writeLocalFile(
    resolveFilePath(parentAdapter, parentEntry.path),
    description.content
  );
  updateManifestEntry(
    document,
    parentEntry.path,
    buildEntryFields(
      parentAdapter,
      parentEntry.id,
      description,
      description.content
    )
  );

  return buildResult({
    kind: parentAdapter.kind,
    id: parentEntry.id,
    path: parentEntry.path,
    action,
    status: "success",
    remoteVersion: description.remoteVersion,
    message: `${action === "create" ? "Added" : "Removed"} ${adapter.kind} ${childId}.`,
  });
}

/**
 * Adds a just-created child to its parent. A failure leaves the child
 * created and tracked, and fails only the parent's result.
 *
 * @param {Adapter} adapter The child's adapter.
 * @param {any} client
 * @param {ManifestDocument} document
 * @param {{ adapter: Adapter, entry: ManifestEntry }} parent
 * @param {string} childId
 * @returns {Promise<ActionResult>} The parent's result.
 */
export async function addChildToParent(
  adapter,
  client,
  document,
  parent,
  childId
) {
  try {
    return await updateParentChildren(
      adapter,
      client,
      document,
      parent,
      childId,
      "create"
    );
  } catch (error) {
    return buildResult({
      kind: parent.adapter.kind,
      id: parent.entry.id,
      path: parent.entry.path,
      action: "create",
      status: "failed",
      message: `${adapter.label} ${childId} was created and tracked, but adding it to the ${parent.adapter.kind} failed: ${getErrorMessage(error)} Add it to ${parent.entry.path} and push it.`,
    });
  }
}

/**
 * Lists the tracked parents the remote child belongs to, for kinds with a
 * `parent`, and checks each one can be changed. Never fetches a parent.
 *
 * @param {Adapter} adapter The child's adapter.
 * @param {any} client
 * @param {ManifestDocument} document
 * @param {Adapter | undefined} parentAdapter
 * @param {string} childId
 * @returns {Promise<{ parents: { adapter: Adapter, entry: ManifestEntry }[],
 *   failure: string | null }>}
 */
export async function findParentsToRemoveFrom(
  adapter,
  client,
  document,
  parentAdapter,
  childId
) {
  if (!adapter.parent || !parentAdapter) {
    return { parents: [], failure: null };
  }

  const entries = listManifestEntries(document);
  const parentIds = await adapter.parent.listParentIds(client, childId);
  const untrackedIds = parentIds.filter((parentId) => {
    return !findEntryById(entries, parentAdapter.kind, parentId);
  });

  if (untrackedIds.length > 0) {
    return {
      parents: [],
      failure: `${adapter.label} ${childId} also belongs to untracked ${parentAdapter.kind} ${untrackedIds.join(", ")}. Fetch it with --fetch first.`,
    };
  }

  const parents = parentIds.map((parentId) => {
    return {
      adapter: parentAdapter,
      entry: /** @type {ManifestEntry} */ (
        findEntryById(entries, parentAdapter.kind, parentId)
      ),
    };
  });

  for (const parent of parents) {
    const failure = await checkParentIsSynced(client, parent);

    if (failure) {
      return { parents: [], failure };
    }
  }

  return { parents, failure: null };
}
