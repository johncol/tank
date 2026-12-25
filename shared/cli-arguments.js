import { parseArgs } from "node:util";
import { getErrorMessage } from "./error.js";

/**
 * Parses and validates a sync tool's command-line arguments against its
 * kinds' adapter capabilities (CONVENTIONS.md "Flags").
 *
 * @typedef {import("./actions/adapter.js").Action} Action
 * @typedef {import("./actions/adapter.js").AdapterDefinition} AdapterDefinition
 *
 * @typedef {Object} KindDefinition
 * @property {string} flag The kind flag, without the leading dashes (e.g.
 *   "dashboards").
 * @property {string} [shortFlag] An alternate kind flag, without the leading
 *   dash (e.g. "m"), accepted only as the first argument.
 * @property {AdapterDefinition} adapter
 *
 * @typedef {Object} CliOptions
 * @property {Action} action
 * @property {AdapterDefinition} adapter
 * @property {string} [id]
 * @property {string} [name]
 * @property {string} [fileName]
 * @property {string} [parentName] The parent flag's value, with --create.
 * @property {boolean} force
 * @property {string} [commitMessage] The auto-commit's message.
 *
 * @typedef {Omit<CliOptions, "parentName"> & { kindFlag: string | undefined,
 *   passedParentFlags: string[] }} CheckedArguments
 *
 * @typedef {Record<string, string | boolean | undefined>} FlagValues What was
 *   passed for each flag, keyed by the flag without the leading dashes.
 *
 * @typedef {Record<string, { type: "string" | "boolean",
 *   default?: boolean }>} ArgumentOptions Every accepted flag, for
 *   `parseArgs`.
 */

/** @type {Action[]} */
export const ACTIONS = ["fetch", "pull", "push", "create", "delete", "open"];

/** Actions that start tracking an artifact, so they need its remote ID,
 * unless the remote assigns it on create. */
export const ACTIONS_NEEDING_ID = ["fetch", "create"];

/** Actions that may run on every tracked artifact when no selector is given. */
export const ACTIONS_ALLOWING_ALL_ENTRIES = ["pull", "push"];

/** An invalid command line. Its message is reported with the usage text. */
export class UsageError extends Error {
  /**
   * @param {string} message
   * @param {ErrorOptions} [options]
   */
  constructor(message, options) {
    super(message, options);
    this.name = "UsageError";
  }
}

/**
 * Parses and validates a tool's command-line arguments against the tool's
 * kinds. A tool with several kinds requires exactly one kind flag; a tool
 * with a single kind accepts its kind flag but doesn't require it.
 *
 * @param {string[]} argv The arguments after the script path.
 * @param {Object<string, KindDefinition>} kinds The tool's kinds, keyed by
 *   manifest `kind`.
 * @returns {CliOptions}
 * @throws {UsageError} When the arguments break a rule in CONVENTIONS.md.
 */
export function parseCliArguments(argv, kinds) {
  const kindDefinitions = Object.values(kinds);
  const parentFlags = listParentFlags(kindDefinitions);
  const options = buildArgumentOptions(kindDefinitions, parentFlags);

  /** @type {FlagValues} */
  let values;

  try {
    ({ values } = parseArgs({
      args: expandShortKindFlag(argv, kindDefinitions),
      options,
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    throw new UsageError(getErrorMessage(error), { cause: error });
  }

  const adapter = selectAdapter(values, kindDefinitions);
  const kindFlag = kindDefinitions.find((definition) => {
    return definition.adapter === adapter;
  })?.flag;
  const action = selectAction(values, adapter);
  const id = /** @type {string | undefined} */ (values.id);
  const name = /** @type {string | undefined} */ (values.name);
  const fileName = /** @type {string | undefined} */ (values["file-name"]);
  const force = Boolean(values.force);
  const commitMessage = /** @type {string | undefined} */ (
    values["commit-message"]
  );
  const passedParentFlags = parentFlags.filter((parentFlag) => {
    return values[parentFlag] !== undefined;
  });

  assertNoBlankValues(values, [
    "id",
    "name",
    "file-name",
    "commit-message",
    ...parentFlags,
  ]);
  assertArgumentsAccepted({
    action,
    adapter,
    kindFlag,
    id,
    name,
    fileName,
    passedParentFlags,
    force,
    commitMessage,
  });

  const parentName =
    passedParentFlags.length === 1
      ? /** @type {string} */ (values[passedParentFlags[0]])
      : undefined;

  return {
    action,
    adapter,
    id,
    name,
    fileName,
    parentName,
    force,
    commitMessage,
  };
}

/** Checks the flags against the action and the kind. Their order decides
 * which error a command line with several mistakes gets.
 * @param {CheckedArguments} checkedArguments
 */
function assertArgumentsAccepted({
  action,
  adapter,
  kindFlag,
  id,
  name,
  fileName,
  passedParentFlags,
  force,
  commitMessage,
}) {
  const assignsId = action === "create" && Boolean(adapter.assignsIdOnCreate);

  assertActionSupported({ action, adapter, kindFlag });

  if (id !== undefined && name !== undefined) {
    throw new UsageError("Pass either --id or --name, not both.");
  }

  if (fileName !== undefined && !assignsId) {
    assertFileNameAccepted({ action, adapter, kindFlag });
  }

  assertParentFlagsAccepted(passedParentFlags, { action, adapter });
  assertForceAccepted({ action, force });
  assertCommitMessageAccepted({ action, commitMessage });

  if (assignsId) {
    assertAssignedIdArguments({ adapter, kindFlag, id, name, fileName });
  } else {
    assertSelectorAccepted({ action, adapter, id, name });
  }
}

/** @param {Pick<CheckedArguments, "action" | "adapter" | "kindFlag">} checkedArguments */
function assertActionSupported({ action, adapter, kindFlag }) {
  if (!adapter.actions.includes(action)) {
    throw new UsageError(
      `--${action} isn't supported with --${kindFlag}. Supported actions: ${formatFlags(adapter.actions)}.`
    );
  }
}

/** @param {Pick<CheckedArguments, "action" | "force">} checkedArguments */
function assertForceAccepted({ action, force }) {
  if (force && (action === "create" || action === "open")) {
    throw new UsageError(`--force isn't accepted with --${action}.`);
  }
}

/** @param {Pick<CheckedArguments, "action" | "commitMessage">} checkedArguments */
function assertCommitMessageAccepted({ action, commitMessage }) {
  if (commitMessage !== undefined && action === "open") {
    throw new UsageError(
      "--commit-message isn't accepted with --open, which changes nothing."
    );
  }
}

/**
 * Builds `parseArgs` options for every flag the tool's kinds accept.
 * @param {KindDefinition[]} kindDefinitions
 * @param {string[]} parentFlags
 */
function buildArgumentOptions(kindDefinitions, parentFlags) {
  /** @type {ArgumentOptions} */
  const options = {
    id: { type: "string" },
    name: { type: "string" },
    "file-name": { type: "string" },
    force: { type: "boolean", default: false },
    "commit-message": { type: "string" },
  };

  for (const action of ACTIONS) {
    options[action] = { type: "boolean", default: false };
  }

  for (const { flag } of kindDefinitions) {
    options[flag] = { type: "boolean", default: false };
  }

  for (const parentFlag of parentFlags) {
    options[parentFlag] = { type: "string" };
  }

  return options;
}

/**
 * Returns the only action flag passed.
 * @param {FlagValues} values
 * @param {AdapterDefinition} adapter
 * @returns {Action}
 */
function selectAction(values, adapter) {
  const selectedActions = ACTIONS.filter((action) => {
    return values[action];
  });

  if (selectedActions.length !== 1) {
    throw new UsageError(
      `Pass exactly one action flag (${formatFlags(adapter.actions)}).`
    );
  }

  return selectedActions[0];
}

/**
 * @param {FlagValues} values
 * @param {string[]} flagNames
 */
function assertNoBlankValues(values, flagNames) {
  for (const flagName of flagNames) {
    const value = values[flagName];

    if (value !== undefined && String(value).trim() === "") {
      throw new UsageError(`--${flagName} needs a value.`);
    }
  }
}

/**
 * Checks `--file-name` outside a create whose ID the remote assigns.
 * @param {Pick<CheckedArguments, "action" | "adapter" | "kindFlag">} checkedArguments
 */
function assertFileNameAccepted({ action, adapter, kindFlag }) {
  if (action !== "fetch" && action !== "create") {
    throw new UsageError(
      "--file-name is only accepted with --fetch and --create."
    );
  }

  if (action === "create") {
    throw new UsageError(
      `--file-name isn't accepted with --${kindFlag} --create: the file name comes from --id.`
    );
  }

  if (!adapter.allowsFileName) {
    throw new UsageError(
      `--file-name isn't supported with --${kindFlag}: its file name isn't derived from the title.`
    );
  }
}

/**
 * @param {string[]} passedParentFlags
 * @param {Pick<CheckedArguments, "action" | "adapter">} checkedArguments
 */
function assertParentFlagsAccepted(passedParentFlags, { action, adapter }) {
  for (const parentFlag of passedParentFlags) {
    if (action !== "create" || adapter.parent?.flag !== parentFlag) {
      throw new UsageError(
        `--${parentFlag} is only accepted with --create, for kinds created inside a ${parentFlag}.`
      );
    }
  }
}

/**
 * Checks a create whose ID the remote assigns.
 * @param {Pick<CheckedArguments, "adapter" | "kindFlag" | "id" | "name" |
 *   "fileName">} checkedArguments
 */
function assertAssignedIdArguments({ adapter, kindFlag, id, name, fileName }) {
  if (id !== undefined || name !== undefined) {
    throw new UsageError(
      `--${kindFlag} --create doesn't take --id or --name: ${adapter.systemName} assigns the ID. Pass --file-name.`
    );
  }

  if (fileName === undefined) {
    throw new UsageError(`--${kindFlag} --create requires --file-name.`);
  }
}

/**
 * Checks that `--id` or `--name` suits the action.
 * @param {Pick<CheckedArguments, "action" | "adapter" | "id" | "name">} checkedArguments
 */
function assertSelectorAccepted({ action, adapter, id, name }) {
  if (ACTIONS_NEEDING_ID.includes(action)) {
    if (name !== undefined) {
      let message = `--name only selects a tracked artifact, so it isn't accepted with --${action}. Pass --id.`;

      if (action === "fetch" && adapter.allowsFileName) {
        message += " To name the new file, pass --file-name.";
      }

      throw new UsageError(message);
    }

    if (id === undefined) {
      throw new UsageError(`--${action} requires --id.`);
    }
  } else if (
    !ACTIONS_ALLOWING_ALL_ENTRIES.includes(action) &&
    id === undefined &&
    name === undefined
  ) {
    throw new UsageError(`--${action} requires --id or --name.`);
  }
}

/** Rewrites a kind's short flag, only when it's the first argument, to its
 * long flag.
 * @param {string[]} argv
 * @param {KindDefinition[]} kindDefinitions
 */
function expandShortKindFlag(argv, kindDefinitions) {
  const [firstArgument, ...otherArguments] = argv;
  const kindDefinition = kindDefinitions.find(({ shortFlag }) => {
    return shortFlag !== undefined && firstArgument === `-${shortFlag}`;
  });

  if (!kindDefinition) {
    return argv;
  }

  return [`--${kindDefinition.flag}`, ...otherArguments];
}

/**
 * The parent flags (e.g. "suite") the tool's kinds declare for --create.
 * @param {KindDefinition[]} kindDefinitions
 */
export function listParentFlags(kindDefinitions) {
  const flags = kindDefinitions
    .map(({ adapter }) => {
      return adapter.parent?.flag;
    })
    .filter((flag) => {
      return flag !== undefined;
    });

  return [...new Set(flags)];
}

/** Returns the adapter of the selected kind flag, or the tool's only kind
 * when its kind flag is left out.
 * @param {FlagValues} values
 * @param {KindDefinition[]} kindDefinitions
 */
function selectAdapter(values, kindDefinitions) {
  const selectedKinds = kindDefinitions.filter((definition) => {
    return values[definition.flag];
  });

  if (selectedKinds.length === 1) {
    return selectedKinds[0].adapter;
  }

  if (selectedKinds.length === 0 && kindDefinitions.length === 1) {
    return kindDefinitions[0].adapter;
  }

  const kindFlags = kindDefinitions.map((definition) => {
    return definition.flag;
  });

  throw new UsageError(
    `Pass exactly one kind flag (${formatFlags(kindFlags)}).`
  );
}

/**
 * Formats flag names as they're passed (e.g. "--fetch, --pull").
 * @param {string[]} flags Flag names, without the leading dashes.
 * @returns {string}
 */
export function formatFlags(flags) {
  return flags
    .map((flag) => {
      return `--${flag}`;
    })
    .join(", ");
}
