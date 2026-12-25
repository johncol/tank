/**
 * @typedef {import("./adapter.js").Adapter} Adapter
 * @typedef {import("./results.js").ActionResult} ActionResult
 * @typedef {import("../manifest.js").ManifestDocument} ManifestDocument
 * @typedef {import("../manifest.js").ManifestEntry} ManifestEntry
 */

import { updateManifestEntry } from "../manifest.js";
import { hashContent } from "../hash.js";
import { getErrorMessage } from "../error.js";
import {
  readLocalFile,
  resolveFilePath,
  writeLocalFile,
} from "./local-files.js";
import {
  buildRemoteChangedMessage,
  buildRemoteMissingMessage,
} from "./messages.js";
import {
  buildFailedResults,
  buildResult,
  buildUnsupportedResult,
} from "./results.js";
import { buildEntryFields, getRemoteOrNull } from "./sync-state.js";

/**
 * Runs the adapter's push checks, skipping the forceable ones with --force.
 *
 * @param {Adapter} adapter
 * @param {{ entry: ManifestEntry, content: string, liveRemote: any }} context
 * @param {{ force: boolean }} options
 * @returns {Promise<string | null>} The first failure message, or null.
 */
async function findPushCheckProblem(adapter, context, { force }) {
  for (const pushCheck of adapter.pushChecks ?? []) {
    if (force && pushCheck.forceable) {
      continue;
    }

    const message = await pushCheck.check(context);

    if (message) {
      return message;
    }
  }

  return null;
}

/**
 * --push: local to remote.
 *
 * @param {Adapter} adapter
 * @param {any} client
 * @param {ManifestDocument} document
 * @param {ManifestEntry} entry
 * @param {{ force?: boolean }} [options]
 * @returns {Promise<ActionResult[]>} The push result.
 */
export async function pushOne(
  adapter,
  client,
  document,
  entry,
  { force = false } = {}
) {
  const action = "push";
  /** @param {string} message */
  const fail = (message) => {
    return buildFailedResults(adapter, action, entry.id, entry.path, message);
  };

  if (!adapter.actions.includes(action)) {
    return [buildUnsupportedResult(adapter, entry.id, entry.path, action)];
  }

  try {
    const rawContent = await readLocalFile(
      resolveFilePath(adapter, entry.path)
    );

    if (rawContent === null) {
      return fail(
        `Local file ${entry.path} is missing. Use --pull to restore it.`
      );
    }

    const content = adapter.normalizeContent
      ? adapter.normalizeContent(rawContent)
      : rawContent;

    const liveRemote = await getRemoteOrNull(adapter, client, entry.id);

    if (liveRemote === null) {
      return fail(buildRemoteMissingMessage(adapter, entry.id, action));
    }

    const liveRemoteVersion = adapter.describeRemote(liveRemote).remoteVersion;

    if (!force && liveRemoteVersion !== entry.remoteVersion) {
      return fail(
        buildRemoteChangedMessage(adapter, entry, liveRemoteVersion, action)
      );
    }

    if (!force && hashContent(content) === entry.contentHash) {
      return [
        buildResult({
          kind: adapter.kind,
          id: entry.id,
          path: entry.path,
          action,
          status: "skipped",
          remoteVersion: entry.remoteVersion,
        }),
      ];
    }

    const checkFailure = await findPushCheckProblem(
      adapter,
      { entry, content, liveRemote },
      { force }
    );

    if (checkFailure !== null) {
      return fail(checkFailure);
    }

    const updatedRemote = await adapter.updateRemote(
      client,
      entry,
      content,
      liveRemote
    );
    const description = adapter.describeRemote(updatedRemote);

    if (content !== rawContent) {
      await writeLocalFile(resolveFilePath(adapter, entry.path), content);
    }

    updateManifestEntry(
      document,
      entry.path,
      buildEntryFields(adapter, entry.id, description, content)
    );

    return [
      buildResult({
        kind: adapter.kind,
        id: entry.id,
        path: entry.path,
        action,
        status: "success",
        remoteVersion: description.remoteVersion,
      }),
    ];
  } catch (error) {
    return fail(getErrorMessage(error));
  }
}
