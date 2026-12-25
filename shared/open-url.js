import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * The command that opens a URL in the default browser, by platform. Run
 * without a shell, so a URL with `&` or quotes is never interpreted. Windows
 * uses rundll32 rather than `cmd /c start`, which would need shell escaping.
 * @type {Record<string, (url: string) => { command: string, args: string[] }>}
 */
const BROWSER_COMMANDS = {
  darwin: (url) => {
    return { command: "open", args: [url] };
  },
  win32: (url) => {
    return {
      command: "rundll32",
      args: ["url.dll,FileProtocolHandler", url],
    };
  },
};

/**
 * Every other platform (Linux, BSDs) follows the freedesktop convention.
 * @param {string} url
 */
const FALLBACK_BROWSER_COMMAND = (url) => {
  return {
    command: "xdg-open",
    args: [url],
  };
};

/**
 * Opens a URL in the system's default browser. The only place that knows
 * about platforms: everything else takes this function as a dependency.
 *
 * @param {string} url
 * @param {{ platform?: string,
 *   run?: (command: string, args: string[]) => Promise<unknown> }} [options]
 *   `platform` and `run` default to the current platform and a real process
 *   launch, and exist so tests never open a browser.
 * @returns {Promise<void>}
 * @throws {Error} When the launch command fails or isn't installed.
 */
export async function openUrl(
  url,
  { platform = process.platform, run = execFileAsync } = {}
) {
  const { command, args } = (
    BROWSER_COMMANDS[platform] ?? FALLBACK_BROWSER_COMMAND
  )(url);

  await run(command, args);
}
