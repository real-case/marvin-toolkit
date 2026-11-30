# Development loop: drift guards, gates, local testing

Moved out of the root [`CLAUDE.md`](../../CLAUDE.md) so it is not loaded into every session; the rules stay there, the reference lives here. Paths are relative to the repository root.

## Drift guards and committable builds

CI (`.github/workflows/validate-plugins.yml`) runs the same checks plus ESLint, Prettier, and a stdio smoke-test that sends `initialize` to the server and verifies a valid response (`serverInfo.name == "marvin"`).

Both drift guards take their baseline from `git show HEAD:<path>`, never from the working tree
(`scripts/lib/committed-artifact.mjs`). They rebuild the artifact in place, and so does the build
step that precedes them in CI, so a working-tree baseline would leave them comparing a fresh build
against itself — which it did, until a bundle built inside a git worktree reached `dev` past two
green guard steps. The consequence for local use: they judge **what is committed**, so a rebuilt
artifact you have not staged yet is reported as out of sync (`git add` it). `npm run test` covers
them through the root `test/` suite, which runs after the workspace suites.

Whether a build is committable turns on the checkout having its own installed `node_modules`, not
on it being a worktree. `git worktree add` gives you one with none, so `@marvin-toolkit/*` resolves
by walking up past the checkout and esbuild bakes that longer relative depth into every module-path
comment in `dist/server.js`: functionally identical, byte-different. `tsup.config.ts` warns when it
sees no `node_modules` in the checkout; that warning means run `npm install` here, or rebuild in the
main checkout, before committing. A worktree that has been installed into builds a committable
bundle. Settle it either way without touching the committed artifact, which `verify-dist` cannot do
because it rebuilds in place:

```shell
TMP=$(mktemp -d)
npm run build -w @marvin-toolkit/server -- --out-dir "$TMP"
diff <(git show HEAD:plugins/marvin/mcp/server/dist/server.js) "$TMP/server.js"
```

Only intended lines differ, so build here and commit. Hundreds of `../../../../node_modules` comment
lines differ, so use the main checkout.

## This repository's gates and single-test command

The repository commits its own `.marvin/config.json` (plan Task 19), and every marvin tool reads
it, so `/marvin:task-verify` here runs the configured gates: `test` (which rebuilds the shared
library and the server bundle, then runs `npm run test:fast`), `lint`, `build`, and seven extras
that mirror CI (`lint:skills`, `lint:manifests`, `lint:docs`, `format:check`, `eval:self-test`,
`eval:trigger`, `smoke`). Three consequences follow.

- The `test` gate is the fast set, not `npm test`. The root `test:fast` runs the shared library,
  widget, site and root suites whole and the server suite through `npm run test:fast -w
  @marvin-toolkit/server`, which is `plugins/marvin/mcp/server/scripts/test-fast.mjs`: every
  `test/*.test.mjs` except the ten named in its `SLOW` list. Those ten spawn git, `node -e`
  supervisors, whole `node --test` red runs or the server itself per test, and measured alone on
  2026-10-18 they took 17–152 s each, 713 of the server suite's 802 sequential seconds (the
  numbers are in the script's header); with them, the autopilot's `test` gate on this repository
  took 33 minutes per executor iteration, and concurrency cannot help because the longest file is
  the critical path. `npm test` is unchanged and CI runs it on every push, so a pull request is
  still judged by the whole suite; the fast gate is what runs between commits.
  `test/test-fast.test.mjs` pins the list to the tree: a `SLOW` entry that names no file fails the
  run rather than running everything. Add a file to `SLOW` when it measures above about 15 s alone.

- Verify with `execution: "sequential"`. In parallel the `test` and `build` gates both rewrite
  `plugins/marvin/mcp/server/dist/` (tsup cleans its output first) while e2e tests spawn
  `dist/server.js`, which fails tests the change never touched.
- The drift guards are not gates. `verify-dist` and `verify-widgets` compare with `HEAD`, so before
  a commit they fail on a correct rebuild. Run them after committing; CI runs them on every push.

One test file runs with `node scripts/test-one.mjs <file>`, which is `gates.test_one`: an
acceptance oracle, the autopilot seal stage and the pipeline verifier all resolve a `kind: test`
criterion to it. It runs the file under the runner, and from the directory, of the workspace that
owns it: `node --test` for a top-level `test/*.test.mjs` of the root, the server, the shared
library or the site, and vitest for a widget `src/**/*.test.{ts,tsx}`. It rebuilds the shared
library first for that library's importers (server, shared-library and widget tests, which reach
its git-ignored `dist/`), and exits 127 ("nothing ran") for any other path. A
site e2e spec is refused, because Playwright needs a fresh site build and port 4321, which a
running dev server takes over; a criterion it proves carries its own `oracle.run` or is a
`kind: command` oracle.

Under npm 11, `npx --no <tool> --flag` passes `--flag` to npm rather than to the tool, so
`npx --no prettier --write <file>` writes nothing. Put `--` after `--no`:
`npx --no -- prettier --write <file>`.

## Testing unreleased changes in a locally installed plugin

A local install (a symlink at `~/.claude/skills/<name>` → `plugins/marvin`) serves build
artefacts, not sources: `mcp/server/dist/server.js` and `widgets/*.html`. Only `SKILL.md`
bodies are live. `npm run dev:plugin` rebuilds all three workspaces the plugin serves, in
dependency order (`mcp-shared` → `widgets` → `server`); a new `dist/server.js` needs a
session restart, while a rebuilt widget document is picked up on the host's next
`resources/read`. While iterating on one widget,
`npm run build:watch -w @marvin-toolkit/widgets -- <name>` keeps its committed HTML current.

`npm run dev:watch` is the standing loop that removes the manual step. It watches the three
source trees plus every file a build actually reads without living under `src` — each
workspace's compiler or bundler config, the `tsconfig.base.json` they extend, and each
workspace's `package.json` — then maps each change to the smallest set of workspaces that can
be affected and reruns their existing build scripts. A change under one widget's directory
rebuilds that widget alone (≈1 s); shared widget code rebuilds all ten (≈5 s); a shared-package
change rebuilds every consumer. Test and story files build nothing. Changes are coalesced. A
failed build aborts the rest of that pass — like `dev:plugin`'s `&&` chain, so nothing is built
against an artefact the failed step did not update — but never stops the watch itself, and the
session-restart notice is printed only for a `dist/server.js` that was actually produced. Run it
in a checkout that has its own `node_modules`: without one the bundle is byte-different and not
committable, as above. `npm run dev:watch -- --dry-run` prints the plan and the current watch counts without
building anything, which is the list to consult rather than one written out here.

## Manually driving a tool

To exercise a tool over stdio without a rich MCP host (the same JSON-RPC
conversation the e2e tests drive), use the dev driver after `npm run build`:

```shell
node scripts/mcp-call.mjs --list                              # enumerate registered tools
node scripts/mcp-call.mjs handoff '{"action":"list"}'         # call a tool; prints text + structuredContent
MARVIN_HANDOFF_DIR=/tmp/fix node scripts/mcp-call.mjs handoff '{"action":"list"}'   # point storage at a fixture
node scripts/mcp-call.mjs task '{"action":"create","type":"bug"}' --accept '{"title":"demo"}'  # drive an elicitation
node scripts/mcp-call.mjs verify '{"action":"run"}' --timeout 1800000   # widen the budget for a slow tool
```

The whole exchange is bounded by one budget: `--timeout <ms>` beats
`MARVIN_MCP_CALL_TIMEOUT_MS` beats a default of 900000 (15 minutes). The default is
generous because `verify` shells out to the project's real gates and takes minutes;
nothing is lost by it, because a server that crashes on startup is reported the moment
it exits rather than at the end of the budget.
