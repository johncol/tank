import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DatadogClient } from "../datadog-client.js";

/** A client whose requests get one full page, then a page with one item. */
function createPagedClient(wrapPage) {
  const client = new DatadogClient({
    site: "datadoghq.com",
    apiKey: "api-key",
    appKey: "app-key",
  });
  const paths = [];
  const pages = [
    Array.from({ length: 100 }, () => {
      return {};
    }),
    [{}],
  ];

  client.request = async (path) => {
    paths.push(path);

    return wrapPage(pages[paths.length - 1]);
  };

  return { client, paths };
}

describe("DatadogClient lists", () => {
  it("pages dashboards by the index of their first one", async () => {
    const { client, paths } = createPagedClient((dashboards) => {
      return {
        dashboards,
      };
    });

    assert.equal((await client.listDashboards()).length, 101);
    assert.deepEqual(paths, [
      "/dashboard?count=100&start=0",
      "/dashboard?count=100&start=100",
    ]);
  });

  it("pages monitors by page number", async () => {
    const { client, paths } = createPagedClient((monitors) => {
      return monitors;
    });

    assert.equal((await client.listMonitorsByName("high errors")).length, 101);
    assert.deepEqual(paths, [
      "/monitor?name=high%20errors&page_size=100&page=0",
      "/monitor?name=high%20errors&page_size=100&page=1",
    ]);
  });

  it("pages synthetic tests by page number", async () => {
    const { client, paths } = createPagedClient((tests) => {
      return { tests };
    });

    assert.equal((await client.listSyntheticTests()).length, 101);
    assert.deepEqual(paths, [
      "/synthetics/tests?page_size=100&page_number=0",
      "/synthetics/tests?page_size=100&page_number=1",
    ]);
  });
});
