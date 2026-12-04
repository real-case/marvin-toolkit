# Command reference

This page lists every command Marvin ships, with a one-line synopsis and the
natural-language phrases that invoke it. Commands follow the pattern
`/marvin:<group>-<command>`, and singletons stay bare. There are **60** in total,
divided into eight groups.

Use this page to look a command up. To learn the workflows themselves, read the
[usage guide](./usage.md); to understand how the commands are built, read the
[architecture tour](./architecture.md).

## The three ways to invoke a command

Every workflow has three entry points that all resolve to the same behavior, which the
["call it your way" model](./architecture.md#call-it-your-way) explains in full. Pick
whichever suits the moment.

- **Chat.** Say what you want in plain language, and Claude Code matches your wording to a skill by its frontmatter `description`. The **Say it in chat** column below lists example phrases; any close paraphrase works.
- **`/<command>`.** Type the terse markdown slash command, such as `/commit` or `/sec-scan`.
- **`/marvin:<command>`.** Type the namespaced MCP prompt, such as `/marvin:commit`, which the bundled server serves.

The `track-*` group and eight read-side commands — `help`, `dashboard`, `reports`,
`handoff-list`, `lessons`, `task-summary`, `task-metrics`, and `sec-report` — have no skill. For those, a chat
phrase is served by Claude calling the underlying tool rather than by skill auto-discovery, but
the effect is the same.

## Natural-language routing

Two layers turn a plain phrase into the right command.

The first layer is **skill auto-discovery**, which is built in and always on. Claude Code
matches your wording against each skill's frontmatter `description`, so a phrase like
`start a new task` or `resolve the review comments` lands on the right command with no
setup. A few commands opt out of this on purpose with `disable-model-invocation`:
`migration-plan`, and the three human-gated ADR lifecycle commands `adr-accept`,
`adr-supersede`, and `adr-sync`. [ADR-0027](./adr/0027-tool-backed-adr-lifecycle.md)
reserves ratification, rollback, and project-memory sync for a person.

The second layer is the **`marvin` wake-word hook**, which is opt-in and deterministic. A
`UserPromptSubmit` hook at [`.claude/hooks/marvin-router.sh`](../.claude/hooks/marvin-router.sh)
makes any prompt that starts with `marvin …` resolve to a `/marvin:` command rather than an
ad-hoc answer, as in `marvin start a new task` or `marvin scan for secrets`. Because it
points Claude straight at the command, it also routes `migration-plan` and the human-gated
`adr-*` commands that auto-discovery skips.

The hook is wired for this repository in [`.claude/settings.json`](../.claude/settings.json).
To enable it for all your projects, add the same block to `~/.claude/settings.json`:

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [ { "type": "command",
        "command": "${CLAUDE_PROJECT_DIR}/.claude/hooks/marvin-router.sh" } ] } ]
  }
}
```

The hook fails open so it never blocks a prompt, needs `jq`, and deliberately ignores
ordinary prose, so `marvin is slow` or `marvin's server` pass straight through. The word
`marvin` is a human mnemonic: the hook keys on the leading prefix, not on Claude treating
`marvin` as a special token.

## Core developer tools

These are language-agnostic and used by every engineer. 👤 = human-run: the command opts out of
model invocation, so you run it yourself rather than asking for it in chat.

| Command | What it does | Say it in chat |
|---------|--------------|----------------|
| `/marvin:onboard` | Walk a first session in this project — read the repository, disclose the local usage log and its opt-out before anything is written, propose real starter tasks with `file:line` evidence, and gate the board card and the commit on an explicit yes. | `marvin, I just installed you — what now?`, `set marvin up in this project`, `walk me through my first session` |
| `/marvin:commit` | Inspect the repo, stage intentionally, detect sensitive files such as `.env` and keys, draft a Conventional Commits message with a `Refs:` footer when the branch belongs to a board task, and confirm before committing. | `marvin commit this`, `commit my changes`, `stage and commit` |
| `/marvin:debug` | Run hypothesis-driven root-cause analysis — gather evidence, form hypotheses, and build a minimal reproduction instead of guessing. | `marvin debug this`, `why is this failing?`, `the tests only flake on CI` |
| `/marvin:adr` | Draft an Architecture Decision Record, with the numbering, path, and index coming from the `adr` tool; drafts always land `proposed`. | `marvin write an ADR`, `record this decision`, `document this design choice` |
| `/marvin:changelog` | Generate a changelog or release notes from git history between tags, dates, or refs, in Keep a Changelog form. | `marvin changelog since v0.1.0`, `what changed since the last tag?`, `generate release notes` |
| `/marvin:readme` | Generate or update `README.md` from an analysis of the actual codebase. | `marvin update the README`, `generate project docs`, `write a readme for this repo` |
| `/marvin:migration-plan` 👤 | Plan a migration or major refactor with dependency analysis, ordered steps, risks, and a rollback strategy. | `marvin plan a migration`, `how do we move REST to gRPC?`, `plan this refactor` |
| `/marvin:explain` | Explain how code works, covering its logic, architecture, and design rationale. | `marvin explain this code`, `how does verify.ts work?`, `walk me through this file` |
| `/marvin:docs-search` | Search and synthesize the project's documentation to answer a question. | `marvin where is X documented?`, `find the deploy runbook`, `how do the verify gates resolve?` |
| `/marvin:handoff` | Capture the full session context into `.marvin/handoff/` plus a prompt to continue in a fresh session. | `marvin hand off this session`, `save context to continue later`, `create a handoff` |
| `/marvin:handoff-list` | List the session-continuation handoff documents, newest first. | `marvin list handoffs`, `show session handoffs` |
| `/marvin:lessons` | Browse the lessons-learned store — search, add, count by type or tag, or prune stale and duplicate lessons. | `marvin what did we learn about auth?`, `lessons stats`, `prune the lessons` |
| `/marvin:help` | Show the project dashboard and the full command index, filtered by group. | `marvin help`, `what commands are there?`, `marvin help sec` |
| `/marvin:dashboard` | Report the whole-toolbox state — paths, config, git and MCP servers, board counters, current work, recent handoffs, audit findings by severity, artifacts, the ADR corpus, lessons, and the local usage summary. | `marvin dashboard`, `toolbox status`, `what state is the project in?` |
| `/marvin:reports` | List every report marvin generated under `.marvin/` — security, refactor, task, handoff, critique — newest first, with freshness. | `marvin show the reports`, `what reports do we have?`, `open the latest security report` |
| `/marvin:report-export` | Export a report to PDF (print-ready HTML), standalone HTML, or a Markdown digest, filled from the widget-theme print template. | `marvin export the security report to PDF`, `save this report as markdown`, `make the scan report shareable` |
| `/marvin:widget-preview` | Render a bound `ui://` widget with this project's live data into one self-contained file under `.marvin/preview/` and open it — the way to see a widget on a host that cannot render them, including the terminal. | `marvin show me the help widget`, `open the dashboard as a panel`, `why do I never see the widgets?` |
| `/marvin:autopilot` | Hand a task to the autonomous pipeline and orchestrate it to a merge-ready pull request: a detached engine drives a planner, sealed acceptance tests, an executor, deterministic gates, a read-only verifier, CI and a retro, while this session answers its judgments, gets the spec approved, and reports in your language. `resume [run-id]` takes over an existing run. | `marvin autopilot this task to a PR`, `deliver this end to end without me`, `resume the autopilot run` |

The `marvin-guide`, `marvin-researcher`, and `marvin-debugger` agents support these
commands.

## ADR lifecycle — `adr-*`

These commands wrap the full decision-record lifecycle around the bare
[`/marvin:adr`](#core-developer-tools) create command
([ADR-0027](./adr/0027-tool-backed-adr-lifecycle.md)). The deterministic mechanics —
numbering, corpus parsing, the accept readiness gate, paired supersede links, and the
managed index — live in the `adr` tool, and the corpus location is host-adaptive.
Authority sits at the gates: drafts always land `proposed`, and the three commands marked
below are human-run, so Claude never ratifies, rolls back, or syncs project memory on its
own.

| Command | What it does | Say it in chat |
|---------|--------------|----------------|
| `/marvin:adr-review` | Deeply review one `proposed` record — section validation, codebase grounding, and auto-fix of formal defects only — returning `READY_FOR_ACCEPTANCE` or a defect list. | `marvin review the ADR`, `is ADR 31 ready?`, `check the decision record` |
| `/marvin:adr-accept` 👤 | Ratify a `proposed` record through the tool's fail-closed readiness gate, then stamp its status and date. | Run `/marvin:adr-accept 31` yourself; it is deliberately not chat-invocable. |
| `/marvin:adr-audit` | Lint the corpus read-only for dangling references, numbering gaps, broken supersede pairs, placeholder residue, and a stale index, with remediation guidance per finding. | `marvin audit the ADRs`, `ADR health check`, `are the decision records consistent?` |
| `/marvin:adr-coverage` | Analyze gaps read-only — recorded decisions against the actual stack — and rank undocumented decisions by blast radius. | `marvin what decisions are undocumented?`, `ADR coverage`, `what ADRs are we missing?` |
| `/marvin:adr-supersede` 👤 | Roll back an accepted decision through a paired successor record, linking both ways and never editing the old record's content. | Run `/marvin:adr-supersede 7 <new title>` yourself; it is deliberately not chat-invocable. |
| `/marvin:adr-sync` 👤 | Regenerate the accepted-decisions digest in `CLAUDE.md` from accepted records only, showing a diff and asking to confirm before writing. | Run `/marvin:adr-sync` yourself; it is deliberately not chat-invocable. |

## Pull-request lifecycle — `pr-*`

These commands cover the pull request from open to merge.

| Command | What it does | Say it in chat |
|---------|--------------|----------------|
| `/marvin:pr-create` | Open a PR with a structured description, a verification checklist, and issue linking, after running pre-flight checks. Picks up board task context and captures the PR URL onto the task. | `marvin create a PR`, `open a pull request`, `push and open a PR` |
| `/marvin:pr-review` | Review a PR for bugs, security, performance, and style, and post the review with severity-tagged inline comments. | `marvin review PR 51`, `review this PR on GitHub`, `post a review on #51` |
| `/marvin:pr-resolve` | Work through unresolved review threads — plan, fix, push, then reply to and resolve each. | `marvin resolve PR 51`, `address the review comments on #51`, `fix the PR feedback` |
| `/marvin:pr-merge` | Merge a PR, then check out the base branch and pull. | `marvin merge PR 51`, `land this PR`, `merge it and pull the base` |

## Implementation plans — `plan-*`

A plan holds what several specs and pull requests share for a large feature: requirements,
decisions, phases and tasks, each task sized to one spec and one PR. The plan lives under
`.marvin/plan/<slug>/`, and the `plan` tool derives its progress from the board and the spec
corpus ([ADR-0063](./adr/0063-plan-command-family.md)).

| Command | What it does | Say it in chat |
|---------|--------------|----------------|
| `/marvin:plan-create` | Plan a feature that needs several specs and PRs: scout the code, ask only what it cannot answer, compare options, have `marvin-plan-challenger` argue against hard-to-reverse decisions, write phases of one-PR tasks, and review the plan with `marvin-plan-critic`. Stops at an approved plan; cards are created only on request, and no work starts. | `marvin plan this feature`, `make an implementation plan`, `break this epic into phases` |
| `/marvin:plan-status` | Show every plan with its stage and progress, or one plan's phases and tasks with their cards, specs, PRs and what is ready. Progress is derived from the board and the spec corpus. | `where does the plan stand`, `which plan tasks are ready` |
| `/marvin:plan-next` | Start the next ready task of an approved plan: ensure a board card, build a self-contained plan brief (scope, the criteria it owns, the decisions it inherits), hand it to `task-start` or the autopilot, then link the spec and PR back to the plan. | `start the next task from the plan`, `continue the plan` |
| `/marvin:plan-retro` | Close a finished phase or the whole plan: compare the approved plan with what shipped, record each surprise with the stage that should have caught it, write `process` lessons through the `lessons` tool, and keep changes to marvin's own prompts as proposals in the report under `.marvin/plan/<slug>/retro/`. | `retro the plan`, `close the phase` |

## Spec-driven task pipeline — `task-*`

These commands separate the human decisions in a spec from the automated execution that
follows, with artifacts landing under `.marvin/task/`.

| Command | What it does | Say it in chat |
|---------|--------------|----------------|
| `/marvin:task-start` | Route the request first — work that needs no spec, or already has one, leaves for the command that fits; the rest co-creates a spec interactively: codebase grounding, acceptance criteria bound to their proofs, a red-team critic, then a tool-backed Definition-of-Ready gate. | `marvin start a new task`, `new task`, `spec this out` |
| `/marvin:task-implement` | Execute a ready spec in the current session, self-test, then chain into verify and deliver. | `marvin implement the spec`, `run the task`, `execute this spec` |
| `/marvin:task-verify` | Run the quality gates concurrently with stack auto-detection and write `verification.md`. | `marvin verify`, `run the gates`, `is this green?` |
| `/marvin:task-deliver` | Commit and open a PR, refusing if verification did not pass. | `marvin deliver`, `ship it`, `commit and PR the task` |
| `/marvin:task-summary` | Aggregate a finished task — spec criteria, gate outcomes, git log, lessons, and links — into one summary. | `marvin summarize the task`, `what was done?`, `task summary` |
| `/marvin:task-metrics` | Aggregate the task-metrics series under `.marvin/metrics/` — time, quality and rework per delivered task, with a coverage line against the shipped corpus — or show one task's record in full ([ADR-0043](./adr/0043-task-workflow-metrics.md)). | `marvin show the task metrics`, `how long do tasks take through the pipeline?`, `where does the time go in a task?` |
| `/marvin:task-audit` | Lint the whole spec corpus for consistency — duplicate numbers, numbering holes, slug collisions, dangling `depends_on` references, unsealed specs, invalid statuses, unidentified files — with a remediation note per class. Read-only. | `marvin audit the specs`, `lint the spec corpus`, `which specs are unsealed?` |

The `marvin-tm-writer`, `marvin-tm-executor`, `marvin-tm-spec-critic`,
`marvin-tm-diff-critic`, and `marvin-tm-review-fixer` agents support this pipeline.

## Security scanners — `sec-*`

These commands cover OWASP-aligned scanning, threat modeling, and remediation.

| Command | What it does | Say it in chat |
|---------|--------------|----------------|
| `/marvin:sec-scan` | Run a comprehensive OWASP Top 10:2025 audit that orchestrates the secrets, dependency, and IaC scans plus deep static analysis. | `marvin security scan`, `full OWASP audit`, `harden this service` |
| `/marvin:sec-secrets` | Scan deeply for leaked secrets and keys across code, config, and the full git history. | `marvin scan for secrets`, `did I commit a key?`, `find leaked credentials` |
| `/marvin:sec-deps` | Audit dependencies for known CVEs, license risks, and unmaintained or typosquatted packages. | `marvin audit dependencies`, `check for vulnerable packages`, `run npm audit` |
| `/marvin:sec-gate` | Run a fast, diff-scoped security check on staged or recent changes, as a pre-commit gate. | `marvin quick sec check`, `gate this commit`, `security-check my diff` |
| `/marvin:sec-threat-model` | Build a STRIDE threat model for a feature, service, or the whole app, covering data flows, trust boundaries, threats, and mitigations. | `marvin threat model the board tools`, `STRIDE analysis`, `what can go wrong here?` |
| `/marvin:sec-iac` | Review Infrastructure-as-Code across Terraform, CloudFormation, Kubernetes, Docker, and Helm. | `marvin review the Terraform`, `scan the Dockerfile`, `IaC security review` |
| `/marvin:sec-ci` | Audit CI/CD pipelines for supply-chain risks, secret exposure, and excessive permissions. | `marvin audit the CI pipeline`, `review the GitHub Actions`, `harden the workflows` |
| `/marvin:sec-fix` | Generate and verify a minimal, tested patch for a vulnerability from any scanner or manual finding. | `marvin fix this vulnerability`, `patch the finding`, `remediate the CVE` |
| `/marvin:sec-compliance` | Check code against OWASP ASVS at L1, L2, or L3 and report a control-by-control gap analysis. | `marvin ASVS audit`, `compliance check`, `OWASP ASVS gap analysis` |
| `/marvin:sec-pentest` | Generate an application-specific penetration-testing checklist mapped to PTES and the OWASP Testing Guide. | `marvin plan a pentest`, `generate a pentest checklist`, `red-team scope` |
| `/marvin:sec-report` | Recover the structured findings the scanners wrote under `.marvin/security/` and list them by severity for triage. | `marvin show the security findings`, `list the audit report`, `triage the scan results` |

The `marvin-auditor` agent supports these commands.

## Refactoring — `refactor-*`

These commands form the code-health family ([ADR-0029](./adr/0029-refactoring-command-family.md)),
split by mutation into a read, plan, and apply progression. The read side scans without
changing anything and writes numbered findings registers under `.marvin/refactor/`, each
finding carrying an `F<n>` id, a severity, an effort estimate, `file:line` evidence, and a
suggested direction. The plan sequences selected findings into small, risk-annotated steps
and routes anything spec-sized to `/marvin:task-start`. The apply stage executes exactly
one behavior-preserving step at a time behind the verify gate.

| Command | What it does | Say it in chat |
|---------|--------------|----------------|
| `/marvin:refactor-audit` | Run a whole-project structural audit — an architecture map, churn-by-size hotspots, dependency tangles, and dead-code candidates — with the heavy reading delegated to `marvin-refactor-auditor`. | `marvin refactoring audit`, `where is the tech debt?`, `what should we refactor first?` |
| `/marvin:refactor-smells` | Scan a single path, module, or diff for code smells, anti-patterns, and idiom or naming inconsistencies, in the same register format as the audit. | `marvin check this module for smells`, `scan src/api for anti-patterns`, `any code smells in this diff?` |
| `/marvin:refactor-plan` | Turn selected findings into a sequenced plan, annotating each step with its rationale, dependencies, risk, rollback, test strategy, and effort, and route spec-sized items to the task pipeline. | `marvin plan the refactoring`, `sequence the findings`, `plan F1 and F3` |
| `/marvin:refactor-apply` | Execute exactly one behavior-preserving step under hard rails — verify green before and after, a coverage refusal that offers a pin-down test first, lessons recall and capture, and rollback on red. | `marvin apply the refactoring`, `execute step 2 of the plan`, `do the next refactor step` |

The `marvin-refactor-auditor` agent supports these commands.

## Project audit — `audit-*`

A formal audit programme of twenty-two audits (`A-01`…`A-22`) plus a consolidation, distinct
from the `sec-*` and `refactor-*` families: those are working scans, while an audit produces a
reproducible report — commit SHA, real tool versions, declared coverage and confidence, a
seven-section skeleton, and a machine-readable findings register — released as `.md` **and**
`.pdf` under `.marvin/audit/`. Each audit runs in its own session and receives a predecessor's
output as a parameter, never as remembered context, which is what lets a programme be split
across days and people. Every audit is strictly read-only on the repository under audit.

The command surface is three; the twenty-two audits are data files under
`skills/audit-run/references/audits/`, so a twenty-third audit adds no command.

| Command | What it does | Say it in chat |
|---------|--------------|----------------|
| `/marvin:audit-plan` | Choose which of the twenty-two audits this project needs, order them into waves by data dependency, resolve the shared parameters once, and emit a paste-ready invocation per run — naming every excluded audit and what it leaves unchecked. | `marvin проведи аудит проекта`, `plan the audit programme`, `which audits does this project need?` |
| `/marvin:audit-run` | Run one audit end to end — resolve which was asked for, collect evidence under a declared sampling budget, rank findings on the S0–S4 scale, and release the report as `.md` plus `.pdf` with the ids verified identical across prose, register and PDF. | `marvin аудит зависимостей`, `run audit A-14`, `audit the data model` |
| `/marvin:audit-summary` | Consolidate the finished reports (A-99): deduplicate findings several audits reached, resolve severity conflicts by a stated rule, rank on risk against cost of fixing against cost of inaction, order the work by finding dependencies, and produce a top five with numbers. Reads reports, never code. | `marvin сведи результаты аудитов`, `consolidate the audit reports`, `what do we fix first?` |

## Bug hunter — `hunt-*`

The bug hunter looks for defects a user would hit and records them in a shared ledger under
`.marvin/hunt/` ([ADR-0053](./adr/0053-hunt-command-family.md),
[ADR-0054](./adr/0054-hunt-ledger-and-flow-map.md)). A claim counts only after an independent
skeptic and referee have ruled on it and, for a bug, a reproducing test fails for the stated
reason; the `hunt` tool enforces those rules rather than the prose. This release is
detect-only: nothing edits product code, and the reproducing tests stay uncommitted for you to
keep or delete. The runtime, UX and design checks are later phases.

| Command | What it does | Say it in chat |
|---------|--------------|----------------|
| `/marvin:hunt-init` | Detect the stack and write the hunter's settings — scope, severity floors, budgets, detect-only authority — as the `hunt` key of `.marvin/config.json`, creating `.marvin/hunt/`. | `настрой охотника за багами`, `set up the bug hunter`, `configure hunt for this repo` |
| `/marvin:hunt-code` | Map the flows, rank hotspots from git history, hunt each batch against a 25-category taxonomy, challenge every claim, and prove bugs with a reproducing test. Takes a path, `since <ref>`, or `diff`. | `найди баги в коде`, `hunt for bugs in src/billing`, `find real defects and prove them with tests` |
| `/marvin:hunt-triage` | Merge duplicates, fold repeated defects into one systemic finding, re-verify findings whose code changed, rank what is open, and write one report. | `разбери найденные баги`, `triage the hunt findings`, `which bugs are worth fixing first?` |
| `/marvin:hunt-status` | Open findings by status, the top confirmed ones, recent runs and coverage. | `что нашёл охотник?`, `hunt status` |

## Task tracker — `track-*`

These commands drive a lightweight per-project board with interactive forms, giving
inquirer-style speed inside Claude Code. Every form field is also a tool argument, so
details you already stated skip the form, and on hosts without form support the commands
answer with the exact arguments to pass instead. New tasks branch off following the
convention `<type-prefix>/<seq>[-<tracker>]--<slug>`, with `bug` becoming `fix`, `feature`
becoming `feat`, `chore` becoming `chore`, and `spike` becoming `spike`, as in
`fix/007-OSI-123--login-timeout`. Tasks are stored under `.marvin/track/`, with an
optional `.marvin/config.json` managed through `/marvin:track-config`.

| Command | What it does | Say it in chat |
|---------|--------------|----------------|
| `/marvin:track-menu` | Open the board main menu — every action, including `link-pr` and `archive`. | `marvin open the board`, `board menu` |
| `/marvin:track-new` | Create a task — bug, feature, chore, or spike — through an interactive form. | `marvin add a bug to the board`, `new feature task` |
| `/marvin:track-list` | List the board: all tasks by status, the current-branch + work-in-progress view, or the tracked tasks linking out to the tracker. | `marvin what's on the board?`, `what am I working on?`, `show tracked tasks` |
| `/marvin:track-show` | Show one task in full — its fields and markdown body. | `marvin show task 3`, `open the login-timeout task` |
| `/marvin:track-start` | Pick a todo task, branch off, and mark it work-in-progress. | `marvin start a board task`, `pick a todo and branch off` |
| `/marvin:track-move` | Move a task — to review, to done, or to any configured status. | `marvin move task 3 to review`, `mark this done`, `set task 3 to blocked` |
| `/marvin:track-config` | Show or edit the board configuration — base branch, tracker URL template, branch template, statuses, and the scope exemptions for by-product files — with fail-closed validation. | `marvin show the board config`, `set the base branch to main`, `connect our Jira statuses` |

The board dashboard scoped to these commands is `/marvin:help track`
([ADR-0032](./adr/0032-track-surface-reduction.md) records the seven-command surface).

Committing and opening PRs for board tasks is handled by the board-aware
[`/marvin:commit`](#core-developer-tools) and
[`/marvin:pr-create`](#pull-request-lifecycle--pr-), which pick up the linked task
automatically ([ADR-0025](./adr/0025-kanban-board-only.md)). Finished work archives off
the board into `.marvin/track/archive/`; its ids stay reserved, and `track-list` shows
an `N archived` footer while the archive holds anything. The
[configuration reference](./configuration.md) documents connecting an external tracker.

## Widgets on rich hosts

On an MCP host that supports the Apps widget layer, ten widgets render an interactive
panel in addition to the text output ([ADR-0024](./adr/0024-mcp-apps-widget-architecture.md)).
The panel is additive, so a text-only host shows the same information as text.

| Command | Widget |
|---------|--------|
| `/marvin:track-list` | The board as a master-detail task list. |
| `/marvin:track-list` (tracked view) | Tasks with a tracker id, linking out. |
| `/marvin:track-show` | A single task's fields and body. |
| `/marvin:task-summary` | The delivery digest for a finished task. |
| `/marvin:sec-report` | The security findings viewer with severity triage. |
| `/marvin:handoff-list` | A browser over the session-continuation docs. |
| `/marvin:dashboard` | The whole-toolbox status panel. |
| `/marvin:help` | The welcome dashboard — summary, MCP servers, and the command index. |
| `/marvin:reports` | The unified viewer over every generated `.marvin/` report. |
| `/marvin:autopilot` | The run's status card, at least every five minutes ([ADR-0051](./adr/0051-periodic-autopilot-status-card.md)). |

## Deterministic MCP tools

Where determinism matters, the prompts delegate to eighteen typed MCP tools, each declaring
a zod input schema. The commands above invoke them, and the model can call them directly,
but they are not typed as slash commands.

| Tool | Purpose |
|------|---------|
| `task` | The task board — task CRUD, role-driven transitions over the configured statuses, PR-URL capture, done-task archive, and board configuration. |
| `task-detail` | A single task's fields and body, backing the detail view. |
| `tracker` | A read-only list of tasks that carry an external tracker id. |
| `help` | The dashboard and the registry-derived command index. |
| `dashboard` | The whole-toolbox state report. |
| `verify` | The concurrent quality-gate runner that writes `verification.md`. |
| `spec` | The Definition-of-Ready gate that validates the spec contract, plus the corpus reads and the consistency lint over the whole spec directory. |
| `metrics` | The task-metrics record under `.marvin/metrics/` — `record` appends a live event, `rollup` derives the terminal block at delivery. |
| `lessons` | The lessons-learned store — add with a duplicate guard, search, count, and prune. |
| `summary` | The task-delivery summary aggregator. |
| `handoff` | The session-continuation handoff documents. |
| `adr` | The ADR-lifecycle mechanics — numbering, corpus list, lint, managed index, the accept gate, and paired supersede. |
| `audit` | The structured `sec-*` findings recovered from `.marvin/security/`. |
| `report` | The unified report list scanned from `.marvin/` — security, refactor, task, handoff, critique — plus the `triage` action that reconciles findings against the stored baseline. |
| `pipeline` | The autopilot pipeline's read-only door — `paths` locates the `marvin-pipe` CLI and its assets, `status` reads one run back. Runs are driven by the CLI, never by this tool. |
| `autopilot-report` | One periodic status report of an autopilot run as a card, written by `marvin-pipe await --report-min` ([ADR-0051](./adr/0051-periodic-autopilot-status-card.md)). |
| `hunt` | The bug hunter's state under `.marvin/hunt/` — runs, hotspots, flow map, the append-only findings ledger, the verification protocol, coverage, triage and reports. Never edits source, commits or pushes. |
| `plan` | Implementation plans under `.marvin/plan/<slug>/` — the plan's requirements, criteria, phases and tasks, the shape rules that refuse a broken plan, approval, links to cards, specs and pull requests, and progress derived from the board and the spec corpus. Never writes `plan.md`, code or cards. |

## Agents

Sixteen Claude Code subagents load on install and are invoked through the Task tool or by the
pipeline.

| Agent | Role |
|-------|------|
| `marvin-guide` | Onboarding and codebase navigation, read-only. |
| `marvin-researcher` | Version-specific documentation lookup. |
| `marvin-debugger` | Root-cause analysis, read-mostly. |
| `marvin-auditor` | Security review, read-only. |
| `marvin-refactor-auditor` | Structural audit and smell verification, read-only. |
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

For the install steps and the lifecycle overview, see the [README](../README.md), and for
the contributor reference, see [CLAUDE.md](../CLAUDE.md).
