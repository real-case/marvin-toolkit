# Marvin

> Claude Code toolkit for those who don't panic.

[![CI](https://github.com/real-case/marvin-toolkit/actions/workflows/validate-plugins.yml/badge.svg)](https://github.com/real-case/marvin-toolkit/actions/workflows/validate-plugins.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 22](https://img.shields.io/badge/node-%3E%3D22-brightgreen.svg)](https://nodejs.org)

Marvin is a [Claude Code](https://docs.anthropic.com/en/docs/claude-code) plugin that
packages the whole development lifecycle as **one plugin, one MCP server, and one slash
prefix** — `/marvin:`. Install it and you get structured, repeatable workflows for
committing, reviewing, securing, documenting, and shipping code, all inside Claude Code.
Under the hood it ships **68 prompts, 18 MCP tools, 16 agents, and 10 interactive widgets**
across nine command groups, built on a TypeScript MCP server that runs on Node.js 20 or
later.

## Call it your way

Each workflow is authored once at `plugins/marvin/skills/<command>/SKILL.md`, and three
independent entry points reach the same body:

1. **Chat.** Describe what you want — `commit my changes`, `сделай коммит` — and Claude Code matches the skill by its frontmatter description.
2. **Markdown slash command.** Type the terse form, such as `/commit` or `/sec-scan`.
3. **MCP prompt.** Type the namespaced form, such as `/marvin:commit`, served by the bundled server.

Pick whichever feels right; they all run the same skill. The
[architecture tour](./docs/architecture.md) explains how the three entry points resolve, with
diagrams.

## Install

Run these two commands inside Claude Code:

```shell
/plugin marketplace add real-case/marvin-toolkit
/plugin install marvin@marvin-toolkit
```

The plugin registers one MCP server named `marvin`, and its commands appear as
`/marvin:<group>-<command>`. No clone or build step is needed, because the server ships
bundled.

**Installing also lets Marvin block a shell command.** Two hooks arrive with the plugin and
are armed with no enablement step: one refuses a commit that skips your local gates
(`git commit --no-verify`) and a force-push or deletion aimed at a protected branch, the
other refuses a commit whose added lines carry a credential-shaped string. Everything else
runs untouched — a quoted `--no-verify` in a commit message is not a match, a dry-run push
is never blocked, and any internal error allows the command rather than blocking it. To turn
them off, set `"hooks": { "enabled": false }` in `.marvin/config.json`, or export
`MARVIN_HOOKS_DISABLED=1` for one session. The
[configuration reference](./docs/configuration.md#hooks) has the details.

## Documentation

- **[Getting started](./docs/getting-started.md)** — install the plugin, then run the guided `/marvin:onboard` walkthrough.
- **[Usage guide](./docs/usage.md)** — worked walkthroughs for committing, the task pipeline, the task board, security, and refactoring.
- **[Configuration](./docs/configuration.md)** — the `.marvin/` working directory, `.marvin/config.json`, and the `MARVIN_*` environment variables.
- **[Command reference](./docs/commands.md)** — every `/marvin:` command with a synopsis and the phrases that invoke it.
- **[Architecture](./docs/architecture.md)** — how the plugin is built, with diagrams.

## The command groups

Commands follow the pattern `/marvin:<group>-<command>`, and singletons stay bare. The 65
prompts divide into ten groups:

| Group | Purpose | Count |
|-------|---------|-------|
| _(bare)_ | Core developer tools | 18 |
| `adr-*` | ADR lifecycle | 6 |
| `pr-*` | Pull-request operations | 4 |
| `plan-*` | Implementation plans for large features | 1 |
| `task-*` | Spec-driven task pipeline | 7 |
| `sec-*` | Security scanners | 11 |
| `refactor-*` | Code-health family (read, plan, apply) | 4 |
| `audit-*` | Formal project audit (plan, run one, consolidate) | 3 |
| `hunt-*` | Bug hunter (find, challenge, prove, triage) | 4 |
| `track-*` | Lightweight task tracker | 7 |

The tables below give a one-line synopsis per command. The
[command reference](./docs/commands.md) adds the natural-language phrases that invoke each
one from chat.

### Core developer tools

These are language-agnostic and used by every engineer. 👤 = human-run: the model never
auto-triggers these, you invoke them yourself.

| Command | Description |
|---------|-------------|
| `/marvin:onboard` | Guided first session in this project — every write behind an explicit yes. |
| `/marvin:commit` | Draft a Conventional Commits message with sensitive-file detection. |
| `/marvin:debug` | Systematic root-cause analysis with hypotheses. |
| `/marvin:adr` | Draft an Architecture Decision Record; drafts land `proposed`. |
| `/marvin:changelog` | Generate a changelog from git history. |
| `/marvin:readme` | Generate or update `README.md` from codebase analysis. |
| `/marvin:migration-plan` 👤 | Plan a migration with risks and a rollback strategy. |
| `/marvin:explain` | Explain code, architecture, and execution flow. |
| `/marvin:docs-search` | Search and synthesize the project documentation. |
| `/marvin:handoff` | Capture the session context into `.marvin/handoff/` to continue later. |
| `/marvin:handoff-list` | List the session-continuation handoff documents, newest first. |
| `/marvin:lessons` | Browse the lessons-learned store — search, add, stats, and prune. |
| `/marvin:help` | Show the project dashboard and the full command index. |
| `/marvin:dashboard` | Report the whole-toolbox state at a glance. |
| `/marvin:reports` | Browse every generated `.marvin/` report, newest first, with freshness. |
| `/marvin:report-export` | Export a report to PDF, print-ready HTML, or a Markdown digest ([ADR-0033](./docs/adr/0033-report-export.md)). |
| `/marvin:widget-preview` | Open a widget as a rendered panel with this project's data, on any host ([ADR-0034](./docs/adr/0034-widget-preview-door.md)). |
| `/marvin:autopilot` | Deliver a task to a merge-ready PR through the autonomous pipeline; this session only answers its judgments. |

The `marvin-guide`, `marvin-researcher`, and `marvin-debugger` agents support these
commands. The plugin registers no external MCP server. `marvin-researcher` can use
`context7` for library docs and `gitmcp` for GitHub repository docs once you add them
([how](./docs/configuration.md#external-mcp-servers)).

### ADR lifecycle — `adr-*`

These wrap the full decision-record lifecycle around the bare `/marvin:adr` create command
([ADR-0027](./docs/adr/0027-tool-backed-adr-lifecycle.md)). Ratification, rollback, and
project-memory sync are reserved for a person, marked below with 👤.

| Command | Description |
|---------|-------------|
| `/marvin:adr-review` | Deeply review one `proposed` record and return a verdict. |
| `/marvin:adr-accept` 👤 | Ratify `proposed` to `accepted` through the readiness gate. |
| `/marvin:adr-audit` | Lint the corpus read-only, with remediation guidance. |
| `/marvin:adr-coverage` | Analyze gaps between recorded decisions and the actual stack. |
| `/marvin:adr-supersede` 👤 | Roll a decision back through a paired successor record. |
| `/marvin:adr-sync` 👤 | Regenerate the accepted-decisions digest in `CLAUDE.md`. |

### Pull-request lifecycle — `pr-*`

These cover the pull request from open to merge.

| Command | Description |
|---------|-------------|
| `/marvin:pr-create` | Open a PR with a structured description and pre-flight checks. |
| `/marvin:pr-review` | Review a PR and post severity-tagged inline comments. |
| `/marvin:pr-resolve` | Work through unresolved review threads — fix, push, reply, resolve. |
| `/marvin:pr-merge` | Merge a PR, then check out the base branch and pull. |

### Implementation plans — `plan-*`

A plan sits above the task pipeline: it holds what several specs and pull requests share for a
large feature, and every one of its tasks becomes one spec and one PR
([ADR-0063](./docs/adr/0063-plan-command-family.md)). Creating a plan starts no work.

| Command | Description |
|---------|-------------|
| `/marvin:plan-create` | Plan a large feature: questions, options, challenged decisions, phases of one-PR tasks, review. Stops at approval. |
| `/marvin:plan-status` | Every plan with its stage and progress, or one plan's tasks with their cards, specs and PRs. |
| `/marvin:plan-next` | Start the next ready task: a card, a plan brief, then `task-start` or the autopilot. |
| `/marvin:plan-retro` | Close a phase or the plan: compare with what shipped, write process lessons. |

The `marvin-plan-critic` and `marvin-plan-challenger` agents support `plan-create`.

### Spec-driven task pipeline — `task-*`

These separate the human decisions in a spec from the automated execution that follows.

| Command | Description |
|---------|-------------|
| `/marvin:task-start` | Co-create a spec through a dialogue, then a Definition-of-Ready gate. |
| `/marvin:task-implement` | Execute a ready spec in the current session. |
| `/marvin:task-verify` | Run the quality gates with stack auto-detection. |
| `/marvin:task-deliver` | Commit and open a PR, gated on verification passing. |
| `/marvin:task-summary` | Aggregate a finished task into one delivery summary. |
| `/marvin:task-metrics` | Aggregate the per-task metrics series — time, quality and rework — or show one task's record in full. |
| `/marvin:task-audit` | Lint the spec corpus for consistency; read-only, with remediation notes. |

The `marvin-tm-writer`, `marvin-tm-executor`, `marvin-tm-spec-critic`,
`marvin-tm-diff-critic`, and `marvin-tm-review-fixer` agents support this pipeline.

### Security scanners — `sec-*`

These cover OWASP-aligned scanning, threat modeling, and remediation.

| Command | Description |
|---------|-------------|
| `/marvin:sec-scan` | Run a comprehensive OWASP Top 10:2025 audit. |
| `/marvin:sec-secrets` | Scan for leaked secrets across code, config, and git history. |
| `/marvin:sec-deps` | Audit dependencies for CVEs, license risks, and maintenance health. |
| `/marvin:sec-gate` | Run a fast, diff-scoped pre-commit security check. |
| `/marvin:sec-threat-model` | Build a STRIDE threat model for a feature or system. |
| `/marvin:sec-iac` | Review Infrastructure-as-Code across Terraform, Kubernetes, and Docker. |
| `/marvin:sec-ci` | Audit CI/CD pipelines for supply-chain risks. |
| `/marvin:sec-fix` | Generate and verify a tested patch for a vulnerability. |
| `/marvin:sec-compliance` | Check code against OWASP ASVS at L1, L2, or L3. |
| `/marvin:sec-pentest` | Generate an application-specific penetration-testing checklist. |
| `/marvin:sec-report` | List the structured scanner findings by severity. |

The `marvin-auditor` agent supports these commands.

### Refactoring — `refactor-*`

These form the code-health family ([ADR-0029](./docs/adr/0029-refactoring-command-family.md)),
split by mutation into read, plan, and apply.

| Command | Description |
|---------|-------------|
| `/marvin:refactor-audit` | Run a whole-project structural audit into a findings register. |
| `/marvin:refactor-smells` | Scan a path, module, or diff for smells and anti-patterns. |
| `/marvin:refactor-plan` | Sequence selected findings into small, risk-annotated steps. |
| `/marvin:refactor-apply` | Execute one behavior-preserving step behind the verify gate. |

The `marvin-refactor-auditor` agent supports these commands.

### Bug hunter — `hunt-*`

The bug hunter finds defects a user would hit, challenges each claim with independent
reviewers, and proves bugs with a reproducing test before they count
([ADR-0053](./docs/adr/0053-hunt-command-family.md)). This release is detect-only: it records
findings in a ledger under `.marvin/hunt/` and never fixes them
([ADR-0054](./docs/adr/0054-hunt-ledger-and-flow-map.md)).

| Command | Description |
|---------|-------------|
| `/marvin:hunt-init` | Set up the hunter: scope, severity floors, budgets, detect-only authority. |
| `/marvin:hunt-code` | Hunt defects in code, challenge each claim, prove bugs with a failing test. |
| `/marvin:hunt-triage` | Deduplicate and rank the ledger, re-verify stale findings, write a report. |
| `/marvin:hunt-status` | Open findings by status, recent runs, and file coverage. |

The `marvin-hunt-cartographer`, `marvin-hunt-hunter`, `marvin-hunt-skeptic`, and
`marvin-hunt-referee` agents support these commands.

### Task tracker — `track-*`

These drive a lightweight per-project board with interactive forms
([ADR-0025](./docs/adr/0025-kanban-board-only.md)). New tasks branch off following the
convention `<type-prefix>/<seq>[-<tracker>]--<slug>`, and committing or opening a PR for a
board task goes through the board-aware `/marvin:commit` and `/marvin:pr-create`, which
pick up the linked task automatically.

| Command | Description |
|---------|-------------|
| `/marvin:track-menu` | Open the main menu — every board action, including `link-pr` and `archive`. |
| `/marvin:track-new` | Create a task — bug, feature, chore, or spike. |
| `/marvin:track-list` | List the board: all tasks by status, the work-in-progress view, or the tracked tasks linking out. |
| `/marvin:track-show` | Show one task in full. |
| `/marvin:track-start` | Pick a todo task, branch off, and mark it in progress. |
| `/marvin:track-move` | Move a task — to review, done, or any configured status. |
| `/marvin:track-config` | Show or edit the board configuration. |

The board dashboard and command reference stay one call away as `/marvin:help track`
([ADR-0032](./docs/adr/0032-track-surface-reduction.md) records the seven-command
surface).

Statuses are project data ([ADR-0026](./docs/adr/0026-configurable-status-model.md)):
configure your tracker's vocabulary through `/marvin:track-config`, and the lifecycle
commands drive it by role. The [configuration reference](./docs/configuration.md) documents
every setting.

## Interactive widgets

On an MCP host that supports the Apps widget layer, ten widgets render an interactive
panel in addition to the text output
([ADR-0024](./docs/adr/0024-mcp-apps-widget-architecture.md)). The panel is additive, so a
text-only host shows the same information as text and no command depends on a rich host.
The widget-backed commands are `/marvin:track-list` (which fronts both the board list and
the tracked link-out view), `/marvin:track-show`, `/marvin:task-summary`,
`/marvin:sec-report`, `/marvin:handoff-list`, `/marvin:dashboard`, `/marvin:help`, and
`/marvin:reports`, and `/marvin:autopilot` shows its run as a status card at least every five
minutes ([ADR-0051](./docs/adr/0051-periodic-autopilot-status-card.md)).

## Development lifecycle

The core, `pr-*`, and `sec-*` commands map onto the everyday flow from planning a change to
shipping it.

```mermaid
flowchart LR
  Plan --> Code --> Review --> Secure --> Document --> Ship
```

| Phase | Commands |
|-------|----------|
| Plan | `adr`, `migration-plan` |
| Code | `debug`, `explain`, `docs-search`, `refactor-*` |
| Review | `pr-review`, `refactor-smells` |
| Secure | `sec-scan`, `sec-secrets`, `sec-deps`, `sec-gate` |
| Document | `readme`, `changelog` |
| Ship | `commit`, `pr-create`, `pr-resolve`, `pr-merge` |

Layer the `track-*` tracker on top of any of these for day-to-day tracking, and run
`/marvin:dashboard` to see the whole toolbox's state at a glance.

## Architecture decisions

Decisions with long-lived consequences are recorded as ADRs under
[docs/adr/](./docs/adr/). The two pre-consolidation ADRs, covering the source format and
the MCP-first stance, were retired in the publication cut, and their still-relevant
rationale is folded into 0001, 0013, and 0018.

| ADR | Decision | Status |
|-----|----------|--------|
| [0001](./docs/adr/0001-single-plugin-consolidation.md) | Single-plugin consolidation under one `/marvin:` prefix | Accepted |
| [0002](./docs/adr/0002-tool-backed-verification.md) | Tool-backed verification gate | Accepted |
| [0003](./docs/adr/0003-tool-backed-dor.md) | Tool-backed Definition-of-Ready gate | Accepted |
| [0004](./docs/adr/0004-traceable-spec-contract.md) | Traceable spec contract and gate reordering | Accepted |
| [0005](./docs/adr/0005-portable-spec-contract.md) | Portable, host-adaptive spec contract | Accepted |
| [0006](./docs/adr/0006-all-subagents-opus.md) | All subagents on Opus; economy via deterministic tools | Superseded by 0057 |
| [0007](./docs/adr/0007-marvin-working-directory.md) | Unified `.marvin/` working directory | Accepted |
| [0008](./docs/adr/0008-mcp-door-resource-resolution.md) | MCP-door plugin-resource resolution | Accepted |
| [0009](./docs/adr/0009-config-first-gate-resolution.md) | Config-first gate resolution for `verify` | Accepted |
| [0010](./docs/adr/0010-tool-backed-contract-seal.md) | Tool-backed contract-seal verification | Accepted |
| [0011](./docs/adr/0011-tool-backed-scope-gate.md) | Tool-backed scope-allowlist gate | Accepted |
| [0012](./docs/adr/0012-tool-backed-delivery-gate.md) | Tool-backed delivery gate | Accepted |
| [0013](./docs/adr/0013-self-contained-server-bundle.md) | Self-contained committed server bundle | Accepted |
| [0014](./docs/adr/0014-distribution-release-model.md) | Distribution and release model (git tag to GitHub Release; no npm) | Accepted |
| [0015](./docs/adr/0015-verify-shell-trust-boundary.md) | `verify` shell-execution trust boundary | Accepted |
| [0016](./docs/adr/0016-bundled-external-mcp-deps.md) | Bundled external MCP dependencies (context7, gitmcp) | Superseded by 0060 |
| [0017](./docs/adr/0017-adversarial-critic-gates.md) | Adversarial critic gates in the task pipeline | Accepted |
| [0018](./docs/adr/0018-three-doors-instrument-taxonomy.md) | Three doors and the instrument taxonomy | Accepted |
| [0019](./docs/adr/0019-branching-and-pr-flow.md) | Branching model: release `main`, integration `dev`, changes via PRs | Accepted |
| [0020](./docs/adr/0020-debugger-agent.md) | Root-cause analysis as the `marvin-debugger` agent | Accepted |
| [0021](./docs/adr/0021-lessons-feedback-loop.md) | Tool-backed lessons-learned feedback loop | Accepted |
| [0022](./docs/adr/0022-numbered-spec-files.md) | Numeric-prefixed spec filenames | Accepted |
| [0023](./docs/adr/0023-pr-command-family.md) | Unified `pr-*` pull-request command family | Accepted |
| [0024](./docs/adr/0024-mcp-apps-widget-architecture.md) | MCP Apps widget layer: data-first staging and shared data contracts | Accepted |
| [0025](./docs/adr/0025-kanban-board-only.md) | Kanban goes board-only; git ops fold into the `commit` and `pr-create` skills | Accepted |
| [0026](./docs/adr/0026-configurable-status-model.md) | Configurable status model: statuses are project data, roles stay closed | Accepted |
| [0027](./docs/adr/0027-tool-backed-adr-lifecycle.md) | Tool-backed ADR lifecycle | Accepted |
| [0028](./docs/adr/0028-lessons-hygiene-and-recall-expansion.md) | Lessons v2: hygiene surface and recall or capture expansion | Accepted |
| [0029](./docs/adr/0029-refactoring-command-family.md) | Refactoring command family: read, plan, apply under hard rails | Accepted |
| [0030](./docs/adr/0030-toolbox-dashboard-and-usage-log.md) | Toolbox dashboard and local usage log | Accepted |
| [0031](./docs/adr/0031-track-command-group-rename.md) | Rename the `kanban-*` command group to `track-*` | Accepted |
| [0032](./docs/adr/0032-track-surface-reduction.md) | Reduce the `track-*` surface to seven commands | Accepted |
| [0033](./docs/adr/0033-report-export.md) | Report export is template-only (Claude fills a shipped print template) | Accepted |
| [0034](./docs/adr/0034-widget-preview-door.md) | A local preview door renders widgets on hosts that cannot | Accepted |
| [0035](./docs/adr/0035-evidence-provenance.md) | A verification is bound to the tree it verified | Accepted |
| [0036](./docs/adr/0036-oracle-execution-and-red-green.md) | Acceptance oracles are executed and journalled, not narrated | Accepted |
| [0037](./docs/adr/0037-spec-corpus-mechanics.md) | Spec corpus mechanics are tool-backed | Accepted |
| [0038](./docs/adr/0038-finding-identity-and-triage.md) | A finding has an identity that survives the next scan | Accepted |
| [0039](./docs/adr/0039-critique-receipts.md) | A critic's verdict is a receipt on disk, not a sentence in a transcript | Accepted |
| [0040](./docs/adr/0040-runtime-enforcement-hooks.md) | Enforcement runs before the call, as a plugin hook | Accepted |
| [0041](./docs/adr/0041-capability-gated-tool-text-for-widget.md) | A widget-bound tool's text is gated on the client's capabilities | Accepted |
| [0042](./docs/adr/0042-bounded-critique-and-serialised-review.md) | Bounded critique, and verification before review | Accepted |
| [0043](./docs/adr/0043-task-workflow-metrics.md) | Task workflow metrics are a committed per-task series, derived at delivery | Accepted |
| [0044](./docs/adr/0044-deterministic-metrics-anchors.md) | The metrics record is written by two gates, not by prose | Accepted |
| [0045](./docs/adr/0045-scope-byproduct-exemptions.md) | By-product files are exempted from a task's scope by project configuration | Accepted |
| [0046](./docs/adr/0046-lean-spec-shape.md) | A spec keeps only the sections a reader uses, and states each fact once | Accepted |
| [0047](./docs/adr/0047-feature-red-phase.md) | A feature records one red phase, and the delivery gate reads it | Accepted |
| [0048](./docs/adr/0048-shell-quoted-test-one-placeholders.md) | A `test_one` placeholder is shell-quoted by marvin, not by the template author | Accepted |
| [0049](./docs/adr/0049-whole-file-reading-of-test-one.md) | The seal stage reads `test_one` for a whole file instead of refusing its per-test parts | Accepted |
| [0050](./docs/adr/0050-per-run-calibration-files.md) | One calibration file per finished run, not one appended log | Accepted |
| [0051](./docs/adr/0051-periodic-autopilot-status-card.md) | The autopilot reports at least every five minutes, as one status card | Accepted |
| [0052](./docs/adr/0052-contract-surface-at-delivery.md) | The delivery gate checks the contract's declared names against the code | Accepted |
| [0053](./docs/adr/0053-hunt-command-family.md) | The bug hunter is a `hunt-*` command family over one deterministic tool | Accepted |
| [0054](./docs/adr/0054-hunt-ledger-and-flow-map.md) | The hunt state is an append-only ledger, a flow map and per-file coverage under `.marvin/hunt/` | Accepted |
| [0055](./docs/adr/0055-autopilot-delivery-requires-a-proof.md) | The autopilot's delivery gate requires a red→green proof or a declared reason why none exists | Accepted |
| [0056](./docs/adr/0056-oracle-red-for-the-right-reason.md) | An oracle run is classified, and only "ran and failed" counts as a red | Accepted |
| [0057](./docs/adr/0057-subagent-model-tiers.md) | Subagents run on Opus only where their judgment is the last check | Accepted |
| [0058](./docs/adr/0058-autopilot-inherited-gate-failures.md) | The autopilot gate does not charge a run with failures its base already has | Accepted |
| [0060](./docs/adr/0060-external-mcp-servers-opt-in.md) | External documentation MCP servers are opt-in | Accepted |
| [0061](./docs/adr/0061-autopilot-children-os-sandbox.md) | Autopilot children run Bash in Claude Code's OS sandbox | Accepted |
| [0062](./docs/adr/0062-critics-converge.md) | Critics that converge: a ledger on re-dispatch, a coverage matrix, one severity rubric | Accepted |
| [0063](./docs/adr/0063-plan-command-family.md) | Implementation plans are a `plan-*` layer above the task pipeline | Accepted |

## Contributing

Contributions are welcome. Every change must pass the same quality gates CI runs:

```shell
npm run lint              # ESLint over the TypeScript source
npm run format:check      # Prettier
npm run lint:manifests    # marketplace and plugin manifest structure
npm run lint:docs         # ADR coverage and working-directory paths
npm run eval:self-test    # trigger-eval harness guard (no network)
npm run eval:trigger      # mock sweep over every trigger dataset
npm run build             # build every workspace
npm run test              # Node.js native test suites
npm run verify-dist       # committed dist/ matches a fresh build
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) for the full setup and workflow, and
[CLAUDE.md](./CLAUDE.md) and [`docs/reference/`](./docs/reference/) for the contributor reference.

## Security

If you find a vulnerability, please report it privately, as described in
[SECURITY.md](./SECURITY.md).

## License

[MIT](./LICENSE) © Yurii Anichkin
