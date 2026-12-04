# Key files

Moved out of the root [`CLAUDE.md`](../../CLAUDE.md) so it is not loaded into every session; the rules stay there, the reference lives here. Paths are relative to the repository root.

- `.claude-plugin/marketplace.json` — marketplace manifest (single `marvin` plugin)
- `plugins/marvin/.claude-plugin/plugin.json` — plugin manifest
- `plugins/marvin/.mcp.json` — MCP server registration (the slash prefix lives here)
- `plugins/marvin/mcp/server/src/prompts/index.ts` — the 67 prompt registrations
- `packages/marvin-mcp-shared/` — shared TypeScript library consumed by the server
- `docs/adr/0001-single-plugin-consolidation.md` — current architecture decision
- `docs/adr/0002-tool-backed-verification.md` — `verify` gate moved from prose to a tool
- `docs/adr/0003-tool-backed-dor.md` — Definition-of-Ready moved from prose to the `spec` tool
- `docs/adr/0007-marvin-working-directory.md` — the unified `.marvin/` working-directory convention
- `docs/adr/0008-mcp-door-resource-resolution.md` — the MCP door resolves `skills/...` resource paths; per-resource delegation convention
- `docs/adr/0013-self-contained-server-bundle.md` — why `dist/server.js` is bundled and committed
- `docs/adr/0014-distribution-release-model.md` — git-tag → GitHub Release; no npm publish
- `docs/adr/0020-debugger-agent.md` — root-cause analysis as the `marvin-debugger` agent
- `docs/adr/0021-lessons-feedback-loop.md` — the tool-backed `.marvin/memory/` lessons feedback loop
- `docs/adr/0023-pr-command-family.md` — the unified `pr-*` PR lifecycle (create / review / resolve / merge)
- `docs/adr/0024-mcp-apps-widget-architecture.md` — MCP Apps widget layer: data-first staging + shared `contracts/` data schemas
- `docs/adr/0025-kanban-board-only.md` — kanban goes board-only; git ops fold into the `commit`/`pr-create` skills, `link-pr` captures the PR URL
- `docs/adr/0026-configurable-status-model.md` — statuses are project data (`.marvin/config.json` `statuses`), lifecycle commands are role-driven, contracts carry `{key, role}` + role roll-ups
- `docs/adr/0027-tool-backed-adr-lifecycle.md` — the `adr` tool + `adr-*` surface: host-adaptive corpus, dual-style parser, human-gated accept/supersede/sync
- `docs/adr/0028-lessons-hygiene-and-recall-expansion.md` — lessons v2: `stats`/`prune` hygiene surface, near-duplicate guard on `add`, wider recall/capture wiring
- `docs/adr/0029-refactoring-command-family.md` — the `refactor-*` family: read → plan → apply split, findings registers under `.marvin/refactor/`, verify-gated apply rails
- `docs/adr/0030-toolbox-dashboard-and-usage-log.md` — the `dashboard` tool (whole-toolbox report, extended `DashboardState`) + the local self-ignoring `.marvin/usage/` events log (implemented by WP7)
- `docs/adr/0031-track-command-group-rename.md` — the `kanban-*` group renamed to `track-*`; the artifact is the "board" (`.marvin/track/`, `board_counts`), accepted ADRs keep the old name as history
- `docs/adr/0032-track-surface-reduction.md` — the track surface reduced 14 → 7 prompts (`track-new`, routing `track-list`/`track-move`); tools, actions, and widget bindings unchanged
- `docs/adr/0033-report-export.md` — report export is template-only: Claude fills the shipped print template (`skills/report-export/references/`, `.mvroot`-locked by `export-template.test.ts`); no export code in the server
- `packages/marvin-widgets/` — the React browser workspace for MCP Apps `ui://` widgets (ADR-0024); builds committed self-contained HTML to `plugins/marvin/widgets/`
- `plugins/marvin/mcp/server/src/resources/widgets.ts` — server-side `ui://` widget `ResourceDef`s (no ext-apps import)
- `scripts/lint-manifests.mjs` — manifest + structure linter
- `scripts/verify-dist.mjs` — committed-dist freshness guard
- `scripts/verify-widgets.mjs` — committed widget-HTML freshness + self-contained guard (ADR-0024)
- `.github/workflows/validate-plugins.yml` — CI pipeline
