/**
 * @typedef {import("./adapter.js").Adapter} Adapter
 * @typedef {import("./results.js").ActionResult} ActionResult
 * @typedef {import("../manifest.js").ManifestEntry} ManifestEntry
 */

import { getErrorMessage } from "../error.js";
import { buildResult, buildUnsupportedResult } from "./results.js";

/**
 * --open: opens a tracked artifact in the browser. Never reads or writes the
 * remote, the manifest, or any file.
 *
 * @param {Adapter} adapter
 * @param {ManifestEntry} entry The tracked artifact's manifest entry.
 * @param {{ variables: Record<string, string>,
 *   openUrl: (url: string) => Promise<void> }} options `variables` are the
 *   tool's `openVariables`.
 * @returns {Promise<ActionResult[]>} The open result, with the URL in `message`.
 */
export async function openOne(adapter, entry, { variables, openUrl }) {
  const action = "open";

  if (!adapter.actions.includes(action) || !adapter.buildOpenUrl) {
    return [buildUnsupportedResult(adapter, entry.id, entry.path, action)];
  }

  const url = adapter.buildOpenUrl(entry, variables);
  const fields = { kind: adapter.kind, id: entry.id, path: entry.path, action };

  try {
    await openUrl(url);
  } catch (error) {
    return [
      buildResult({
        ...fields,
        status: "failed",
        message: `Couldn't open ${url}: ${getErrorMessage(error)}`,
      }),
    ];
  }

  return [
    buildResult({ ...fields, status: "success", message: `Opened ${url}` }),
  ];
}
