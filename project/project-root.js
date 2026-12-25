import { existsSync } from "node:fs";
import path from "node:path";
import {
  AUTO_COMMIT_VALUES,
  AUTO_COMMIT_VARIABLE,
  PROJECT_ENV_FILE_NAME,
  USER_ENV_PATH,
  readProjectEnvironment,
} from "../shared/config.js";
import { listProjectSettings } from "./project-env.js";
import { TOOLS } from "./tools.js";

/**
 * Checks that the folder is a tank project root, so a command never writes
 * artifacts somewhere else (e.g. inside a tool's folder): it must have a
 * tank.env, and that file must only set tank's project settings and the
 * tools' domain settings, since it's committed.
 *
 * @param {string} rootDir
 * @throws {Error} When the folder isn't a project root, or its tank.env
 *   sets anything else, or an invalid auto-commit value.
 */
export function assertProjectRoot(rootDir) {
  if (!existsSync(path.join(rootDir, PROJECT_ENV_FILE_NAME))) {
    throw new Error(
      `Not a tank project: ${rootDir} has no ${PROJECT_ENV_FILE_NAME}. ` +
        'Run tank from the project root, or run "tank init" to make this folder one.'
    );
  }

  const settingNames = listProjectSettings(TOOLS).map((setting) => {
    return setting.name;
  });
  const projectEnvironment = readProjectEnvironment(rootDir);
  const unknownNames = Object.keys(projectEnvironment).filter((name) => {
    return !settingNames.includes(name);
  });

  if (unknownNames.length > 0) {
    throw new Error(
      `${PROJECT_ENV_FILE_NAME} sets ${unknownNames.join(", ")}, but it only holds ` +
        `project settings (${settingNames.join(", ")}), since it's committed. ` +
        `Credentials go in ${USER_ENV_PATH}.`
    );
  }

  const autoCommit = projectEnvironment[AUTO_COMMIT_VARIABLE];

  if (autoCommit !== undefined && !AUTO_COMMIT_VALUES.includes(autoCommit)) {
    throw new Error(
      `${PROJECT_ENV_FILE_NAME} sets ${AUTO_COMMIT_VARIABLE}=${autoCommit}, but it only takes true or false.`
    );
  }
}
