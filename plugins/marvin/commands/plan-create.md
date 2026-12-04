---
description: Create an implementation plan for a large feature and stop at an approved plan — scout, requirement questions, options, a challenger for hard-to-reverse decisions, a phased plan whose tasks are one spec and one PR each, and an independent plan review. Writes .marvin/plan/<slug>/; starts no work.
---

# Create an implementation plan

Plan a feature that needs several specs and pull requests, and stop at an approved plan.

## Arguments

- `$ARGUMENTS` — The feature request text, a ticket id or URL, a plan slug to resume, or a path
  to a plan written elsewhere to adopt.

## Instructions

**Read `skills/plan-create/SKILL.md`** and follow its full workflow (Steps 0–7). Pass
`$ARGUMENTS` as the request, slug or path.

## Examples

| Command                                        | Behavior                                    |
| ---------------------------------------------- | ------------------------------------------- |
| `/plan-create export reports to PDF for analysts` | Plan a new feature from a request        |
| `/plan-create #482`                            | Plan from a GitHub issue                    |
| `/plan-create pdf-export`                      | Resume the plan where it stopped            |
| `/plan-create docs/rfc/billing-v2.md`          | Adopt a plan written elsewhere, then review |
