import { z } from "zod";

/**
 * The critic receipt (ADR-0039) — a critic's verdict as a durable, typed
 * artifact instead of a sentence that survives only as long as the session.
 *
 * Written by the calling session to `.marvin/critique/<NNN>-<slug>.md` at the
 * four spec-backed pipeline call sites (`task-start` 8F/8B, `task-implement`
 * 6F/9B) and ingested by the `report` tool as the fifth `ReportGroup`. This
 * module ships types and a schema ONLY — the roll-up function lives in
 * `plugins/marvin/mcp/server/src/lib/reports.ts`, for the reason stated at
 * {@link TerminalVerdict}.
 */

/**
 * What a critic may EMIT — the five-value vocabulary both agent bodies carry
 * (`marvin-tm-diff-critic`, `marvin-tm-spec-critic`).
 */
export const CritiqueVerdict = z.enum([
  "PASS",
  "PASS WITH WARNINGS",
  "BLOCK",
  "NEEDS_CONTEXT",
  "UNABLE",
]);
export type CritiqueVerdict = z.infer<typeof CritiqueVerdict>;

/**
 * What a RECEIPT may record — the four-value subset, excluding
 * `NEEDS_CONTEXT`.
 *
 * The protocol already states that a `NEEDS_CONTEXT` resolves on its single
 * re-dispatch or becomes `UNABLE`, and is never the verdict recorded
 * (`marvin-tm-spec-critic` Integration point, `task-start/SKILL.md` Step 8F).
 * Excluding it here turns that prose rule into a schema rule: a receipt
 * claiming a non-terminal verdict does not validate.
 *
 * **Roll-up ordering (normative): `BLOCK` > `UNABLE` > `PASS WITH WARNINGS` >
 * `PASS`.** `BLOCK` outranks `UNABLE` because `BLOCK` carries an action and
 * `UNABLE` carries none, and because `task-deliver`'s draft-PR rule keys off
 * `BLOCK` — rolling a `BLOCK` + `UNABLE` pair up to `UNABLE` would silently
 * disarm the one enforcement the receipt promises not to weaken.
 *
 * The ordering has exactly ONE implementation: `rollUp` in
 * `plugins/marvin/mcp/server/src/lib/reports.ts`. It cannot live here — that
 * module imports this package type-only and its unit tests compile it with
 * `packages: "external"`, so a value import would resolve to an uncommitted
 * `dist/contracts/index.js` and make the parser tests depend on a shared-package
 * build. Declaring it in both places would be exactly the unguarded duplication
 * ADR-0039 exists to eliminate, so this comment is the pointer and there is no
 * second copy.
 */
export const TerminalVerdict = z.enum(["PASS", "PASS WITH WARNINGS", "BLOCK", "UNABLE"]);
export type TerminalVerdict = z.infer<typeof TerminalVerdict>;

/** One judged axis: its verdict plus the counts that produced it. */
export const AxisVerdict = z.object({
  verdict: TerminalVerdict,
  blockers: z.number().int().nonnegative(),
  warnings: z.number().int().nonnegative(),
});
export type AxisVerdict = z.infer<typeof AxisVerdict>;

/** Which critic wrote the receipt — the two agent names, as an enum. */
export const CritiqueCritic = z.enum(["marvin-tm-spec-critic", "marvin-tm-diff-critic"]);
export type CritiqueCritic = z.infer<typeof CritiqueCritic>;

/**
 * The three fields the **Inability** section of both report templates already
 * carries, promoted into the block so an inability is machine-readable.
 */
export const CritiqueInability = z.object({
  blocker: z.string().min(1),
  attempted: z.string().min(1),
  recommendation: z.string().min(1),
});
export type CritiqueInability = z.infer<typeof CritiqueInability>;

/**
 * One row of the coverage matrix (ADR-0062): a checklist category the critic
 * owns and what it found there. `clean` means checked and nothing found,
 * `findings` means at least one blocker or warning cites it, `n/a` means the
 * category does not apply to this subject (a bugfix-only section on a feature).
 * The matrix is what tells a later pass which ground was already covered.
 */
export const CoverageResult = z.enum(["clean", "findings", "n/a"]);
export type CoverageResult = z.infer<typeof CoverageResult>;

export const CoverageRow = z.object({
  category: z.string().min(1),
  result: CoverageResult,
});
export type CoverageRow = z.infer<typeof CoverageRow>;

/**
 * The previous pass's findings as this pass judged them (ADR-0062). A re-dispatch
 * receives the previous report and marks each of its findings; these are the
 * counts.
 */
export const CritiqueLedger = z.object({
  fixed: z.number().int().nonnegative(),
  still_open: z.number().int().nonnegative(),
  regressed: z.number().int().nonnegative(),
});
export type CritiqueLedger = z.infer<typeof CritiqueLedger>;

/**
 * One receipt's typed block — the ` ```json critic-verdict ` fence at the tail
 * of a `.marvin/critique/<NNN>-<slug>.md` document.
 *
 * `subject` is the **spec slug, always** — the identity of the task being
 * critiqued, not of the thing the critic looked at, which `critic` already
 * carries (`marvin-tm-spec-critic` judged the spec, `marvin-tm-diff-critic`
 * judged the diff that implements it). That is what makes a receipt resolvable
 * from a spec in both directions: the `report` scan's spec `LinkRef` and the
 * `summary` tool's receipt lookup both key on this one field. There is
 * deliberately no `subject_kind`: it would be a second value the writing model
 * must keep consistent with `critic`, which is the same defect that rules out a
 * stored roll-up.
 *
 * There is deliberately **no roll-up field**. The roll-up is derived from the
 * two axes by the single `rollUp` declaration named at {@link TerminalVerdict},
 * so the value a reader computes and the value a model wrote can never disagree.
 *
 * The refinement makes the receipt fail-closed in one direction: if either axis
 * is `UNABLE`, `inability` is REQUIRED. A receipt cannot claim the semantic gate
 * did not run while declining to say why. It also holds the ADR-0062 fields to
 * their counters: the re-dispatch fields need `pass >= 2`, `missed + introduced`
 * cannot exceed the blockers, and the coverage matrix reports `findings` exactly
 * when the axes count a blocker or a warning.
 */
export const Critique = z
  .object({
    critic: CritiqueCritic,
    /** The spec slug this critique belongs to — non-empty, always. */
    subject: z
      .string()
      .min(1)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "subject must be a spec slug"),
    judged_at: z.string().datetime(),
    compliance: AxisVerdict,
    quality: AxisVerdict,
    inability: CritiqueInability.optional(),
    /** The dispatch number this receipt records, 1-based (ADR-0062). */
    pass: z.number().int().positive().optional(),
    /** One row per checklist category the critic owns (ADR-0062). */
    coverage: z.array(CoverageRow).min(1).optional(),
    /** Re-dispatch only: the previous pass's findings, as this pass judged them. */
    ledger: CritiqueLedger.optional(),
    /**
     * The git object id of what this pass judged: for the diff critic a tree of
     * the whole working tree, untracked files included; for the spec critic the
     * spec's blob. A re-dispatch diffs the previous receipt's snapshot against
     * its own to find the delta, rather than trusting the caller's edit list.
     */
    snapshot: z
      .string()
      .regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/, "snapshot must be a git object id")
      .optional(),
    /**
     * Re-dispatch only: blockers this pass raised on text the previous pass
     * already read and the fix did not touch — what the earlier pass missed,
     * including a previous warning raised to a blocker.
     */
    missed: z.number().int().nonnegative().optional(),
    /**
     * Re-dispatch only: blockers in the fix's own lines, or in text that depends
     * on them, that no earlier pass reported — what the fix introduced.
     */
    introduced: z.number().int().nonnegative().optional(),
  })
  .superRefine((value, ctx) => {
    const unable = value.compliance.verdict === "UNABLE" || value.quality.verdict === "UNABLE";
    if (unable && !value.inability) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["inability"],
        message: "an UNABLE axis requires an inability object (blocker, attempted, recommendation)",
      });
    }
    for (const field of ["ledger", "missed", "introduced"] as const) {
      if (value[field] !== undefined && (value.pass ?? 1) < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field],
          message: `${field} describes a re-dispatch and requires pass >= 2`,
        });
      }
    }
    const blockers = value.compliance.blockers + value.quality.blockers;
    const late = (value.missed ?? 0) + (value.introduced ?? 0);
    if (late > blockers) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["missed"],
        message: `missed + introduced (${late}) cannot exceed the blockers the axes count (${blockers})`,
      });
    }
    if (value.coverage) {
      const reported = blockers + value.compliance.warnings + value.quality.warnings > 0;
      const rowed = value.coverage.some((row) => row.result === "findings");
      if (reported !== rowed) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["coverage"],
          message: reported
            ? "the axes count findings but no coverage row is `findings`"
            : "a coverage row is `findings` but the axes count no blocker or warning",
        });
      }
    }
  });
export type Critique = z.infer<typeof Critique>;
