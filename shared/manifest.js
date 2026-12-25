import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { isMap, parseDocument, Scalar } from "yaml";

/**
 * A tracked artifact, as read from the manifest (see CONVENTIONS.md
 * "Manifest entries"). No field is optional: an entry is always created with
 * all of them.
 *
 * @typedef {Object} ManifestEntry
 * @property {string} path The entry's YAML key: the local file's path,
 *   relative to the tool's folder. Added by `listManifestEntries`.
 * @property {string} kind The artifact's kind (e.g. "dashboard").
 * @property {string} id The remote ID. Always text, even when the remote's
 *   own IDs are numbers (e.g. monitors).
 * @property {string} title The remote title or name, for humans.
 * @property {string | number} remoteVersion What the remote-change check
 *   compares: a number for Confluence pages, text for the Datadog kinds.
 * @property {string} contentHash Hash of the local file at the last sync.
 * @property {string} lastSyncedAt When a sync last changed the file or the
 *   remote, as an ISO 8601 timestamp.
 *
 * @typedef {import("yaml").Document} ManifestDocument
 */

/** Every tool's manifest, in the tool's folder at the project root. */
export const MANIFEST_FILE_NAME = "sync-manifest.yaml";

/**
 * Loads a sync manifest YAML file as a mutable YAML document so header
 * comments and formatting survive round-trip edits, alongside a plain-array
 * view of its entries for easy reading (see `listManifestEntries`).
 *
 * @param {string} manifestPath
 * @returns {Promise<{ document: import("yaml").Document.Parsed,
 *   entries: ManifestEntry[] }>}
 */
export async function loadManifest(manifestPath) {
  const raw = await readFile(manifestPath, "utf8");

  return parseManifest(raw, manifestPath);
}

/**
 * Parses a sync manifest's YAML text (see `loadManifest`). Throws if the
 * YAML has errors (e.g. merge conflict markers or duplicate keys), since
 * the YAML parser doesn't: it would return junk entries, and the error
 * would only surface when saving, after the action wrote to the remote.
 *
 * @param {string} raw
 * @param {string} manifestPath Named in the error.
 * @returns {{ document: import("yaml").Document.Parsed,
 *   entries: ManifestEntry[] }}
 */
export function parseManifest(raw, manifestPath) {
  const document = parseDocument(raw);

  if (document.errors.length > 0) {
    throw new Error(
      `${manifestPath} can't be parsed (merge conflict?): ${document.errors[0].message}. Fix it, then run again.`
    );
  }

  return {
    document,
    entries: listManifestEntries(document),
  };
}

/**
 * Lists the entries currently in the given manifest document as
 * `{ path, kind, title, id, lastSyncedAt, remoteVersion, contentHash }`,
 * where `path` is the entry's top-level YAML key (the local file's path,
 * relative to the tool's folder). Includes any entries added or changed
 * since the document was loaded.
 *
 * @param {ManifestDocument} document
 * @returns {ManifestEntry[]}
 */
export function listManifestEntries(document) {
  return Object.entries(document.toJS() ?? {}).map(([path, fields]) => {
    return {
      path,
      ...fields,
    };
  });
}

/** Writes the given manifest document back to the given manifest path,
 * through a temporary file renamed over it, so an interrupted write never
 * leaves a truncated manifest.
 * @param {ManifestDocument} document
 * @param {string} manifestPath
 */
export async function saveManifest(document, manifestPath) {
  const temporaryPath = `${manifestPath}.tmp`;

  await writeFile(temporaryPath, stringifyManifest(document), "utf8");
  await rename(temporaryPath, manifestPath);
}

/** Returns the manifest document's YAML text. An emptied manifest is just its
 * header, like a new project's, rather than the header followed by `null`.
 * @param {ManifestDocument} document
 */
export function stringifyManifest(document) {
  const text = String(document);

  return document.contents === null ? text.replace(/\n?null\n$/, "") : text;
}

/**
 * Applies a partial update to one entry's fields in the manifest document,
 * keyed by `key` (the entry's top-level YAML key). String values are written
 * as explicitly double-quoted scalars so fields like content hashes and
 * timestamps always render the same way, whether updating an existing entry
 * or creating a brand-new one (left to its own defaults, the YAML writer
 * only quotes a new plain string when it judges quoting necessary to avoid
 * ambiguity with another YAML type).
 *
 * @param {ManifestDocument} document
 * @param {string} key
 * @param {Partial<Omit<ManifestEntry, "path">>} patch
 */
export function updateManifestEntry(document, key, patch) {
  // An emptied manifest has no contents (see `removeManifestEntry`).
  if (!isMap(document.contents)) {
    document.contents = document.createNode({});
  }

  // Manifests saved as a flow map (`{ ... }`) by older versions go back to
  // block style, one entry field per line.
  if (isMap(document.contents) && document.contents.flow) {
    document.contents.flow = false;

    for (const item of document.contents.items) {
      if (isMap(item.value)) {
        item.value.flow = false;
      }
    }
  }

  for (const [field, value] of Object.entries(patch)) {
    if (typeof value === "string") {
      const scalar = new Scalar(value);
      scalar.type = Scalar.QUOTE_DOUBLE;
      document.setIn([key, field], scalar);
    } else {
      document.setIn([key, field], value);
    }
  }
}

/** Removes one entry from the manifest document, keyed by `key` (the
 * entry's top-level YAML key).
 * @param {ManifestDocument} document
 * @param {string} key
 */
export function removeManifestEntry(document, key) {
  document.delete(key);

  // An empty map saves as `{}`, and entries added to it later would stay in
  // flow style, so the whole manifest would be written on one line.
  if (isMap(document.contents) && document.contents.items.length === 0) {
    document.contents = null;
  }
}

/** Returns whether an entry in the manifest document is keyed by `key`
 * (i.e. already tracks that path), including entries added since it was
 * loaded.
 * @param {ManifestDocument} document
 * @param {string} key
 */
export function isPathTracked(document, key) {
  return document.has(key);
}

/**
 * Finds the manifest entry of the given kind (e.g. "dashboard") tracking
 * the given remote ID, comparing IDs as strings (so numeric and string
 * lookups both match).
 *
 * @param {ManifestEntry[]} entries
 * @param {string} kind
 * @param {string | number} id
 * @returns {ManifestEntry | undefined}
 */
export function findEntryById(entries, kind, id) {
  return entries.find((entry) => {
    return entry.kind === kind && String(entry.id) === String(id);
  });
}

/**
 * Finds every manifest entry whose file name matches the given name, with
 * or without the file's extension (e.g. "datadog" or "datadog.md" for
 * "synced/datadog.md"). Files in different folders can share a name, so
 * this can match more than one entry.
 *
 * @param {ManifestEntry[]} entries
 * @param {string} name
 * @returns {ManifestEntry[]}
 */
export function findEntriesByFileName(entries, name) {
  return entries.filter((entry) => {
    const fileName = path.posix.basename(entry.path);
    const extension = path.posix.extname(fileName);

    return name === fileName || name === fileName.slice(0, -extension.length);
  });
}
