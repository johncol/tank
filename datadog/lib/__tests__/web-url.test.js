import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { buildDatadogWebUrl } from "../web-url.js";
import { dashboardAdapter } from "../dashboards/adapter.js";
import { monitorAdapter } from "../monitors/adapter.js";
import { logMetricAdapter } from "../log-metrics/adapter.js";
import { syntheticTestAdapter } from "../synthetic-tests/adapter.js";
import { syntheticSuiteAdapter } from "../synthetic-suites/adapter.js";

describe("buildDatadogWebUrl", () => {
  test("serves plain sites from the app host", () => {
    assert.equal(
      buildDatadogWebUrl("datadoghq.com", "/x"),
      "https://app.datadoghq.com/x"
    );
    assert.equal(
      buildDatadogWebUrl("datadoghq.eu", "/x"),
      "https://app.datadoghq.eu/x"
    );
    assert.equal(
      buildDatadogWebUrl("ddog-gov.com/", "/x"),
      "https://app.ddog-gov.com/x"
    );
  });

  test("uses sites that already have a region subdomain as they are", () => {
    for (const site of [
      "us3.datadoghq.com",
      "us5.datadoghq.com",
      "ap1.datadoghq.com",
    ]) {
      assert.equal(buildDatadogWebUrl(site, "/x"), `https://${site}/x`);
    }
  });
});

describe("Datadog kinds' buildOpenUrl", () => {
  const variables = { DATADOG_SITE: "us3.datadoghq.com" };

  test("point at each kind's page", () => {
    const urlOf = (adapter, id) => {
      return adapter.buildOpenUrl({ id }, variables);
    };

    assert.equal(
      urlOf(dashboardAdapter, "abc-123-xyz"),
      "https://us3.datadoghq.com/dashboard/abc-123-xyz"
    );
    assert.equal(
      urlOf(monitorAdapter, 42),
      "https://us3.datadoghq.com/monitors/42"
    );
    assert.equal(
      urlOf(syntheticTestAdapter, "abc-123-xyz"),
      "https://us3.datadoghq.com/synthetics/details/abc-123-xyz"
    );
    assert.equal(
      urlOf(syntheticSuiteAdapter, "abc-123-xyz"),
      "https://us3.datadoghq.com/synthetics/test-suite/details/abc-123-xyz"
    );
    assert.equal(
      urlOf(logMetricAdapter, "mrt.example count"),
      "https://us3.datadoghq.com/logs/metrics?search=mrt.example%20count"
    );
  });
});
