# Marvin documentation

This is the in-repo documentation home. Start here to learn how Marvin is designed, why
the key decisions were made, and where the work is heading.

## Start here

- **[Getting started](./getting-started.md)** teaches you to install the plugin, then hands you to the guided `/marvin:onboard` walkthrough.
- **[Usage guide](./usage.md)** walks through the common workflows: committing and opening a PR, the task pipeline, the task board, security, and refactoring.
- **[Architecture](./architecture.md)** is the visual tour of how the plugin is built, covering the "call it your way" model, the task pipeline, the widget layer, and the working directory, with diagrams.
- **[Command reference](./commands.md)** lists every `/marvin:` command with a synopsis and the phrases that invoke it from chat.
- **[Configuration](./configuration.md)** documents the `.marvin/` working directory, the `.marvin/config.json` schema, and the `MARVIN_*` environment variables.
- **[Contributing](../CONTRIBUTING.md)** covers local setup, the quality gates every change must pass, and how to submit a PR.
- **[CLAUDE.md](../CLAUDE.md)** holds the contributor rules and the step-by-step recipes for adding prompts, tools, and agents.
- **[Contributor reference](./reference/)** is the detail CLAUDE.md links to: the `.marvin/` working directory, the per-instrument and per-tool contracts, the widget layer, the development loop, and the key files.

## Decision history

Decisions with long-lived consequences are recorded as
[Architecture Decision Records](./adr/). The two pre-consolidation ADRs, which covered the
source format and the MCP-first stance, were retired in the publication cut, and their
still-relevant rationale is folded into ADR-0001, ADR-0013, and ADR-0018.

| ADR | Decision | Status |
|-----|----------|--------|
| [0001](./adr/0001-single-plugin-consolidation.md) | Single-plugin consolidation under one `/marvin:` prefix | Accepted |
| [0002](./adr/0002-tool-backed-verification.md) | Tool-backed verification gate | Accepted |
| [0003](./adr/0003-tool-backed-dor.md) | Tool-backed Definition-of-Ready gate | Accepted |
| [0004](./adr/0004-traceable-spec-contract.md) | Traceable spec contract and gate reordering | Accepted |
| [0005](./adr/0005-portable-spec-contract.md) | Portable, host-adaptive spec contract | Accepted |
| [0006](./adr/0006-all-subagents-opus.md) | All subagents on Opus; economy via deterministic tools | Superseded by 0057 |
| [0007](./adr/0007-marvin-working-directory.md) | Unified `.marvin/` working directory | Accepted |
| [0008](./adr/0008-mcp-door-resource-resolution.md) | MCP-door plugin-resource resolution | Accepted |
| [0009](./adr/0009-config-first-gate-resolution.md) | Config-first gate resolution for `verify` | Accepted |
| [0010](./adr/0010-tool-backed-contract-seal.md) | Tool-backed contract-seal verification | Accepted |
| [0011](./adr/0011-tool-backed-scope-gate.md) | Tool-backed scope-allowlist gate | Accepted |
| [0012](./adr/0012-tool-backed-delivery-gate.md) | Tool-backed delivery gate | Accepted |
| [0013](./adr/0013-self-contained-server-bundle.md) | Self-contained committed server bundle | Accepted |
| [0014](./adr/0014-distribution-release-model.md) | Distribution and release model: git tag to GitHub Release, no npm | Accepted |
| [0015](./adr/0015-verify-shell-trust-boundary.md) | `verify` shell-execution trust boundary | Accepted |
| [0016](./adr/0016-bundled-external-mcp-deps.md) | Bundled external MCP dependencies (context7, gitmcp) | Superseded by 0060 |
| [0017](./adr/0017-adversarial-critic-gates.md) | Adversarial critic gates in the task pipeline | Accepted |
| [0018](./adr/0018-three-doors-instrument-taxonomy.md) | Three doors and the instrument taxonomy | Accepted |
| [0019](./adr/0019-branching-and-pr-flow.md) | Branching model: release `main`, integration `dev`, changes via PRs | Accepted |
| [0020](./adr/0020-debugger-agent.md) | Root-cause analysis as the `marvin-debugger` agent | Accepted |
| [0021](./adr/0021-lessons-feedback-loop.md) | Tool-backed lessons-learned feedback loop | Accepted |
| [0022](./adr/0022-numbered-spec-files.md) | Numeric-prefixed spec filenames | Accepted |
| [0023](./adr/0023-pr-command-family.md) | Unified `pr-*` pull-request command family | Accepted |
| [0024](./adr/0024-mcp-apps-widget-architecture.md) | MCP Apps widget layer: data-first staging and shared data contracts | Accepted |
| [0025](./adr/0025-kanban-board-only.md) | Kanban goes board-only; git ops fold into the `commit` and `pr-create` skills | Accepted |
| [0026](./adr/0026-configurable-status-model.md) | Configurable status model: statuses are project data, roles stay closed | Accepted |
| [0027](./adr/0027-tool-backed-adr-lifecycle.md) | Tool-backed ADR lifecycle | Accepted |
| [0028](./adr/0028-lessons-hygiene-and-recall-expansion.md) | Lessons v2: hygiene surface and recall or capture expansion | Accepted |
| [0029](./adr/0029-refactoring-command-family.md) | Refactoring command family: read, plan, apply under hard rails | Accepted |
| [0030](./adr/0030-toolbox-dashboard-and-usage-log.md) | Toolbox dashboard and local usage log | Accepted |
| [0031](./adr/0031-track-command-group-rename.md) | Rename the `kanban-*` command group to `track-*` | Accepted |
| [0032](./adr/0032-track-surface-reduction.md) | Reduce the `track-*` surface to seven commands | Accepted |
| [0033](./adr/0033-report-export.md) | Report export is template-only (Claude fills a shipped print template) | Accepted |
| [0034](./adr/0034-widget-preview-door.md) | A local preview door renders widgets on hosts that cannot | Accepted |
| [0035](./adr/0035-evidence-provenance.md) | A verification is bound to the tree it verified | Accepted |
| [0036](./adr/0036-oracle-execution-and-red-green.md) | Acceptance oracles are executed and journalled, not narrated | Accepted |
| [0037](./adr/0037-spec-corpus-mechanics.md) | Spec corpus mechanics are tool-backed | Accepted |
| [0038](./adr/0038-finding-identity-and-triage.md) | A finding has an identity that survives the next scan | Accepted |
| [0039](./adr/0039-critique-receipts.md) | A critic's verdict is a receipt on disk, not a sentence in a transcript | Accepted |
| [0040](./adr/0040-runtime-enforcement-hooks.md) | Enforcement runs before the call, as a plugin hook | Accepted |
| [0041](./adr/0041-capability-gated-tool-text-for-widget.md) | A widget-bound tool's text is gated on the client's capabilities | Accepted |
| [0042](./adr/0042-bounded-critique-and-serialised-review.md) | Bounded critique, and verification before review | Accepted |
| [0043](./adr/0043-task-workflow-metrics.md) | Task workflow metrics are a committed per-task series, derived at delivery | Accepted |
| [0044](./adr/0044-deterministic-metrics-anchors.md) | The metrics record is written by two gates, not by prose | Accepted |
| [0045](./adr/0045-scope-byproduct-exemptions.md) | By-product files are exempted from a task's scope by project configuration | Accepted |
| [0046](./adr/0046-lean-spec-shape.md) | A spec keeps only the sections a reader uses, and states each fact once | Accepted |
| [0047](./adr/0047-feature-red-phase.md) | A feature records one red phase, and the delivery gate reads it | Accepted |
| [0048](./adr/0048-shell-quoted-test-one-placeholders.md) | A `test_one` placeholder is shell-quoted by marvin, not by the template author | Accepted |
| [0049](./adr/0049-whole-file-reading-of-test-one.md) | The seal stage reads `test_one` for a whole file instead of refusing its per-test parts | Accepted |
| [0050](./adr/0050-per-run-calibration-files.md) | One calibration file per finished run, not one appended log | Accepted |
| [0051](./adr/0051-periodic-autopilot-status-card.md) | The autopilot reports at least every five minutes, as one status card | Accepted |
| [0052](./adr/0052-contract-surface-at-delivery.md) | The delivery gate checks the contract's declared names against the code | Accepted |
| [0053](./adr/0053-hunt-command-family.md) | The bug hunter is a `hunt-*` command family over one deterministic tool | Accepted |
| [0054](./adr/0054-hunt-ledger-and-flow-map.md) | The hunt state is an append-only ledger, a flow map and per-file coverage under `.marvin/hunt/` | Accepted |
| [0055](./adr/0055-autopilot-delivery-requires-a-proof.md) | The autopilot's delivery gate requires a red→green proof or a declared reason why none exists | Accepted |
| [0056](./adr/0056-oracle-red-for-the-right-reason.md) | An oracle run is classified, and only "ran and failed" counts as a red | Accepted |
| [0057](./adr/0057-subagent-model-tiers.md) | Subagents run on Opus only where their judgment is the last check | Accepted |
| [0058](./adr/0058-autopilot-inherited-gate-failures.md) | The autopilot gate does not charge a run with failures its base already has | Accepted |
| [0060](./adr/0060-external-mcp-servers-opt-in.md) | External documentation MCP servers are opt-in | Accepted |
| [0061](./adr/0061-autopilot-children-os-sandbox.md) | Autopilot children run Bash in Claude Code's OS sandbox | Accepted |
| [0062](./adr/0062-critics-converge.md) | Critics that converge: a ledger on re-dispatch, a coverage matrix, one severity rubric | Accepted |
| [0063](./adr/0063-plan-command-family.md) | Implementation plans are a `plan-*` layer above the task pipeline | Accepted |

## Work in progress

These documents capture how the project thinks and plans. They are kept public as a window
into the process rather than as finished deliverables.

- [proposals/](./proposals/) holds design proposals under discussion.
- [requirements/](./requirements/) holds requirements being shaped into specs.

## Reference

- The [command reference](./commands.md) lists every `/marvin:` command with a synopsis and a usage example.
- The [configuration reference](./configuration.md) documents the `.marvin/` working directory, the `.marvin/config.json` schema, and the `MARVIN_*` environment variables.
- [Publishing and promotion readiness](./publishing.md) is the requirements checklist and the ordered plan for shipping Marvin to the official directory and community marketplaces.
- The [security policy](../SECURITY.md) covers supported versions and how to report a vulnerability.
- The [marketplace changelog](../CHANGELOG.md) and the [plugin changelog](../plugins/marvin/CHANGELOG.md) track their respective histories.
