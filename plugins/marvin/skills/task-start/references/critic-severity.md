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

On a critic-loop re-dispatch you receive the previous report (see your agent body,
**Re-dispatch**). The delta between the two snapshots splits the subject in two: **changed
ground** is the delta plus everything that depends on it, and **unchanged ground** is the rest.

On unchanged ground, which the previous pass already read:

1. **No silent promotion.** A previous warning stays a warning, unless you can name its rubric
   class. In that case it becomes a blocker tagged `[missed]`, because the earlier pass misjudged
   it. A blocker the first pass called a warning is still a blocker, and it must not reach the PR
   because a rule kept it quiet.
2. **A new blocker needs a class and the `[missed]` tag.** Anything that fits no class is a
   warning.
3. **No demotion.** A previous blocker is resolved through the Ledger (`fixed`), never by being
   restated as a warning.

On changed ground there is no carried severity, and every finding is judged fresh. A blocker
there that no earlier pass reported is tagged `[introduced]`, because the fix created it.
Changed ground includes text with no direct reference to the change when it shares something
with it: the same state, config key, environment variable, file or data format, schema,
protocol or contract id.

`missed` and `introduced` count the two tags, and together they measure the late blockers. A
high `missed` means the earlier pass under-searched, and a high `introduced` means the fixes are
breaking things. Do not leave a blocker out of either count, and do not add to them to look
thorough.
