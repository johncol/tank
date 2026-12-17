import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { openUrl } from "../open-url.js";

describe("openUrl", () => {
  const url = "https://example.com/a?b=1&c=2";

  async function commandFor(platform) {
    const calls = [];

    await openUrl(url, {
      platform,
      run: async (command, args) => {
        calls.push({ command, args });
      },
    });

    return calls;
  }

  test("uses each platform's launcher, passing the URL as one argument", async () => {
    assert.deepEqual(await commandFor("darwin"), [
      { command: "open", args: [url] },
    ]);
    assert.deepEqual(await commandFor("win32"), [
      { command: "rundll32", args: ["url.dll,FileProtocolHandler", url] },
    ]);
    assert.deepEqual(await commandFor("linux"), [
      { command: "xdg-open", args: [url] },
    ]);
  });

  test("lets a failed launch reject", async () => {
    await assert.rejects(
      openUrl(url, {
        platform: "linux",
        run: async () => {
          throw new Error("spawn xdg-open ENOENT");
        },
      }),
      /ENOENT/
    );
  });
});
