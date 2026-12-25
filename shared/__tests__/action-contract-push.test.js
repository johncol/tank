import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { test } from "node:test";
import { pushOne } from "../actions/action-push.js";
import {
  describeActionContract,
  editLocalFile,
  findEntry,
} from "./action-contract-harness.js";

describeActionContract("push", (contract) => {
  const { firstId, call, track, resolve } = contract;

  test("writes local changes and updates the entry", async () => {
    const entry = await track(firstId);
    await editLocalFile(contract, entry);

    const [result] = await call(pushOne, contract.document, entry);

    assert.equal(result.status, "success", result.message);
    const updated = findEntry(contract.document, firstId);
    assert.equal(updated.remoteVersion, result.remoteVersion);
    assert.notEqual(updated.remoteVersion, entry.remoteVersion);
    assert.notEqual(updated.contentHash, entry.contentHash);
  });

  test("is skipped when the local file is unchanged; --force pushes anyway", async () => {
    const entry = await track(firstId);
    let updateCount = 0;
    const { updateRemote } = contract.adapter;
    contract.adapter = {
      ...contract.adapter,
      async updateRemote(...args) {
        updateCount += 1;
        return updateRemote(...args);
      },
    };

    const [skipped] = await call(pushOne, contract.document, entry);

    assert.equal(skipped.status, "skipped");
    assert.equal(updateCount, 0);
    assert.deepEqual(findEntry(contract.document, firstId), entry);

    const [forced] = await call(pushOne, contract.document, entry, {
      force: true,
    });

    assert.equal(forced.status, "success", forced.message);
    assert.equal(updateCount, 1);
    assert.equal(
      findEntry(contract.document, firstId).remoteVersion,
      forced.remoteVersion
    );
  });

  test("fails when the remote changed since the last sync; --force overwrites it", async () => {
    const entry = await track(firstId);
    await editLocalFile(contract, entry);
    contract.fake.changeRemote(firstId);

    const [failed] = await call(pushOne, contract.document, entry);

    assert.equal(failed.status, "failed");
    assert.match(failed.message, /changed since the last sync/);
    assert.deepEqual(findEntry(contract.document, firstId), entry);

    const [forced] = await call(pushOne, contract.document, entry, {
      force: true,
    });

    assert.equal(forced.status, "success", forced.message);
  });

  test("fails when the local file is missing", async () => {
    const entry = await track(firstId);
    await rm(resolve(entry.path));

    const [result] = await call(pushOne, contract.document, entry, {
      force: true,
    });

    assert.equal(result.status, "failed");
    assert.match(result.message, /missing/);
  });

  test("fails when the remote no longer exists", async () => {
    const entry = await track(firstId);
    await editLocalFile(contract, entry);
    contract.fake.removeRemote(firstId);

    const [result] = await call(pushOne, contract.document, entry, {
      force: true,
    });

    assert.equal(result.status, "failed");
    assert.match(result.message, /no longer exists/);
  });
});
