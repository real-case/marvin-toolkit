---
description: Start the next ready task of an approved implementation plan — make sure it has a card, build a plan brief (scope, owned acceptance criteria, inherited decisions and constraints) and hand it to task-start or the autopilot, then link the spec back to the plan.
---

# Start the next plan task

Take one task of an approved plan into the task pipeline.

## Arguments

- `$ARGUMENTS` — Optional: a plan slug, a slug and a task id (`pdf-export P2.T1`), and
  `autopilot` to hand the task to the autopilot instead of an interactive `task-start`.

## Instructions

**Read `skills/plan-next/SKILL.md`** and follow its full workflow (steps 1–6). Pass `$ARGUMENTS`
as the plan, task and mode.

## Examples

| Command                           | Behavior                                         |
| --------------------------------- | ------------------------------------------------ |
| `/plan-next`                      | Find the plan and start its next ready task      |
| `/plan-next pdf-export`           | Start the next ready task of one plan            |
| `/plan-next pdf-export P2.T1`     | Start one named task, if its dependencies shipped |
| `/plan-next pdf-export autopilot` | Hand the next task to the autopilot              |
