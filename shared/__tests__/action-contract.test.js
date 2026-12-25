/**
 * The action contract's cases that span every action. Each action's own cases
 * are in action-contract-<action>.test.js.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { createOne } from "../actions/action-create.js";
import { deleteOne } from "../actions/action-delete.js";
import { fetchOne } from "../actions/action-fetch.js";
import { pullOne } from "../actions/action-pull.js";
import { pushOne } from "../actions/action-push.js";
import { commitSyncedChanges } from "../commit.js";
import { TOOLS } from "../../project/tools.js";
import { useIsolatedGit } from "./isolated-git.js";
import {
  CONTRACT_ACTIONS,
  FIXTURES,
  describeContract,
  findEntry,
  open,
} from "./action-contract-harness.js";

const ACTIONS_ON_ENTRIES = {
  pull: pullOne,
  push: pushOne,
  delete: deleteOne,
  open: (adapter, _client, _document, entry) => {
    return open(adapter, entry);
  },
};

useIsolatedGit();

test("every tool's adapter is run through the contract", () => {
  const coveredAdapters = FIXTURES.map((fixture) => {
    return fixture.adapter;
  });

  for (const [kind, { adapter }] of TOOLS.flatMap((tool) => {
    return Object.entries(tool.kinds);
  })) {
    assert.ok(
      coveredAdapters.includes(adapter),
      `${kind} has an adapter but no contract fixture in FIXTURES`
    );
  }
});

describeContract((contract) => {
  const { actions, firstId, secondId, call, track } = contract;

  test("auto-commit leaves no synced change uncommitted", async () => {
    const { rootDir } = contract.adapter;
    const git = (...gitArguments) => {
      return execFileSync("git", gitArguments, {
        cwd: rootDir,
        encoding: "utf8",
        stdio: "pipe",
      });
    };
    const assertCommitted = (results) => {
      assert.equal(commitSyncedChanges(rootDir, results)?.status, "success");
      assert.equal(git("status", "--porcelain", "--untracked-files=all"), "");
    };

    git("init");
    contract.fake.addRemote(firstId);
    assertCommitted(await call(fetchOne, contract.document, firstId));

    if (actions.includes("delete")) {
      const entry = findEntry(contract.document, firstId);

      assertCommitted(await call(deleteOne, contract.document, entry));
    }
  });

  test("declares only contract actions", () => {
    for (const action of actions) {
      assert.ok(CONTRACT_ACTIONS.includes(action), action);
    }
  });

  for (const action of CONTRACT_ACTIONS.filter((candidate) => {
    return !actions.includes(candidate);
  })) {
    test(`rejects --${action}, which it doesn't support`, async () => {
      const entry = await track(firstId);
      const [result] =
        action === "fetch"
          ? await call(fetchOne, contract.document, secondId)
          : action === "create"
            ? await call(createOne, contract.document, { id: secondId })
            : await call(ACTIONS_ON_ENTRIES[action], contract.document, entry);

      assert.equal(result.status, "failed");
      assert.match(result.message, /isn't supported/);
      assert.deepEqual(findEntry(contract.document, firstId), entry);
    });
  }
});
