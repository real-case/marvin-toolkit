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

**1. A re-dispatch carries a ledger and reviews the changes.** At every critic-loop re-dispatch
(`task-start` 8F/8B, `task-implement` 6F/9B, `marvin-tm-executor` §4), the caller passes the
previous report verbatim, read from its receipt, and lists its edits, each with the finding it
answers and the lines it changed. The critic:

- marks each previous finding `fixed`, `still-open` or `regressed`;
- runs the full checklist over the changed lines and whatever refers to them, which is where
  fix-introduced defects appear;
- reports new findings on unchanged ground only under the sticky-severity rules in decision 4.

**2. Every report ends with a coverage matrix.** The spec critic writes one row for each of its
eight categories (3.1–3.8), and the diff critic one row for each of its six (3.1–3.6). Each row
reads `clean`, `findings (ids)` or `n/a`. The `critic-verdict` block mirrors the matrix in a new
`coverage` array.

**3. The budget limits the writing, not the search.** Both critics collect candidates across
every category before they classify any. The 400-word target no longer counts Blockers, Ledger,
Coverage or Further warnings. Warnings past the fifth are listed under **Further warnings**, at
most ten words each, and are never dropped.

**4. One severity rubric, and severity is sticky.**
`skills/task-start/references/critic-severity.md` defines the blocker classes for both critics:
`unprovable`, `incomplete`, `contradiction`, `wrong-behaviour`, `data-loss` and `security`. Every
blocker names its class. On a re-dispatch, a previous warning on unchanged text cannot become a
blocker. A new blocker on unchanged text needs a rubric class and the `[missed]` tag. A diff-critic
smell is a warning until the critic can name the input and the wrong outcome. At that point it is
a `wrong-behaviour` blocker, which matches the autopilot verifier's "major".

**5. What the first pass missed is measured.** The `critic-verdict` block gains `pass`,
`coverage`, and, on a re-dispatch only, `ledger` and `missed`. The schema refuses `ledger` and
`missed` when `pass` is below 2. The `metrics` tool's `critic-verdict` event gains the same
optional `missed`, under the same rule. The roll-up reports it as **R6**,
`rework.critic_missed`, summed per critic. It is null when no re-dispatch recorded a count.

## Consequences

- **The second pass gets shorter and stops moving the goalposts.** It confirms fixes and reviews a
  delta instead of re-sampling the whole subject. The dispatch budgets of ADR-0042 are unchanged.
  This change aims to end more loops at the first pass and to make the second pass cheaper.
- **The first pass costs somewhat more.** Exhaustive collection and the extra sections add
  output, which is the latency ADR-0042 measured. That cost is bounded, because the added
  sections are one short line per item, and it is meant to be paid back by passes that are no
  longer needed. R6 measures whether it is.
- **R6 separates the two causes.** A high `missed` means the first pass is under-searching. A
  high `regressed` count in the ledger means the fixes are what break things.
- **Every new field is optional.** Receipts and metric records written before this ADR still
  parse, and a critic that omits the new fields still produces a valid receipt.
- **Not in this change:** parallel specialised critics, self-consistency sampling, and letting
  the diff critic run a single test. Those are larger experiments, and R6 is the baseline they
  will be judged against.
