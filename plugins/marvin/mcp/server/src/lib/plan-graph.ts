import type {
  PlanGraph,
  PlanPhase,
  PlanState,
  PlanTask,
  PlanTaskState,
} from "@marvin-toolkit/mcp-shared/contracts";

/**
 * The pure half of the `plan` tool (ADR-0063): the shape rules a plan must satisfy, what makes a
 * revision significant, and the progress derived from the board and the spec corpus. Nothing
 * here touches the disk, so every rule is tested on plain objects.
 */

export interface PlanIssue {
  /** Stable machine code, ASCII. */
  code: string;
  message: string;
}

/** Every task of a plan in plan order, each with its phase. */
export function allTasks(graph: PlanGraph): { task: PlanTask; phase: PlanPhase; index: number }[] {
  const out: { task: PlanTask; phase: PlanPhase; index: number }[] = [];
  graph.phases.forEach((phase, index) => {
    for (const task of phase.tasks) out.push({ task, phase, index });
  });
  return out;
}

function duplicates(ids: string[]): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const id of ids) (seen.has(id) ? dup : seen).add(id);
  return [...dup];
}

/**
 * The shape rules of decision 3: traceability from requirement to criterion to task, a sound
 * dependency graph, and phases whose exit can actually be met. An empty list means valid.
 */
export function validatePlan(graph: PlanGraph): PlanIssue[] {
  const issues: PlanIssue[] = [];
  const add = (code: string, message: string) => issues.push({ code, message });
  const tasks = allTasks(graph);

  if (graph.requirements.length === 0) add("no-requirements", "the plan has no requirements");
  if (graph.phases.length === 0) add("no-phases", "the plan has no phases");

  const groups: [string, string[]][] = [
    ["requirement", graph.requirements.map((r) => r.id)],
    ["criterion", graph.criteria.map((c) => c.id)],
    ["phase", graph.phases.map((p) => p.id)],
    ["task", tasks.map((t) => t.task.id)],
  ];
  for (const [kind, ids] of groups) {
    for (const id of duplicates(ids)) add("duplicate-id", `${kind} ${id} is defined twice`);
  }

  const reqIds = new Set(graph.requirements.map((r) => r.id));
  const acIds = new Set(graph.criteria.map((c) => c.id));
  const taskPhase = new Map(tasks.map((t) => [t.task.id, t.index]));

  for (const c of graph.criteria) {
    for (const r of c.covers) {
      if (!reqIds.has(r)) add("unknown-ref", `${c.id} covers ${r}, which is not a requirement`);
    }
  }
  for (const p of graph.phases) {
    for (const ac of p.exit) {
      if (!acIds.has(ac)) add("unknown-ref", `${p.id} exit cites ${ac}, which is not a criterion`);
    }
  }
  for (const { task, phase } of tasks) {
    if (!task.id.startsWith(`${phase.id}.`)) {
      add(
        "task-phase-mismatch",
        `${task.id} sits in ${phase.id}; its id must start with ${phase.id}.`,
      );
    }
    for (const ac of task.delivers) {
      if (!acIds.has(ac)) add("unknown-ref", `${task.id} delivers ${ac}, which is not a criterion`);
    }
    for (const r of task.serves) {
      if (!reqIds.has(r)) add("unknown-ref", `${task.id} serves ${r}, which is not a requirement`);
    }
    for (const d of task.depends_on) {
      if (!taskPhase.has(d)) add("unknown-ref", `${task.id} depends on ${d}, which is not a task`);
    }
  }

  // Traceability, forward: every functional requirement is proved by a criterion, and every
  // criterion is made to pass by a task.
  const covered = new Set(graph.criteria.flatMap((c) => c.covers));
  for (const r of graph.requirements) {
    if (r.id.startsWith("FR-") && !covered.has(r.id)) {
      add("requirement-without-criterion", `${r.id} has no acceptance criterion`);
    }
  }
  const delivered = new Map<string, number[]>();
  for (const { task, index } of tasks) {
    for (const ac of task.delivers) delivered.set(ac, [...(delivered.get(ac) ?? []), index]);
  }
  for (const c of graph.criteria) {
    if (!delivered.has(c.id)) add("criterion-undelivered", `${c.id} is delivered by no task`);
  }

  // Traceability, backward: a task serves a requirement, or enables a task that depends on it.
  const dependedOn = new Set(tasks.flatMap((t) => t.task.depends_on));
  for (const { task } of tasks) {
    if (task.serves.length === 0 && !dependedOn.has(task.id)) {
      add("task-without-requirement", `${task.id} serves no requirement and no task depends on it`);
    }
  }

  graph.phases.forEach((p, index) => {
    if (p.tasks.length === 0) add("phase-empty", `${p.id} has no tasks`);
    if (p.exit.length === 0) add("phase-without-exit", `${p.id} cites no criterion in its exit`);
    for (const ac of p.exit) {
      const at = delivered.get(ac);
      if (at && Math.min(...at) > index) {
        add("exit-delivered-later", `${p.id} exit cites ${ac}, which only a later phase delivers`);
      }
    }
  });

  for (const { task, index } of tasks) {
    for (const d of task.depends_on) {
      const at = taskPhase.get(d);
      if (at !== undefined && at > index) {
        add("forward-dependency", `${task.id} depends on ${d}, which is in a later phase`);
      }
    }
  }

  for (const cycle of dependencyCycles(tasks.map((t) => t.task))) {
    add("dependency-cycle", `dependency cycle: ${cycle.join(" -> ")}`);
  }
  return issues;
}

/** Each cycle once, as the path that closes it (`a -> b -> a`). */
export function dependencyCycles(tasks: PlanTask[]): string[][] {
  const deps = new Map(tasks.map((t) => [t.id, t.depends_on]));
  const state = new Map<string, "open" | "closed">();
  const cycles: string[][] = [];
  const stack: string[] = [];
  const visit = (id: string): void => {
    state.set(id, "open");
    stack.push(id);
    for (const d of deps.get(id) ?? []) {
      if (!deps.has(d)) continue;
      const s = state.get(d);
      if (s === "open") cycles.push([...stack.slice(stack.indexOf(d)), d]);
      else if (s === undefined) visit(d);
    }
    stack.pop();
    state.set(id, "closed");
  };
  for (const t of tasks) if (!state.has(t.id)) visit(t.id);
  return cycles;
}

/**
 * Why a revision is significant without the caller saying so: a requirement or a criterion was
 * added, removed or changed, or a task that already has a card, spec or pull request was
 * removed. Decisions and contracts live in `plan.md`, so for those the caller's flag is the rule.
 */
export function significantChanges(before: PlanGraph, after: PlanGraph): string[] {
  const reasons: string[] = [];
  const diff = <T extends { id: string }>(kind: string, a: T[], b: T[]) => {
    const left = new Map(a.map((x) => [x.id, JSON.stringify(x)]));
    const right = new Map(b.map((x) => [x.id, JSON.stringify(x)]));
    for (const [id, v] of left) {
      if (!right.has(id)) reasons.push(`${kind} ${id} removed`);
      else if (right.get(id) !== v) reasons.push(`${kind} ${id} changed`);
    }
    for (const id of right.keys()) if (!left.has(id)) reasons.push(`${kind} ${id} added`);
  };
  diff("requirement", before.requirements, after.requirements);
  diff("criterion", before.criteria, after.criteria);
  const kept = new Set(allTasks(after).map((t) => t.task.id));
  for (const { task } of allTasks(before)) {
    const linked = task.links.card || task.links.spec || task.links.pr;
    if (linked && !kept.has(task.id))
      reasons.push(`task ${task.id} removed though work on it started`);
  }
  return reasons;
}

/** Carry each task's links over from the stored plan when the revised graph leaves them out. */
export function keepLinks(before: PlanGraph, after: PlanGraph): PlanGraph {
  const old = new Map(allTasks(before).map((t) => [t.task.id, t.task.links]));
  return {
    ...after,
    phases: after.phases.map((p) => ({
      ...p,
      tasks: p.tasks.map((t) => ({ ...t, links: { ...(old.get(t.id) ?? {}), ...t.links } })),
    })),
  };
}

/** `0.3` → `0.4`, `1.0` → `1.1`. */
export function bumpMinor(version: string): string {
  const [major, minor] = version.split(".").map(Number);
  return `${major}.${(minor ?? 0) + 1}`;
}

/** What the board and the corpus say about one task's links. */
export interface LinkFacts {
  /** The card's status role, or null when the task has no card or the card is not on the board. */
  cardRole: string | null;
  /** The spec's status, or null when the task has no spec or the spec is not in the corpus. */
  specStatus: string | null;
}

export interface TaskProgress {
  id: string;
  title: string;
  phase: string;
  state: PlanTaskState;
  depends_on: string[];
  /** Dependencies not yet done; empty for a task that is ready, active or done. */
  waiting_on: string[];
  links: PlanTask["links"];
  card_role: string | null;
  spec_status: string | null;
}

export interface PhaseProgress {
  id: string;
  name: string;
  state: "pending" | "active" | "done";
  done: number;
  total: number;
}

export interface PlanProgress {
  slug: string;
  title: string;
  status: PlanState["status"];
  version: string;
  /** `draft`, `approved` (nothing started), `in-progress` or `done`. Derived. */
  stage: "draft" | "approved" | "in-progress" | "done";
  phases: PhaseProgress[];
  tasks: TaskProgress[];
  ready: string[];
}

function ownState(facts: LinkFacts): "done" | "active" | "blocked" | null {
  if (facts.specStatus === "shipped" || facts.cardRole === "done") return "done";
  if (facts.cardRole === "blocked") return "blocked";
  if (facts.cardRole === "wip" || facts.cardRole === "review") return "active";
  if (facts.specStatus && facts.specStatus !== "superseded") return "active";
  return null;
}

/**
 * Progress, derived on every call: a task is `done` when its spec shipped or its card is in a
 * done-role status; `active` when its card is in progress or under review, or its spec exists
 * and has not shipped; `blocked` when its card is; otherwise `ready` once every dependency is
 * done, and `waiting` until then. Nothing is `ready` before the plan is approved.
 */
export function deriveProgress(
  plan: PlanState,
  factsFor: (task: PlanTask) => LinkFacts,
): PlanProgress {
  const entries = allTasks(plan);
  const own = new Map(entries.map(({ task }) => [task.id, { task, facts: factsFor(task) }]));
  const isDone = (id: string) => {
    const e = own.get(id);
    return e ? ownState(e.facts) === "done" : false;
  };
  const tasks: TaskProgress[] = entries.map(({ task, phase }) => {
    const { facts } = own.get(task.id)!;
    const waiting = task.depends_on.filter((d) => !isDone(d));
    const mine = ownState(facts);
    let state: PlanTaskState;
    if (mine) state = mine;
    else if (plan.status === "draft") state = "draft";
    else state = waiting.length === 0 ? "ready" : "waiting";
    return {
      id: task.id,
      title: task.title,
      phase: phase.id,
      state,
      depends_on: task.depends_on,
      waiting_on: state === "waiting" || state === "draft" ? waiting : [],
      links: task.links,
      card_role: facts.cardRole,
      spec_status: facts.specStatus,
    };
  });
  const phases: PhaseProgress[] = plan.phases.map((p) => {
    const mine = tasks.filter((t) => t.phase === p.id);
    const done = mine.filter((t) => t.state === "done").length;
    const started = mine.some(
      (t) => t.state === "active" || t.state === "done" || t.state === "blocked",
    );
    return {
      id: p.id,
      name: p.name,
      state: mine.length > 0 && done === mine.length ? "done" : started ? "active" : "pending",
      done,
      total: mine.length,
    };
  });
  const allDone = tasks.length > 0 && tasks.every((t) => t.state === "done");
  const anyStarted = tasks.some(
    (t) => t.state === "active" || t.state === "done" || t.state === "blocked",
  );
  return {
    slug: plan.slug,
    title: plan.title,
    status: plan.status,
    version: plan.version,
    stage:
      plan.status === "draft"
        ? "draft"
        : allDone
          ? "done"
          : anyStarted
            ? "in-progress"
            : "approved",
    phases,
    tasks,
    ready: tasks.filter((t) => t.state === "ready").map((t) => t.id),
  };
}

/** The plan as a Markdown progress report. */
export function renderProgress(p: PlanProgress): string {
  const lines = [
    `# Plan ${p.slug} — ${p.title}`,
    "",
    `Status: ${p.status} · version ${p.version} · stage: ${p.stage}`,
    "",
    "| Phase | State | Tasks done |",
    "|---|---|---|",
    ...p.phases.map((ph) => `| ${ph.id} — ${ph.name} | ${ph.state} | ${ph.done}/${ph.total} |`),
    "",
    "| Task | State | Card | Spec | PR | Waiting on |",
    "|---|---|---|---|---|---|",
    ...p.tasks.map(
      (t) =>
        `| ${t.id} — ${t.title} | ${t.state} | ${t.links.card ?? "—"} | ${t.links.spec ?? "—"} | ${t.links.pr ?? "—"} | ${t.waiting_on.join(", ") || "—"} |`,
    ),
    "",
    `Ready: ${p.ready.join(", ") || "none"}`,
  ];
  return lines.join("\n");
}
