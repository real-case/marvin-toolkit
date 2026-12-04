# ADR 0063 — Implementation plans are a `plan-*` layer above the task pipeline

| Field         | Value                                                       |
| ------------- | ----------------------------------------------------------- |
| Status        | **Proposed** |
| Date          | 2026-12-03 |
| Supersedes    | —                                                           |
| Superseded by | —                                                           |
| Related       | [ADR-0001](0001-single-plugin-consolidation.md) (one plugin, one server), [ADR-0003](0003-tool-backed-dor.md) (the DoR gate), [ADR-0007](0007-marvin-working-directory.md) (the `.marvin/` working dir), [ADR-0021](0021-lessons-feedback-loop.md) (the lessons store), [ADR-0025](0025-kanban-board-only.md) (the board), [ADR-0037](0037-spec-corpus-mechanics.md) (the spec corpus), [ADR-0053](0053-hunt-command-family.md) (a command family over one deterministic tool), [ADR-0057](0057-subagent-model-tiers.md) (model tiers), [ADR-0062](0062-critics-converge.md) (critics that converge) |

## Context

The unit of work in marvin is one spec, delivered as one pull request. `task-start` holds a
spec to that size: the one-PR test in `skills/task-start/references/routing.md` and the size
gate at Step 4.5F split a larger request into slices, spec the first slice, and turn every other
slice into a board card listed under `## Deferred slices`.

That is enough for a feature of two or three pull requests. It is not enough for a large one.
After the split, nothing holds what the slices share:

- the requirements and acceptance criteria that span several slices, and which slice proves
  each one;
- the design the slices implement together, and the decisions behind it with the alternatives
  that were rejected;
- the order of the slices, the dependencies between them, and the phases that each leave the
  system working;
- the progress of the whole feature across several pull requests, and what is next.

Each later slice starts a fresh `task-start` from a one-line card. The dialogue that produced
the split is gone, so each spec re-derives the design from the code and can drift from the
slices before it. The DoR gate already forbids a spec to depend on a sibling that has not
shipped, so the slices must be specced one at a time, in order, possibly weeks apart. Something
has to carry the feature between them.

An external flow, *plan-flow*, was reviewed as a starting point. It runs one feature end to end:
a codebase scout, requirement questions, two or three options, a devil's advocate per key
decision, a phased plan with acceptance criteria, a five-lens review with a judge and a ledger,
execution with one commit per task and an audit per phase, and a retrospective that edits the
flow itself. Most of its planning half has no equivalent in marvin. Most of its execution half
does: `task-implement`, `task-verify`, `task-deliver` and the autopilot already implement,
verify and deliver one slice, behind tool-backed gates that plan-flow's own executor would
bypass.

## Decision

1. **A `plan-*` command group above the task pipeline, not a second pipeline.** A plan owns a
   feature; a spec owns one slice of it. The hierarchy is plan → phase → plan task → spec →
   pull request. Every plan task is sized to pass the one-PR test, so it becomes exactly one
   spec when its turn comes. No `plan-*` command writes product code, commits code or opens a
   pull request: implementation always goes through `task-start` and then `task-implement` or
   the autopilot, unchanged.

2. **The surface, in delivery order.**
   - `/marvin:plan-create` (skill-backed) takes a feature from a request to an approved plan:
     scout the codebase, ask the requirement questions the code cannot answer, propose two or
     three options that differ in kind, challenge the decisions that are hard to reverse, write
     the phased plan, review it, and get one approval. That is where it stops: an approved plan
     is a finished result on its own, and nothing is started. Board cards, one per plan task, are
     created only when the user asks for them at approval or later through `plan-next`. The plan
     is self-contained, so a person or another tool can carry it out without marvin.
   - `/marvin:plan-status` (an inline tool wrapper) shows each phase and task with its card,
     spec and pull request, and what is ready to start.
   - `/marvin:plan-next` (skill-backed) picks the next plan task whose dependencies have shipped
     and starts `task-start` on it with a plan brief: the task's scope, the acceptance criteria
     it owns, the decisions and constraints in force, and the files it is expected to touch.
     `task-start` treats the brief as its intake and still runs its own dialogue, critic and DoR
     gate. The brief can also be handed to `/marvin:autopilot`.
   - `/marvin:plan-retro` (skill-backed, later) closes a phase or the plan: it compares the
     approved plan with what shipped, records where each surprise should have been caught, and
     writes lessons through the `lessons` tool.

3. **One MCP tool, `plan`, owns the plan's state.** Every write to the machine-readable state,
   the task graph and the progress roll-up is TypeScript with a `.strict()` zod input, as for
   `hunt` (ADR-0053). The actions are `init`, `validate`, `approve`, `link`, `status`, `next`
   and `revise`.
   - `validate` refuses a plan whose shape is broken: a requirement with no acceptance
     criterion, a criterion that no task delivers, a task with no requirement, a dependency
     cycle, a phase whose exit criteria cite no criterion, or a task that depends on a task in
     a later phase.
   - `approve` records version 1.0 and keeps the approved copy for the retro to compare with.
   - `status` and `next` derive progress from the board cards, the spec corpus and the linked
     pull requests. They never store progress, so a merged pull request or a shipped spec moves
     the plan without anyone updating it by hand.
   - `revise` bumps the version and appends a change-log row. A change to a requirement, an
     acceptance criterion, a public contract or a recorded decision is a significant revision:
     the tool refuses it unless it is marked as approved by the user.

4. **The plan lives in `.marvin/plan/<slug>/` and is committed.** `plan.md` is the document
   people read, from a template adapted from plan-flow: a context manifest (source, scope and
   non-goals, abstraction level, code touched, constraints, decision log, assumptions with
   their status, open questions, glossary), requirements, acceptance criteria in
   Given/When/Then, design, failure modes, phases with goal, exit criteria and rollback, tasks,
   and a traceability table from requirement to criterion to test to phase. `plan.json` is the
   state the tool owns: phases, tasks, dependencies, and the card, spec and pull request linked
   to each task. The working files of the planning dialogue (scout report, options, challenge
   briefs and verdicts, review rounds and the ledger) sit beside them. `.gitignore` negates the
   directory, as it does for `.marvin/metrics/`. `MARVIN_PLAN_DIR` repoints it. The plan is
   written in English, like specs, because its briefs feed `task-start` and the autopilot's
   English-only children. The dialogue with the user stays in their language.

5. **Review reuses the critic mechanics of ADR-0062, with one critic.** A new read-only
   `marvin-plan-critic` reviews the plan with a snapshot, a ledger on re-dispatch and a
   coverage matrix. Its categories are the five lenses of plan-flow: intent and consistency,
   grounding in the code, data and state, failure and operations, verification and delivery.
   It classifies severity with `skills/task-start/references/critic-severity.md`. Running the
   lenses as five parallel critics is the same question as package C of the critics audit,
   which waits for R6 data. This decision does not settle it, and moving to parallel lenses
   later changes the critic's dispatch, not the plan's shape.

6. **Decisions that are hard to reverse are challenged before the plan is written.** A new
   read-only `marvin-plan-challenger` takes one decision brief (the requirement, the
   constraints, the chosen option and the rejected alternatives, without the conversation) and
   returns `holds`, `holds if` with the assumptions to check, or `reconsider`. Challenges run in
   parallel, one per decision. A `reconsider` goes to the user.

7. **Both agents pin `tools:` and `model:`** (ADR-0057). Both are read-only with
   `tools: Read, Glob, Grep, Bash` and return their report to the calling session, which writes
   it. Both run on `opus`: the critic is the last check on the plan before cards are created,
   and the challenger is the last check on a decision before the plan builds on it.

8. **Learning goes into the lessons store, never into the plugin.** plan-flow's retrospective
   edits its own question bank and checklists. In marvin those files ship inside the installed
   plugin and are not the project's to edit. `plan-retro` writes project lessons with the
   `lessons` tool (`type: process`, with the stage that should have caught the issue), which
   `plan-create` and `task-start` already recall at intake. A change it proposes to marvin's own
   prompts goes into the retro report as a proposal for the marvin repository.

9. **`migration-plan` stays as it is.** It is a light, human-run checklist for upgrades and
   cross-cutting renames and writes no state. Whether it becomes a mode of `plan-create` is
   decided after `plan-create` has been used on real features. Until then the trigger datasets
   of `plan-create`, `migration-plan`, `refactor-plan` and `task-start` must keep the four apart.

## Delivery

Each step is one pull request into `dev`, merged before the next one starts. Steps 2 to 5 each
carry a minor version bump; step 1 changes documentation only:

1. This ADR, as Proposed.
2. The `plan` tool, the `plan.json` contract, the storage under `.marvin/plan/`, and tests.
3. `plan-create`: the skill, the command wrapper, the prompt entry, the plan template, the
   question bank, the two agents and the trigger dataset. The same pull request registers the
   `plan` group in `/marvin:help`: `plan` in `GROUP_PREFIXES` and `GROUP_ORDER`
   (`lib/state.ts`), a blurb in `GROUP_BLURBS` and a synopsis per command in `COMMAND_PROMPTS`
   (`help-content.ts`), and the group in the command reference. Without the prefix, `groupOf`
   files `plan-create` under `core`. The ADR moves to Accepted here.
4. `plan-next` and `plan-status`, each with its `help` synopsis, and the plan-brief intake in
   `task-start`.
5. `plan-retro`, and a `plan` section in the dashboard.

## Consequences

- A large feature keeps one source of truth across many pull requests, and each slice's spec
  starts from the feature's decisions instead of re-deriving them.
- The task pipeline does not change, apart from accepting a plan brief at intake. Every slice
  still passes the DoR gate, the critics, the scope gate and the delivery gate.
- Progress cannot drift from reality, because the tool derives it from cards, specs and pull
  requests rather than storing it.
- A plan task can no longer be bigger than one spec. A plan that needs a larger unit has to
  split it, which is the intent.
- Eighteen tools instead of seventeen, sixteen agents instead of fourteen, and a tenth command
  group.
- The review is a single critic until package C is settled, so a plan review costs one critic
  dispatch per pass, not five plus a judge.

## Alternatives considered

- **Port plan-flow as it is**, one skill and ten agents. Rejected: its executor would be a
  third way to implement code next to `task-implement` and the autopilot, without the seal,
  scope and delivery gates. Its agents inherit the model and every tool, which ADR-0057 rules
  out. Its stack checklists (Supabase, Stripe, Twilio) belong to one project, not to a plugin.
  Its retrospective edits files that marvin's users cannot edit.
- **Extend Path D of `task-start`** to write a parent document beside the first slice's spec.
  Rejected: `task-start` is already the largest skill, and it would gain options, challenges
  and a plan review that only large features need. The parent document would also have no
  owner after the first slice ships.
- **Keep plans as board cards with a shared description.** Rejected: a card holds no decision
  log, no traceability and no dependency graph, and nothing would refuse a broken plan.
- **Five parallel lens critics and a judge now.** Deferred, not rejected: see decision 5.
