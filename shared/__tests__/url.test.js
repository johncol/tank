import test from "node:test";
import assert from "node:assert/strict";
import { trimTrailingSlashes } from "../url.js";

test("trimTrailingSlashes removes every trailing slash and keeps the rest", () => {
  assert.equal(
    trimTrailingSlashes("https://a.atlassian.net//"),
    "https://a.atlassian.net"
  );
  assert.equal(trimTrailingSlashes("datadoghq.com"), "datadoghq.com");
});
