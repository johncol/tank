import { after, before } from "node:test";

/**
 * Isolates git from the user's config (identity, signing, hooks), so
 * commits work the same on every machine.
 */
const GIT_ENVIRONMENT = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Tank Test",
  GIT_AUTHOR_EMAIL: "tank-test@example.com",
  GIT_COMMITTER_NAME: "Tank Test",
  GIT_COMMITTER_EMAIL: "tank-test@example.com",
};

/** Sets the isolated git environment for the calling test file. */
export function useIsolatedGit() {
  let previousEnvironment;

  before(() => {
    previousEnvironment = Object.fromEntries(
      Object.keys(GIT_ENVIRONMENT).map((name) => {
        return [name, process.env[name]];
      })
    );
    Object.assign(process.env, GIT_ENVIRONMENT);
  });

  after(() => {
    for (const [name, value] of Object.entries(previousEnvironment)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });
}
