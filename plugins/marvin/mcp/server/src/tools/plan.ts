import { existsSync, readdirSync } from "node:fs";
import { z } from "zod";
import { defineTool, type AnyToolDef, type ToolResult } from "@marvin-toolkit/mcp-shared";
import {
  PlanGraph,
  PlanSlug,
  PlanTaskLinks,
  type PlanState,
  type PlanTask,
} from "@marvin-toolkit/mcp-shared/contracts";
import type { ServerEnv } from "../lib/env.js";
import { keyList, strictInput } from "../lib/strict-input.js";
import {
  allTasks,
  bumpMinor,
  deriveProgress,
  keepLinks,
  renderProgress,
  significantChanges,
  validatePlan,
  type LinkFacts,
  type PlanIssue,
  type PlanProgress,
} from "../lib/plan-graph.js";
import { loadConfig } from "../storage/config.js";
import { resolveSpecDir, readSpecCorpus } from "../storage/spec.js";
import { archiveDir, readAllTasks } from "../storage/tasks.js";
import {
  PlanStateError,
  listPlans,
  planExists,
  readPlan,
  snapshotApproved,
  writePlan,
} from "../storage/plan.js";

/**
 * The implementation plan's deterministic half (ADR-0063): every write to `plan.json`, the shape
 * rules a plan must satisfy, and the progress derived from the board and the spec corpus. The
 * `plan-*` skills decide what the plan says; this tool decides what a change does to the stored
 * plan and refuses what the rules forbid. It never writes `plan.md`, product code or board cards,
 * and never commits.
 */

export const PLAN_ACTIONS = [
  "init",
  "validate",
  "approve",
  "link",
  "status",
  "next",
  "revise",
] as const;

const PlanInput = strictInput(
  z.object({
    action: z.enum(PLAN_ACTIONS).describe("What to do; see the tool description."),
    slug: z
      .string()
      .optional()
      .describe(
        "The plan (kebab-case). Required by every action except status, which lists all plans without it.",
      ),
    title: z.string().min(1).optional().describe("init: the plan's title."),
    graph: z
      .unknown()
      .optional()
      .describe(
        "revise: the whole new { requirements, criteria, phases } (plan.json shape). validate: a graph to check instead of the stored one.",
      ),
    change: z.string().min(1).optional().describe("revise: what changed, one line."),
    reason: z.string().min(1).optional().describe("revise: why, one line."),
    significant: z
      .boolean()
      .optional()
      .describe(
        "revise: the change alters a recorded decision or a public contract. Requirement and criterion changes are detected without it.",
      ),
    user_approved: z
      .boolean()
      .optional()
      .describe(
        "approve, and a significant revise of an approved plan: true only when the user approved this in the conversation.",
      ),
    task: z.string().optional().describe("link: the plan task id, e.g. P2.T3."),
    card: z.string().optional().describe("link: the board card id (three digits)."),
    spec: z.string().optional().describe("link: the spec slug."),
    pr: z.string().optional().describe("link: the pull request URL."),
  }),
  (keys) => `plan does not take ${keyList(keys)}.`,
);
type Input = z.infer<typeof PlanInput>;

export function buildPlanTool(env: ServerEnv): AnyToolDef {
  return defineTool({
    name: "plan",
    description:
      "Implementation plans for large features under .marvin/plan/<slug>/ (ADR-0063), driven by the plan-* commands. " +
      "init creates a draft plan.json; revise replaces its requirements, criteria and phases, bumps the version and logs " +
      "the change (a significant change to an approved plan needs user_approved); validate checks traceability " +
      "(requirement → criterion → task), dependencies and phase exits; approve validates, sets version 1.0 and keeps the " +
      "approved copy; link attaches a board card, spec or pull request to a plan task; status shows progress derived " +
      "from the board and the spec corpus (all plans without a slug); next lists the tasks ready to start, with what " +
      "each owns. Never writes plan.md, code or cards, and never commits.",
    inputSchema: PlanInput,
    handler: (input) => Promise.resolve(planRun(env, input)),
  });
}

function reply(text: string, structured?: Record<string, unknown>): ToolResult {
  return {
    content: [{ type: "text", text }],
    ...(structured ? { structuredContent: structured } : {}),
  };
}

function fail(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

function nowIso(): string {
  return new Date().toISOString();
}

function today(): string {
  return nowIso().slice(0, 10);
}

function requireSlug(input: Input): string {
  if (!input.slug) throw new PlanStateError(`${input.action} needs slug.`);
  return input.slug;
}

function issuesText(issues: PlanIssue[]): string {
  return issues.map((i) => `- [${i.code}] ${i.message}`).join("\n");
}

function parseGraph(raw: unknown): z.infer<typeof PlanGraph> {
  const parsed = PlanGraph.safeParse(raw);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .slice(0, 6)
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    throw new PlanStateError(`graph does not match the plan contract: ${detail}`);
  }
  return parsed.data;
}

function planRun(env: ServerEnv, input: Input): ToolResult {
  try {
    switch (input.action) {
      case "init":
        return planInit(env, input);
      case "validate":
        return planValidate(env, input);
      case "approve":
        return planApprove(env, input);
      case "link":
        return planLink(env, input);
      case "status":
        return planStatus(env, input);
      case "next":
        return planNext(env, input);
      case "revise":
        return planRevise(env, input);
    }
  } catch (err) {
    if (err instanceof PlanStateError) return fail(err.message);
    throw err;
  }
}

function planInit(env: ServerEnv, input: Input): ToolResult {
  const slug = requireSlug(input);
  if (!PlanSlug.safeParse(slug).success) {
    return fail(`"${slug}" is not a plan slug: use kebab-case, at most 64 characters.`);
  }
  if (!input.title) return fail("init needs title.");
  if (planExists(env.planDir, slug)) {
    return fail(`plan "${slug}" already exists. Use revise to change it, or pick another slug.`);
  }
  const now = nowIso();
  const plan: PlanState = {
    v: 1,
    slug,
    title: input.title,
    status: "draft",
    version: "0.1",
    created: now,
    updated: now,
    requirements: [],
    criteria: [],
    phases: [],
    changelog: [
      { version: "0.1", date: today(), change: "Plan started", reason: "init", significant: false },
    ],
  };
  writePlan(env.planDir, plan);
  return reply(
    `Created plan "${slug}" (draft 0.1) at .marvin/plan/${slug}/plan.json. Write plan.md beside it, then record the requirements, criteria and phases with action revise.`,
    { slug, status: plan.status, version: plan.version },
  );
}

function planValidate(env: ServerEnv, input: Input): ToolResult {
  const graph =
    input.graph !== undefined ? parseGraph(input.graph) : readPlan(env.planDir, requireSlug(input));
  const issues = validatePlan(graph);
  const subject = input.graph !== undefined ? "The graph" : `Plan "${input.slug}"`;
  return reply(
    issues.length === 0
      ? `${subject} is valid: every requirement is traced to a criterion and a task, dependencies are sound, and every phase exit can be met.`
      : `${subject} has ${issues.length} problem(s):\n${issuesText(issues)}`,
    { valid: issues.length === 0, issues },
  );
}

function planApprove(env: ServerEnv, input: Input): ToolResult {
  const slug = requireSlug(input);
  const plan = readPlan(env.planDir, slug);
  if (plan.status !== "draft")
    return fail(`plan "${slug}" is already ${plan.status} (version ${plan.version}).`);
  if (input.user_approved !== true) {
    return fail(
      "approve needs user_approved: true, set only when the user approved the plan in the conversation.",
    );
  }
  const issues = validatePlan(plan);
  if (issues.length > 0) {
    return fail(
      `plan "${slug}" cannot be approved: ${issues.length} problem(s):\n${issuesText(issues)}`,
    );
  }
  const now = nowIso();
  const approved: PlanState = {
    ...plan,
    status: "approved",
    version: "1.0",
    updated: now,
    approved_at: now,
    changelog: [
      ...plan.changelog,
      {
        version: "1.0",
        date: today(),
        change: "Plan approved",
        reason: "user approval",
        significant: false,
      },
    ],
  };
  writePlan(env.planDir, approved);
  const copied = snapshotApproved(env.planDir, slug);
  return reply(
    `Plan "${slug}" approved as version 1.0. Kept ${copied.join(" and ")} for the retro. Nothing was started: cards and specs come only when the user asks for them.`,
    { slug, status: "approved", version: "1.0", copied },
  );
}

function planRevise(env: ServerEnv, input: Input): ToolResult {
  const slug = requireSlug(input);
  const plan = readPlan(env.planDir, slug);
  if (input.graph === undefined)
    return fail("revise needs graph: the whole new { requirements, criteria, phases }.");
  if (!input.change || !input.reason) return fail("revise needs change and reason, one line each.");
  const next = keepLinks(plan, parseGraph(input.graph));
  const detected = significantChanges(plan, next);
  const significant = input.significant === true || detected.length > 0;

  if (plan.status === "approved") {
    const issues = validatePlan(next);
    if (issues.length > 0) {
      return fail(
        `an approved plan must stay valid; the revision has ${issues.length} problem(s):\n${issuesText(issues)}`,
      );
    }
    if (significant && input.user_approved !== true) {
      const why = detected.length > 0 ? detected.join("; ") : "flagged significant by the caller";
      return fail(
        `this revision of the approved plan "${slug}" is significant (${why}). Ask the user, then call again with user_approved: true.`,
      );
    }
  }
  const version = bumpMinor(plan.version);
  const revised: PlanState = {
    ...plan,
    ...next,
    version,
    updated: nowIso(),
    changelog: [
      ...plan.changelog,
      { version, date: today(), change: input.change, reason: input.reason, significant },
    ],
  };
  writePlan(env.planDir, revised);
  const remaining = plan.status === "draft" ? validatePlan(revised) : [];
  const tail =
    remaining.length > 0
      ? `\nStill to fix before approval (${remaining.length}):\n${issuesText(remaining)}`
      : "";
  return reply(
    `Plan "${slug}" revised to ${version}${significant ? " (significant)" : ""}.${tail}`,
    { slug, version, significant, detected, issues: remaining },
  );
}

function planLink(env: ServerEnv, input: Input): ToolResult {
  const slug = requireSlug(input);
  if (!input.task) return fail("link needs task, e.g. P2.T3.");
  if (input.card === undefined && input.spec === undefined && input.pr === undefined) {
    return fail("link needs at least one of card, spec, pr.");
  }
  const plan = readPlan(env.planDir, slug);
  if (plan.status !== "approved")
    return fail(`plan "${slug}" is a draft; approve it before linking work to it.`);
  const entry = allTasks(plan).find((t) => t.task.id === input.task);
  if (!entry) return fail(`plan "${slug}" has no task ${input.task}.`);

  const patch = PlanTaskLinks.safeParse({
    ...(input.card !== undefined ? { card: input.card } : {}),
    ...(input.spec !== undefined ? { spec: input.spec } : {}),
    ...(input.pr !== undefined ? { pr: input.pr } : {}),
  });
  if (!patch.success) return fail(`link: ${patch.error.issues[0]?.message}`);
  if (patch.data.card) {
    const { config } = loadConfig(env.configPath, env.projectDir);
    const onBoard = readAllTasks(env.tasksDir, config).tasks.some(
      (t) => t.frontmatter.id === patch.data.card,
    );
    if (!onBoard && !inArchive(env.tasksDir, patch.data.card)) {
      return fail(`card ${patch.data.card} is not on the board.`);
    }
  }
  for (const other of allTasks(plan)) {
    if (other.task.id === input.task) continue;
    if (patch.data.card && other.task.links.card === patch.data.card) {
      return fail(`card ${patch.data.card} is already linked to ${other.task.id}.`);
    }
    if (patch.data.spec && other.task.links.spec === patch.data.spec) {
      return fail(`spec ${patch.data.spec} is already linked to ${other.task.id}.`);
    }
  }
  const updated: PlanState = {
    ...plan,
    updated: nowIso(),
    phases: plan.phases.map((p) => ({
      ...p,
      tasks: p.tasks.map((t) =>
        t.id === input.task ? { ...t, links: { ...t.links, ...patch.data } } : t,
      ),
    })),
  };
  writePlan(env.planDir, updated);
  const links = allTasks(updated).find((t) => t.task.id === input.task)!.task.links;
  return reply(`Linked ${input.task} of plan "${slug}": ${JSON.stringify(links)}.`, {
    slug,
    task: input.task,
    links,
  });
}

function inArchive(tasksDir: string, card: string): boolean {
  const dir = archiveDir(tasksDir);
  return (
    existsSync(dir) && readdirSync(dir).some((f) => f.startsWith(`${card}-`) && f.endsWith(".md"))
  );
}

/** Board and corpus facts for every task, read once per call. */
function factsReader(env: ServerEnv): (task: PlanTask) => LinkFacts {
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

function planStatus(env: ServerEnv, input: Input): ToolResult {
  const facts = factsReader(env);
  if (input.slug) {
    const progress = deriveProgress(readPlan(env.planDir, input.slug), facts);
    return reply(renderProgress(progress), {
      plan: progress as unknown as Record<string, unknown>,
    });
  }
  const { plans, unreadable } = listPlans(env.planDir);
  if (plans.length === 0 && unreadable.length === 0) {
    return reply("No plans yet. Start one with /marvin:plan-create.", { plans: [] });
  }
  const rows = plans.map((p) => deriveProgress(p, facts));
  const lines = [
    "| Plan | Status | Version | Stage | Tasks done | Ready |",
    "|---|---|---|---|---|---|",
    ...rows.map((r) => {
      const done = r.tasks.filter((t) => t.state === "done").length;
      return `| ${r.slug} — ${r.title} | ${r.status} | ${r.version} | ${r.stage} | ${done}/${r.tasks.length} | ${r.ready.join(", ") || "—"} |`;
    }),
    ...unreadable.map((u) => `\nUnreadable: ${u.slug}: ${u.reason}`),
  ];
  return reply(lines.join("\n"), {
    plans: rows.map((r) => summaryOf(r)),
    unreadable,
  });
}

function summaryOf(r: PlanProgress): Record<string, unknown> {
  return {
    slug: r.slug,
    title: r.title,
    status: r.status,
    version: r.version,
    stage: r.stage,
    done: r.tasks.filter((t) => t.state === "done").length,
    total: r.tasks.length,
    ready: r.ready,
  };
}

function planNext(env: ServerEnv, input: Input): ToolResult {
  const slug = requireSlug(input);
  const plan = readPlan(env.planDir, slug);
  if (plan.status !== "approved")
    return fail(`plan "${slug}" is a draft; nothing is ready before approval.`);
  const progress = deriveProgress(plan, factsReader(env));
  if (progress.ready.length === 0) {
    const text =
      progress.stage === "done"
        ? `Plan "${slug}" is done: every task is done.`
        : `Nothing in plan "${slug}" is ready: every open task waits on a dependency or is already in progress.\n\n${renderProgress(progress)}`;
    return reply(text, { slug, ready: [], stage: progress.stage });
  }
  const reqs = new Map(plan.requirements.map((r) => [r.id, r]));
  const acs = new Map(plan.criteria.map((c) => [c.id, c]));
  const briefs = progress.ready.map((id) => {
    const { task, phase } = allTasks(plan).find((t) => t.task.id === id)!;
    return {
      task: { id: task.id, title: task.title, depends_on: task.depends_on },
      phase: {
        id: phase.id,
        name: phase.name,
        goal: phase.goal,
        exit: phase.exit,
        rollback: phase.rollback,
      },
      delivers: task.delivers.map((a) => acs.get(a)!).filter(Boolean),
      serves: task.serves.map((r) => reqs.get(r)!).filter(Boolean),
      dependencies: task.depends_on.map((d) => {
        const dep = allTasks(plan).find((t) => t.task.id === d)!.task;
        return { id: d, title: dep.title, links: dep.links };
      }),
    };
  });
  const first = briefs[0]!;
  const text = [
    `Ready in plan "${slug}": ${progress.ready.join(", ")}.`,
    "",
    `Next: ${first.task.id} — ${first.task.title}`,
    `Phase ${first.phase.id} — ${first.phase.name}: ${first.phase.goal}`,
    `Delivers: ${first.delivers.map((a) => `${a.id} ${a.title}`).join("; ") || "—"}`,
    `Serves: ${first.serves.map((r) => `${r.id} ${r.text}`).join("; ") || "—"}`,
    `Builds on: ${first.dependencies.map((d) => `${d.id} ${d.title}${d.links.spec ? ` (spec ${d.links.spec})` : ""}`).join("; ") || "—"}`,
    "",
    `Read .marvin/plan/${slug}/plan.md for the design, decisions and constraints this task inherits.`,
  ].join("\n");
  return reply(text, { slug, ready: progress.ready, briefs });
}
