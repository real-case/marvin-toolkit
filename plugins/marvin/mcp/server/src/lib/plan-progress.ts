import { existsSync, readdirSync } from "node:fs";
import type { DashboardPlan, PlanTask } from "@marvin-toolkit/mcp-shared/contracts";
import type { ServerEnv } from "./env.js";
import { deriveProgress, type LinkFacts, type PlanProgress } from "./plan-graph.js";
import { loadConfig } from "../storage/config.js";
import { listPlans } from "../storage/plan.js";
import { resolveSpecDir, readSpecCorpus } from "../storage/spec.js";
import { archiveDir, readAllTasks } from "../storage/tasks.js";

/**
 * Plan progress read from the board and the spec corpus (ADR-0063). Shared by the `plan` tool
 * and the dashboard, so both derive the same stage and the same ready tasks.
 */

export function inArchive(tasksDir: string, card: string): boolean {
  const dir = archiveDir(tasksDir);
  return (
    existsSync(dir) && readdirSync(dir).some((f) => f.startsWith(`${card}-`) && f.endsWith(".md"))
  );
}

/** Board and corpus facts for every task, read once per call. */
export function factsReader(env: ServerEnv): (task: PlanTask) => LinkFacts {
  const { config } = loadConfig(env.configPath, env.projectDir);
  const roleOf = new Map(config.statuses.map((s) => [s.key, s.role]));
  const cards = new Map(
    readAllTasks(env.tasksDir, config).tasks.map((t) => [
      t.frontmatter.id,
      roleOf.get(t.frontmatter.status) ?? null,
    ]),
  );
  const specs = new Map(
    readSpecCorpus(resolveSpecDir(env.projectDir, config.spec)).records.map((r) => [
      r.slug,
      r.status,
    ]),
  );
  return (task) => {
    const card = task.links.card;
    let cardRole: string | null = null;
    if (card) cardRole = cards.get(card) ?? (inArchive(env.tasksDir, card) ? "done" : null);
    const specStatus = task.links.spec ? (specs.get(task.links.spec) ?? null) : null;
    return { cardRole, specStatus };
  };
}

/** One plan as a summary row. */
export function planSummary(p: PlanProgress): DashboardPlan {
  return {
    slug: p.slug,
    title: p.title,
    status: p.status,
    version: p.version,
    stage: p.stage,
    done: p.tasks.filter((t) => t.state === "done").length,
    total: p.tasks.length,
    ready: p.ready,
  };
}

/** Every readable plan as a summary row, and how many plan files could not be read. */
export function planDigest(env: ServerEnv): { plans: DashboardPlan[]; unreadable: number } {
  const { plans, unreadable } = listPlans(env.planDir);
  if (plans.length === 0) return { plans: [], unreadable: unreadable.length };
  const facts = factsReader(env);
  return {
    plans: plans.map((p) => planSummary(deriveProgress(p, facts))),
    unreadable: unreadable.length,
  };
}
