/**
 * Checks that a tool's adapters declare every capability their other
 * capabilities depend on (see the `Adapter` typedef in shared/actions/adapter.js),
 * so a missing one fails when the tool runs, not halfway through an action.
 *
 * @typedef {import("./actions/adapter.js").AdapterDefinition} AdapterDefinition
 * @typedef {import("./cli-arguments.js").KindDefinition} KindDefinition
 */

/**
 * What an adapter must declare once it declares something else. Add a row to
 * check a new dependency.
 * @type {{ reason: string, appliesTo: (adapter: AdapterDefinition) => unknown,
 *   requires: (keyof AdapterDefinition)[] }[]}
 */
const CAPABILITY_REQUIREMENTS = [
  {
    reason: 'the "create" action',
    appliesTo: (adapter) => {
      return adapter.actions.includes("create");
    },
    requires: ["buildCreatePath", "createRemote"],
  },
  {
    reason: 'the "delete" action',
    appliesTo: (adapter) => {
      return adapter.actions.includes("delete");
    },
    requires: ["deleteRemote"],
  },
  {
    reason: 'the "open" action',
    appliesTo: (adapter) => {
      return adapter.actions.includes("open");
    },
    requires: ["buildOpenUrl"],
  },
  {
    reason: '"allowsFileName"',
    appliesTo: (adapter) => {
      return adapter.allowsFileName;
    },
    requires: ["fileNameSuffix"],
  },
  {
    reason: '"assignsIdOnCreate"',
    appliesTo: (adapter) => {
      return adapter.assignsIdOnCreate;
    },
    requires: ["fileNameSuffix", "findRemoteIdByContent", "getCreatedId"],
  },
  {
    reason: '"afterFetch" or "afterPull"',
    appliesTo: (adapter) => {
      return adapter.afterFetch || adapter.afterPull;
    },
    requires: ["followUpKind"],
  },
];

/**
 * @param {Object<string, KindDefinition>} kinds The tool's kinds, keyed by
 *   manifest `kind`.
 * @returns {string[]} One message per missing or inconsistent capability.
 */
export function findCapabilityProblems(kinds) {
  const adapterProblems = Object.entries(kinds).flatMap(
    ([kind, { adapter }]) => {
      return findAdapterProblems(kind, adapter, kinds);
    }
  );

  return [...adapterProblems, ...findShortFlagProblems(kinds)];
}

/**
 * @param {string} kind
 * @param {AdapterDefinition} adapter
 * @param {Object<string, KindDefinition>} kinds
 */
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

/**
 * @param {string} kind
 * @param {AdapterDefinition} adapter
 */
function findMissingCapabilities(kind, adapter) {
  return CAPABILITY_REQUIREMENTS.filter(({ appliesTo }) => {
    return appliesTo(adapter);
  }).flatMap(({ reason, requires }) => {
    return requires
      .filter((capabilityName) => {
        return !adapter[capabilityName];
      })
      .map((capabilityName) => {
        return `${kind}: ${reason} requires "${capabilityName}".`;
      });
  });
}

/** @param {Object<string, KindDefinition>} kinds */
function findShortFlagProblems(kinds) {
  const problems = [];
  const shortFlags = Object.values(kinds)
    .map(({ shortFlag }) => {
      return shortFlag;
    })
    .filter((shortFlag) => {
      return shortFlag !== undefined;
    });

  for (const shortFlag of new Set(shortFlags)) {
    if (
      shortFlags.filter((other) => {
        return other === shortFlag;
      }).length > 1
    ) {
      problems.push(`the short flag "-${shortFlag}" is used by several kinds.`);
    }
  }

  return problems;
}

/**
 * @param {Object<string, KindDefinition>} kinds
 * @throws {Error} When `findCapabilityProblems` finds any problem.
 */
export function assertValidCapabilities(kinds) {
  const problems = findCapabilityProblems(kinds);

  if (problems.length > 0) {
    throw new Error(
      `Invalid adapter capabilities:\n${problems
        .map((problem) => {
          return `- ${problem}`;
        })
        .join("\n")}`
    );
  }
}
