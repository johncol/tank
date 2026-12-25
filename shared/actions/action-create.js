/**
 * @typedef {import("./adapter.js").Adapter} Adapter
 */

import {
  findEntryById,
  isPathTracked,
  listManifestEntries,
  updateManifestEntry,
} from "../manifest.js";
import { parseKebabCaseName } from "../slug.js";
import { getErrorMessage, getErrorStatus } from "../error.js";
import {
  readLocalFile,
  resolveFilePath,
  writeLocalFile,
} from "./local-files.js";
import {
  buildInvalidFileNameMessage,
  buildTrackedByAnotherEntryMessage,
} from "./messages.js";
import { addChildToParent, checkParentIsSynced } from "./parents.js";
import {
  buildFailedResults,
  buildResult,
  buildUnsupportedResult,
} from "./results.js";
import { buildEntryFields, getRemoteOrNull } from "./sync-state.js";

/**
 * --create: starts tracking a new artifact written locally. Never takes
 * --force. Kinds whose ID you choose take `id`; kinds whose ID the remote
 * assigns (`assignsIdOnCreate`) take `fileName` instead. `parent` adds the
 * new artifact to a tracked parent artifact, for kinds with `parent`.
 *
 * @param {Adapter} adapter
 * @param {any} client
 * @param {any} document
 * @param {{ id?: string, fileName?: string, parent?: { adapter: Adapter,
 *   entry: Object } }} target
 * @returns {Promise<Object[]>} The create result, followed by the parent's
 *   result when there's a parent.
 */
export async function createOne(
  adapter,
  client,
  document,
  { id, fileName, parent }
) {
  const action = "create";
  let createdId = id;
  let artifactPath;
  const fail = (message) =>
    buildFailedResults(adapter, action, createdId, artifactPath, message);

  if (
    !adapter.actions.includes(action) ||
    !adapter.buildCreatePath ||
    !adapter.createRemote ||
    (adapter.assignsIdOnCreate &&
      (!adapter.findRemoteIdByContent || !adapter.getCreatedId))
  ) {
    return [buildUnsupportedResult(adapter, id, undefined, action)];
  }

  if (adapter.assignsIdOnCreate) {
    if (id !== undefined || fileName === undefined) {
      return fail(
        `${adapter.label} IDs are assigned by ${adapter.systemName}: pass a file name, not an ID.`
      );
    }
  } else if (id === undefined || fileName !== undefined) {
    return fail(`Pass the ${adapter.label} ID, not a file name.`);
  }

  if (parent && adapter.parent?.kind !== parent.adapter.kind) {
    return fail(
      `A ${adapter.kind} can't be created inside a ${parent.adapter.kind}.`
    );
  }

  let parsedFileName;

  if (fileName !== undefined) {
    parsedFileName = parseKebabCaseName(fileName, adapter.fileNameSuffix);

    if (parsedFileName === null) {
      return fail(
        buildInvalidFileNameMessage(fileName, adapter.fileNameSuffix)
      );
    }
  }

  try {
    if (id !== undefined) {
      const existingEntry = findEntryById(
        listManifestEntries(document),
        adapter.kind,
        id
      );

      if (existingEntry) {
        artifactPath = existingEntry.path;

        return fail(
          `${adapter.label} ${id} is already tracked. Use --push to update it instead.`
        );
      }
    }

    artifactPath = adapter.buildCreatePath({
      id,
      fileName: parsedFileName,
      parentEntry: parent?.entry,
    });

    if (isPathTracked(document, artifactPath)) {
      return fail(
        `${buildTrackedByAnotherEntryMessage(document, artifactPath)} Use --push to update it instead.`
      );
    }

    const filePath = resolveFilePath(adapter, artifactPath);
    const rawLocalContent = await readLocalFile(filePath);

    if (rawLocalContent === null) {
      return fail(
        `${artifactPath} doesn't exist. Write the new ${adapter.kind} to it first.`
      );
    }

    const localContent = adapter.normalizeContent
      ? adapter.normalizeContent(rawLocalContent)
      : rawLocalContent;

    if (parent) {
      const parentMessage = await checkParentIsSynced(client, parent);

      if (parentMessage !== null) {
        return fail(parentMessage);
      }
    }

    let existingRemoteId;

    if (adapter.assignsIdOnCreate) {
      existingRemoteId =
        await /** @type {NonNullable<Adapter["findRemoteIdByContent"]>} */ (
          adapter.findRemoteIdByContent
        )(client, localContent);
    } else {
      const remote = await getRemoteOrNull(adapter, client, id);
      existingRemoteId = remote === null ? null : id;
    }

    if (existingRemoteId !== null) {
      const sameTitle = adapter.assignsIdOnCreate ? " with the same title" : "";

      return fail(
        `${adapter.label} ${existingRemoteId} already exists in ${adapter.systemName}${sameTitle}. Use --fetch to track it instead.`
      );
    }

    let createdRemote;

    try {
      createdRemote = await adapter.createRemote(client, id, localContent);
    } catch (error) {
      // The remote can appear between the check above and the create.
      if (getErrorStatus(error) === 409) {
        // Kinds that get their ID from the remote don't know it yet.
        const subject = adapter.assignsIdOnCreate
          ? `${adapter.label} with the same title`
          : `${adapter.label} ${id}`;

        return fail(
          `${subject} already exists in ${adapter.systemName}. Use --fetch to track it instead.`
        );
      }

      throw error;
    }

    if (adapter.assignsIdOnCreate) {
      createdId = /** @type {NonNullable<Adapter["getCreatedId"]>} */ (
        adapter.getCreatedId
      )(createdRemote);
    }

    const description = adapter.describeRemote(createdRemote);

    await writeLocalFile(filePath, description.content);
    updateManifestEntry(
      document,
      artifactPath,
      buildEntryFields(adapter, createdId, description, description.content)
    );

    const results = [
      buildResult({
        kind: adapter.kind,
        id: createdId,
        path: artifactPath,
        action,
        status: "success",
        remoteVersion: description.remoteVersion,
      }),
    ];

    if (parent) {
      results.push(
        await addChildToParent(adapter, client, document, parent, createdId)
      );
    }

    return results;
  } catch (error) {
    return fail(getErrorMessage(error));
  }
}
