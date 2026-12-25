import { hashContent } from "../hash.js";
import { getErrorStatus } from "../error.js";

/** Reads the remote, or returns null if it doesn't exist (a 404). */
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

export function isLocalContentChanged(localContent, entry) {
  return (
    localContent !== null && hashContent(localContent) !== entry.contentHash
  );
}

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
