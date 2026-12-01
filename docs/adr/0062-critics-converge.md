# ADR 0062 — Critics that converge: a ledger on re-dispatch, a coverage matrix, one severity rubric

| Field         | Value                                                       |
| ------------- | ----------------------------------------------------------- |
| Status        | **Accepted** |
| Date          | 2026-11-30 |
| Supersedes    | —                                                           |
| Superseded by | —                                                           |
| Related       | [ADR-0039](0039-critique-receipts.md) (the receipts this extends), [ADR-0042](0042-bounded-critique-and-serialised-review.md) (the output budget and dispatch budget this refines), [ADR-0043](0043-task-workflow-metrics.md) (the metrics record that gains R6) |

## Context

The two pipeline critics, `marvin-tm-spec-critic` and `marvin-tm-diff-critic`, often run more
than once on the same task, and each run reports blockers the previous one did not. ADR-0042
recorded that no blocker across six measured passes was a false positive. So the later blockers
are real defects that the earlier passes did not report. Half of them were introduced by the
previous round's own fix, and the rest were already present.

Reading the agents and their call sites gives four reasons why a single pass leaves defects
behind and why the next pass finds different ones:

1. **A re-dispatch has no memory.** The caller passed only "what changed". The critic could not
   see its first report (`task-start` Step 8F said so), so "report what still blocks" had nothing
   to refer to, and the critic reviewed the whole subject again from a fresh context. A fresh full
   review of the same text returns a different sample of its defects.
2. **The output budget limited the search as well as the writing.** ADR-0042's 400-word target
   and five-warning cap were meant to shorten the report. A model writing to a fixed length also
   stops collecting candidates sooner. Warnings past the fifth were reduced to a count, so the
   next pass rediscovered them as new findings, sometimes as blockers.
3. **The checklist had no coverage record.** The workflow said to apply every category, and a
   guideline said to write "none" for an empty one. The report template had no section for it,
   so neither the author nor the next pass could tell a category that was checked and clean from
   one that was never reached.
4. **Severity was not anchored.** Phrases such as "unexplained divergence", "genuinely undefined"
   and "don't demand perfection" left the line between blocker and warning to each sample. One
   pass called a finding a warning, and the next pass called the same unchanged text a blocker.

## Decision

**1. A re-dispatch carries a ledger and reviews the changes.** Every dispatch passes a
`snapshot`, the git object id of what is judged: for the spec critic the spec's blob
(`git hash-object -w`), and for the diff critic a tree of the whole working tree, untracked files
included, written through a temporary index so the real index is untouched. At every critic-loop
re-dispatch (`task-start` 8F/8B, `task-implement` 6F/9B, `marvin-tm-executor` §4), the caller
also passes the previous report verbatim, read from its receipt, and lists its edits. The
critic:

- takes the delta from `git diff <previous snapshot> <snapshot>`, and treats the edit list only
  as a hint, so a change the list leaves out is still reviewed as changed;
- marks each previous finding `fixed`, `still-open` or `regressed`;
- runs the full checklist over the changed ground. That is the delta and everything that depends
  on it: direct references, and also text that shares state, a config key, an environment
  variable, a data format, a schema, a protocol or a contract id with the change;
- reports new findings on unchanged ground only under the sticky-severity rules in decision 4.

A `NEEDS_CONTEXT` re-dispatch is not a critic-loop re-dispatch. It repeats pass 1 with the input
that was missing, under the first-pass rules and budget.

The receipt stays out of every gate. The one reader is the critic's next pass, which reads the
receipt as context and forms its own verdict.

**2. Every report ends with a coverage matrix, on every pass.** The spec critic writes one row for
each of its eight categories (3.1–3.8), and the diff critic one row for each of its six (3.1–3.6).
Each row reads `clean`, `findings (ids)` or `n/a`. On a re-dispatch, `findings` means any current
finding in the category, and `clean` means the changed ground was checked there and nothing is
open. The `critic-verdict` block mirrors the matrix in a `coverage` array, and the schema requires
the `findings` rows to agree with the counters.

**3. The budget limits the writing, not the search.** Both critics collect candidates across
every category before they classify any. The 400-word target no longer counts Blockers, Ledger,
Coverage or Further warnings. Warnings past the fifth are listed under **Further warnings**, at
most ten words each, and are never dropped. A re-dispatch is limited to two new warnings under
Warnings. Any further ones go under Further warnings, and `warnings` counts all of them.

**4. One severity rubric, and severity is sticky without being frozen.**
`skills/task-start/references/critic-severity.md` defines the blocker classes for both critics:
`unprovable`, `incomplete`, `contradiction`, `wrong-behaviour`, `data-loss` and `security`. Every
blocker names its class. On unchanged ground, a previous warning stays a warning unless the critic
names its rubric class. It then becomes a `[missed]` blocker, because a misjudged data-loss or
security finding must not reach the PR. A new blocker there needs a class and the `[missed]` tag,
and a previous blocker is never demoted, only closed through the ledger. On changed ground every
finding is judged fresh. A blocker there that no earlier pass reported is tagged `[introduced]`. A
diff-critic smell is a warning until the critic can name the input and the wrong outcome. At that
point it is a `wrong-behaviour` blocker, which matches the autopilot verifier's "major".

**5. Late blockers are measured, split by cause.** The `critic-verdict` block gains `pass`,
`snapshot`, `coverage` and, on a re-dispatch only, `ledger`, `missed` and `introduced`. The schema
refuses the last three when `pass` is below 2, and refuses `missed + introduced` above the
blockers. The `metrics` tool's `critic-verdict` event gains `missed` and `introduced` under the
same rules. The roll-up reports them as **R6**, `rework.critic_missed` and
`rework.critic_introduced`. Both are summed per critic over one verdict per `(critic, pass)`, the
first, which is how T8 pairs them, and each is null when no re-dispatch recorded a count.

## Consequences

- **The second pass gets shorter and stops moving the goalposts.** It confirms fixes and reviews a
  delta instead of re-sampling the whole subject. The dispatch budgets of ADR-0042 are unchanged.
  This change aims to end more loops at the first pass and to make the second pass cheaper.
- **The first pass costs somewhat more.** Exhaustive collection and the extra sections add
  output, which is the latency ADR-0042 measured. That cost is bounded, because the added
  sections are one short line per item, and it is meant to be paid back by passes that are no
  longer needed. R6 measures whether it is.
- **R6 separates the two causes.** A high `missed` means the first pass is under-searching. A
  high `introduced` means the fixes are what break things.
- **Every new field is optional.** Receipts and metric records written before this ADR still
  parse, and a critic that omits the new fields still produces a valid receipt.
- **Not in this change:** parallel specialised critics, self-consistency sampling, and letting
  the diff critic run a single test. Those are larger experiments, and R6 is the baseline they
  will be judged against.
