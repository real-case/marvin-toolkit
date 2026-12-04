# Architecture

Marvin is a Claude Code plugin that packages the whole development lifecycle as
**one plugin, one MCP server, and one slash prefix** — `/marvin:`. It covers core
developer tools, an Architecture Decision Record lifecycle, a spec-driven task
pipeline, security scanners, a code-health refactoring family, a bug hunter, and a
lightweight task tracker, and it ships **67 prompts, 18 MCP tools, 16 agents, and 10
interactive widgets** across nine command groups.

This page is the conceptual tour of how those pieces fit together and why the project
is built the way it is. For the decision history behind each choice, read the
[Architecture Decision Records](./adr/); for the contributor recipes that add a prompt,
a tool, or an agent, read [CLAUDE.md](../CLAUDE.md).

## The primary stack

Everything Marvin ships is built from six kinds of file, all auto-loaded by Claude
Code on `/plugin install`:

- **Skills** are Markdown workflow documents under `skills/<command>/SKILL.md`. They are the source of truth for what each command does.
- **Markdown commands** under `commands/<command>.md` are thin `/<command>` wrappers that delegate to a skill.
- **MCP prompts** are registered by the bundled server and surface each workflow as `/marvin:<command>`.
- **MCP tools** are deterministic TypeScript, each with a zod input schema, used wherever an operation must be exact rather than narrative.
- **Agents** under `agents/*.md` are Claude Code subagents with constrained tool access.
- **Hooks** under `hooks/` are the one exception to "auto-loaded and then inert": two blocking `PreToolUse` guards that the host runs before every `Bash` tool call, armed from the moment the plugin is present. They can refuse a call, and the [configuration reference](./configuration.md#hooks) states what they block and how to turn them off.

The server itself is a TypeScript MCP server that targets Node.js 22 or later. It is
bundled with `tsup` into a single self-contained `dist/server.js` that is committed to
the repository, so installation never runs a build step. The ten widgets are a
separate browser workspace built to committed, self-contained HTML.

## System at a glance

A single `/plugin install` registers the MCP server and auto-discovers the skills,
commands, and agents. Whatever a user invokes — by chat, by a `/<command>`, or by a
`/marvin:<command>` — ultimately resolves to the same skill prose or the same tool.

```mermaid
flowchart TB
  MP["marketplace.json"]
  MP --> PLUGIN

  subgraph PLUGIN["marvin plugin"]
    direction TB
    SKILLS["skills/&lt;command&gt;/SKILL.md<br/>workflow source of truth"]
    CMDS["commands/&lt;command&gt;.md<br/>slash wrappers"]
    SERVER["mcp/server<br/>MCP server, key: marvin"]
    AGENTS["agents/*.md<br/>subagents"]
    WIDGETS["widgets/*.html<br/>ui:// documents"]
    HOOKS["hooks/hooks.json + *.mjs<br/>blocking PreToolUse guards"]
  end

  PLUGIN -->|/plugin install| CC["Claude Code"]
  CC -->|chat prose| SKILLS
  CC -->|/&lt;command&gt;| CMDS
  CC -->|/marvin:&lt;command&gt;| SERVER
  CC -->|Task tool| AGENTS
  CC -->|before every Bash call| HOOKS
  SERVER -->|structuredContent| WIDGETS

  SERVER -.->|reads at request time| SKILLS
  CMDS -.->|delegates to| SKILLS
```

## Command groups

Commands follow the pattern `/marvin:<group>-<command>`, and singletons stay bare. The
67 prompts divide into ten groups. The [command reference](./commands.md) lists every
entry with a synopsis and the phrases that invoke it from chat.

| Group | Purpose | Count |
|-------|---------|-------|
| _(bare)_ | Core developer tools | 18 |
| `adr-*` | ADR lifecycle | 6 |
| `pr-*` | Pull-request operations | 4 |
| `plan-*` | Implementation plans for large features | 3 |
| `task-*` | Spec-driven task pipeline | 7 |
| `sec-*` | Security scanners | 11 |
| `refactor-*` | Code-health family (read, plan, apply) | 4 |
| `audit-*` | Formal project audit (plan, run one, consolidate) | 3 |
| `hunt-*` | Bug hunter (find, challenge, prove, triage) | 4 |
| `track-*` | Lightweight task tracker | 7 |

The `task-*` pipeline and the `track-*` tracker are deliberately separate domains. Reach
for `task-*` when a change is large enough to deserve a written spec, and for `track-*`
when you want fast day-to-day tracking.

## Call it your way

The defining design choice, recorded in [ADR-0001](./adr/0001-single-plugin-consolidation.md),
is that each workflow is authored **once** in a `SKILL.md`, and three independent entry
points reach it. Editing the skill updates all three entry points at once, with no server
rebuild, because two of them read the file at request time and the third rediscovers it
on the next match.

```mermaid
flowchart LR
  A["Chat prose<br/>«сделай коммит»"] -->|"frontmatter match"| S
  B["/commit<br/>markdown command"] -->|"reads at runtime"| S
  C["/marvin:commit<br/>MCP prompt"] -->|"strips frontmatter"| S
  S["skills/commit/SKILL.md<br/>single source of truth"]
```

Each door resolves the skill a different way, but the reader ends up in the same room.

| Door | Surface | How it resolves the skill |
|------|---------|---------------------------|
| Auto-discovery | Chat prose | Claude Code matches the skill's frontmatter `description`. |
| Markdown command | `/commit` | `commands/commit.md` instructs the model to read the skill. |
| MCP prompt | `/marvin:commit` | The server reads the skill, strips its frontmatter, and returns the body. |

The `track-*` group is the deliberate exception. Its 7 prompts (ADR-0032) are thin
tool-invocation wrappers that carry an inline body rather than pointing at a skill, so
only the MCP door exists for them. There is no separate workflow prose to share, because
the work is done by the underlying tools.

## Instrument types

The building blocks split cleanly by role, and the split between prose and code is the
point rather than an accident.

| Instrument | Lives in | Role |
|------------|----------|------|
| Skill | `skills/<command>/SKILL.md` | Source-of-truth workflow prose in Markdown with frontmatter. |
| Markdown command | `commands/<command>.md` | Thin `/<command>` wrapper that delegates to the skill. |
| MCP prompt | `mcp/server/src/prompts/index.ts` | Registers `/marvin:<command>`, either skill-backed or with an inline body. |
| MCP tool | `mcp/server/src/tools/*.ts` | Deterministic TypeScript with a zod schema, used where exactness matters. |
| Agent | `agents/*.md` | A Claude Code subagent with constrained tool access. |
| Widget | `widgets/*.html` | A sandboxed `ui://` document a tool binds for rich hosts. |
| Hook | `hooks/hooks.json` + `hooks/*.mjs` | A blocking `PreToolUse` guard on `Bash`, run by the host before the call rather than by a model that chose it. |

Narrative judgement lives in skills, while anything that must be deterministic lives in a
tool. File CRUD on the board, the verification gate, and the Definition-of-Ready gate are
all tools precisely because their behavior must not vary with phrasing.

## Deterministic tools

Eighteen MCP tools sit behind the prompts, each declaring a zod input schema. They group by
the job they do.

| Tool | Group | Role |
|------|-------|------|
| `task` | Task board | Task CRUD, role-driven transitions, PR-URL capture, archive, and board configuration. |
| `task-detail` | Task board | A single task's fields and body, for the detail widget. |
| `tracker` | Task board | Read-only list of tasks that carry an external tracker id. |
| `help` | Toolbox state | The project dashboard and the registry-derived command index. |
| `dashboard` | Toolbox state | The whole-toolbox status report. |
| `verify` | Task pipeline | The concurrent quality-gate runner that writes `verification.md`. |
| `spec` | Task pipeline | The Definition-of-Ready gate that validates a spec contract, the seal and scope gates around it, the corpus reads that resolve the spec directory, enumerate it, allocate the next ordering number and lint the corpus as a whole, and the progress journal that lets an interrupted intake resume. Eight actions: `dor \| seal \| scope \| next \| list \| audit \| progress \| resume`. |
| `metrics` | Task pipeline | The task-metrics record: `record` appends a live event the session would otherwise lose, `rollup` derives the terminal block at delivery from the artifacts already on disk ([ADR-0043](./adr/0043-task-workflow-metrics.md)). |
| `summary` | Read-side | A finished task's delivery digest. |
| `handoff` | Read-side | The session-continuation handoff documents. |
| `audit` | Read-side | The structured findings the `sec-*` scanners wrote. |
| `report` | Read-side | Every report under `.marvin/` as one set, with freshness, plus the triage roll-up against a stored baseline. |
| `lessons` | Read-side | The team lessons-learned store. |
| `adr` | Decision lifecycle | ADR numbering, corpus parsing, the accept gate, and the managed index. |
| `pipeline` | Autopilot | Read-only: where the `marvin-pipe` CLI and the pipeline's shipped assets are (`paths`), and one run read back (`status`). Runs are driven by the CLI, never by this tool. |
| `autopilot-report` | Autopilot | One periodic status report of a run, written by `marvin-pipe await --report-min`, shown as a card: the widget on a rich host, the same card in Markdown elsewhere ([ADR-0051](./adr/0051-periodic-autopilot-status-card.md)). |
| `hunt` | Bug hunter | The state under `.marvin/hunt/`: runs and their scope, the deterministic hotspot order, the flow map, the append-only findings ledger with fingerprint deduplication, the verification protocol's transitions, coverage, triage and reports ([ADR-0053](./adr/0053-hunt-command-family.md), [ADR-0054](./adr/0054-hunt-ledger-and-flow-map.md)). Never edits source, commits or pushes. |
| `plan` | Implementation plans | `plan.json` under `.marvin/plan/<slug>/`: the requirements, criteria, phases and tasks of a large feature, the shape rules that refuse a broken plan (traceability, dependencies, phase exits), approval, links from each task to its card, spec and pull request, and progress derived from the board and the spec corpus rather than stored ([ADR-0063](./adr/0063-plan-command-family.md)). Never writes `plan.md`, code or cards. |

## Agents

Sixteen subagents handle work that benefits from a fresh context or a constrained toolset.
The read-only and read-mostly agents pin their access with a `tools:` allowlist, which is
what actually enforces their contract, because a subagent that omits `tools:` inherits
every tool.

| Agent | Role |
|-------|------|
| `marvin-guide` | Onboarding and codebase navigation, read-only. |
| `marvin-researcher` | Version-specific documentation lookup. |
| `marvin-debugger` | Root-cause analysis, read-mostly. |
| `marvin-auditor` | Security review, read-only. |
| `marvin-refactor-auditor` | Structural audit and smell verification for the `refactor-*` family, read-only. |
| `marvin-tm-writer` | Conversational spec exploration. |
| `marvin-tm-spec-critic` | Red-team review of a drafted spec, read-only. |
| `marvin-tm-executor` | Headless spec execution in a worktree. |
| `marvin-tm-diff-critic` | Red-team review of a branch or staged diff, read-only. |
| `marvin-tm-review-fixer` | Autonomous resolution of PR review comments. |
| `marvin-hunt-cartographer` | Builds the bug hunter's flow map from code, read-only. |
| `marvin-hunt-hunter` | Hunts one hotspot batch for defects and returns claims, read-only. |
| `marvin-hunt-skeptic` | Tries to disprove one claim, read-only. |
| `marvin-hunt-referee` | Rules between a claim and its rebuttal, read-only. |
| `marvin-plan-critic` | Independent review of an implementation plan, read-only. |
| `marvin-plan-challenger` | Argues against one hard-to-reverse plan decision, read-only. |

## The task pipeline

The `task-*` group separates the decisions a human should make, captured as an immutable
spec, from the execution that follows. Two tool-backed gates and two red-team critics
guard the flow, so a spec cannot advance until it is ready and code cannot ship until it
verifies.

```mermaid
flowchart LR
  TS["task-start<br/>spec dialogue"] --> CRIT["spec-critic<br/>red-team"]
  CRIT --> GATE{"spec gate<br/>DoR, fail-closed"}
  GATE -->|fail| TS
  GATE -->|pass| IMPL["task-implement"]
  IMPL --> VER{"task-verify<br/>tests · lint · types · build"}
  VER -->|red| IMPL
  VER -->|green| DC["diff-critic<br/>red-team"]
  DC --> DEL["task-deliver<br/>commit + PR"]
  DEL --> PR["pr-* family<br/>review · resolve · merge"]
```

The two gates are the load-bearing parts of the pipeline:

- The **spec gate** ([ADR-0003](./adr/0003-tool-backed-dor.md)) validates the spec's contract block fail-closed, checking the schema, that every referenced file path exists, and that the acceptance criteria trace to their files and tests.
- The **verify gate** ([ADR-0002](./adr/0002-tool-backed-verification.md)) runs the quality gates concurrently with stack auto-detection and writes `verification.md`, which `task-deliver` refuses to bypass.

Once a change is delivered, the `pr-*` family takes over. `pr-review` posts a GitHub
review, `pr-resolve` turns the unresolved threads into fixes, and `pr-merge` lands the
change. The `marvin-tm-review-fixer` agent is the autonomous twin of `pr-resolve`.

## The MCP Apps widget layer

Rich MCP hosts can render a tool's structured output in a sandboxed `ui://` iframe, and
Marvin ships ten such widgets ([ADR-0024](./adr/0024-mcp-apps-widget-architecture.md)).
Ten of the eighteen tools bind a widget, so on a capable host the same command that prints
a text report also renders an interactive panel.

```mermaid
flowchart LR
  subgraph TOOLS["MCP tools"]
    T1["task"] --> W1["task-list"]
    T2["task-detail"] --> W2["task-detail"]
    T3["tracker"] --> W3["tracker-list"]
    T4["summary"] --> W4["task-summary"]
    T5["audit"] --> W5["audit"]
    T6["handoff"] --> W6["handoffs"]
    T7["dashboard"] --> W7["dashboard"]
    T8["help"] --> W8["help"]
    T9["report"] --> W9["reports"]
    T10["autopilot-report"] --> W10["autopilot-status"]
  end
  W1 & W2 & W3 & W4 & W5 & W6 & W7 & W8 & W9 & W10 --> HOST["Rich MCP host<br/>ui:// iframe"]
```

Three properties keep this layer from leaking complexity into the rest of the project:

- **The terminal fallback is always intact.** A text-only host ignores the widget binding and renders the tool's text content exactly as before. No command depends on a rich host. A host that advertises the MCP Apps UI extension gets the rule's other side: a one-line digest in place of the panel, and a `_rendered` key added to `structuredContent` telling the model the payload is already on screen. Both halves are decided together in the shared `registerTool`, so the panel a host already draws as a widget is not printed a second time as markdown (ADR-0041).
- **The server stays free of any browser SDK.** The widgets live in `packages/marvin-widgets/` and build to committed HTML; the server only registers the `ui://` documents and loads each file at request time, so `dist/server.js` never bundles React or the widget toolkit.
- **Widgets share two primitives.** A master-detail `<ListDetail>` and a dependency-free `<Markdown>` renderer back every widget, over a small set of shared data contracts that the tools already emit.

## Development lifecycle

The core, `pr-*`, and `sec-*` commands map onto the everyday flow from planning a change
to shipping it.

```mermaid
flowchart LR
  Plan --> Code --> Review --> Secure --> Document --> Ship
```

| Phase | Commands |
|-------|----------|
| Plan | `adr` and the `adr-*` lifecycle, `migration-plan` |
| Code | `debug`, `explain`, `docs-search`, `refactor-*` |
| Review | `pr-review`, `refactor-smells` |
| Secure | `sec-scan`, `sec-secrets`, `sec-deps`, `sec-gate`, and the rest of `sec-*` |
| Document | `readme`, `changelog` |
| Ship | `commit`, `pr-create`, `pr-resolve`, `pr-merge` |

Layer the `track-*` tracker on top of any of these for day-to-day task tracking, and run
`/marvin:dashboard` to see the whole toolbox's state at a glance.

## The working directory

Every service file Marvin generates lives under one hidden `.marvin/` directory at the
project root, with one subdirectory per command group
([ADR-0007](./adr/0007-marvin-working-directory.md)). This keeps Marvin's artifacts
together and easy to include in or exclude from version control.

| Path | Written by | Contents |
|------|-----------|----------|
| `.marvin/task/` | `task-*` | Immutable specs and the current `verification.md`. |
| `.marvin/task/runs/` | `verify`, `spec` | The four per-spec artifacts: the verification run `<slug>.md` ([ADR-0035](./adr/0035-evidence-provenance.md)), the oracle journal `<slug>.oracles.md` ([ADR-0036](./adr/0036-oracle-execution-and-red-green.md)), the progress journal `<slug>.progress.md`, and the verification-run journal `<slug>.verify.md` ([ADR-0043](./adr/0043-task-workflow-metrics.md)) — append-only, one entry per verification run and per delivery-gate decision, the record the overwritten run file cannot keep. A subdirectory on purpose — the enumerators over the spec directory are non-recursive, so nothing here is ever mistaken for a spec. |
| `.marvin/metrics/` | `metrics` | One committed task-metrics record per spec, named after the spec file: live `metric-event` blocks appended during the run and a terminal `task-metrics` block derived at delivery, the last authoritative ([ADR-0043](./adr/0043-task-workflow-metrics.md)). Not a report group; read through the `series` action and one dashboard line. |
| `.marvin/security/` | `sec-*` | Scan, threat-model, compliance, and pentest reports. |
| `.marvin/refactor/` | `refactor-*` | Numbered findings registers and sequenced step plans. |
| `.marvin/track/` | `track-*` | The task board as markdown files. |
| `.marvin/memory/` | `lessons` | The team lessons-learned store and its index. |
| `.marvin/handoff/` | `handoff` | Session-continuation documents. |
| `.marvin/critique/` | The calling session, at the four pipeline critic call sites | Critic receipts `<NNN>-<slug>.md`: the critic's report verbatim plus a typed `critic-verdict` block carrying a compliance and a quality axis ([ADR-0039](./adr/0039-critique-receipts.md)). The fifth report group; evidence for the reader, never a veto over delivery. |
| `.marvin/research-results/` | `marvin-researcher` | Dated library research notes, written once and never read back. |
| `.marvin/usage/` | The usage-log middleware | A local, never-committed telemetry log. |
| `.marvin/report/` | `report` (the `triage` action) | The triage baseline: which finding identities were last recorded as seen ([ADR-0038](./adr/0038-finding-identity-and-triage.md)). Local, self-ignoring, written only when a snapshot is asked for. Not a report group — it holds the tool's own state, and the viewer never lists it. |
| `.marvin/preview/` | `widget-preview` | Rendered widget panels, never committed ([ADR-0034](./adr/0034-widget-preview-door.md)). |
| `.marvin/config.json` | `track-*` and `verify` | The project settings documented in the [configuration reference](./configuration.md). |

Project deliverables are deliberately left out of this sweep. Architecture Decision
Records stay under `docs/adr/`, and `CHANGELOG.md` and `README.md` stay at the root.

### Usage telemetry and privacy

Marvin records a small, strictly local usage signal so `/marvin:dashboard` can answer
which commands a project actually uses
([ADR-0030](./adr/0030-toolbox-dashboard-and-usage-log.md)). A server middleware hook
appends one JSON line per prompt invocation and per tool call to `.marvin/usage/events.jsonl`.

- **What it records** is the timestamp, whether the event was a prompt or a tool, and the command name. It never records arguments, file contents, or personal data.
- **Where it lives** is only the project-local `.marvin/usage/` directory. That directory writes its own `.gitignore` of `*` on first use, so the log never reaches git and is never transmitted anywhere, and the file is size-capped with rotation so it cannot grow without bound.
- **How to turn it off** is a single setting: set `usage.enabled` to `false` in `.marvin/config.json`. Telemetry is opt-out, and recording is fail-open, so any logging error is swallowed rather than affecting the command you ran.

## External MCP servers

The plugin's `.mcp.json` registers only its own `marvin` server. Two external
documentation servers are opt-in: `context7`, which looks up current library documentation
and runs through `npx`, and `gitmcp`, a remote service for GitHub repository documentation.
Only the `marvin-researcher` agent uses them, and it falls back to web search without them.
They stay out of the default install because they would bring untrusted third-party content
and an outbound channel into every session
([ADR-0060](./adr/0060-external-mcp-servers-opt-in.md)); the commands that enable them are in
[configuration.md](./configuration.md#external-mcp-servers).

## Where to go next

- The [Architecture Decision Records](./adr/) hold the full decision history behind everything above.
- [CONTRIBUTING.md](../CONTRIBUTING.md) covers local setup, the quality gates, and how to submit a change.
- [CLAUDE.md](../CLAUDE.md) holds the contributor rules and the step-by-step recipes for adding prompts, tools, and agents; the detail it links to is under [`docs/reference/`](./reference/).
