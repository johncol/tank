/**
 * One entry of the JSON summary's `results` (see CONVENTIONS.md "Results").
 *
 * @typedef {Object} ActionResult
 * @property {string} [kind] Left out by results that aren't about an
 *   artifact (e.g. a commit).
 * @property {string} [id]
 * @property {string} [path]
 * @property {string} action
 * @property {"success" | "skipped" | "failed"} status
 * @property {string | number} [remoteVersion]
 * @property {string} [message]
 * @property {string} [movedFrom]
 * @property {"modified" | "missing" | "untracked"} [state] Only from
 *   `tank status`.
 *
 * @typedef {import("./adapter.js").Adapter} Adapter
 * @typedef {import("./adapter.js").Action} Action
 */

/**
 * Builds an action result with the fields from CONVENTIONS.md "Results", in
 * that order, leaving out any that are undefined.
 *
 * @param {Omit<ActionResult, "state"> & { kind: string }} fields
 * @returns {ActionResult}
 */
export function buildResult({
  kind,
  id,
  path: artifactPath,
  action,
  status,
  remoteVersion,
  message,
  movedFrom,
}) {
  const fields = {
    kind,
    id,
    path: artifactPath,
    action,
    status,
    remoteVersion,
    message,
    movedFrom,
  };

  return /** @type {ActionResult} */ (
    Object.fromEntries(
      Object.entries(fields).filter(([, value]) => {
        return value !== undefined;
      })
    )
  );
}

/**
 * @param {Adapter} adapter
 * @param {Action} action
 * @param {string | undefined} id
 * @param {string | undefined} artifactPath
 * @param {string} message
 * @returns {ActionResult[]}
 */
export function buildFailedResults(adapter, action, id, artifactPath, message) {
  return [
    buildResult({
      kind: adapter.kind,
      id,
      path: artifactPath,
      action,
      status: "failed",
      message,
    }),
  ];
}

/**
 * @param {Adapter} adapter
 * @param {string | undefined} id
 * @param {string | undefined} artifactPath
 * @param {Action} action
 * @returns {ActionResult}
 */
export function buildUnsupportedResult(adapter, id, artifactPath, action) {
  return buildResult({
    kind: adapter.kind,
    id,
    path: artifactPath,
    action,
    status: "failed",
    message: `--${action} isn't supported for ${adapter.kind}.`,
  });
}
