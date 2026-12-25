import {
  ACTIONS,
  ACTIONS_ALLOWING_ALL_ENTRIES,
  ACTIONS_NEEDING_ID,
  formatFlags,
  listParentFlags,
} from "./cli-arguments.js";
import { AUTO_COMMIT_VARIABLE, PROJECT_ENV_FILE_NAME } from "./config.js";
import { wrapText } from "./wrap-text.js";

/**
 * @typedef {import("./actions/adapter.js").AdapterDefinition} AdapterDefinition
 * @typedef {import("./actions/adapter.js").ParentRelation} ParentRelation
 * @typedef {import("./cli-arguments.js").KindDefinition} KindDefinition
 */

/** The usage text's line width, and the column flag descriptions start at. */
const USAGE_WIDTH = 80;
const USAGE_DESCRIPTION_COLUMN = 24;

/**
 * Builds a tool's usage text from its kinds' adapter capabilities, so it
 * can't drift from what the flags accept (CONVENTIONS.md "Flags").
 *
 * @param {Object} usage
 * @param {string} usage.command How the tool is run (e.g. "tank datadog").
 * @param {Object<string, KindDefinition>} usage.kinds The tool's kinds,
 *   keyed by manifest `kind`.
 * @returns {string}
 */
export function buildUsage({ command, kinds }) {
  const kindDefinitions = Object.values(kinds);
  const supportedActions = ACTIONS.filter((action) => {
    return kindDefinitions.some(({ adapter }) => {
      return adapter.actions.includes(action);
    });
  });
  const fileNameFlags = {
    fetch: formatKindFlags(kindDefinitions, (adapter) => {
      return adapter.allowsFileName && adapter.actions.includes("fetch");
    }),
    create: formatKindFlags(kindDefinitions, (adapter) => {
      return (
        Boolean(adapter.assignsIdOnCreate) && adapter.actions.includes("create")
      );
    }),
  };
  const footerLines = buildFooterLines(supportedActions);

  return [
    buildSynopsis(command, kindDefinitions, fileNameFlags),
    buildKindSection(kinds),
    `Action (exactly one): ${formatFlags(supportedActions)}`,
    buildFlagLines(kinds, supportedActions, fileNameFlags).join("\n"),
    ...(footerLines.length > 0 ? [footerLines.join("\n")] : []),
  ].join("\n\n");
}

/**
 * The flags of the kinds whose adapter matches, e.g. "--dashboards,
 * --monitors".
 * @param {KindDefinition[]} kindDefinitions
 * @param {(adapter: AdapterDefinition) => boolean | undefined} predicate
 * @returns {string} Empty when no kind matches.
 */
function formatKindFlags(kindDefinitions, predicate) {
  return formatFlags(
    kindDefinitions
      .filter(({ adapter }) => {
        return predicate(adapter);
      })
      .map(({ flag }) => {
        return flag;
      })
  );
}

/**
 * Builds the usage text's first line.
 * @param {string} command
 * @param {KindDefinition[]} kindDefinitions
 * @param {{ fetch: string, create: string }} fileNameFlags The kind flags
 *   that take --file-name, per action.
 * @returns {string}
 */
function buildSynopsis(command, kindDefinitions, fileNameFlags) {
  const takesFileName =
    fileNameFlags.fetch !== "" || fileNameFlags.create !== "";

  return [
    `Usage: ${command}`,
    kindDefinitions.length === 1 ? `[--${kindDefinitions[0].flag}]` : "<kind>",
    "<action> [--id=<id> | --name=<name>]",
    ...(takesFileName ? ["[--file-name=<kebab-case-name>]"] : []),
    ...listParentFlags(kindDefinitions).map((parentFlag) => {
      return `[--${parentFlag}=<name>]`;
    }),
    "[--force]",
    "[--commit-message=<message>]",
  ].join(" ");
}

/**
 * Builds the list of kind flags, each with its description.
 * @param {Object<string, KindDefinition>} kinds
 * @returns {string}
 */
function buildKindSection(kinds) {
  const kindDefinitions = Object.values(kinds);
  const heading =
    kindDefinitions.length === 1
      ? "Kind (optional, since it's the only one; a short flag goes first):"
      : "Kind (exactly one; a short flag goes first):";
  const lines = kindDefinitions.map(({ flag, shortFlag, adapter }) => {
    return formatUsageOption(
      shortFlag ? `--${flag}, -${shortFlag}` : `--${flag}`,
      describeKind(adapter, kinds)
    );
  });

  return [heading, ...lines].join("\n");
}

/**
 * Builds the descriptions of the flags that aren't kinds or actions.
 * @param {Object<string, KindDefinition>} kinds
 * @param {string[]} supportedActions
 * @param {{ fetch: string, create: string }} fileNameFlags
 * @returns {string[]}
 */
function buildFlagLines(kinds, supportedActions, fileNameFlags) {
  const kindDefinitions = Object.values(kinds);
  const nameActions = supportedActions.filter((action) => {
    return !ACTIONS_NEEDING_ID.includes(action);
  });
  const fileNameDescription = describeFileNameFlag(fileNameFlags);

  return [
    formatUsageOption("--id=<id>", [describeIdFlag(kindDefinitions)]),
    formatUsageOption("--name=<name>", [
      `Selects a tracked artifact by its file name, with or without its extension. Only with ${formatFlags(nameActions)}.`,
    ]),
    ...(fileNameDescription
      ? [formatUsageOption("--file-name=<name>", [fileNameDescription])]
      : []),
    ...listParentFlags(kindDefinitions).map((parentFlag) => {
      return formatUsageOption(
        `--${parentFlag}=<name>`,
        describeParentFlag(parentFlag, kindDefinitions, kinds)
      );
    }),
    formatUsageOption("--force", [describeForceFlag(supportedActions)]),
    formatUsageOption("--commit-message=<message>", [
      describeCommitMessageFlag(supportedActions),
    ]),
  ];
}

/**
 * Describes --id in the usage text.
 * @param {KindDefinition[]} kindDefinitions
 * @returns {string}
 */
function describeIdFlag(kindDefinitions) {
  const createIdFlags = formatKindFlags(kindDefinitions, (adapter) => {
    return !adapter.assignsIdOnCreate && adapter.actions.includes("create");
  });
  const requirements = ["Required with --fetch"];

  if (createIdFlags !== "") {
    requirements.push(`with ${createIdFlags} --create`);
  }

  return `The remote ID. ${requirements.join(", and ")}.`;
}

/**
 * Describes --file-name in the usage text.
 * @param {{ fetch: string, create: string }} fileNameFlags
 * @returns {string | undefined} Undefined when no kind takes the flag.
 */
function describeFileNameFlag(fileNameFlags) {
  const uses = [];

  if (fileNameFlags.fetch !== "") {
    uses.push(`on --fetch, with ${fileNameFlags.fetch} (instead of the title)`);
  }

  if (fileNameFlags.create !== "") {
    uses.push(`on --create, required with ${fileNameFlags.create}`);
  }

  if (uses.length === 0) {
    return undefined;
  }

  return `Names the new file, with or without its extension: ${uses.join("; ")}.`;
}

/**
 * Builds the closing notes on which actions need a selector.
 * @param {string[]} supportedActions
 * @returns {string[]}
 */
function buildFooterLines(supportedActions) {
  const lines = [];
  const allEntriesActions = supportedActions.filter((action) => {
    return ACTIONS_ALLOWING_ALL_ENTRIES.includes(action);
  });

  if (allEntriesActions.length > 0) {
    const verb = allEntriesActions.length > 1 ? "run" : "runs";

    lines.push(
      `${formatActionFlags(allEntriesActions)} without --id or --name ${verb} on every tracked artifact of the kind.`
    );
  }

  const oneArtifactActions = supportedActions.filter((action) => {
    return action === "delete" || action === "open";
  });

  if (oneArtifactActions.length > 0) {
    const verb = oneArtifactActions.length > 1 ? "need" : "needs";

    lines.push(
      `${formatActionFlags(oneArtifactActions)} always ${verb} --id or --name.`
    );
  }

  return lines;
}

/**
 * Describes a kind under its kind flag in the usage text: its actions and
 * how its capabilities change the flags.
 * @param {AdapterDefinition} adapter
 * @param {Object<string, KindDefinition>} kinds
 * @returns {string[]} One paragraph per line of description.
 */
function describeKind(adapter, kinds) {
  const paragraphs = [`actions: ${formatFlags(adapter.actions)}`];

  if (adapter.allowsFileName && adapter.actions.includes("fetch")) {
    paragraphs.push(
      "--fetch takes --file-name to name the new file instead of the title."
    );
  }

  if (adapter.actions.includes("create")) {
    paragraphs.push(
      adapter.assignsIdOnCreate
        ? `--create requires --file-name, since ${adapter.systemName} assigns the ID.`
        : "--create requires --id, which also names the file."
    );
  }

  if (adapter.parent && adapter.actions.includes("create")) {
    const parentFlag = kinds[adapter.parent.kind]?.flag;

    paragraphs.push(
      `--create can take --${adapter.parent.flag} to create it inside a tracked --${parentFlag} artifact.`
    );
  }

  if (adapter.usageNote) {
    paragraphs.push(adapter.usageNote);
  }

  return paragraphs;
}

/**
 * Describes a parent flag (e.g. "suite") in the usage text.
 * @param {string} parentFlag
 * @param {KindDefinition[]} kindDefinitions
 * @param {Object<string, KindDefinition>} kinds
 * @returns {string[]}
 */
function describeParentFlag(parentFlag, kindDefinitions, kinds) {
  const childDefinitions = kindDefinitions.filter(({ adapter }) => {
    return adapter.parent?.flag === parentFlag;
  });
  const childFlags = formatFlags(
    childDefinitions.map(({ flag }) => {
      return flag;
    })
  );
  const parentKindFlags = formatFlags([
    ...new Set(
      childDefinitions.map(
        ({ adapter }) =>
          kinds[/** @type {ParentRelation} */ (adapter.parent).kind]?.flag
      )
    ),
  ]);

  return [
    `With ${childFlags} --create: creates the artifact in the folder of the tracked ${parentKindFlags} artifact this names (matched like its --name), and adds it to that parent.`,
  ];
}

/**
 * Describes --force in the usage text, naming the actions that reject it.
 * @param {string[]} supportedActions
 * @returns {string}
 */
function describeForceFlag(supportedActions) {
  const rejectingActions = supportedActions.filter((action) => {
    return action === "create" || action === "open";
  });

  if (rejectingActions.length === 0) {
    return "Overrides the forceable checks.";
  }

  return `Overrides the forceable checks. Not accepted with ${rejectingActions
    .map((action) => {
      return `--${action}`;
    })
    .join(" or ")}.`;
}

/**
 * Describes --commit-message in the usage text.
 * @param {string[]} supportedActions
 * @returns {string}
 */
function describeCommitMessageFlag(supportedActions) {
  const description = `The message of the commit tank makes when ${PROJECT_ENV_FILE_NAME} sets ${AUTO_COMMIT_VARIABLE}=true. Defaults to one describing the changes.`;

  if (!supportedActions.includes("open")) {
    return description;
  }

  return `${description} Not accepted with --open.`;
}

/**
 * Joins actions as flags, e.g. "--pull and --push".
 * @param {string[]} actions
 * @returns {string}
 */
function formatActionFlags(actions) {
  return actions
    .map((action) => {
      return `--${action}`;
    })
    .join(" and ");
}

/**
 * Formats a flag and its description in the usage text, wrapping each
 * paragraph of the description under the description column.
 * @param {string} label
 * @param {string[]} paragraphs
 * @returns {string}
 */
function formatUsageOption(label, paragraphs) {
  const indent = " ".repeat(USAGE_DESCRIPTION_COLUMN);
  const labelText = `  ${label}`;
  const wrapOptions = { indent, width: USAGE_WIDTH };

  if (labelText.length < USAGE_DESCRIPTION_COLUMN) {
    return wrapText(paragraphs, {
      ...wrapOptions,
      firstLine: labelText.padEnd(USAGE_DESCRIPTION_COLUMN),
    });
  }

  return `${labelText}\n${wrapText(paragraphs, { ...wrapOptions, firstLine: indent })}`;
}
