---
description: Close a phase or a whole implementation plan with a retrospective — compare the approved plan with what shipped, record each surprise with the stage that should have caught it, write project lessons, and keep changes to marvin itself as proposals.
---

# Plan retrospective

Close a phase, or the whole plan, and turn its surprises into lessons.

## Arguments

- `$ARGUMENTS` — Optional: a plan slug, and a phase id (`pdf-export P2`). No phase means the
  whole plan.

## Instructions

**Read `skills/plan-retro/SKILL.md`** and follow its full workflow (steps 1–6). Pass
`$ARGUMENTS` as the plan and scope.

## Examples

| Command                       | Behavior                                  |
| ----------------------------- | ----------------------------------------- |
| `/plan-retro pdf-export P1`   | Retro on one finished phase               |
| `/plan-retro pdf-export`      | Retro on the whole plan                   |
| `/plan-retro`                 | Find the plan with a finished phase       |
