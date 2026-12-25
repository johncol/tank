# Agent instructions

Before finishing any code change in this repo, run:

```
npm test
npm run typecheck
npm run lint
npm run format:check
```

If `format:check` fails, run `npm run format` to auto-fix, then re-check.

Fix any failures before considering the task done.

## TypeScript checking scope

`npm run typecheck` checks the JavaScript through its JSDoc with
`strict: true`, which includes `noImplicitAny`. Give every function parameter
a JSDoc type, unless TypeScript infers it (as in most callbacks).

- Reuse the typedef from the module that owns the shape, such as
  `ManifestEntry` in `shared/manifest.js` or `ActionResult` in
  `shared/actions/results.js`.
- Use an explicit `any` only for data whose shape isn't known here: raw
  Confluence and Datadog API JSON, and the client in the shared engine, which
  serves every tool. The manifest document has a type, `ManifestDocument` in
  `shared/manifest.js`.
- Don't leave a triple backtick unpaired in a JSDoc comment: TypeScript
  ignores the tags after it.
- Tests (`__tests__`) aren't type-checked.

## Sync tool conventions

Every action (`--fetch`, `--pull`, `--push`, `--create`, `--delete`, `--open`) must behave
the same across both tools and every kind of artifact. Before adding or
changing an action, flag, or kind, read `CONVENTIONS.md`, update it
first if the contract needs to change, and make sure the contract tests cover
the change.

- New actions and flags go through `runCli` in `shared/cli.js`, and
  any kind-specific rule is declared as an adapter capability (`actions`,
  `allowsFileName`, `findEntriesByName`, ...), never as a branch on the kind
  in a CLI or in `runCli`.
- A new kind needs an adapter registered in its tool's `kinds`, in
  `<tool>/tool.js` (with its kind flag), and a contract fixture added to
  `FIXTURES` in `shared/__tests__/action-contract-harness.js`. Adapters never
  declare `rootDir`: `runCli` gives them the tool's folder. The adapter declares
  its client type (`AdapterDefinition<Client>`), so its client calls are
  checked.

## Projects and compatibility

tank is used by several projects, and every one runs this working copy. Keep
changes backward compatible with existing projects' files. When a change must
break them, ship an idempotent migration in `project/migrations.js` and a test
for it in the same change, so `tank upgrade` fixes every project.

- A new tool is defined in its own `<tool>/tool.js` (name, kinds, manifest
  header, domain settings, `createClient`) and registered in
  `project/tools.js`, the only place tools are listed: tank's usage text, the managed blocks, and the contract coverage
  test are built from it.
- Anything tank writes into projects (manifest headers, the managed blocks in
  `AGENTS.md` and `README.md`, `tank.env` placeholders) changes only through
  `tank upgrade`.
