import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  PLAN_STATE_VERSION,
  PlanSlug,
  PlanState,
  type PlanState as PlanStateType,
} from "@marvin-toolkit/mcp-shared/contracts";

/**
 * Persistence for implementation plans under `.marvin/plan/` (ADR-0063). Every read validates
 * `plan.json` against the shared contract and every write validates before it touches the disk.
 * A file written by a NEWER marvin is refused with a message that says so, never misread or
 * overwritten.
 *
 * Layout, one directory per plan:
 *   <slug>/plan.json            the state this tool owns
 *   <slug>/plan.md              the document people read (written by the calling session)
 *   <slug>/plan.approved.json   copies taken at approval, for the retro to compare with
 *   <slug>/plan.approved.md
 *   <slug>/…                    the planning dialogue's working files (scout, options, review)
 *
 * The whole directory is a shared record meant to be committed, so no `.gitignore` is written.
 */

export const PLAN_FILE = "plan.json";
export const PLAN_DOC = "plan.md";
export const APPROVED_FILE = "plan.approved.json";
export const APPROVED_DOC = "plan.approved.md";

/** Raised for any state the tool must not act on; the message is fit for the user. */
export class PlanStateError extends Error {}

export function planPath(planDir: string, slug: string): string {
  const parsed = PlanSlug.safeParse(slug);
  if (!parsed.success) throw new PlanStateError(`"${slug}" is not a plan slug (kebab-case).`);
  return join(planDir, slug);
}

export function planExists(planDir: string, slug: string): boolean {
  return existsSync(join(planPath(planDir, slug), PLAN_FILE));
}

function parsePlan(raw: string, where: string): PlanStateType {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new PlanStateError(`${where} is not valid JSON.`);
  }
  const v = (json as { v?: unknown } | null)?.v;
  if (typeof v === "number" && v > PLAN_STATE_VERSION) {
    throw new PlanStateError(
      `${where} was written by a newer marvin (state version ${v}, this one reads ${PLAN_STATE_VERSION}). Update marvin before touching this plan.`,
    );
  }
  const parsed = PlanState.safeParse(json);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .slice(0, 6)
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    throw new PlanStateError(`${where} does not match the plan contract: ${detail}`);
  }
  return parsed.data;
}

export function readPlan(planDir: string, slug: string): PlanStateType {
  const file = join(planPath(planDir, slug), PLAN_FILE);
  if (!existsSync(file)) {
    throw new PlanStateError(`no plan "${slug}" (expected ${file}). Start one with action init.`);
  }
  return parsePlan(readFileSync(file, "utf8"), `.marvin/plan/${slug}/${PLAN_FILE}`);
}

/** Validate, then write through a temporary file so a crash never leaves half a plan. */
export function writePlan(planDir: string, plan: PlanStateType): void {
  const parsed = PlanState.safeParse(plan);
  if (!parsed.success) {
    throw new PlanStateError(
      `refusing to write an invalid plan: ${parsed.error.issues[0]?.path.join(".")}: ${parsed.error.issues[0]?.message}`,
    );
  }
  const dir = planPath(planDir, plan.slug);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, PLAN_FILE);
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(parsed.data, null, 2)}\n`, "utf8");
  renameSync(tmp, file);
}

/** Copy `plan.json` (and `plan.md` when present) to their approved twins. Returns what was copied. */
export function snapshotApproved(planDir: string, slug: string): string[] {
  const dir = planPath(planDir, slug);
  const copied: string[] = [];
  copyFileSync(join(dir, PLAN_FILE), join(dir, APPROVED_FILE));
  copied.push(APPROVED_FILE);
  if (existsSync(join(dir, PLAN_DOC))) {
    copyFileSync(join(dir, PLAN_DOC), join(dir, APPROVED_DOC));
    copied.push(APPROVED_DOC);
  }
  return copied;
}

export interface PlanListing {
  plans: PlanStateType[];
  /** Directories with a `plan.json` that could not be read, with the reason. */
  unreadable: { slug: string; reason: string }[];
}

/** Every plan under the directory, by slug. An absent directory is an empty list. */
export function listPlans(planDir: string): PlanListing {
  const out: PlanListing = { plans: [], unreadable: [] };
  if (!existsSync(planDir)) return out;
  for (const entry of readdirSync(planDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (!PlanSlug.safeParse(entry.name).success) continue;
    if (!existsSync(join(planDir, entry.name, PLAN_FILE))) continue;
    try {
      out.plans.push(readPlan(planDir, entry.name));
    } catch (err) {
      out.unreadable.push({ slug: entry.name, reason: (err as Error).message });
    }
  }
  out.plans.sort((a, b) => a.slug.localeCompare(b.slug));
  return out;
}
