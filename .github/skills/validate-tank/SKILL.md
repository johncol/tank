---

name: validate-tank
description: 'Validate tank against real Confluence and Datadog: run every action on temporary resources, using copies of the workspaces the user names, then delete everything. Use when asked to validate tank, run live checks, or test tank with real resources. Needs a hint of which workspace to use for Confluence, for Datadog, or for both.'
argument-hint: 'Which tank workspace to use for Confluence, for Datadog, or for both (path or name), plus any limits'
---

# Validate tank

Check that this copy of tank works against the real services, without changing any existing resource. `CONVENTIONS.md` is the contract: read it first, and judge every result against it.

## Workspaces

The user must say which workspace to use for Confluence, for Datadog, or for both. It can be one workspace for both tools.

- If there's no hint, or it's unclear which tool a workspace is for, ask. Never pick a workspace yourself.
- Check only the tools the user gave a workspace for.
- A hint can be a path or a name. Resolve it to one folder with a `tank.env` and the tool's `sync-manifest.yaml`. If none or several match, ask.
- Creating pages needs `CONFLUENCE_SPACE_ID` and `CONFLUENCE_PARENT_ID` in `tank.env`. If one is empty, ask.

## Safety rules

These hold for the whole run, even when a check fails.

- **Existing resources are read-only.** Only `--fetch` and `--pull` them. You may copy their files to create new resources.
- **Push and delete only what you created,** always with `--id` or `--name`. Never run `--push` without one: it pushes every tracked artifact.
- **Never write in the user's workspaces.** Work in the copies from "Set up".
- **Name everything after the run:** `tank-live-check-<date>-<time>`, called `<run>` below. Add "(temporary, safe to delete)" to titles.
- **Write down each remote ID as soon as you create it,** in a file outside the copies, so you can always clean up.
- **Notify nobody:**
  - Monitors: no tags, no `@` in the message, and a query that can never alert.
  - Synthetic tests: `"status": "paused"`, an empty `message`, and no recipients anywhere else in the file.
  - Dashboards: an empty `notify_list`.
  - Read the org's notification rules (see "Datadog API calls") before creating a monitor, test, or suite. If a rule could match one, don't create it, and report it as not covered.
- **Never print credentials.**

If something goes wrong midway, go straight to "Clean up".

## Set up

1. Run `npm test` in this repo. Stop if it fails.
2. Record `git status --short` and `git rev-parse HEAD` for each workspace.
3. In a temp folder, copy each workspace without its `.git`. Set `TANK_AUTO_COMMIT=false` in the copy's `tank.env`, then run `git init` and commit everything. This is copy **A**, the first user.
4. In A, run `--pull` without `--id` for every kind the workspace tracks. This checks reading existing resources.
   - `skipped` and `success` are both fine: `success` means the workspace was behind.
   - A "local changes" failure is fine if the user has edits they haven't pushed.
5. Commit A, then copy it to **B**, the second user. Changes made in B are remote changes for A.

Run this repo's `bin/tank.js` by its full path, from inside A or B. The `tank` on the `PATH` may be another copy.

## Judging results

Read the JSON summary on stdout, not only the exit code. For each command, compare the exit code, every result's `status`, and the `message` with what you expected. An expected failure must fail for the expected reason.

When a result is a surprise, check your own steps first (file in the wrong folder, invalid edit). If it's still wrong, reproduce it once and report it. Don't fix tank as part of this skill.

## Checks for every kind

Run them in order for a page, a dashboard, a log metric, a monitor, and a synthetic test. "Edit" means a harmless change to the file, such as a description or a paragraph.

| #   | In  | Do                              | Expect                                                      |
| --- | --- | ------------------------------- | ----------------------------------------------------------- |
| 1   | A   | Write the file, then `--create` | `success`                                                   |
| 2   | A   | `--create` again                | Fails: already tracked                                      |
| 3   | A   | `--push`, then `--pull`         | Both `skipped`                                              |
| 4   | A   | Edit, then `--pull`             | Fails: local changes                                        |
| 5   | A   | `--push`                        | `success`                                                   |
| 6   | B   | `--fetch --id`                  | `success`, and the file is identical to A's                 |
| 7   | B   | `--fetch --id` again            | Fails: already tracked                                      |
| 8   | B   | Edit, then `--push`             | `success`                                                   |
| 9   | A   | Edit, then `--push`             | Fails: the remote changed                                   |
| 10  | A   | `--delete`                      | Fails: local changes                                        |
| 11  | A   | `--pull --force`                | `success`, and the file is identical to B's                 |
| 12  | A   | Edit, then `--push`             | `success`                                                   |
| 13  | B   | `--delete`                      | Fails: the remote changed                                   |
| 14  | —   | The kind's extra checks below   |                                                             |
| 15  | A   | `--delete`                      | `success`, and the file, its entry, and the remote are gone |
| 16  | B   | `--pull`, then `--push`         | Both fail: no longer exists                                 |
| 17  | B   | `--delete --force`              | `success`: only untracks                                    |

Use `--id` in some steps and `--name` in others. Run `--open` once per tool before step 15. It opens a browser tab on the user's computer, so say so in the report.

### Page

Start the file with a `# ` title, and include lists, bold, inline code, a table, and a code block. Leave a blank line after the code block.

- `--fetch` of an ID that doesn't exist fails.
- Delete A's local file, then `--pull`: the file is restored.
- Edit B's outdated file, then `--push` fails and `--push --force` succeeds. Then `--pull` in A.
- Add markdown that doesn't survive the conversion (see `NON_ROUND_TRIPPING_MARKDOWN` in `confluence/lib/pages/__tests__/adapter.test.js`): `--push` is refused. Undo it with `--pull --force`.

### Dashboard, log metric, and monitor

- **Dashboard:** copy a tracked one, and change its title.
- **Log metric:** copy a tracked one, name it `tank.live_check.<date>_<time>`, and use a `filter.query` that matches nothing. Changing `compute` is refused on `--push`, even with `--force`.
- **Monitor:** start from this file, and keep the query. Edit only the message.

  ```json
  {
    "name": "<run> (temporary, safe to delete)",
    "type": "metric alert",
    "query": "avg(last_5m):avg:tank.live_check.matches_nothing{*} > 999999",
    "message": "Temporary monitor made while testing tank. Nobody is notified.",
    "tags": [],
    "options": {
      "thresholds": { "critical": 999999 },
      "notify_no_data": false,
      "notify_audit": false,
      "include_tags": false
    }
  }
  ```

If the workspace tracks nothing of a kind, write a minimal file for it.

### Synthetic test and suite

Copy a tracked `api` test into `datadog/synced/synthetics/_no-suite/`, and apply the safety rules to it. Edit `options.tick_every`. Remove its tags. If Datadog rejects it because the org requires some, add only those, with a non-production `env`.

tank can't create suites, so create one with the API call below. Do these checks as step 14 of the synthetic test:

1. A: `--fetch` the suite.
2. A: write a second test in the suite's folder, then `--create --suite=<folder>`. It returns a result for the test and one for the suite, whose file now lists the test.
3. B: `--fetch` the suite. It fetches the second test too.
4. A: `--pull` the suite: `skipped`.
5. A: add the first test to the suite's `tests`, and `--push` the suite. Then `--pull` the first test: its file moves into the suite's folder.
6. B: `--pull` the suite, change `options.alerting_threshold`, and `--push` it.
7. A: `--delete` the second test fails, because the suite changed. `--pull` the suite, and try again: the test is deleted and leaves the suite.
8. A: continue with step 15 for the first test, which leaves the suite too. Then `--delete` the suite.

## Commits and project commands

Do these in B once, for any kind, right before step 15. Push an edit from A before each `--pull`, so there's something to commit.

- Set `TANK_AUTO_COMMIT=true`, and `--pull --id` with `--commit-message`. The commit has that message, and holds only the synced file and the manifest.
- `--pull --id` again without a message. The commit gets the default one. Then set `TANK_AUTO_COMMIT=false`.
- `tank status` reports an edited file as `modified`. Undo the edit.
- `tank upgrade` succeeds.

## Datadog API calls

Run them from this repo's root. They use tank's own client and the user's credentials.

Read the notification rules:

```bash
node --input-type=module -e '
import { datadogTool } from "./datadog/tool.js";
const client = datadogTool.createClient();
const rules = await client.request("/monitor/notification_rule", { apiVersion: "v2" });
for (const { attributes } of rules.data) {
  console.log(attributes.name, JSON.stringify(attributes.filter));
}'
```

Create a suite, and print its ID. Set `RUN` first, and add the tags the org requires:

```bash
RUN="$RUN" node --input-type=module -e '
import { datadogTool } from "./datadog/tool.js";
const attributes = {
  name: `${process.env.RUN} suite (temporary, safe to delete)`,
  type: "suite",
  message: "",
  tags: [],
  tests: [],
  options: { alerting_threshold: 1 },
};
const suite = await datadogTool.createClient().request("/synthetics/suites", {
  method: "POST",
  apiVersion: "v2",
  body: { data: { type: "suites", attributes } },
});
console.log(suite.data.attributes.public_id ?? suite.data.id);'
```

List what's left of any live check. Datadog creates an SLO with each suite, and removes it with the suite:

```bash
node --input-type=module -e '
import { datadogTool } from "./datadog/tool.js";
const client = datadogTool.createClient();
const prefix = "tank-live-check";
const v2 = { apiVersion: "v2" };
const dashboards = await client.listDashboards();
const tests = await client.listSyntheticTests();
const metrics = await client.request("/logs/config/metrics", v2);
const suites = await client.request(`/synthetics/suites/search?query=${prefix}`, v2);
const slos = await client.request(`/slo?query=${prefix}`);
console.log(JSON.stringify({
  dashboards: dashboards.filter(({ title }) => title.includes(prefix)).map(({ id, title }) => [id, title]),
  monitors: (await client.listMonitorsByName(prefix)).map(({ id, name }) => [id, name]),
  tests: tests.filter(({ name }) => name.includes(prefix)).map(({ public_id, name }) => [public_id, name]),
  logMetrics: metrics.data.filter(({ id }) => id.startsWith("tank.live_check")).map(({ id }) => id),
  suites: suites.data.attributes.suites,
  slos: slos.data.map(({ id, name }) => [id, name]),
}, null, 2));'
```

## Clean up

Always do this, even if the run stopped early.

1. Delete every remaining resource you wrote down, with `--delete --id --force` from the copy that tracks it. If neither copy does, `--fetch` it first. Delete suites before tests, so no test is still in one.
2. For Datadog, list what's left. Nothing from this run may remain. If there's something from an earlier run, report it and ask before deleting it.
3. For Confluence, `--fetch` each page you created: it must fail. Deleted pages stay in the space's trash, since tank doesn't purge them.
4. In A, repeat the bulk `--pull`. Everything should be `skipped`. If an artifact changed, check who changed it, and report it.
5. Check that each workspace's `git status` and HEAD match what you recorded.
6. Delete the temp folder, unless something is still not cleaned up.

## Report

- **Result:** whether tank passed, and each mismatch with the command, what you expected, and what happened.
- **Covered:** the actions checked per kind.
- **Not covered:** always bulk `--push`, `browser` tests, and rate-limit retries, unless you saw one. Add anything you skipped, with the reason.
- **Clean-up:** what was deleted, what's in the Confluence trash, open browser tabs, and anything left behind with its ID.
