import assert from "node:assert/strict";
import { readFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { parseDocument } from "yaml";
import { fetchOne } from "../actions/action-fetch.js";
import { pullOne } from "../actions/action-pull.js";
import {
  describeActionContract,
  exists,
  findEntry,
} from "./action-contract-harness.js";

describeActionContract("fetch", (contract) => {
  const { fixture, kind, firstId, secondId, namesFilesFromTitle } = contract;
  const { call, track, resolve } = contract;

  test("writes the file and adds a complete entry", async () => {
    contract.fake.addRemote(firstId);

    const [result] = await call(fetchOne, contract.document, firstId);

    assert.equal(result.status, "success", result.message);
    assert.equal(result.action, "fetch");
    assert.equal(String(result.id), firstId);

    const entry = findEntry(contract.document, firstId);
    assert.equal(entry.path, result.path);
    assert.deepEqual(Object.keys(entry), [
      "path",
      "kind",
      "title",
      "id",
      "lastSyncedAt",
      "remoteVersion",
      "contentHash",
    ]);
    assert.equal(entry.kind, kind);
    assert.equal(entry.remoteVersion, result.remoteVersion);
    assert.ok(await exists(resolve(result.path)));
  });

  test("fails when the ID is already tracked", async () => {
    const entry = await track(firstId);
    const before = await readFile(resolve(entry.path), "utf8");
    contract.fake.changeRemote(firstId);

    const [result] = await call(fetchOne, contract.document, firstId, {
      force: true,
    });

    assert.equal(result.status, "failed");
    assert.match(result.message, /already tracked/);
    assert.equal(await readFile(resolve(entry.path), "utf8"), before);
  });

  // A path named from the title moves aside instead (see the test below), so
  // only an explicit file name can land on a tracked path.
  const fileNameCanCollide =
    !namesFilesFromTitle || fixture.adapter.allowsFileName;

  if (fileNameCanCollide) {
    test("fails, even with --force, when another entry tracks the path", async () => {
      const entry = await track(firstId);
      await rm(resolve(entry.path));
      const otherDocument = parseDocument(
        `${JSON.stringify(entry.path)}:\n  kind: "${kind}"\n  id: "${secondId}"\n`
      );

      const [result] = await call(fetchOne, otherDocument, firstId, {
        force: true,
        fileName: namesFilesFromTitle
          ? path.posix.basename(entry.path)
          : undefined,
      });

      assert.equal(result.status, "failed");
      assert.match(result.message, /already tracked by another entry/);
      assert.equal(String(findEntry(otherDocument, secondId).path), entry.path);
      assert.equal(findEntry(otherDocument, firstId), undefined);
      assert.equal(await exists(resolve(entry.path)), false);
    });
  }

  test("fails when an untracked file exists at the path; --force overwrites it", async () => {
    const entry = await track(firstId);
    await writeFile(resolve(entry.path), "untracked content", "utf8");
    contract.document = parseDocument("{}");

    const [failed] = await call(fetchOne, contract.document, firstId);

    assert.equal(failed.status, "failed");
    assert.match(failed.message, /already exists/);
    assert.equal(
      await readFile(resolve(entry.path), "utf8"),
      "untracked content"
    );
    assert.equal(findEntry(contract.document, firstId), undefined);

    const [forced] = await call(fetchOne, contract.document, firstId, {
      force: true,
    });

    assert.equal(forced.status, "success", forced.message);
    assert.notEqual(
      await readFile(resolve(entry.path), "utf8"),
      "untracked content"
    );
  });

  test("fails when the remote doesn't exist", async () => {
    const [result] = await call(fetchOne, contract.document, firstId);

    assert.equal(result.status, "failed");
    assert.equal(findEntry(contract.document, firstId), undefined);
  });

  if (namesFilesFromTitle) {
    test("adds the ID to the path when another entry's title has the same slug", async () => {
      contract.fake.addRemote(firstId);
      contract.fake.addRemote(secondId);
      contract.fake.renameRemote(firstId, "Homepage - US");
      contract.fake.renameRemote(secondId, "Homepage (US)");

      const [first] = await call(fetchOne, contract.document, firstId);
      const [second] = await call(fetchOne, contract.document, secondId);

      assert.equal(first.status, "success", first.message);
      assert.equal(second.status, "success", second.message);
      assert.match(first.path, /\/homepage-us[/.]/);
      assert.equal(
        second.path,
        first.path.replace("homepage-us", `homepage-us-${secondId}`)
      );

      const [pulled] = await call(
        pullOne,
        contract.document,
        findEntry(contract.document, secondId)
      );

      assert.notEqual(pulled.status, "failed", pulled.message);
      assert.equal(pulled.path, second.path);
      assert.equal(findEntry(contract.document, secondId).path, second.path);
    });

    test("names the path from the ID when the title has no slug", async () => {
      contract.fake.addRemote(firstId);
      contract.fake.renameRemote(firstId, "日本語 ✓");

      const [result] = await call(fetchOne, contract.document, firstId);

      assert.equal(result.status, "success", result.message);
      assert.ok(result.path.includes(`/${firstId}`), result.path);
      assert.doesNotMatch(result.path, /\/\.|\/\//);
    });
  }

  if (fixture.adapter.allowsFileName) {
    test("names the file from a kebab-case file name, with or without its suffix", async () => {
      contract.fake.addRemote(firstId);
      contract.fake.addRemote(secondId);
      const suffix = fixture.adapter.fileNameSuffix ?? "";

      const [withoutSuffix] = await call(fetchOne, contract.document, firstId, {
        fileName: "custom-name",
      });
      const [withSuffix] = await call(fetchOne, contract.document, secondId, {
        fileName: `other-name${suffix}`,
      });

      assert.equal(
        path.posix.basename(withoutSuffix.path),
        `custom-name${suffix}`
      );
      assert.equal(path.posix.basename(withSuffix.path), `other-name${suffix}`);
    });

    test("fails when the file name isn't kebab-case", async () => {
      contract.fake.addRemote(firstId);

      const [result] = await call(fetchOne, contract.document, firstId, {
        fileName: "Not Kebab Case",
      });

      assert.equal(result.status, "failed");
      assert.match(result.message, /kebab-case/);
      assert.equal(findEntry(contract.document, firstId), undefined);
    });
  } else {
    test("rejects a file name", async () => {
      contract.fake.addRemote(firstId);

      const [result] = await call(fetchOne, contract.document, firstId, {
        fileName: "custom-name",
      });

      assert.equal(result.status, "failed");
    });
  }
});
