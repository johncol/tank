/**
 * What the action contract tests share: the fixtures, a fresh adapter, remote,
 * and manifest per test, and helpers to work with them.
 */

import { describe, beforeEach, afterEach, after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  rm,
  access,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseDocument } from "yaml";
import { fetchOne } from "../actions/action-fetch.js";
import { openOne } from "../actions/action-open.js";
import { listManifestEntries } from "../manifest.js";
import { dashboardContractFixture } from "../../datadog/lib/dashboards/__tests__/contract-fixture.js";
import { logMetricContractFixture } from "../../datadog/lib/log-metrics/__tests__/contract-fixture.js";
import { monitorContractFixture } from "../../datadog/lib/monitors/__tests__/contract-fixture.js";
import { syntheticTestContractFixture } from "../../datadog/lib/synthetic-tests/__tests__/contract-fixture.js";
import { syntheticSuiteContractFixture } from "../../datadog/lib/synthetic-suites/__tests__/contract-fixture.js";
import { pageContractFixture } from "../../confluence/lib/pages/__tests__/contract-fixture.js";

/**
 * What each kind supplies to run through the contract.
 *
 * @typedef {Object} FakeRemote
 * @property {any} client A fake API client the adapter can call.
 * @property {(id: string) => void} addRemote Creates a remote artifact.
 * @property {(id: string) => void} changeRemote Changes its content and its
 *   remoteVersion, as an edit in the remote system would.
 * @property {(id: string) => void} [touchRemote] Changes only its
 *   remoteVersion. Leave out for kinds whose remoteVersion is a hash of the
 *   content.
 * @property {(id: string) => void} removeRemote Deletes it, so it 404s.
 * @property {(id: string, title: string) => void} [renameRemote] Sets its
 *   title. Required when the adapter names fetched files from the title.
 * @property {{ addRemote: (id: string) => void, changeRemote: (id: string)
 *   => void, failNextUpdate: () => void }} [parent] The fake parent
 *   remote, for adapters with `parent`. `failNextUpdate` makes adding
 *   a child fail once.
 *
 * @typedef {Object} ContractFixture
 * @property {import("../actions/adapter.js").AdapterDefinition} adapter The real
 *   adapter.
 * @property {string[]} sampleIds Two remote IDs that land at different paths.
 * @property {() => FakeRemote} createFakeRemote
 * @property {(content: string) => string} editLocalContent Returns a valid,
 *   different version of a local file's content, as a local edit would.
 * @property {(key: string) => string} [buildNewLocalContent] Returns the
 *   content of a new local file to create the remote from. Required when
 *   the adapter supports create. When the remote assigns the ID, the same
 *   key as addRemote's must produce a duplicate of that remote.
 * @property {import("../actions/adapter.js").AdapterDefinition} [parentAdapter] The real
 *   parent adapter, for adapters with `parent`.
 * @property {string} [parentSampleId] A parent remote ID.
 */

/** Every kind run through the contract. Add each new adapter's fixture. */
export const FIXTURES = [
  dashboardContractFixture,
  logMetricContractFixture,
  monitorContractFixture,
  syntheticTestContractFixture,
  syntheticSuiteContractFixture,
  pageContractFixture,
];

export const CONTRACT_ACTIONS = [
  "fetch",
  "pull",
  "push",
  "create",
  "delete",
  "open",
];

// The host settings of every tool, as --open reads them from the user's
// credentials file.
const OPEN_VARIABLES = {
  DATADOG_SITE: "datadoghq.com",
  CONFLUENCE_BASE_URL: "https://example.atlassian.net/wiki",
};

const RESULT_FIELDS = [
  "kind",
  "id",
  "path",
  "action",
  "status",
  "remoteVersion",
  "message",
  "movedFrom",
];

// Each test gets its own folder here, so tests never write to the real
// datadog/ or confluence/ folders. Test files run in parallel processes, so
// each process removes only its own.
const TEMP_BASE_DIR = path.join(
  os.tmpdir(),
  `sync-action-contract-${process.pid}`
);

after(() => {
  return rm(TEMP_BASE_DIR, { recursive: true, force: true });
});

export function assertWellFormed(results, kind) {
  assert.ok(Array.isArray(results), "an action must return an array");
  assert.ok(results.length > 0, "an action must return its own result");
  assert.equal(results[0].kind, kind, "its own result comes first");

  for (const result of results) {
    assert.ok(result.kind, "every result has a kind");
    assert.ok(result.action, "every result has an action");
    assert.ok(
      ["success", "skipped", "failed"].includes(result.status),
      `unexpected status ${result.status}`
    );

    const keys = Object.keys(result);
    const expectedOrder = RESULT_FIELDS.filter((field) => {
      return keys.includes(field);
    });

    assert.deepEqual(keys, expectedOrder, "result fields in contract order");
  }
}

export async function exists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

export function findEntry(document, id) {
  return listManifestEntries(document).find((entry) => {
    return String(entry.id) === String(id);
  });
}

export function open(adapter, entry, openUrl = async () => {}) {
  return openOne(adapter, entry, { variables: OPEN_VARIABLES, openUrl });
}

/**
 * One kind's run through the contract. `adapter`, `fake`, and `document` are
 * new in each test, and a test may replace them.
 *
 * @typedef {ReturnType<typeof createContract>} Contract
 *
 * @param {ContractFixture} fixture
 */
function createContract(fixture) {
  const { kind, actions } = fixture.adapter;
  const [firstId, secondId] = fixture.sampleIds;

  const contract = {
    fixture,
    kind,
    actions,
    firstId,
    secondId,
    namesFilesFromTitle: Boolean(fixture.createFakeRemote().renameRemote),
    /** @type {any} */
    adapter: undefined,
    /** @type {any} */
    fake: undefined,
    /** @type {any} */
    document: undefined,

    resolve(artifactPath) {
      return path.join(contract.adapter.rootDir, artifactPath);
    },

    async call(action, ...args) {
      const results = await action(
        contract.adapter,
        contract.fake.client,
        ...args
      );
      assertWellFormed(results, kind);
      return results;
    },

    /** Starts tracking a new remote artifact, via fetch. */
    async track(id) {
      contract.fake.addRemote(id);
      const [result] = await contract.call(fetchOne, contract.document, id);
      assert.equal(result.status, "success", result.message);
      return findEntry(contract.document, id);
    },
  };

  return contract;
}

/**
 * Defines tests for every kind.
 *
 * @param {(contract: Contract) => void} defineTests
 * @param {ContractFixture[]} [fixtures]
 */
export function describeContract(defineTests, fixtures = FIXTURES) {
  for (const fixture of fixtures) {
    describe(`action contract: ${fixture.adapter.kind}`, () => {
      const contract = createContract(fixture);

      beforeEach(async () => {
        await mkdir(TEMP_BASE_DIR, { recursive: true });
        const rootDir = await mkdtemp(
          path.join(TEMP_BASE_DIR, `${contract.kind}-`)
        );

        contract.adapter = { ...fixture.adapter, rootDir };
        contract.fake = fixture.createFakeRemote();
        contract.document = parseDocument("{}");
      });

      afterEach(() => {
        return rm(contract.adapter.rootDir, { recursive: true, force: true });
      });

      defineTests(contract);
    });
  }
}

/**
 * Defines one action's tests, for every kind that supports it.
 *
 * @param {import("../actions/adapter.js").Action} action
 * @param {(contract: Contract) => void} defineTests
 */
export function describeActionContract(action, defineTests) {
  describeContract(
    (contract) => {
      return describe(action, () => {
        return defineTests(contract);
      });
    },
    FIXTURES.filter((fixture) => {
      return fixture.adapter.actions.includes(action);
    })
  );
}

/** What --create gets: the ID, or a file name when the remote assigns the
 * ID. */
export function getNewTarget({ fixture, firstId }) {
  return fixture.adapter.assignsIdOnCreate
    ? { fileName: "contract-new-artifact" }
    : { id: firstId };
}

/**
 * Writes a new local file where `target` creates from. `contentKey` picks the
 * content; the same key as addRemote's makes a duplicate.
 *
 * @param {Contract} contract
 * @param {{ id?: string, fileName?: string }} target
 * @param {{ contentKey?: string, parentEntry?: any }} [options]
 */
export async function writeNewLocalFile(
  contract,
  target,
  {
    contentKey = /** @type {string} */ (target.id ?? target.fileName),
    parentEntry,
  } = {}
) {
  const { fixture, adapter, resolve } = contract;
  assert.ok(
    fixture.buildNewLocalContent,
    "a fixture for an adapter that supports create needs buildNewLocalContent"
  );
  const artifactPath = adapter.buildCreatePath({ ...target, parentEntry });
  const content = fixture.buildNewLocalContent(contentKey);
  await mkdir(path.dirname(resolve(artifactPath)), { recursive: true });
  await writeFile(resolve(artifactPath), content, "utf8");
  return { artifactPath, content };
}

/**
 * Fetches the fixture's parent before each test of the current suite. Its
 * `adapter` and `entry` are set once the test runs.
 *
 * @param {Contract} contract
 */
export function useParent(contract) {
  const { fixture } = contract;
  const parent = {
    id: /** @type {string} */ (fixture.parentSampleId),
    /** @type {any} */
    adapter: undefined,
    /** @type {any} */
    entry: undefined,
  };

  beforeEach(async () => {
    const { fake, document } = contract;
    assert.ok(
      fixture.parentAdapter && parent.id && fake.parent,
      "a fixture for an adapter with parent needs parentAdapter, parentSampleId, and a fake parent"
    );
    assert.equal(fixture.parentAdapter.kind, fixture.adapter.parent?.kind);
    parent.adapter = {
      ...fixture.parentAdapter,
      rootDir: contract.adapter.rootDir,
    };

    fake.parent.addRemote(parent.id);
    const [fetched] = await fetchOne(
      parent.adapter,
      fake.client,
      document,
      parent.id
    );
    assert.equal(fetched.status, "success", fetched.message);
    parent.entry = findEntry(document, parent.id);
  });

  return parent;
}

export async function editLocalFile({ fixture, resolve }, entry) {
  const edited = fixture.editLocalContent(
    await readFile(resolve(entry.path), "utf8")
  );
  await writeFile(resolve(entry.path), edited, "utf8");
  return edited;
}
