/**
 * @typedef {import("./adapter.js").Adapter} Adapter
 * @typedef {import("./results.js").ActionResult} ActionResult
 * @typedef {import("../manifest.js").ManifestDocument} ManifestDocument
 * @typedef {import("../manifest.js").ManifestEntry} ManifestEntry
 *
 * @typedef {{ force?: boolean, followUpAdapter?: Adapter }} ForEachOptions
 */

import { listManifestEntries } from "../manifest.js";

/**
 * Runs a per-entry action (pullOne or pushOne) on every entry of the
 * adapter's kind, one at a time, so each succeeds or fails independently.
 *
 * @param {Adapter} adapter
 * @param {any} client
 * @param {ManifestDocument} document
 * @param {(adapter: Adapter, client: any, document: ManifestDocument,
 *   entry: ManifestEntry, options: ForEachOptions) =>
 *   Promise<ActionResult[]>} actionOne
 * @param {ForEachOptions} [options] Passed to `actionOne`.
 * @param {(results: ActionResult[]) => Promise<void>} [afterEach] Called after
 *   each entry with every result so far, e.g. to save the manifest, so an
 *   interrupted run keeps what it already synced.
 * @returns {Promise<ActionResult[]>} Every action's results, in order.
 */
export async function runForEach(
  adapter,
  client,
  document,
  actionOne,
  options = {},
  afterEach = async () => {}
) {
  const entries = listManifestEntries(document).filter((entry) => {
    return entry.kind === adapter.kind;
  });
  /** @type {ActionResult[]} */
  const results = [];

  for (const entry of entries) {
    results.push(
      ...(await actionOne(adapter, client, document, entry, options))
    );
    await afterEach(results);
  }

  return results;
}
