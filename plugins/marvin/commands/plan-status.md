---
description: Implementation plan status — every plan with its stage and progress, or one plan's phases and tasks with their cards, specs, pull requests and what is ready, derived from the board and the spec corpus.
---

# Plan status

Show where the implementation plans stand.

## Arguments

- `$ARGUMENTS` — Optional: a plan slug. Empty lists every plan.

## Instructions

Invoke the `plan` MCP tool from the `marvin` server with `action: "status"`, and `slug` set to
`$ARGUMENTS` when it is not empty. Present the returned text as-is; do not add preamble.

To start the next ready task, run `/marvin:plan-next <slug>`.
