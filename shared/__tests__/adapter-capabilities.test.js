import test from "node:test";
import assert from "node:assert/strict";
import { TOOLS } from "../../project/tools.js";
import { findCapabilityProblems } from "../adapter-capabilities.js";

const COMPLETE_ADAPTER = {
  kind: "widget",
  actions: ["fetch", "create", "delete"],
  allowsFileName: true,
  fileNameSuffix: ".json",
  buildCreatePath: () => {
    return "synced/widget.json";
  },
  createRemote: async () => {
    return {};
  },
  assignsIdOnCreate: true,
  findRemoteIdByContent: async () => {
    return null;
  },
  getCreatedId: () => {
    return "1";
  },
  deleteRemote: async () => {},
};

test("every registered tool's adapters declare the capabilities they need", () => {
  for (const tool of TOOLS) {
    assert.deepEqual(findCapabilityProblems(tool.kinds), [], tool.name);
  }
});

test("tool names and aliases are unique", () => {
  const commandNames = TOOLS.flatMap(({ name, alias }) => {
    return alias ? [name, alias] : [name];
  });

  assert.equal(new Set(commandNames).size, commandNames.length);
});

test("reports a short flag shared by several kinds", () => {
  assert.deepEqual(
    findCapabilityProblems({
      widget: {
        flag: "widgets",
        shortFlag: "w",
        adapter: COMPLETE_ADAPTER,
      },
      "other-widget": {
        flag: "other-widgets",
        shortFlag: "w",
        adapter: { ...COMPLETE_ADAPTER, kind: "other-widget" },
      },
    }),
    ['the short flag "-w" is used by several kinds.']
  );
});

test("reports each capability another capability requires", () => {
  const adapter = {
    ...COMPLETE_ADAPTER,
    buildCreatePath: undefined,
    deleteRemote: undefined,
    fileNameSuffix: undefined,
    getCreatedId: undefined,
  };

  assert.deepEqual(
    findCapabilityProblems({ widget: { flag: "widgets", adapter } }),
    [
      'widget: the "create" action requires "buildCreatePath".',
      'widget: the "delete" action requires "deleteRemote".',
      'widget: "allowsFileName" requires "fileNameSuffix".',
      'widget: "assignsIdOnCreate" requires "fileNameSuffix".',
      'widget: "assignsIdOnCreate" requires "getCreatedId".',
    ]
  );
});

test("requires buildOpenUrl for the open action", () => {
  const adapter = { ...COMPLETE_ADAPTER, actions: ["open"] };

  assert.deepEqual(
    findCapabilityProblems({ widget: { flag: "widgets", adapter } }),
    ['widget: the "open" action requires "buildOpenUrl".']
  );
});

test("reports a kind key that doesn't match the adapter's kind", () => {
  assert.deepEqual(
    findCapabilityProblems({
      gadget: { flag: "gadgets", adapter: COMPLETE_ADAPTER },
    }),
    [
      'gadget: is registered under "gadget" but its adapter\'s kind is "widget".',
    ]
  );
});

test("reports a parent kind the tool doesn't have", () => {
  const adapter = { ...COMPLETE_ADAPTER, parent: { kind: "board" } };

  assert.deepEqual(
    findCapabilityProblems({ widget: { flag: "widgets", adapter } }),
    ["widget: its parent kind \"board\" isn't one of the tool's kinds."]
  );
});

test("reports follow-ups without a follow-up kind the tool has", () => {
  const afterFetch = async () => {
    return [];
  };

  assert.deepEqual(
    findCapabilityProblems({
      widget: { flag: "widgets", adapter: { ...COMPLETE_ADAPTER, afterFetch } },
      gadget: {
        flag: "gadgets",
        adapter: {
          ...COMPLETE_ADAPTER,
          kind: "gadget",
          afterFetch,
          followUpKind: "board",
        },
      },
    }),
    [
      'widget: "afterFetch" or "afterPull" requires "followUpKind".',
      "gadget: its follow-up kind \"board\" isn't one of the tool's kinds.",
    ]
  );
});
