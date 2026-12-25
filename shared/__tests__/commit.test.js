import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildCommitMessage, commitSyncedChanges } from "../commit.js";
import { useIsolatedGit } from "./isolated-git.js";

useIsolatedGit();

describe("commitSyncedChanges", () => {
  let projectDir;
  let toolDir;

  beforeEach(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), "tank-commit-"));
    toolDir = path.join(projectDir, "datadog");
    await mkdir(path.join(toolDir, "synced"), { recursive: true });
    await writeFile(path.join(toolDir, "sync-manifest.yaml"), "# v1\n");
    await writeFile(path.join(toolDir, "synced", "old.json"), "{}\n");
    await writeFile(path.join(toolDir, "synced", "gone.json"), "{}\n");
    git("init");
    git("add", ".");
    git("commit", "-m", "Start");
  });

  afterEach(() => {
    return rm(projectDir, { recursive: true, force: true });
  });

  function git(...gitArguments) {
    return execFileSync("git", gitArguments, {
      cwd: projectDir,
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  }

  function listCommittedFiles() {
    return git("show", "--name-only", "--no-renames", "--format=", "HEAD")
      .split("\n")
      .sort();
  }

  function buildResult(action, artifactPath, fields = {}) {
    return {
      kind: "monitor",
      path: artifactPath,
      action,
      status: "success",
      ...fields,
    };
  }

  test("commits only the synced files and the manifest, including moves and deletes", async () => {
    await writeFile(path.join(toolDir, "sync-manifest.yaml"), "# v2\n");
    await writeFile(path.join(toolDir, "synced", "new.json"), "{}\n");
    await writeFile(path.join(toolDir, "synced", "moved.json"), "{}\n");
    await rm(path.join(toolDir, "synced", "old.json"));
    await rm(path.join(toolDir, "synced", "gone.json"));
    await writeFile(path.join(projectDir, "staged.md"), "Mine.\n");
    git("add", "staged.md");
    await writeFile(path.join(toolDir, "synced", "unsynced.json"), "{}\n");

    const result = commitSyncedChanges(toolDir, [
      buildResult("fetch", "synced/new.json"),
      buildResult("pull", "synced/moved.json", {
        movedFrom: "synced/old.json",
      }),
      buildResult("delete", "synced/gone.json"),
      buildResult("pull", "synced/skipped.json", { status: "skipped" }),
    ]);

    assert.equal(result?.status, "success", result?.message);
    assert.match(result?.message, /^Committed 5 files as \w+\.$/);
    assert.deepEqual(listCommittedFiles(), [
      "datadog/sync-manifest.yaml",
      "datadog/synced/gone.json",
      "datadog/synced/moved.json",
      "datadog/synced/new.json",
      "datadog/synced/old.json",
    ]);
    assert.equal(git("diff", "--cached", "--name-only"), "staged.md");
    assert.match(git("log", "-1", "--format=%s"), /^datadog: 3 artifacts/);
  });

  test("uses the given message", async () => {
    await writeFile(path.join(toolDir, "synced", "new.json"), "{}\n");

    const result = commitSyncedChanges(
      toolDir,
      [buildResult("fetch", "synced/new.json")],
      "Track the new monitor"
    );

    assert.match(result?.message, /^Committed 1 file as \w+\.$/);
    assert.equal(git("log", "-1", "--format=%B"), "Track the new monitor");
  });

  test("makes no commit when no synced file changed", () => {
    const result = commitSyncedChanges(toolDir, [
      buildResult("pull", "synced/old.json"),
    ]);

    assert.equal(result, undefined);
    assert.equal(git("rev-list", "--count", "HEAD"), "1");
  });

  test("returns a failed result when git can't commit", async () => {
    await rm(path.join(projectDir, ".git"), { recursive: true });

    const result = commitSyncedChanges(toolDir, [
      buildResult("pull", "synced/old.json"),
    ]);

    assert.equal(result?.status, "failed");
    assert.match(result?.message, /synced, but committing them failed/);
  });
});

describe("buildCommitMessage", () => {
  test("describes a single change in the subject", () => {
    assert.equal(
      buildCommitMessage("confluence", [
        { kind: "page", path: "synced/example.md", action: "pull" },
      ]),
      "confluence page synced/example.md was pulled"
    );
  });

  test("counts several changes in the subject and lists them in the body", () => {
    assert.equal(
      buildCommitMessage("datadog", [
        { kind: "synthetic-test", path: "a.json", action: "create" },
        { kind: "synthetic-suite", path: "_suite.json", action: "pull" },
      ]),
      "datadog: 2 artifacts were created\n\n" +
        "- datadog synthetic-test a.json was created\n" +
        "- datadog synthetic-suite _suite.json was pulled"
    );
  });
});
