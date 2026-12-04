import { z } from "zod";

/**
 * The implementation-plan contract (ADR-0063): `plan.json` under `.marvin/plan/<slug>/`, the
 * machine-readable half of a plan. `plan.md` is the document people read; this file is the
 * state the `plan` tool owns: requirements, acceptance criteria, phases, tasks, the card, spec
 * and pull request linked to each task, and the change log.
 *
 * Like the hunt contracts these schemas ARE the runtime validators: the `plan` tool validates
 * every `plan.json` it reads and every one it writes against them, so a file on disk always
 * parses. Progress is deliberately absent: the tool derives it from the board, the spec corpus
 * and the links on every call, so nothing here can go stale.
 *
 * The vocabulary is ASCII and English whatever language the plan's prose is written in.
 */

/** The version every `plan.json` carries. A file with a newer one is refused, never misread. */
export const PLAN_STATE_VERSION = 1;

/** A plan's identity and directory name: kebab-case, at most 64 characters. */
export const PlanSlug = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "a plan slug is kebab-case: lowercase letters, digits, -");
export type PlanSlug = z.infer<typeof PlanSlug>;

/**
 * Stored lifecycle. `draft` while the plan is written and reviewed; `approved` once the user
 * approved it. Whether an approved plan is in progress or done is derived, not stored.
 */
export const PlanStatus = z.enum(["draft", "approved"]);
export type PlanStatus = z.infer<typeof PlanStatus>;

export const RequirementId = z.string().regex(/^(FR|NFR)-\d+$/, "FR-<n> or NFR-<n>");
export const CriterionId = z.string().regex(/^AC-\d+$/, "AC-<n>");
export const PhaseId = z.string().regex(/^P\d+$/, "P<n>");
export const PlanTaskId = z.string().regex(/^P\d+\.T\d+$/, "P<n>.T<m>");

export const Requirement = z
  .object({
    id: RequirementId,
    text: z.string().min(1),
    priority: z.enum(["must", "should", "could"]),
  })
  .strict();
export type Requirement = z.infer<typeof Requirement>;

export const Criterion = z
  .object({
    id: CriterionId,
    title: z.string().min(1),
    /** The requirements this criterion proves. */
    covers: z.array(RequirementId).min(1),
  })
  .strict();
export type Criterion = z.infer<typeof Criterion>;

/** What a plan task points at once work on it starts. Every field is optional and set by `link`. */
export const PlanTaskLinks = z
  .object({
    /** Board card id (`.marvin/track/<id>-*.md`). */
    card: z
      .string()
      .regex(/^\d{3}$/, "a card id is three digits")
      .optional(),
    /** Spec slug in the spec corpus. */
    spec: PlanSlug.optional(),
    /** Pull request URL. */
    pr: z.string().url().optional(),
  })
  .strict();
export type PlanTaskLinks = z.infer<typeof PlanTaskLinks>;

/** One plan task: sized to one spec and one pull request (ADR-0063 §1). */
export const PlanTask = z
  .object({
    id: PlanTaskId,
    title: z.string().min(1),
    depends_on: z.array(PlanTaskId).default([]),
    /** Acceptance criteria this task makes pass. */
    delivers: z.array(CriterionId).default([]),
    /** Requirements this task serves. Empty only for a task another task depends on. */
    serves: z.array(RequirementId).default([]),
    links: PlanTaskLinks.default({}),
  })
  .strict();
export type PlanTask = z.infer<typeof PlanTask>;

export const PlanPhase = z
  .object({
    id: PhaseId,
    name: z.string().min(1),
    /** The working increment this phase delivers. */
    goal: z.string().min(1),
    /** Acceptance criteria that must pass for the phase to be done. */
    exit: z.array(CriterionId).default([]),
    rollback: z.string().min(1),
    tasks: z.array(PlanTask).default([]),
  })
  .strict();
export type PlanPhase = z.infer<typeof PlanPhase>;

/** The part of a plan `revise` replaces: everything a reviewer can ask to change. */
export const PlanGraph = z
  .object({
    requirements: z.array(Requirement).default([]),
    criteria: z.array(Criterion).default([]),
    phases: z.array(PlanPhase).default([]),
  })
  .strict();
export type PlanGraph = z.infer<typeof PlanGraph>;

export const PlanChange = z
  .object({
    version: z.string().regex(/^\d+\.\d+$/),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    change: z.string().min(1),
    reason: z.string().min(1),
    /** A change to a requirement, a criterion, a public contract or a recorded decision. */
    significant: z.boolean(),
  })
  .strict();
export type PlanChange = z.infer<typeof PlanChange>;

export const PlanState = z
  .object({
    v: z.literal(PLAN_STATE_VERSION),
    slug: PlanSlug,
    title: z.string().min(1),
    status: PlanStatus,
    /** `0.<n>` while a draft; `1.0` at approval; the minor number grows with each revision. */
    version: z.string().regex(/^\d+\.\d+$/),
    created: z.string().datetime(),
    updated: z.string().datetime(),
    approved_at: z.string().datetime().optional(),
    requirements: z.array(Requirement),
    criteria: z.array(Criterion),
    phases: z.array(PlanPhase),
    changelog: z.array(PlanChange),
  })
  .strict();
export type PlanState = z.infer<typeof PlanState>;

/** A task's derived state. Never stored: computed from the board, the spec corpus and links. */
export const PlanTaskState = z.enum(["draft", "waiting", "ready", "active", "blocked", "done"]);
export type PlanTaskState = z.infer<typeof PlanTaskState>;
