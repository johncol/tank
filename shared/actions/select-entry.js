/**
 * Finds the tracked manifest entry the --id and --name flags select.
 *
 * @typedef {import("./adapter.js").AdapterDefinition} AdapterDefinition
 * @typedef {import("../manifest.js").ManifestEntry} ManifestEntry
 *
 * @typedef {{ entry: ManifestEntry, message?: string } |
 *   { entry: undefined, message: string }} EntrySelection The entry, or the
 *   reason no single entry matched.
 */

import { findEntryById, findEntriesByFileName } from "../manifest.js";

/**
 * Finds the tracked entry `--name` selects, among entries of the adapter's
 * kind. Uses the adapter's `findEntriesByName` when it has one, and
 * otherwise matches the file name, with or without its extension.
 *
 * @param {AdapterDefinition} adapter
 * @param {ManifestEntry[]} kindEntries
 * @param {string} name
 * @returns {EntrySelection}
 */
export function selectEntryByName(adapter, kindEntries, name) {
  const matchingEntries = adapter.findEntriesByName
    ? adapter.findEntriesByName(kindEntries, name)
    : findEntriesByFileName(kindEntries, name);

  if (matchingEntries.length === 0) {
    return {
      entry: undefined,
      message: `No sync-manifest.yaml entry found for ${adapter.kind} --name=${name}.`,
    };
  }

  if (matchingEntries.length > 1) {
    const matchingPaths = matchingEntries.map((entry) => {
      return entry.path;
    });

    return {
      entry: undefined,
      message: `--name=${name} matches more than one tracked ${adapter.kind} (${matchingPaths.join(", ")}). Use --id instead.`,
    };
  }

  return { entry: matchingEntries[0] };
}

/**
 * Finds the tracked entry `--id` or `--name` selects, among entries of the
 * adapter's kind.
 *
 * @param {AdapterDefinition} adapter
 * @param {ManifestEntry[]} entries
 * @param {{ id?: string, name?: string }} selector
 * @returns {EntrySelection}
 */
export function selectEntry(adapter, entries, { id, name }) {
  const kindEntries = entries.filter((entry) => {
    return entry.kind === adapter.kind;
  });

  if (id !== undefined) {
    return {
      entry: findEntryById(kindEntries, adapter.kind, id),
      message: `No sync-manifest.yaml entry found for ${adapter.kind} ID ${id}.`,
    };
  }

  return selectEntryByName(adapter, kindEntries, /** @type {string} */ (name));
}
