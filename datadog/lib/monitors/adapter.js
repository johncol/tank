import { formatJson, omitFields } from "../../../shared/json.js";
import { createTitledFetchPath } from "../../../shared/slug.js";
import { assertNoReadOnlyFields, findIdByField } from "../create-checks.js";
import { READ_ONLY_MONITOR_FIELDS } from "./monitor.js";
import { buildDatadogWebUrl } from "../web-url.js";

const MONITORS_PATH = "synced/monitors";

/** @param {string | undefined} fileName */
function buildMonitorPath(fileName) {
  return `${MONITORS_PATH}/${fileName}.json`;
}

/**
 * Datadog's monitor IDs are numbers, but --id gives them to fetch as text,
 * so created entries keep them as text too.
 * @param {{ id: number }} monitor
 */
function getMonitorId(monitor) {
  return String(monitor.id);
}

/**
 * Plugs Datadog monitors into the shared action engine (shared/actions/).
 * Files are named from the monitor name, unless a file name is given on
 * fetch.
 *
 * Like dashboards, the monitor API has no server-side optimistic
 * concurrency, so the engine's `modified` check is purely client-side.
 *
 * Datadog assigns a new monitor's ID, so --create takes a file name.
 *
 * @type {import("../../../shared/actions/adapter.js").AdapterDefinition<
 *   import("../datadog-client.js").DatadogClient>}
 */
export const monitorAdapter = {
  kind: "monitor",
  label: "Datadog monitor",
  systemName: "Datadog",
  actions: ["fetch", "pull", "push", "create", "delete", "open"],
  allowsFileName: true,
  fileNameSuffix: ".json",
  assignsIdOnCreate: true,
  usageNote: "Its ID is the monitor ID.",

  buildOpenUrl(entry, { DATADOG_SITE }) {
    return buildDatadogWebUrl(
      DATADOG_SITE,
      `/monitors/${encodeURIComponent(entry.id)}`
    );
  },

  async getRemote(client, id) {
    return client.getMonitor(id);
  },

  describeRemote(monitor) {
    return {
      title: monitor.name,
      remoteVersion: monitor.modified,
      content: formatJson(omitFields(monitor, READ_ONLY_MONITOR_FIELDS)),
    };
  },

  buildFetchPath: createTitledFetchPath(MONITORS_PATH, ".json", (monitor) => {
    return monitor.name;
  }),

  async updateRemote(client, entry, content) {
    return client.updateMonitor(entry.id, JSON.parse(content));
  },

  buildCreatePath({ fileName }) {
    return buildMonitorPath(fileName);
  },

  // Datadog doesn't enforce unique monitor names, so a same-named monitor is
  // the only way to catch a create that already ran (e.g. retried after a
  // timeout). Its name filter matches part of the name, ignoring case, so
  // only an exact match counts.
  async findRemoteIdByContent(client, content) {
    const { name } = JSON.parse(content);

    return findIdByField(
      await client.listMonitorsByName(name),
      "name",
      name,
      getMonitorId
    );
  },

  async createRemote(client, _id, content) {
    const monitor = JSON.parse(content);

    assertNoReadOnlyFields(monitor, READ_ONLY_MONITOR_FIELDS);

    const createdMonitor = await client.createMonitor(monitor);

    // The create response has other fields than a read (e.g. no creator), so
    // read it back for the file to match what the next pull gets.
    return client.getMonitor(createdMonitor.id);
  },

  getCreatedId: getMonitorId,

  async deleteRemote(client, id) {
    await client.deleteMonitor(id);
  },
};
