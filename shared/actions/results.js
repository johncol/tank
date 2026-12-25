/**
 * Builds an action result with the fields from CONVENTIONS.md "Results", in
 * that order, leaving out any that are undefined.
 *
 * @param {{ kind: string, id?: any, path?: string, action: string,
 *   status: "success" | "skipped" | "failed", remoteVersion?: any,
 *   message?: string, movedFrom?: string }} fields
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

  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => {
      return value !== undefined;
    })
  );
}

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
