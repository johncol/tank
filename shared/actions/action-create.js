/**
 * @typedef {import("./adapter.js").Adapter} Adapter
 * @typedef {import("./results.js").ActionResult} ActionResult
 * @typedef {import("../manifest.js").ManifestDocument} ManifestDocument
 * @typedef {import("../manifest.js").ManifestEntry} ManifestEntry
 *
 * @typedef {Adapter & Required<Pick<Adapter, "buildCreatePath" |
 *   "createRemote">>} CreatingAdapter
 *
 * @typedef {{ id?: string, fileName?: string, parent?: { adapter: Adapter,
 *   entry: ManifestEntry } }} CreateTarget
 */

import {
  findEntryById,
  isPathTracked,
  listManifestEntries,
  updateManifestEntry,
} from "../manifest.js";
import { getErrorMessage, getErrorStatus } from "../error.js";
import { parseFileName } from "./file-name.js";
import {
  readLocalFile,
  resolveFilePath,
  writeLocalFile,
} from "./local-files.js";
import { buildTrackedByAnotherEntryMessage } from "./messages.js";
import { addChildToParent, checkParentIsSynced } from "./parents.js";
import {
  buildFailedResults,
  buildResult,
  buildUnsupportedResult,
} from "./results.js";
import { buildEntryFields, getRemoteOrNull } from "./sync-state.js";

/**
 * Whether the adapter declares everything --create needs.
 *
 * @param {Adapter} adapter
 * @returns {adapter is CreatingAdapter}
 */
function supportsCreate(adapter) {
  const canAssignId =
    Boolean(adapter.findRemoteIdByContent) && Boolean(adapter.getCreatedId);

  return (
    adapter.actions.includes("create") &&
    Boolean(adapter.buildCreatePath) &&
    Boolean(adapter.createRemote) &&
    (!adapter.assignsIdOnCreate || canAssignId)
  );
}

/**
 * @param {Adapter} adapter
 * @param {CreateTarget} target
 * @returns {string | null} Why this target can't be created.
 */
function findTargetProblem(adapter, { id, fileName, parent }) {
  if (adapter.assignsIdOnCreate) {
    if (id !== undefined || fileName === undefined) {
      return `${adapter.label} IDs are assigned by ${adapter.systemName}: pass a file name, not an ID.`;
    }
  } else if (id === undefined || fileName !== undefined) {
    return `Pass the ${adapter.label} ID, not a file name.`;
  }

  if (parent && adapter.parent?.kind !== parent.adapter.kind) {
    return `A ${adapter.kind} can't be created inside a ${parent.adapter.kind}.`;
  }

  return null;
}

/**
 * Reads the local file a new artifact is created from.
 *
 * @param {Adapter} adapter
 * @param {ManifestDocument} document
 * @param {string} artifactPath
 * @returns {Promise<{ content: string, failure: null } |
 *   { content: null, failure: string }>}
 */
async function readNewContent(adapter, document, artifactPath) {
  if (isPathTracked(document, artifactPath)) {
    return {
      content: null,
      failure: `${buildTrackedByAnotherEntryMessage(document, artifactPath)} Use --push to update it instead.`,
    };
  }

  const rawContent = await readLocalFile(
    resolveFilePath(adapter, artifactPath)
  );

  if (rawContent === null) {
    return {
      content: null,
      failure: `${artifactPath} doesn't exist. Write the new ${adapter.kind} to it first.`,
    };
  }

  const content = adapter.normalizeContent
    ? adapter.normalizeContent(rawContent)
    : rawContent;

  return { content, failure: null };
}

/**
 * @param {Adapter} adapter
 * @param {any} client
 * @param {string | undefined} id
 * @param {string} content
 * @returns {Promise<string | null>} The ID of the remote that already is
 *   what would be created, or null.
 */
async function findExistingRemoteId(adapter, client, id, content) {
  if (adapter.assignsIdOnCreate) {
    return /** @type {NonNullable<Adapter["findRemoteIdByContent"]>} */ (
      adapter.findRemoteIdByContent
    )(client, content);
  }

  const remote = await getRemoteOrNull(
    adapter,
    client,
    /** @type {string} */ (id)
  );

  return remote === null ? null : /** @type {string} */ (id);
}

/**
 * Creates the remote, unless it already exists.
 *
 * @param {CreatingAdapter} adapter
 * @param {any} client
 * @param {string | undefined} id
 * @param {string} content
 * @returns {Promise<{ createdRemote?: any, failure: string | null }>}
 */
async function createRemoteUnlessExists(adapter, client, id, content) {
  /** @param {string} subject */
  const alreadyExists = (subject) => {
    return {
      failure: `${subject}. Use --fetch to track it instead.`,
    };
  };
  const existingRemoteId = await findExistingRemoteId(
    adapter,
    client,
    id,
    content
  );

  if (existingRemoteId !== null) {
    const sameTitle = adapter.assignsIdOnCreate ? " with the same title" : "";

    return alreadyExists(
      `${adapter.label} ${existingRemoteId} already exists in ${adapter.systemName}${sameTitle}`
    );
  }

  try {
    const createdRemote = await adapter.createRemote(client, id, content);

    return { createdRemote, failure: null };
  } catch (error) {
    // The remote can appear between the check above and the create.
    if (getErrorStatus(error) !== 409) {
      throw error;
    }

    // Kinds that get their ID from the remote don't know it yet.
    const subject = adapter.assignsIdOnCreate
      ? `${adapter.label} with the same title`
      : `${adapter.label} ${id}`;

    return alreadyExists(`${subject} already exists in ${adapter.systemName}`);
  }
}

/**
 * --create: starts tracking a new artifact written locally. Never takes
 * --force. Kinds whose ID you choose take `id`; kinds whose ID the remote
 * assigns (`assignsIdOnCreate`) take `fileName` instead. `parent` adds the
 * new artifact to a tracked parent artifact, for kinds with `parent`.
 *
 * @param {Adapter} adapter
 * @param {any} client
 * @param {ManifestDocument} document
 * @param {CreateTarget} target
 * @returns {Promise<ActionResult[]>} The create result, followed by the parent's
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
  /** @type {string | undefined} */
  let artifactPath;
  /** @param {string} message */
  const fail = (message) => {
    return buildFailedResults(
      adapter,
      action,
      createdId,
      artifactPath,
      message
    );
  };

  if (!supportsCreate(adapter)) {
    return [buildUnsupportedResult(adapter, id, undefined, action)];
  }

  const targetFailure = findTargetProblem(adapter, { id, fileName, parent });

  if (targetFailure !== null) {
    return fail(targetFailure);
  }

  const { parsedFileName, failure: fileNameFailure } = parseFileName(
    adapter,
    fileName
  );

  if (fileNameFailure !== null) {
    return fail(fileNameFailure);
  }

  try {
    const existingEntry =
      id === undefined
        ? undefined
        : findEntryById(listManifestEntries(document), adapter.kind, id);

    if (existingEntry) {
      artifactPath = existingEntry.path;

      return fail(
        `${adapter.label} ${id} is already tracked. Use --push to update it instead.`
      );
    }

    artifactPath = adapter.buildCreatePath({
      id,
      fileName: parsedFileName,
      parentEntry: parent?.entry,
    });

    const { content, failure: contentFailure } = await readNewContent(
      adapter,
      document,
      artifactPath
    );

    if (contentFailure !== null) {
      return fail(contentFailure);
    }

    const parentFailure = parent
      ? await checkParentIsSynced(client, parent)
      : null;

    if (parentFailure !== null) {
      return fail(parentFailure);
    }

    const { createdRemote, failure: remoteFailure } =
      await createRemoteUnlessExists(adapter, client, id, content);

    if (remoteFailure !== null) {
      return fail(remoteFailure);
    }

    if (adapter.assignsIdOnCreate) {
      createdId = /** @type {NonNullable<Adapter["getCreatedId"]>} */ (
        adapter.getCreatedId
      )(createdRemote);
    }

    const description = adapter.describeRemote(createdRemote);

    await writeLocalFile(
      resolveFilePath(adapter, artifactPath),
      description.content
    );
    updateManifestEntry(
      document,
      artifactPath,
      buildEntryFields(
        adapter,
        /** @type {string} */ (createdId),
        description,
        description.content
      )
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
        await addChildToParent(
          adapter,
          client,
          document,
          parent,
          /** @type {string} */ (createdId)
        )
      );
    }

    return results;
  } catch (error) {
    return fail(getErrorMessage(error));
  }
}
