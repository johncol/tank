/**
 * The action contract in CONVENTIONS.md is implemented once, for every
 * kind, by the `action-*.js` files in this folder. Each kind plugs in as an
 * adapter that only knows how to talk to its remote API and how to serialize
 * and place its files; every check, message, manifest write, and result comes
 * from the actions.
 *
 * @typedef {import("../manifest.js").ManifestDocument} ManifestDocument
 * @typedef {import("../manifest.js").ManifestEntry} ManifestEntry
 * @typedef {import("./results.js").ActionResult} ActionResult
 *
 * @typedef {"fetch" | "pull" | "push" | "create" | "delete" | "open"} Action
 *
 * @typedef {Object} RemoteDescription
 * @property {string} title The remote title or name, stored in the entry.
 * @property {string | number} remoteVersion What the remote-change check
 *   compares (see CONVENTIONS.md "Manifest entries").
 * @property {string} content The exact local file text for this remote.
 *
 * @typedef {Object} PushCheck
 * @property {boolean} forceable Whether --force skips this check.
 * @property {(context: { entry: ManifestEntry, content: string,
 *   liveRemote: any }) => string | null | Promise<string | null>} check
 *   Returns the failure message, or null when the check passes.
 */

/**
 * @template [Client=any] The tool's API client.
 * @typedef {Object} ParentRelation
 * @property {string} flag The --create flag naming the parent, without the
 *   leading dashes (e.g. "suite"). Matched like the parent kind's --name.
 * @property {string} kind The parent's kind.
 * @property {(client: Client, parentId: string, liveParent: any,
 *   childId: string) => Promise<any>} addChild Adds the child to the parent
 *   remote and returns the full parent remote after the update.
 * @property {(client: Client, parentId: string, liveParent: any,
 *   childId: string) => Promise<any>} removeChild Removes the child from the
 *   parent remote and returns the full parent remote after the update.
 * @property {(client: Client, childId: string) => Promise<string[]>}
 *   listParentIds Lists the IDs of the remote parents the child belongs to.
 */

/**
 * @template [Client=any] The tool's API client.
 * @typedef {Object} Adapter
 * @property {string} kind The manifest `kind` (e.g. "dashboard").
 * @property {string} label Used in messages (e.g. "Datadog dashboard").
 * @property {string} systemName The remote system (e.g. "Datadog").
 * @property {Action[]} actions The actions this kind supports.
 * @property {string} rootDir Absolute folder the manifest paths are
 *   relative to: the tool's folder. Adapters don't declare it: runCli
 *   (shared/cli.js) adds it (see `AdapterDefinition`).
 * @property {boolean} allowsFileName Whether fetch accepts a file name
 *   instead of deriving it from the title.
 * @property {string} [fileNameSuffix] The suffix a file name may end with
 *   (e.g. ".json"), required when `allowsFileName` or `assignsIdOnCreate`
 *   is true.
 * @property {(entries: ManifestEntry[], name: string) => ManifestEntry[]}
 *   [findEntriesByName] Returns the entries (all of this kind) that --name
 *   selects. Defaults to matching the file name, with or without its
 *   extension. Return every match: more than one fails as ambiguous.
 * @property {(content: string) => string} [normalizeContent] Rewrites local
 *   content before push or create do anything else with it (hashing,
 *   kind-specific checks, converting it), fixing up formatting that's
 *   semantically unchanged but would otherwise fail round-trip-style checks.
 *   Push rewrites the local file when this changes it, right after a
 *   successful update, so the file never drifts from what was just sent.
 * @property {(client: Client, id: string) => Promise<any>} getRemote Reads
 *   the raw remote object. Throws an error with status 404 when it doesn't
 *   exist.
 * @property {(remote: any) => RemoteDescription} describeRemote
 * @property {(context: { client: Client, document: ManifestDocument,
 *   id: string, remote: any, fileName?: string }) => string | Promise<string>}
 *   buildFetchPath Returns the manifest-relative path to fetch into.
 *   `fileName` is the validated file name without its suffix, when given. A
 *   path named from the title goes through `buildTitledPath`
 *   (shared/slug.js), which adds the ID when the slug is empty or its path
 *   is taken.
 * @property {(context: { client: Client, document: ManifestDocument,
 *   entry: ManifestEntry, remote: any }) => string | Promise<string>}
 *   [buildPullPath] Returns the path the entry belongs at now. Defaults to
 *   the entry's current path.
 * @property {(client: Client, entry: ManifestEntry, content: string,
 *   liveRemote: any) => Promise<any>} updateRemote Writes the local content
 *   to the remote and returns the full remote after the update.
 * @property {(context: { id?: string, fileName?: string, parentEntry?:
 *   ManifestEntry }) => string} [buildCreatePath] Returns the path a new
 *   artifact is created from: from `id`, or, when `assignsIdOnCreate`, from
 *   the validated `fileName` (without its suffix) and the parent's entry, if
 *   any. Required when `actions` includes "create".
 * @property {(client: Client, id: string | undefined, content: string) =>
 *   Promise<any>} [createRemote] Creates the remote and returns it. `id` is
 *   undefined when `assignsIdOnCreate`. Required when `actions` includes
 *   "create".
 * @property {boolean} [assignsIdOnCreate] Whether the remote assigns the ID
 *   on create, so --create takes a file name instead of an ID. Requires
 *   `fileNameSuffix`, `findRemoteIdByContent`, and `getCreatedId`.
 * @property {(client: Client, content: string) => Promise<string | null>}
 *   [findRemoteIdByContent] Returns the ID of a remote that the new local
 *   content would duplicate (e.g. one with the same title), or null.
 * @property {(remote: any) => string} [getCreatedId] Reads the ID the
 *   remote assigned from what `createRemote` returned.
 * @property {ParentRelation<Client>} [parent] The parent kind the artifact
 *   can belong to: --create can add a new artifact to one, and --delete
 *   removes it from every one first.
 * @property {(client: Client, id: string) => Promise<void>} [deleteRemote]
 *   Required when `actions` includes "delete".
 * @property {(entry: ManifestEntry, variables: Record<string, string>) =>
 *   string} [buildOpenUrl] Returns the artifact's web URL, from its tracked
 *   entry and the tool's `openVariables`. Takes no client: --open needs no
 *   credentials and never calls the remote. Required when `actions`
 *   includes "open".
 * @property {string} [usageNote] What the usage text can't derive from the
 *   other capabilities (e.g. what the ID is, or how `findEntriesByName`
 *   matches), printed under the kind flag.
 * @property {PushCheck[]} [pushChecks] Kind-specific push checks, run after
 *   the contract's own checks.
 * @property {string} [followUpKind] The kind `afterFetch` and `afterPull`
 *   fetch into. runCli passes that kind's adapter to them as
 *   `followUpAdapter`. Required when either is declared.
 * @property {(client: Client, document: ManifestDocument, remote: any,
 *   options: { force: boolean, followUpAdapter: Adapter<Client> }) =>
 *   Promise<ActionResult[]>} [afterFetch] Fetches follow-up artifacts and
 *   returns their results.
 * @property {(client: Client, document: ManifestDocument, remote: any,
 *   options: { force: boolean, followUpAdapter: Adapter<Client> }) =>
 *   Promise<ActionResult[]>} [afterPull] Fetches follow-up artifacts and
 *   returns their results.
 * @property {(context: { client: Client, document: ManifestDocument,
 *   entry: ManifestEntry, remote: any }) => string | undefined |
 *   Promise<string | undefined>}
 *   [deleteFollowUpMessage] A follow-up step to report after a delete.
 *   Called once every delete check has passed, but before the remote, the
 *   file, or the entry is deleted. `remote` is null when only untracking.
 */

/**
 * @template [Client=any] The tool's API client.
 * @typedef {Omit<Adapter<Client>, "rootDir">} AdapterDefinition An adapter as
 *   its kind declares it, without `rootDir`, which runCli adds.
 */
