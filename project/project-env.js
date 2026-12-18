import { AUTO_COMMIT_VARIABLE, USER_ENV_PATH } from "../shared/config.js";
import { appendOnNewLine, formatPathFromHome } from "./project-file.js";

/** The user's credentials file, as shown in committed files. */
export const USER_ENV_DISPLAY_PATH = formatPathFromHome(USER_ENV_PATH);

/** The comment "tank init" starts the project's tank.env with. */
export const PROJECT_ENV_HEADER = `# Project settings for tank (e.g. the Confluence space new pages go in).
# This file is committed, so never put credentials here: they go in
# ${USER_ENV_DISPLAY_PATH}.
`;

/**
 * A setting tank.env may hold: tank's own, or a tool's domain setting.
 * @typedef {import("./tools.js").DomainVariable} ProjectSetting
 */

/**
 * The settings tank itself reads from tank.env, whatever the tool.
 * @type {ProjectSetting[]}
 */
const TANK_SETTINGS = [
  {
    name: AUTO_COMMIT_VARIABLE,
    description:
      "Set to true to commit the files every successful sync command changes.",
  },
];

/**
 * Every setting tank.env may hold: tank's own, then each tool's domain
 * settings.
 * @param {import("./tools.js").Tool[]} tools
 * @returns {ProjectSetting[]}
 */
export function listProjectSettings(tools) {
  return [...TANK_SETTINGS, ...tools.flatMap((tool) => tool.domainVariables)];
}

/**
 * Appends every project setting tank.env doesn't mention yet, each after a
 * blank line, as a comment with its description and an empty assignment.
 * A setting counts as mentioned when any line assigns it, even commented
 * out, so a setting the user disabled is never added back.
 *
 * @param {string} content The current tank.env content.
 * @param {import("./tools.js").Tool[]} tools
 * @returns {string} The new content, the same when nothing is missing.
 */
export function appendMissingProjectSettings(content, tools) {
  let updatedContent = content;

  for (const setting of listProjectSettings(tools)) {
    if (!mentionsVariable(updatedContent, setting.name)) {
      updatedContent = appendOnNewLine(
        updatedContent,
        `\n# ${setting.description}\n${setting.name}=\n`
      );
    }
  }

  return updatedContent;
}

/**
 * @param {string} content
 * @param {string} variableName
 * @returns {boolean}
 */
function mentionsVariable(content, variableName) {
  return new RegExp(`^\\s*#?\\s*${variableName}\\s*=`, "m").test(content);
}
