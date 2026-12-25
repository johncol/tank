/**
 * @typedef {import("./adapter.js").Adapter} Adapter
 * @typedef {import("./adapter.js").RemoteDescription} RemoteDescription
 * @typedef {import("../manifest.js").ManifestEntry} ManifestEntry
 */

import { hashContent } from "../hash.js";
import { getErrorStatus } from "../error.js";

/**
 * Reads the remote, or returns null if it doesn't exist (a 404).
 *
 * @param {Adapter} adapter
 * @param {any} client
 * @param {string} id
 */
export async function getRemoteOrNull(adapter, client, id) {
  try {
    return await adapter.getRemote(client, id);
  } catch (error) {
    if (getErrorStatus(error) === 404) {
      return null;
    }

    throw error;
  }
}

/**
 * @param {string | null} localContent Null when the file is missing.
 * @param {ManifestEntry} entry
 * @returns {boolean}
 */
export function isLocalContentChanged(localContent, entry) {
  return (
    localContent !== null && hashContent(localContent) !== entry.contentHash
  );
}

/**
 * @param {Adapter} adapter
 * @param {string} id
 * @param {RemoteDescription} description
 * @param {string} content The local file's content after the sync.
 * @returns {Omit<ManifestEntry, "path">}
 */
export function buildEntryFields(adapter, id, description, content) {
  return {
    kind: adapter.kind,
    title: description.title,
    id,
    lastSyncedAt: new Date().toISOString(),
    remoteVersion: description.remoteVersion,
    contentHash: hashContent(content),
  };
}
