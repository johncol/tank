import path from "node:path";
import { isPathTracked } from "../../../shared/manifest.js";
import { formatJson, omitFields } from "../../../shared/json.js";
import { READ_ONLY_SUITE_FIELDS, buildSuitePath } from "./synthetic-suite.js";
import { fetchUntrackedMemberTests } from "./fetch-member-tests.js";
import { buildDatadogWebUrl } from "../web-url.js";

/**
 * Plugs Datadog synthetic suites into the shared action engine
 * (shared/actions/). Each suite is a `_suite.json` in a folder named from
 * the suite name, which also holds the suite's tests.
 *
 * Fetching or pulling a suite also fetches its untracked tests into that
 * folder. Pushing a suite's `tests` list doesn't move test files locally:
 * pull the affected tests afterwards, and they move to their new folder.
 *
 * @type {import("../../../shared/actions/adapter.js").AdapterDefinition<
 *   import("../datadog-client.js").DatadogClient>}
 */
export const syntheticSuiteAdapter = {
  kind: "synthetic-suite",
  label: "Datadog synthetic suite",
  systemName: "Datadog",
  actions: ["fetch", "pull", "push", "delete", "open"],
  allowsFileName: false,
  usageNote:
    "Its ID is the synthetic public ID. --name matches its folder name, with or without a trailing /.",

  // --name is the suite's folder name, with or without a trailing slash (as
  // shell tab-completion adds it).
  findEntriesByName(entries, name) {
    const folderName = name.replace(/\/$/, "");

    return entries.filter((entry) => {
      return path.posix.basename(path.posix.dirname(entry.path)) === folderName;
    });
  },

  buildOpenUrl(entry, { DATADOG_SITE }) {
    return buildDatadogWebUrl(
      DATADOG_SITE,
      `/synthetics/test-suite/details/${encodeURIComponent(entry.id)}`
    );
  },

  async getRemote(client, id) {
    return client.getSyntheticSuite(id);
  },

  describeRemote(suite) {
    return {
      title: suite.name,
      remoteVersion: suite.modified_at,
      content: formatJson(omitFields(suite, READ_ONLY_SUITE_FIELDS)),
    };
  },

  buildFetchPath({ document, id, remote }) {
    return buildSuitePath(remote.name, id, (artifactPath) => {
      return isPathTracked(document, artifactPath);
    });
  },

  async updateRemote(client, entry, content) {
    return client.updateSyntheticSuite(entry.id, JSON.parse(content));
  },

  async deleteRemote(client, id) {
    await client.deleteSyntheticSuite(id);
  },

  followUpKind: "synthetic-test",

  async afterFetch(client, document, suite, { followUpAdapter }) {
    return fetchUntrackedMemberTests(client, document, suite, followUpAdapter);
  },

  async afterPull(client, document, suite, { followUpAdapter }) {
    return fetchUntrackedMemberTests(client, document, suite, followUpAdapter);
  },

  deleteFollowUpMessage() {
    return "The suite's tests weren't deleted. Run --synthetic-tests --pull to move them out of its folder.";
  },
};
