/**
 * Checks that a tool's adapters declare every capability their other
 * capabilities depend on (see the `Adapter` typedef in shared/actions/adapter.js),
 * so a missing one fails when the tool runs, not halfway through an action.
 */

/**
 * What an adapter must declare once it declares something else. Add a row to
 * check a new dependency.
 */
const CAPABILITY_REQUIREMENTS = [
  {
    reason: 'the "create" action',
    appliesTo: (adapter) => adapter.actions.includes("create"),
    requires: ["buildCreatePath", "createRemote"],
  },
  {
    reason: 'the "delete" action',
    appliesTo: (adapter) => adapter.actions.includes("delete"),
    requires: ["deleteRemote"],
  },
  {
    reason: 'the "open" action',
    appliesTo: (adapter) => adapter.actions.includes("open"),
    requires: ["buildOpenUrl"],
  },
  {
    reason: '"allowsFileName"',
    appliesTo: (adapter) => adapter.allowsFileName,
    requires: ["fileNameSuffix"],
  },
  {
    reason: '"assignsIdOnCreate"',
    appliesTo: (adapter) => adapter.assignsIdOnCreate,
    requires: ["fileNameSuffix", "findRemoteIdByContent", "getCreatedId"],
  },
  {
    reason: '"afterFetch" or "afterPull"',
    appliesTo: (adapter) => adapter.afterFetch || adapter.afterPull,
    requires: ["followUpKind"],
  },
];

/**
 * @param {Object<string, import("./cli-arguments.js").KindDefinition>} kinds
 *   The tool's kinds, keyed by manifest `kind`.
 * @returns {string[]} One message per missing or inconsistent capability.
 */
export function findCapabilityProblems(kinds) {
  const adapterProblems = Object.entries(kinds).flatMap(([kind, { adapter }]) =>
    findAdapterProblems(kind, adapter, kinds)
  );

  return [...adapterProblems, ...findShortFlagProblems(kinds)];
}

function findAdapterProblems(kind, adapter, kinds) {
  const problems = [];

  if (adapter.kind !== kind) {
    problems.push(
      `${kind}: is registered under "${kind}" but its adapter's kind is "${adapter.kind}".`
    );
  }

  problems.push(...findMissingCapabilities(kind, adapter));

  if (adapter.followUpKind && !kinds[adapter.followUpKind]) {
    problems.push(
      `${kind}: its follow-up kind "${adapter.followUpKind}" isn't one of the tool's kinds.`
    );
  }

  if (adapter.parent && !kinds[adapter.parent.kind]) {
    problems.push(
      `${kind}: its parent kind "${adapter.parent.kind}" isn't one of the tool's kinds.`
    );
  }

  return problems;
}

function findMissingCapabilities(kind, adapter) {
  return CAPABILITY_REQUIREMENTS.filter(({ appliesTo }) =>
    appliesTo(adapter)
  ).flatMap(({ reason, requires }) =>
    requires
      .filter((capabilityName) => !adapter[capabilityName])
      .map(
        (capabilityName) => `${kind}: ${reason} requires "${capabilityName}".`
      )
  );
}

function findShortFlagProblems(kinds) {
  const problems = [];
  const shortFlags = Object.values(kinds)
    .map(({ shortFlag }) => shortFlag)
    .filter((shortFlag) => shortFlag !== undefined);

  for (const shortFlag of new Set(shortFlags)) {
    if (shortFlags.filter((other) => other === shortFlag).length > 1) {
      problems.push(`the short flag "-${shortFlag}" is used by several kinds.`);
    }
  }

  return problems;
}

/**
 * @param {Object<string, import("./cli-arguments.js").KindDefinition>} kinds
 * @throws {Error} When `findCapabilityProblems` finds any problem.
 */
export function assertValidCapabilities(kinds) {
  const problems = findCapabilityProblems(kinds);

  if (problems.length > 0) {
    throw new Error(
      `Invalid adapter capabilities:\n${problems.map((problem) => `- ${problem}`).join("\n")}`
    );
  }
}
