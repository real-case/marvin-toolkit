# Critic severity rubric

One rubric for both pipeline critics, `marvin-tm-spec-critic` and `marvin-tm-diff-critic`
(ADR-0062). Read it before you classify a finding. A finding's severity comes from this page,
not from how confident you feel or how much the report has to say. Two passes over the same
text have to give the same answer.

## The test

A **blocker** is a finding where following the subject as written leads to one of these:

| Class | Spec critic: the spec is the subject | Diff critic: the diff is the subject |
|---|---|---|
| `unprovable` | A criterion that nothing can prove: untestable, a restatement of the goal, or an oracle that cannot fail on the wrong implementation its `failure:` line describes | An acceptance criterion with no implementing change, or with only a test and no production code behind it |
| `incomplete` | A file or caller that must change and is missing from the contract's `files`, or a cited file that does not exist | A caller of a changed signature left unchanged, or a bugfix without its regression test |
| `contradiction` | Prose that contradicts the contract (`[drift]`), or an approach that diverges from the codebase's pattern with no stated reason | A change that violates a listed non-goal |
| `wrong-behaviour` | An approach that, implemented as written, produces wrong behaviour on a path a caller can reach | Wrong behaviour on a reachable path. Name the input and the outcome. |
| `data-loss` / `security` | An approach that loses or corrupts data, or opens a hole | The same, in the code. This includes a committed secret or a sensitive file path. |

Everything else is a **warning**: cost, clarity, size, redundancy, style, a missing test for a
path that works, an abstraction you would not have written, or a risk that you cannot tie to a
concrete input and outcome. A smell is a warning until you can say "given X, the code does Y
instead of Z". Once you can say it, the smell is a `wrong-behaviour` blocker.

Tag every blocker with its class in the category brackets, for example
`**[grounding · incomplete]**`. A blocker that fits no class above is a warning.

## Severity is sticky across passes

On a re-dispatch you receive the previous report (see your agent body, **Re-dispatch**). Two
rules hold for any finding about text that the fix did not touch:

1. **No promotion.** A finding the previous pass reported as a warning stays a warning. Text
   that has not changed has the same severity it had before.
2. **A new blocker on unchanged text needs a class from the table**, and you tag it `[missed]`.
   It counts toward the report's `missed` total. That total measures what the first pass
   missed, so do not leave anything out of it, and do not add to it to look thorough.

The fix's own lines, and the text they touch, are reviewed as fresh ground with no carried
severity.
