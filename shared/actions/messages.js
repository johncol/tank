/**
 * @typedef {import("./adapter.js").Action} Action
 * @typedef {import("./adapter.js").Adapter} Adapter
 * @typedef {import("../manifest.js").ManifestDocument} ManifestDocument
 * @typedef {import("../manifest.js").ManifestEntry} ManifestEntry
 */

/**
 * @param {Adapter} adapter
 * @param {string} id
 * @param {Action} action
 * @returns {string}
 */
export function buildRemoteMissingMessage(adapter, id, action) {
  const missing = `${adapter.label} ${id} no longer exists in ${adapter.systemName}.`;

  if (action === "delete") {
    return `${missing} Use --force to stop tracking it.`;
  }

  if (adapter.actions.includes("delete")) {
    return `${missing} Use --delete --force to stop tracking it.`;
  }

  return `${missing} Remove its entry from sync-manifest.yaml to stop tracking it.`;
}

/**
 * @param {Action} action
 * @returns {string}
 */
export function buildUnsyncedLocalChangesMessage(action) {
  const consequence = action === "delete" ? "delete it anyway" : "discard it";

  return `Local file has unsynced changes (contentHash mismatch). Push it first, or use --force to ${consequence}.`;
}

/**
 * @param {ManifestEntry} entry
 * @param {string | number} liveRemoteVersion
 * @returns {string}
 */
export function describeRemoteChange(entry, liveRemoteVersion) {
  return (
    `has changed since the last sync (remoteVersion is now ${liveRemoteVersion}, ` +
    `last synced remoteVersion was ${entry.remoteVersion})`
  );
}

/**
 * @param {Adapter} adapter
 * @param {ManifestEntry} entry
 * @param {string | number} liveRemoteVersion
 * @param {"push" | "delete"} action
 * @returns {string}
 */
export function buildRemoteChangedMessage(
  adapter,
  entry,
  liveRemoteVersion,
  action
) {
  const consequence = action === "delete" ? "delete it anyway" : "overwrite it";

  return `${adapter.label} ${describeRemoteChange(entry, liveRemoteVersion)}. Pull it first, or use --force to ${consequence}.`;
}

/**
 * @param {ManifestDocument} document
 * @param {string} artifactPath
 * @returns {string}
 */
export function buildTrackedByAnotherEntryMessage(document, artifactPath) {
  const otherId = document.getIn([artifactPath, "id"]);

  return `${artifactPath} is already tracked by another entry (id ${otherId}).`;
}
