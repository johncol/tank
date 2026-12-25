import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, test } from "node:test";
import { createOne } from "../actions/action-create.js";
import { pullOne } from "../actions/action-pull.js";
import { listManifestEntries } from "../manifest.js";
import {
  describeActionContract,
  findEntry,
  getNewTarget,
  useParent,
  writeNewLocalFile,
} from "./action-contract-harness.js";

describeActionContract("create", (contract) => {
  const { fixture, kind, firstId, call, track, resolve } = contract;
  const assignsId = Boolean(fixture.adapter.assignsIdOnCreate);
  const newTarget = getNewTarget(contract);

  async function remoteExists(id) {
    try {
      await contract.adapter.getRemote(contract.fake.client, id);
      return true;
    } catch {
      return false;
    }
  }

  /** Whether create wrote a remote for this content. */
  async function wasCreated(content) {
    return assignsId
      ? (await contract.adapter.findRemoteIdByContent(
          contract.fake.client,
          content
        )) !== null
      : remoteExists(firstId);
  }

  test("creates the remote, rewrites the file with it, and adds a complete entry", async () => {
    const { artifactPath } = await writeNewLocalFile(contract, newTarget);

    const results = await call(createOne, contract.document, newTarget);
    const [result] = results;

    assert.equal(results.length, 1);
    assert.equal(result.status, "success", result.message);
    assert.equal(result.action, "create");
    assert.equal(result.path, artifactPath);
    assert.ok(result.id !== undefined, "the result has the remote ID");
    assert.ok(await remoteExists(result.id));

    const remote = await contract.adapter.getRemote(
      contract.fake.client,
      result.id
    );
    const description = contract.adapter.describeRemote(remote);
    const content = await readFile(resolve(artifactPath), "utf8");
    assert.equal(content, description.content);

    const entry = findEntry(contract.document, result.id);
    assert.deepEqual(Object.keys(entry), [
      "path",
      "kind",
      "title",
      "id",
      "lastSyncedAt",
      "remoteVersion",
      "contentHash",
    ]);
    assert.equal(entry.path, artifactPath);
    assert.equal(entry.kind, kind);
    assert.equal(entry.remoteVersion, result.remoteVersion);
    assert.equal(entry.remoteVersion, description.remoteVersion);

    const [pulled] = await call(pullOne, contract.document, entry);
    assert.equal(pulled.status, "skipped", "entry matches the remote");
  });

  if (!assignsId) {
    test("fails when the ID is already tracked", async () => {
      const entry = await track(firstId);
      const before = await readFile(resolve(entry.path), "utf8");

      const [result] = await call(createOne, contract.document, {
        id: firstId,
      });

      assert.equal(result.status, "failed");
      assert.match(result.message, /already tracked.*--push/);
      assert.deepEqual(findEntry(contract.document, firstId), entry);
      assert.equal(await readFile(resolve(entry.path), "utf8"), before);
    });
  }

  if (assignsId) {
    test("fails when another entry tracks the path", async () => {
      const entry = await track(firstId);
      const fileName = path.posix.basename(
        entry.path,
        contract.adapter.fileNameSuffix
      );
      assert.equal(contract.adapter.buildCreatePath({ fileName }), entry.path);
      const before = await readFile(resolve(entry.path), "utf8");

      const [result] = await call(createOne, contract.document, { fileName });

      assert.equal(result.status, "failed");
      assert.match(result.message, /already tracked.*--push/);
      assert.deepEqual(findEntry(contract.document, firstId), entry);
      assert.equal(await readFile(resolve(entry.path), "utf8"), before);
    });

    test("fails when the file name isn't kebab-case", async () => {
      const [result] = await call(createOne, contract.document, {
        fileName: "Not Kebab",
      });

      assert.equal(result.status, "failed");
      assert.match(result.message, /kebab-case/);
    });
  }

  test("fails when the local file is missing", async () => {
    const [result] = await call(createOne, contract.document, newTarget);

    assert.equal(result.status, "failed");
    assert.match(result.message, /doesn't exist/);
    assert.equal(listManifestEntries(contract.document).length, 0);
  });

  test("fails when the remote already exists", async () => {
    contract.fake.addRemote(firstId);
    const { artifactPath, content } = await writeNewLocalFile(
      contract,
      newTarget,
      { contentKey: firstId }
    );

    const [result] = await call(createOne, contract.document, newTarget);

    assert.equal(result.status, "failed");
    assert.match(result.message, /already exists.*--fetch/);
    assert.equal(listManifestEntries(contract.document).length, 0);
    assert.equal(await readFile(resolve(artifactPath), "utf8"), content);
  });

  test("fails when the remote appears before the create (409)", async () => {
    contract.adapter = {
      ...contract.adapter,
      async createRemote() {
        throw Object.assign(new Error("Conflict"), { status: 409 });
      },
    };
    const { artifactPath, content } = await writeNewLocalFile(
      contract,
      newTarget
    );

    const [result] = await call(createOne, contract.document, newTarget);

    assert.equal(result.status, "failed");
    assert.match(result.message, /already exists.*--fetch/);
    assert.doesNotMatch(result.message, /undefined/);
    if (assignsId) {
      assert.match(result.message, /with the same title/);
    } else {
      assert.match(result.message, new RegExp(` ${firstId} `));
    }
    assert.equal(listManifestEntries(contract.document).length, 0);
    assert.equal(await readFile(resolve(artifactPath), "utf8"), content);
  });

  if (fixture.adapter.parent) {
    describe("inside a parent", () => {
      const parent = useParent(contract);

      test("adds the new artifact to the parent, and refreshes the parent's file and entry", async () => {
        const { artifactPath } = await writeNewLocalFile(contract, newTarget, {
          parentEntry: parent.entry,
        });

        const results = await call(createOne, contract.document, {
          ...newTarget,
          parent,
        });

        assert.equal(results.length, 2);
        const [result, parentResult] = results;
        assert.equal(result.status, "success", result.message);
        assert.equal(result.path, artifactPath);
        assert.ok(findEntry(contract.document, result.id));
        assert.equal(parentResult.kind, parent.adapter.kind);
        assert.equal(parentResult.id, parent.id);
        assert.equal(parentResult.action, "create");
        assert.equal(parentResult.status, "success", parentResult.message);

        const liveParent = parent.adapter.describeRemote(
          await parent.adapter.getRemote(contract.fake.client, parent.id)
        );
        assert.match(liveParent.content, new RegExp(result.id));
        assert.equal(
          await readFile(resolve(parent.entry.path), "utf8"),
          liveParent.content
        );
        const parentEntry = findEntry(contract.document, parent.id);
        assert.equal(parentEntry.remoteVersion, liveParent.remoteVersion);
        assert.equal(parentResult.remoteVersion, liveParent.remoteVersion);
      });

      test("fails, before creating anything, when the parent has unpushed changes", async () => {
        const parentFile = resolve(parent.entry.path);
        await writeFile(
          parentFile,
          fixture.editLocalContent(await readFile(parentFile, "utf8")),
          "utf8"
        );
        const { content } = await writeNewLocalFile(contract, newTarget, {
          parentEntry: parent.entry,
        });

        const [result] = await call(createOne, contract.document, {
          ...newTarget,
          parent,
        });

        assert.equal(result.status, "failed");
        assert.match(result.message, /unpushed changes/);
        assert.equal(await wasCreated(content), false);
      });

      test("fails, before creating anything, when the parent changed since the last sync", async () => {
        contract.fake.parent.changeRemote(parent.id);
        const { content } = await writeNewLocalFile(contract, newTarget, {
          parentEntry: parent.entry,
        });

        const [result] = await call(createOne, contract.document, {
          ...newTarget,
          parent,
        });

        assert.equal(result.status, "failed");
        assert.match(result.message, /changed since the last sync/);
        assert.equal(await wasCreated(content), false);
      });

      test("keeps the new artifact tracked when adding it to the parent fails", async () => {
        await writeNewLocalFile(contract, newTarget, {
          parentEntry: parent.entry,
        });
        const parentBefore = await readFile(resolve(parent.entry.path), "utf8");
        contract.fake.parent.failNextUpdate();

        const [result, parentResult] = await call(
          createOne,
          contract.document,
          { ...newTarget, parent }
        );

        assert.equal(result.status, "success", result.message);
        assert.ok(findEntry(contract.document, result.id));
        assert.equal(parentResult.status, "failed");
        assert.match(parentResult.message, /created and tracked/);
        assert.deepEqual(findEntry(contract.document, parent.id), parent.entry);
        assert.equal(
          await readFile(resolve(parent.entry.path), "utf8"),
          parentBefore
        );
      });
    });
  }
});
