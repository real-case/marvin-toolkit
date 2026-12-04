# {Plan title}

<!-- Writing rules, for the author. Delete this comment from the finished plan.
- The plan is self-contained: a person or an agent with the repository and this file, and
  nothing else, must be able to carry it out. No "as discussed", no reference to the dialogue.
- English. Every domain term is in the Glossary.
- IDs (FR-n, NFR-n, AC-n, P<n>, P<n>.T<m>, D<n>) are the ones in plan.json. The plan tool
  validates plan.json; this document must say the same thing.
- One plan task = one future spec and one pull request. It must pass the one-PR test.
- Fill every section, or write `n/a — <reason>`. -->

| Status | Version | Updated |
|---|---|---|
| {draft \| approved} | {0.n \| 1.n} | {YYYY-MM-DD} |

Progress is not tracked here. Run `/marvin:plan-status {slug}`: it derives progress from the
board and the spec corpus.

## How to execute this plan

1. Work phase by phase. Start a phase only after the previous phase meets its exit criteria,
   unless the phase says otherwise.
2. Start a task only when every task in its "Depends on" is done.
3. Each task becomes one spec and one pull request. With marvin, `/marvin:plan-next {slug}`
   picks the next ready task and starts `/marvin:task-start` on it with this plan as context.
   Without marvin, implement the task, prove its acceptance criteria and merge it on its own.
4. When reality differs from the plan, change the plan before continuing. A change to a
   requirement, an acceptance criterion, a public contract or a decision needs the owner's
   approval and a new version in the Change log.

## 0. Context manifest

Facts for reviewers and implementers. Not arguments.

### 0.1 Source

{The original request, verbatim, or a link to it.}

### 0.2 Scope and non-goals

- In scope: {…}
- Out of scope: {…}

### 0.3 Abstraction level

- This plan specifies: {…}
- Left to each task's spec: {…}

### 0.4 Code touched

| Path / symbol / table | Change | New? |
|---|---|---|

### 0.5 Related code (read, not changed)

| Path | Why it matters |
|---|---|

### 0.6 Constraints

{Deadlines, compatibility, technology that must or must not be used, project rules from
CLAUDE.md and ADRs that bind this change, each with its source.}

### 0.7 Decision log

| # | Decision | Alternatives rejected | Why | Challenge |
|---|---|---|---|---|
| D1 | {…} | {…} | {…} | {holds \| holds if … \| reconsider → kept/switched \| not challenged: reversible} |

### 0.8 Assumptions

| # | Assumption | Status | How verified / who confirmed |
|---|---|---|---|
| A1 | {…} | {verified (in code) \| confirmed (by user) \| unconfirmed} | {path:line or "user, <date>"} |

A task that relies on an unconfirmed assumption needs an earlier task that validates it.

### 0.9 Open questions

| # | Question | Blocks | Default if unanswered |
|---|---|---|---|

### 0.10 Lessons applied

| Lesson | How applied |
|---|---|

### 0.11 Glossary

| Term | Meaning |
|---|---|

## 1. Problem and goal

{Who has the problem, what changes for them, and how we will know it worked.}

## 2. Requirements

### 2.1 Functional

| ID | Requirement | Priority |
|---|---|---|
| FR-1 | {…} | {must \| should \| could} |

### 2.2 Non-functional

| ID | Requirement | Measure |
|---|---|---|

## 3. Acceptance criteria

### AC-1 — {name} (covers FR-1)

- **Given** {…}
- **When** {…}
- **Then** {…}
- **Verified by:** {automated test \| manual check \| metric} — {which}

## 4. Design

### 4.1 Chosen approach

{One paragraph. Then the options considered, one line each, and why this one won.}

### 4.2 Components and responsibilities

### 4.3 Data model

### 4.4 Interfaces and contracts

### 4.5 Main flows

## 5. Failure modes and edge cases

| Scenario | Expected behaviour | Handled in |
|---|---|---|

## 6. Phases

### P1 — {name}

- **Goal:** {the working increment this phase delivers}
- **Delivers:** {FR-…}
- **Exit criteria:** {AC-…} pass; {other observable checks}
- **Rollback:** {how to undo this phase}

#### P1.T1 — {task}

- **Depends on:** {— \| P1.T…}
- **Delivers / serves:** {AC-… / FR-…}
- **Files (expected):** `{…}`
- **Done when:** {…}
- **Verify:** `{command}` or {manual check}

## 7. Rollout and rollback

## 8. Traceability and test plan

| FR | AC | Test | Task | Phase |
|---|---|---|---|---|

## 9. Risks

| Risk | Likelihood | Impact | Mitigation | Task |
|---|---|---|---|---|

## 10. Change log

| Version | Date | Change | Reason |
|---|---|---|---|
| 0.1 | {YYYY-MM-DD} | Initial draft | — |
