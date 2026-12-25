import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  assertWellFormed,
  describeActionContract,
  open,
} from "./action-contract-harness.js";

describeActionContract("open", (contract) => {
  const { kind, firstId, track, resolve } = contract;

  test("opens the artifact's URL, changing nothing", async () => {
    const entry = await track(firstId);
    const manifestBefore = String(contract.document);
    const fileBefore = await readFile(resolve(entry.path), "utf8");
    const openedUrls = [];

    const results = await open(contract.adapter, entry, async (url) => {
      openedUrls.push(url);
    });
    const [result] = results;

    assertWellFormed(results, kind);
    assert.equal(result.status, "success", result.message);
    assert.equal(result.action, "open");
    assert.equal(openedUrls.length, 1);
    assert.match(openedUrls[0], /^https:\/\//);
    assert.ok(openedUrls[0].includes(encodeURIComponent(firstId)));
    assert.equal(result.message, `Opened ${openedUrls[0]}`);
    assert.equal(String(contract.document), manifestBefore);
    assert.equal(await readFile(resolve(entry.path), "utf8"), fileBefore);
  });

  test("opens artifacts the remote no longer has, since it never asks the remote", async () => {
    const entry = await track(firstId);
    contract.fake.removeRemote(firstId);

    const [result] = await open(contract.adapter, entry);

    assert.equal(result.status, "success", result.message);
  });

  test("fails, with the URL, when the browser can't be launched", async () => {
    const entry = await track(firstId);
    let url;

    const [result] = await open(contract.adapter, entry, async (openedUrl) => {
      url = openedUrl;
      throw new Error("xdg-open not found");
    });

    assert.equal(result.status, "failed");
    assert.equal(result.message, `Couldn't open ${url}: xdg-open not found`);
  });
});
