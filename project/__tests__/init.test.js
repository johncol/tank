import { beforeEach, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";
import { useIsolatedGit } from "../../shared/__tests__/isolated-git.js";
import { initProject } from "../init.js";

const TANK_BIN_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "bin",
  "tank.js"
);

const PROJECT_FILES = [
  ".gitignore",
  "AGENTS.md",
  "README.md",
  "confluence/sync-manifest.yaml",
  "datadog/sync-manifest.yaml",
  "tank.env",
];

useIsolatedGit();

let rootDir;

beforeEach(async () => {
  rootDir = await mkdtemp(path.join(os.tmpdir(), "tank-init-"));
});

afterEach(() => {
  return rm(rootDir, { recursive: true, force: true });
});

function git(...gitArguments) {
  return execFileSync("git", gitArguments, {
    cwd: rootDir,
    encoding: "utf8",
    stdio: "pipe",
  });
}

function listLines(output) {
  return output.split("\n").filter((line) => {
    return line !== "";
  });
}

function listCommittedFiles() {
  return listLines(git("show", "--name-only", "--format=", "HEAD")).sort();
}

test("init makes an empty folder a git repository with one commit of the project files", async () => {
  const results = await initProject(rootDir);

  assert.deepEqual(
    results.filter((result) => {
      return result.status !== "success";
    }),
    []
  );
  assert.equal(git("rev-list", "--count", "HEAD").trim(), "1");
  assert.deepEqual(listCommittedFiles(), PROJECT_FILES);
  assert.equal(git("status", "--porcelain"), "");
});

function runTankInit(...initArguments) {
  return spawnSync(
    process.execPath,
    [TANK_BIN_PATH, "init", ...initArguments],
    {
      cwd: rootDir,
      encoding: "utf8",
    }
  );
}

test("tank init prints the banner to stderr only when it succeeds, uncolored off a terminal", () => {
  const firstRun = runTankInit();

  assert.equal(JSON.parse(firstRun.stdout).ok, true);
  assert.match(firstRun.stderr, /T A N K {3}░▒▓ {3}project initialized/);
  assert.equal(firstRun.stderr.includes("\x1b["), false);

  const secondRun = runTankInit();

  assert.equal(JSON.parse(secondRun.stdout).ok, false);
  assert.doesNotMatch(secondRun.stderr, /T A N K/);
});

test("tank init writes the settings its flags give to the committed tank.env", () => {
  const run = runTankInit(
    "--tank-auto-commit",
    "--confluence-space-id=12345",
    "--confluence-parent-id=67890"
  );

  assert.equal(JSON.parse(run.stdout).ok, true);

  const committedProjectEnv = git("show", "HEAD:tank.env");

  assert.match(committedProjectEnv, /^TANK_AUTO_COMMIT=true$/m);
  assert.match(committedProjectEnv, /^CONFLUENCE_SPACE_ID=12345$/m);
  assert.match(committedProjectEnv, /^CONFLUENCE_PARENT_ID=67890$/m);
});

test("tank init leaves settings without a flag empty", () => {
  runTankInit("--confluence-space-id=12345");

  const projectEnv = git("show", "HEAD:tank.env");

  assert.match(projectEnv, /^TANK_AUTO_COMMIT=$/m);
  assert.match(projectEnv, /^CONFLUENCE_PARENT_ID=$/m);
});

for (const invalidArguments of [
  ["--unknown"],
  ["--confluence-space-id=12 # comment"],
  ["--tank-auto-commit=yes"],
  ["positional"],
]) {
  test(`tank init ${invalidArguments.join(" ")} fails without writing anything`, () => {
    const run = runTankInit(...invalidArguments);

    assert.equal(JSON.parse(run.stdout).ok, false);
    assert.match(run.stderr, /Usage: tank init/);
    assert.equal(existsSync(path.join(rootDir, "tank.env")), false);
    assert.equal(existsSync(path.join(rootDir, ".git")), false);
  });
}

test("init refuses a folder that has tank.env, without writing anything", async () => {
  await writeFile(path.join(rootDir, "tank.env"), "", "utf8");

  await assert.rejects(
    initProject(rootDir),
    /tank\.env already exists.*"tank upgrade"/
  );
  assert.equal(existsSync(path.join(rootDir, ".gitignore")), false);
  assert.equal(existsSync(path.join(rootDir, ".git")), false);
});

test("init refuses a folder that has a tool's manifest, without writing anything", async () => {
  await mkdir(path.join(rootDir, "datadog"));
  await writeFile(
    path.join(rootDir, "datadog", "sync-manifest.yaml"),
    "",
    "utf8"
  );

  await assert.rejects(
    initProject(rootDir),
    /datadog\/sync-manifest\.yaml already exists/
  );
  assert.equal(existsSync(path.join(rootDir, "tank.env")), false);
  assert.equal(existsSync(path.join(rootDir, ".git")), false);
});

test("init in an existing repository commits only its files, and keeps what was staged", async () => {
  git("init");
  await writeFile(
    path.join(rootDir, ".gitignore"),
    "node_modules/\n.env",
    "utf8"
  );
  await writeFile(path.join(rootDir, "notes.md"), "In progress.\n", "utf8");
  git("add", "notes.md");

  await initProject(rootDir);

  assert.deepEqual(listCommittedFiles(), PROJECT_FILES);
  assert.deepEqual(listLines(git("diff", "--cached", "--name-only")), [
    "notes.md",
  ]);
  assert.equal(
    await readFile(path.join(rootDir, ".gitignore"), "utf8"),
    "node_modules/\n.env\n.DS_Store\n"
  );
});
