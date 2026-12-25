import { describe, test, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { selectEntryByName } from "../actions/select-entry.js";
import { runCli } from "../cli.js";
import { datadogTool } from "../../datadog/tool.js";
import { confluenceTool } from "../../confluence/tool.js";
import { dashboardAdapter } from "../../datadog/lib/dashboards/adapter.js";
import { logMetricAdapter } from "../../datadog/lib/log-metrics/adapter.js";
import { syntheticTestAdapter } from "../../datadog/lib/synthetic-tests/adapter.js";
import { syntheticSuiteAdapter } from "../../datadog/lib/synthetic-suites/adapter.js";
import { parseDocument } from "yaml";
import { listManifestEntries } from "../manifest.js";

const DATADOG_KINDS = datadogTool.kinds;

// Never created: these runs fail before writing, or write nothing.
const MISSING_ROOT_DIR = path.join(os.tmpdir(), "tank-cli-test-missing");

describe("selectEntryByName", () => {
  const entries = [
    { path: "synced/dashboards/dynamic-rendering.json", id: "d-1" },
    { path: "synced/synthetics/suite-a/_suite.json", id: "s-1" },
    { path: "synced/synthetics/suite-a/home-page.json", id: "t-1" },
    { path: "synced/synthetics/suite-b/home-page.json", id: "t-2" },
    { path: "synced/synthetics/suite-b/content-page.json", id: "t-3" },
    { path: "synced/log-metrics/mrt.ssr.isbot.true.json", id: "m-1" },
  ];

  test("matches the file name with or without its extension by default", () => {
    assert.equal(
      selectEntryByName(dashboardAdapter, entries, "dynamic-rendering").entry
        ?.id,
      "d-1"
    );
    assert.equal(
      selectEntryByName(dashboardAdapter, entries, "dynamic-rendering.json")
        .entry?.id,
      "d-1"
    );
  });

  test("matches a log metric by its ID, which contains dots", () => {
    assert.equal(
      selectEntryByName(logMetricAdapter, entries, "mrt.ssr.isbot.true").entry
        ?.id,
      "m-1"
    );
  });

  test("matches a synthetic suite by its folder name, with or without a trailing slash", () => {
    const suiteEntries = entries.filter((entry) => {
      return entry.id === "s-1";
    });

    assert.equal(
      selectEntryByName(syntheticSuiteAdapter, suiteEntries, "suite-a").entry
        ?.id,
      "s-1"
    );
    assert.equal(
      selectEntryByName(syntheticSuiteAdapter, suiteEntries, "suite-a/").entry
        ?.id,
      "s-1"
    );
  });

  test("fails when a synthetic test name matches more than one entry, listing their paths", () => {
    const testEntries = entries.filter((entry) => {
      return entry.id.startsWith("t-");
    });
    const selection = selectEntryByName(
      syntheticTestAdapter,
      testEntries,
      "home-page"
    );

    assert.equal(selection.entry, undefined);
    assert.match(selection.message ?? "", /more than one/);
    assert.match(
      selection.message ?? "",
      /suite-a\/home-page\.json, synced\/synthetics\/suite-b\/home-page\.json/
    );
  });

  test("fails when no entry matches", () => {
    const selection = selectEntryByName(dashboardAdapter, entries, "unknown");

    assert.equal(selection.entry, undefined);
    assert.match(selection.message ?? "", /No sync-manifest.yaml entry found/);
  });
});

describe("runCli", () => {
  afterEach(() => {
    process.exitCode = 0;
    mock.restoreAll();
  });

  function silenceOutput() {
    mock.method(console, "log", () => {});
    mock.method(console, "error", () => {});
  }

  test("runs the adapter in rootDir, on the manifest there", async () => {
    silenceOutput();
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "tank-cli-test-"));
    const manifestPath = path.join(rootDir, "sync-manifest.yaml");

    try {
      await writeFile(manifestPath, "# Header.\n", "utf8");

      const summary = await runCli({
        kinds: DATADOG_KINDS,
        command: "tank test",
        rootDir,
        argv: ["--dashboards", "--fetch", "--id=abc-123"],
        createClient: () => {
          return {
            getDashboard: async (id) => {
              return {
                id,
                title: "Home",
                modified_at: "2026-01-01T00:00:00.000Z",
                widgets: [],
              };
            },
          };
        },
      });

      assert.equal(summary.ok, true, summary.results[0]?.message);
      const { path: artifactPath } = summary.results[0];
      await readFile(path.join(rootDir, artifactPath), "utf8");
      assert.match(
        await readFile(manifestPath, "utf8"),
        new RegExp(`^# Header\\.\\n+${artifactPath}:`)
      );
    } finally {
      await rm(rootDir, { recursive: true, force: true });
    }
  });

  test("commits the run's results with the given message when auto-commit is on", async () => {
    silenceOutput();
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "tank-cli-test-"));
    const commitResult = { action: "commit", status: "success" };
    const commitChanges = mock.fn(() => {
      return commitResult;
    });

    try {
      await writeFile(path.join(rootDir, "sync-manifest.yaml"), "", "utf8");

      const summary = await runCli({
        kinds: DATADOG_KINDS,
        command: "tank test",
        rootDir,
        argv: [
          "--dashboards",
          "--fetch",
          "--id=abc-123",
          "--commit-message=Track home",
        ],
        createClient: () => {
          return {
            getDashboard: async (id) => {
              return {
                id,
                title: "Home",
                modified_at: "2026-01-01T00:00:00.000Z",
                widgets: [],
              };
            },
          };
        },
        readAutoCommit: () => {
          return true;
        },
        commitChanges,
      });

      assert.equal(summary.ok, true, summary.results[0]?.message);
      const [commitRootDir, results, message] =
        commitChanges.mock.calls[0].arguments;
      assert.equal(commitRootDir, rootDir);
      assert.equal(results[0].action, "fetch");
      assert.equal(message, "Track home");
      assert.equal(summary.results.at(-1), commitResult);
    } finally {
      await rm(rootDir, { recursive: true, force: true });
    }
  });

  test("rejects --commit-message when auto-commit is off, before loading the manifest", async () => {
    silenceOutput();
    const loadManifest = mock.fn();

    const summary = await runCli({
      kinds: DATADOG_KINDS,
      command: "tank test",
      rootDir: MISSING_ROOT_DIR,
      argv: ["--dashboards", "--pull", "--commit-message=Update"],
      createClient: mock.fn(),
      loadManifest,
    });

    assert.equal(summary.ok, false);
    assert.match(summary.error, /--commit-message needs TANK_AUTO_COMMIT=true/);
    assert.equal(loadManifest.mock.callCount(), 0);
  });

  test("fails an untracked --name without creating the client", async () => {
    silenceOutput();
    const createClient = mock.fn();
    const saveManifest = mock.fn(async () => {});

    const summary = await runCli({
      kinds: DATADOG_KINDS,
      command: "tank test",
      rootDir: MISSING_ROOT_DIR,
      argv: ["--dashboards", "--pull", "--name=unknown"],
      createClient,
      loadManifest: async () => {
        return { document: null, entries: [] };
      },
      saveManifest,
    });

    assert.equal(summary.ok, false);
    assert.equal(summary.failed, 1);
    assert.match(summary.results[0].message, /--name=unknown/);
    assert.equal(createClient.mock.callCount(), 0);
    assert.equal(saveManifest.mock.callCount(), 0);
    assert.equal(process.exitCode, 1);
  });

  test("opens a tracked artifact without creating the client, saving, or committing", async () => {
    silenceOutput();
    const createClient = mock.fn();
    const saveManifest = mock.fn(async () => {});
    const openUrl = mock.fn(async () => {});
    const commitChanges = mock.fn();
    const originalSite = process.env.DATADOG_SITE;

    process.env.DATADOG_SITE = "datadoghq.eu";

    try {
      const summary = await runCli({
        kinds: DATADOG_KINDS,
        command: "tank test",
        rootDir: MISSING_ROOT_DIR,
        openVariables: ["DATADOG_SITE"],
        openUrl,
        argv: ["--dashboards", "--open", "--name=home"],
        createClient,
        readAutoCommit: () => {
          return true;
        },
        commitChanges,
        loadManifest: async () => {
          return {
            document: null,
            entries: [
              {
                path: "synced/dashboards/home.json",
                kind: "dashboard",
                id: "d-1",
              },
            ],
          };
        },
        saveManifest,
      });
      const url = "https://app.datadoghq.eu/dashboard/d-1";

      assert.equal(summary.ok, true);
      assert.equal(summary.results[0].action, "open");
      assert.equal(summary.results[0].message, `Opened ${url}`);
      assert.deepEqual(openUrl.mock.calls[0].arguments, [url]);
      assert.equal(createClient.mock.callCount(), 0);
      assert.equal(saveManifest.mock.callCount(), 0);
      assert.equal(commitChanges.mock.callCount(), 0);
    } finally {
      if (originalSite === undefined) {
        delete process.env.DATADOG_SITE;
      } else {
        process.env.DATADOG_SITE = originalSite;
      }
    }
  });

  test("fails an untracked --id on --open without opening anything", async () => {
    silenceOutput();
    const openUrl = mock.fn(async () => {});

    const summary = await runCli({
      kinds: DATADOG_KINDS,
      command: "tank test",
      rootDir: MISSING_ROOT_DIR,
      openUrl,
      argv: ["--dashboards", "--open", "--id=unknown"],
      createClient: mock.fn(),
      loadManifest: async () => {
        return { document: null, entries: [] };
      },
    });

    assert.equal(summary.ok, false);
    assert.match(summary.results[0].message, /ID unknown/);
    assert.equal(openUrl.mock.callCount(), 0);
  });

  test("fails an untracked parent on --create without creating the client", async () => {
    silenceOutput();
    const createClient = mock.fn();

    const summary = await runCli({
      kinds: DATADOG_KINDS,
      command: "tank test",
      rootDir: MISSING_ROOT_DIR,
      argv: [
        "--synthetic-tests",
        "--create",
        "--file-name=my-test",
        "--suite=unknown",
      ],
      createClient,
      loadManifest: async () => {
        return { document: null, entries: [] };
      },
      saveManifest: async () => {},
    });

    assert.equal(summary.failed, 1);
    assert.match(summary.results[0].message, /--suite: .*--name=unknown/);
    assert.equal(createClient.mock.callCount(), 0);
  });

  test("keeps the results gathered so far when saving the manifest fails", async () => {
    silenceOutput();
    const document = parseDocument(
      'missing-dashboard.json:\n  kind: "dashboard"\n  id: "abc-123"\n'
    );

    const summary = await runCli({
      kinds: DATADOG_KINDS,
      command: "tank test",
      rootDir: MISSING_ROOT_DIR,
      argv: ["--dashboards", "--push"],
      createClient: () => {
        return {};
      },
      loadManifest: async () => {
        return {
          document,
          entries: listManifestEntries(document),
        };
      },
      saveManifest: async () => {
        throw new Error("Document with errors cannot be stringified");
      },
    });

    assert.equal(summary.ok, false);
    assert.match(summary.error ?? "", /Couldn't save the manifest: Document/);
    assert.equal(summary.total, 1);
    assert.equal(summary.results[0].path, "missing-dashboard.json");
    assert.equal(process.exitCode, 1);
  });

  test("passes the follow-up kind's adapter, in rootDir, to afterFetch", async () => {
    silenceOutput();
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "tank-cli-test-"));

    try {
      await writeFile(path.join(rootDir, "sync-manifest.yaml"), "", "utf8");

      const summary = await runCli({
        kinds: DATADOG_KINDS,
        command: "tank test",
        rootDir,
        argv: ["--synthetic-suites", "--fetch", "--id=s-1"],
        createClient: () => {
          return {
            getSyntheticSuite: async (id) => {
              return {
                public_id: id,
                name: "Checkout",
                tests: [{ public_id: "t-1" }],
                modified_at: "2026-01-01T00:00:00.000Z",
              };
            },
            getSyntheticTest: async (id) => {
              return {
                public_id: id,
                name: "Home page",
                type: "api",
                modified_at: "2026-01-01T00:00:00.000Z",
              };
            },
            getSyntheticTestParentSuites: async () => {
              return [{ public_id: "s-1", name: "Checkout" }];
            },
          };
        },
      });

      assert.equal(summary.ok, true, JSON.stringify(summary.results));
      const testResult = summary.results[1];

      assert.equal(testResult.kind, "synthetic-test");
      await readFile(path.join(rootDir, testResult.path), "utf8");
    } finally {
      await rm(rootDir, { recursive: true, force: true });
    }
  });

  test("saves the manifest after each artifact of a bulk run", async () => {
    silenceOutput();
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "tank-cli-test-"));
    const document = parseDocument(
      'first.json:\n  kind: "dashboard"\n  id: "first"\n  remoteVersion: "old"\n' +
        'second.json:\n  kind: "dashboard"\n  id: "second"\n  remoteVersion: "old"\n'
    );
    const savedManifests = [];

    try {
      await runCli({
        kinds: DATADOG_KINDS,
        command: "tank test",
        rootDir,
        argv: ["--dashboards", "--pull"],
        createClient: () => {
          return {
            getDashboard: async (id) => {
              return { id, title: id, modified_at: "new" };
            },
          };
        },
        loadManifest: async () => {
          return {
            document,
            entries: listManifestEntries(document),
          };
        },
        saveManifest: async (savedDocument) => {
          savedManifests.push(
            listManifestEntries(parseDocument(String(savedDocument)))
          );
        },
      });

      const versionsAfterFirstSave = savedManifests[0].map((entry) => {
        return entry.remoteVersion;
      });

      assert.deepEqual(versionsAfterFirstSave, ["new", "old"]);
    } finally {
      await rm(rootDir, { recursive: true, force: true });
    }
  });

  test("asks to run tank upgrade when the tool's manifest is missing, without creating the client", async () => {
    silenceOutput();
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "tank-cli-test-"));
    const toolDir = path.join(rootDir, "datadog");
    const createClient = mock.fn();

    try {
      const summary = await runCli({
        kinds: DATADOG_KINDS,
        command: "tank test",
        rootDir: toolDir,
        argv: ["--dashboards", "--pull"],
        createClient,
      });

      assert.equal(summary.ok, false);
      assert.equal(
        summary.error,
        'datadog/sync-manifest.yaml is missing. Run "tank upgrade" to create it, then run this command again.'
      );
      assert.equal(createClient.mock.callCount(), 0);
      assert.equal(process.exitCode, 1);
    } finally {
      await rm(rootDir, { recursive: true, force: true });
    }
  });

  test("reports an unexpected error in the summary", async () => {
    silenceOutput();

    const summary = await runCli({
      kinds: DATADOG_KINDS,
      command: "tank test",
      rootDir: MISSING_ROOT_DIR,
      argv: ["--dashboards", "--pull"],
      createClient: () => {
        throw new Error("Missing required environment variable(s)");
      },
      loadManifest: async () => {
        return { document: null, entries: [] };
      },
      saveManifest: async () => {},
    });

    assert.equal(summary.ok, false);
    assert.match(summary.error ?? "", /Missing required environment/);
    assert.equal(process.exitCode, 1);
  });
});

describe("runCli --delete", () => {
  afterEach(() => {
    process.exitCode = 0;
    mock.restoreAll();
  });

  const pageBody = JSON.stringify({
    type: "doc",
    version: 1,
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Hello" }] },
    ],
  });

  // Each tool's client, faked: the remote is gone after `delete*` is called.
  const TOOLS = [
    {
      tool: datadogTool,
      kindFlag: "--dashboards",
      kind: "dashboard",
      id: "abc-123",
      createClient: (state) => {
        return {
          getDashboard: async (id) => {
            if (state.deleted) {
              throw Object.assign(new Error("Not found"), { status: 404 });
            }

            return {
              id,
              title: "Cloudflare 5xx",
              modified_at: "2026-01-01T00:00:00.000Z",
              widgets: [],
            };
          },
          deleteDashboard: async () => {
            state.deleted = true;
          },
        };
      },
    },
    {
      tool: confluenceTool,
      kindFlag: "--pages",
      kind: "page",
      id: "123",
      createClient: (state) => {
        return {
          getPage: async (id) => {
            if (state.deleted) {
              throw Object.assign(new Error("Not found"), { status: 404 });
            }

            return {
              id,
              title: "Cloudflare 5xx",
              version: { number: 1 },
              body: { atlas_doc_format: { value: pageBody } },
            };
          },
          deletePage: async () => {
            state.deleted = true;
          },
        };
      },
    },
  ];

  for (const { tool, kindFlag, kind, id, createClient } of TOOLS) {
    describe(tool.name, () => {
      async function setUp() {
        mock.method(console, "log", () => {});
        mock.method(console, "error", () => {});
        const rootDir = await mkdtemp(path.join(os.tmpdir(), "tank-delete-"));
        const manifestPath = path.join(rootDir, "sync-manifest.yaml");
        const state = { deleted: false };
        const run = (...argv) => {
          return runCli({
            kinds: tool.kinds,
            command: `tank ${tool.name}`,
            rootDir,
            argv: [kindFlag, ...argv],
            createClient: () => {
              return createClient(state);
            },
          });
        };

        await writeFile(manifestPath, tool.manifestHeader, "utf8");

        for (const fileName of ["keep", "remove"]) {
          const [fetched] = (
            await run(
              "--fetch",
              `--id=${fileName === "keep" ? "999" : id}`,
              `--file-name=${fileName}`
            )
          ).results;
          assert.equal(fetched.status, "success", fetched.message);
        }

        const trackedPaths = async () => {
          return Object.keys(
            parseDocument(await readFile(manifestPath, "utf8")).toJS() ?? {}
          );
        };

        return { rootDir, manifestPath, state, run, trackedPaths };
      }

      test("removes the file and the manifest entry, and keeps the others", async () => {
        const { rootDir, manifestPath, state, run, trackedPaths } =
          await setUp();

        try {
          const [removePath] = (await trackedPaths()).filter((p) => {
            return p.includes("remove");
          });
          const summary = await run("--delete", "--name=remove");

          assert.equal(summary.ok, true, summary.results[0]?.message);
          assert.deepEqual(summary.results, [
            { kind, id, path: removePath, action: "delete", status: "success" },
          ]);
          assert.equal(state.deleted, true);
          await assert.rejects(readFile(path.join(rootDir, removePath)));
          assert.equal((await trackedPaths()).length, 1);
          assert.ok(
            (await readFile(manifestPath, "utf8")).startsWith(
              tool.manifestHeader
            )
          );
        } finally {
          await rm(rootDir, { recursive: true, force: true });
        }
      });

      test("removes the entry when the local file is already missing", async () => {
        const { rootDir, run, trackedPaths } = await setUp();

        try {
          const [removePath] = (await trackedPaths()).filter((p) => {
            return p.includes("remove");
          });
          await rm(path.join(rootDir, removePath));

          const summary = await run("--delete", "--name=remove");

          assert.equal(summary.ok, true, summary.results[0]?.message);
          assert.equal((await trackedPaths()).length, 1);
        } finally {
          await rm(rootDir, { recursive: true, force: true });
        }
      });

      test("--force removes the entry and file of a remote that's already gone", async () => {
        const { rootDir, state, run, trackedPaths } = await setUp();

        try {
          state.deleted = true;
          const failed = await run("--delete", "--name=remove");

          assert.equal(failed.ok, false);
          assert.equal((await trackedPaths()).length, 2);

          const summary = await run("--delete", "--name=remove", "--force");

          assert.equal(summary.ok, true, summary.results[0]?.message);
          assert.equal((await trackedPaths()).length, 1);
        } finally {
          await rm(rootDir, { recursive: true, force: true });
        }
      });

      test("empties the manifest down to its header after the last entry", async () => {
        const { rootDir, manifestPath, run } = await setUp();

        try {
          await run("--delete", "--name=remove");
          // The remote fake is shared, so mark the other one gone too.
          const summary = await run("--delete", "--name=keep", "--force");

          assert.equal(summary.ok, true, summary.results[0]?.message);
          assert.equal(
            await readFile(manifestPath, "utf8"),
            tool.manifestHeader
          );
        } finally {
          await rm(rootDir, { recursive: true, force: true });
        }
      });
    });
  }
});
