import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import { describe, test } from "node:test";
import { createOne } from "../actions/action-create.js";
import { deleteOne } from "../actions/action-delete.js";
import { fetchOne } from "../actions/action-fetch.js";
import { removeManifestEntry } from "../manifest.js";
import {
  describeActionContract,
  editLocalFile,
  exists,
  findEntry,
  getNewTarget,
  useParent,
  writeNewLocalFile,
} from "./action-contract-harness.js";

describeActionContract("delete", (contract) => {
  const { fixture, actions, firstId, call, track, resolve } = contract;

  test("deletes the remote, the file, and the entry", async () => {
    const entry = await track(firstId);

    const [result] = await call(deleteOne, contract.document, entry);

    assert.equal(result.status, "success", result.message);
    assert.equal(findEntry(contract.document, firstId), undefined);
    assert.equal(await exists(resolve(entry.path)), false);

    const [refetch] = await call(fetchOne, contract.document, firstId);
    assert.equal(refetch.status, "failed", "remote must be gone");
  });

  test("deletes even when the local file is missing", async () => {
    const entry = await track(firstId);
    await rm(resolve(entry.path));

    const [result] = await call(deleteOne, contract.document, entry);

    assert.equal(result.status, "success", result.message);
    assert.equal(findEntry(contract.document, firstId), undefined);
  });

  test("fails with unpushed local changes", async () => {
    const entry = await track(firstId);
    const edited = await editLocalFile(contract, entry);

    const [result] = await call(deleteOne, contract.document, entry);

    assert.equal(result.status, "failed");
    assert.match(result.message, /unsynced changes/);
    assert.deepEqual(findEntry(contract.document, firstId), entry);
    assert.equal(await readFile(resolve(entry.path), "utf8"), edited);
  });

  test("fails when the remote no longer exists; --force only untracks", async () => {
    const entry = await track(firstId);
    contract.fake.removeRemote(firstId);

    const [failed] = await call(deleteOne, contract.document, entry);

    assert.equal(failed.status, "failed");
    assert.match(failed.message, /no longer exists/);
    assert.deepEqual(findEntry(contract.document, firstId), entry);

    const [forced] = await call(deleteOne, contract.document, entry, {
      force: true,
    });

    assert.equal(forced.status, "success", forced.message);
    assert.equal(findEntry(contract.document, firstId), undefined);
    assert.equal(await exists(resolve(entry.path)), false);
  });

  test("fails when the remote changed since the last sync", async () => {
    const entry = await track(firstId);
    contract.fake.changeRemote(firstId);

    const [result] = await call(deleteOne, contract.document, entry);

    assert.equal(result.status, "failed");
    assert.match(result.message, /changed since the last sync/);
    assert.deepEqual(findEntry(contract.document, firstId), entry);
  });

  test("--force deletes a remote that can't be read", async () => {
    const entry = await track(firstId);
    contract.adapter.describeRemote = () => {
      throw new Error("Unreadable remote content.");
    };

    const [failed] = await call(deleteOne, contract.document, entry);

    assert.equal(failed.status, "failed");
    assert.match(failed.message, /Unreadable remote content/);
    assert.deepEqual(findEntry(contract.document, firstId), entry);

    const [forced] = await call(deleteOne, contract.document, entry, {
      force: true,
    });

    assert.equal(forced.status, "success", forced.message);
    assert.equal(findEntry(contract.document, firstId), undefined);
    assert.equal(await exists(resolve(entry.path)), false);
  });

  if (fixture.adapter.parent && actions.includes("create")) {
    describe("inside a parent", () => {
      const parent = useParent(contract);
      const newTarget = getNewTarget(contract);

      /** Creates a child inside the parent, and returns its entry. */
      async function createChild() {
        await writeNewLocalFile(contract, newTarget, {
          parentEntry: parent.entry,
        });
        const [created] = await call(createOne, contract.document, {
          ...newTarget,
          parent,
        });
        assert.equal(created.status, "success", created.message);
        return findEntry(contract.document, created.id);
      }

      test("--delete removes it from the parent first, and refreshes the parent's file and entry", async () => {
        const childEntry = await createChild();

        const results = await call(deleteOne, contract.document, childEntry, {
          parentAdapter: parent.adapter,
        });

        assert.equal(results.length, 2);
        const [result, parentResult] = results;
        assert.equal(result.status, "success", result.message);
        assert.equal(findEntry(contract.document, childEntry.id), undefined);
        assert.equal(parentResult.kind, parent.adapter.kind);
        assert.equal(parentResult.id, parent.id);
        assert.equal(parentResult.action, "delete");
        assert.equal(parentResult.status, "success", parentResult.message);

        const liveParent = parent.adapter.describeRemote(
          await parent.adapter.getRemote(contract.fake.client, parent.id)
        );
        assert.doesNotMatch(liveParent.content, new RegExp(childEntry.id));
        assert.equal(
          await readFile(resolve(parent.entry.path), "utf8"),
          liveParent.content
        );
        assert.equal(
          findEntry(contract.document, parent.id).remoteVersion,
          liveParent.remoteVersion
        );
      });

      test("--delete fails, before changing anything, when a parent isn't tracked", async () => {
        const childEntry = await createChild();
        removeManifestEntry(contract.document, parent.entry.path);

        const results = await call(deleteOne, contract.document, childEntry, {
          parentAdapter: parent.adapter,
        });

        assert.equal(results.length, 1);
        assert.equal(results[0].status, "failed");
        assert.match(results[0].message, /untracked.*--fetch/);
        assert.match(results[0].message, new RegExp(parent.id));
        assert.deepEqual(
          findEntry(contract.document, childEntry.id),
          childEntry
        );
        assert.equal(findEntry(contract.document, parent.id), undefined);
      });

      test("--delete fails, before changing anything, when a parent changed since the last sync", async () => {
        const childEntry = await createChild();
        const parentEntry = findEntry(contract.document, parent.id);
        contract.fake.parent.changeRemote(parent.id);

        const [result] = await call(deleteOne, contract.document, childEntry, {
          parentAdapter: parent.adapter,
        });

        assert.equal(result.status, "failed");
        assert.match(result.message, /changed since the last sync/);
        assert.deepEqual(
          findEntry(contract.document, childEntry.id),
          childEntry
        );
        assert.deepEqual(findEntry(contract.document, parent.id), parentEntry);
      });

      test("--delete reports the parent removal when deleting the remote then fails", async () => {
        const childEntry = await createChild();
        contract.adapter = {
          ...contract.adapter,
          async deleteRemote() {
            throw new Error("Server error.");
          },
        };

        const results = await call(deleteOne, contract.document, childEntry, {
          parentAdapter: parent.adapter,
        });

        assert.equal(results.length, 2);
        const [result, parentResult] = results;
        assert.equal(result.status, "failed");
        assert.match(result.message, /Server error\. It was already removed/);
        assert.equal(parentResult.status, "success");
        assert.deepEqual(
          findEntry(contract.document, childEntry.id),
          childEntry
        );
        assert.equal(await exists(resolve(childEntry.path)), true);
      });
    });
  }
});
