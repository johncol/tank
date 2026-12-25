/**
 * Dispatches a parsed command line to its action, on the selected artifact
 * or every tracked one, and saves the manifest.
 *
 * @typedef {import("./adapter.js").Adapter} Adapter
 * @typedef {import("./adapter.js").ParentRelation} ParentRelation
 * @typedef {import("./results.js").ActionResult} ActionResult
 * @typedef {import("../manifest.js").ManifestDocument} ManifestDocument
 * @typedef {import("../manifest.js").ManifestEntry} ManifestEntry
 * @typedef {import("../cli-arguments.js").KindDefinition} KindDefinition
 * @typedef {import("../cli-arguments.js").CliOptions} CliOptions
 */

import { readUserVariables } from "../config.js";
import { getErrorMessage } from "../error.js";
import { createOne } from "./action-create.js";
import { deleteOne } from "./action-delete.js";
import { fetchOne } from "./action-fetch.js";
import { openOne } from "./action-open.js";
import { pullOne } from "./action-pull.js";
import { pushOne } from "./action-push.js";
import { buildFailedResults } from "./results.js";
import { runForEach } from "./run-for-each.js";
import { selectEntry, selectEntryByName } from "./select-entry.js";

/** The manifest couldn't be saved after the action ran. Carries the
 * action's results, since their remote writes already happened. */
export class ManifestSaveError extends Error {
  /**
   * @param {ActionResult[]} results
   * @param {{ cause: unknown }} options
   */
  constructor(results, { cause }) {
    super(`Couldn't save the manifest: ${getErrorMessage(cause)}`, { cause });
    this.name = "ManifestSaveError";
    this.results = results;
  }
}

/**
 * Runs the selected action and returns its results.
 *
 * @param {CliOptions} options
 * @param {{ kinds: Object<string, KindDefinition>, rootDir: string,
 *   createClient: () => any, openVariables: string[],
 *   openUrl: (url: string) => Promise<void>,
 *   loadManifest: () => Promise<{ document: ManifestDocument,
 *   entries: ManifestEntry[] }>,
 *   saveManifest: (document: ManifestDocument) => Promise<void> }} tool
 * @returns {Promise<ActionResult[]>}
 */
export async function runAction(options, tool) {
  const { action, id, name, fileName, parentName, force } = options;
  const { document, entries } = await tool.loadManifest();
  /** @type {Adapter} */
  const adapter = { ...options.adapter, rootDir: tool.rootDir };
  /** @param {string | undefined} kind */
  const findAdapter = (kind) => {
    const definition = kind ? tool.kinds[kind]?.adapter : undefined;

    return definition ? { ...definition, rootDir: tool.rootDir } : undefined;
  };
  const parentAdapter = findAdapter(adapter.parent?.kind);
  const followUpAdapter = findAdapter(adapter.followUpKind);
  let results;
  /** @param {ActionResult[]} resultsSoFar */
  const saveManifest = async (resultsSoFar) => {
    try {
      await tool.saveManifest(document);
    } catch (error) {
      throw new ManifestSaveError(resultsSoFar, { cause: error });
    }
  };

  if (action === "fetch") {
    results = await fetchOne(
      adapter,
      tool.createClient(),
      document,
      /** @type {string} */ (id),
      { force, fileName, followUpAdapter }
    );
  } else if (action === "create") {
    let parent;

    if (parentName !== undefined) {
      const parentFlag = /** @type {ParentRelation} */ (adapter.parent).flag;
      const selection = selectEntryByName(
        /** @type {Adapter} */ (parentAdapter),
        entries.filter((entry) => {
          return entry.kind === parentAdapter?.kind;
        }),
        parentName
      );

      if (!selection.entry) {
        return buildFailedResults(
          adapter,
          action,
          undefined,
          undefined,
          `--${parentFlag}: ${selection.message}`
        );
      }

      parent = {
        adapter: /** @type {Adapter} */ (parentAdapter),
        entry: selection.entry,
      };
    }

    results = await createOne(adapter, tool.createClient(), document, {
      id,
      fileName,
      parent,
    });
  } else if (action === "open") {
    const selection = selectEntry(adapter, entries, { id, name });

    if (!selection.entry) {
      return buildFailedResults(
        adapter,
        action,
        id,
        undefined,
        selection.message
      );
    }

    // Opens from the tracked entry alone: no client, no credentials, and
    // nothing to save.
    return openOne(adapter, selection.entry, {
      variables: readUserVariables(tool.openVariables),
      openUrl: tool.openUrl,
    });
  } else {
    return runOnTrackedEntries(options, {
      adapter,
      parentAdapter,
      followUpAdapter,
      tool,
      document,
      entries,
      saveManifest,
    });
  }

  await saveManifest(results);

  return results;
}

/**
 * Runs a pull, push, or delete on the selected artifact, or on every tracked
 * one when there's no selector, and saves the manifest.
 *
 * @param {CliOptions} options
 * @param {{ adapter: Adapter, parentAdapter?: Adapter,
 *   followUpAdapter?: Adapter, tool: { createClient: () => any },
 *   document: ManifestDocument, entries: ManifestEntry[],
 *   saveManifest: (results: ActionResult[]) => Promise<void> }} context
 * @returns {Promise<ActionResult[]>}
 */
async function runOnTrackedEntries(
  options,
  {
    adapter,
    parentAdapter,
    followUpAdapter,
    tool,
    document,
    entries,
    saveManifest,
  }
) {
  const { action, id, name, force } = options;
  const actionOne = {
    pull: pullOne,
    push: pushOne,
    delete: deleteOne,
  }[/** @type {"pull" | "push" | "delete"} */ (action)];
  let results;

  if (id === undefined && name === undefined) {
    // Saved after each artifact, so an interrupted bulk run keeps what
    // it already synced, rather than leaving remotes ahead of the
    // manifest.
    results = await runForEach(
      adapter,
      tool.createClient(),
      document,
      actionOne,
      { force, followUpAdapter },
      saveManifest
    );
  } else {
    const selection = selectEntry(adapter, entries, { id, name });

    if (!selection.entry) {
      return buildFailedResults(
        adapter,
        action,
        id,
        undefined,
        selection.message
      );
    }

    results = await actionOne(
      adapter,
      tool.createClient(),
      document,
      selection.entry,
      { force, parentAdapter, followUpAdapter }
    );
  }

  await saveManifest(results);

  return results;
}
