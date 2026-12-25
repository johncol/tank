import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import { test } from "node:test";
import { pullOne } from "../actions/action-pull.js";
import { runForEach } from "../actions/run-for-each.js";
import {
  assertWellFormed,
  describeActionContract,
  editLocalFile,
  findEntry,
} from "./action-contract-harness.js";

describeActionContract("pull", (contract) => {
  const { fixture, kind, firstId, secondId } = contract;
  const { call, track, resolve } = contract;

  test("writes remote changes and updates the entry", async () => {
    const entry = await track(firstId);
    const before = await readFile(resolve(entry.path), "utf8");
    contract.fake.changeRemote(firstId);

    const [result] = await call(pullOne, contract.document, entry);

    assert.equal(result.status, "success", result.message);
    const updated = findEntry(contract.document, firstId);
    assert.notEqual(await readFile(resolve(entry.path), "utf8"), before);
    assert.equal(updated.remoteVersion, result.remoteVersion);
    assert.notEqual(updated.remoteVersion, entry.remoteVersion);
    assert.notEqual(updated.contentHash, entry.contentHash);
  });

  test("fails with unpushed local changes; --force discards them", async () => {
    const entry = await track(firstId);
    const edited = await editLocalFile(contract, entry);
    contract.fake.changeRemote(firstId);

    const [failed] = await call(pullOne, contract.document, entry);

    assert.equal(failed.status, "failed");
    assert.match(failed.message, /unsynced changes/);
    assert.equal(await readFile(resolve(entry.path), "utf8"), edited);
    assert.deepEqual(findEntry(contract.document, firstId), entry);

    const [forced] = await call(pullOne, contract.document, entry, {
      force: true,
    });

    assert.equal(forced.status, "success", forced.message);
    assert.notEqual(await readFile(resolve(entry.path), "utf8"), edited);
  });

  test("is skipped, without bumping lastSyncedAt, when nothing changed", async () => {
    const entry = await track(firstId);

    const [result] = await call(pullOne, contract.document, entry);

    assert.equal(result.status, "skipped");
    assert.equal(result.remoteVersion, entry.remoteVersion);
    assert.deepEqual(findEntry(contract.document, firstId), entry);
  });

  if (fixture.createFakeRemote().touchRemote) {
    test("updates only the entry when only remoteVersion changed", async () => {
      const entry = await track(firstId);
      contract.fake.touchRemote(firstId);

      const [result] = await call(pullOne, contract.document, entry);

      assert.equal(result.status, "success", result.message);
      const updated = findEntry(contract.document, firstId);
      assert.notEqual(updated.remoteVersion, entry.remoteVersion);
      assert.equal(updated.remoteVersion, result.remoteVersion);
      assert.equal(updated.lastSyncedAt, entry.lastSyncedAt);
      assert.equal(updated.contentHash, entry.contentHash);
    });
  }

  test("restores a missing local file", async () => {
    const entry = await track(firstId);
    const before = await readFile(resolve(entry.path), "utf8");
    await rm(resolve(entry.path));

    const [result] = await call(pullOne, contract.document, entry);

    assert.equal(result.status, "success", result.message);
    assert.equal(await readFile(resolve(entry.path), "utf8"), before);
  });

  test("fails when the remote no longer exists", async () => {
    const entry = await track(firstId);
    contract.fake.removeRemote(firstId);

    const [result] = await call(pullOne, contract.document, entry, {
      force: true,
    });

    assert.equal(result.status, "failed");
    assert.match(result.message, /no longer exists/);
    assert.deepEqual(findEntry(contract.document, firstId), entry);
  });

  test("runs on every tracked entry of the kind", async () => {
    await track(firstId);
    await track(secondId);

    const results = await runForEach(
      contract.adapter,
      contract.fake.client,
      contract.document,
      pullOne
    );

    assertWellFormed(results, kind);
    assert.deepEqual(
      results.map((result) => {
        return String(result.id);
      }),
      [firstId, secondId]
    );
  });
});
