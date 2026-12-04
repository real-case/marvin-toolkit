import { test } from "node:test";
import assert from "node:assert/strict";
import { importTs } from "./_tsload.mjs";
import { goodGraph, task } from "./_plan-fixture.mjs";

/**
 * The pure half of the `plan` tool (ADR-0063): shape rules, significance and derived progress,
 * on plain objects.
 */

const {
  validatePlan,
  dependencyCycles,
  significantChanges,
  keepLinks,
  bumpMinor,
  deriveProgress,
  renderProgress,
} = await importTs("src/lib/plan-graph.ts");

const codes = (issues) => issues.map((i) => i.code).sort();

test("a well-formed plan has no issues", () => {
  assert.deepEqual(validatePlan(goodGraph()), []);
});

test("an empty plan reports missing requirements and phases", () => {
  assert.deepEqual(codes(validatePlan({ requirements: [], criteria: [], phases: [] })), [
    "no-phases",
    "no-requirements",
  ]);
});

test("traceability gaps are reported both ways", () => {
  const g = goodGraph();
  g.requirements.push({ id: "FR-3", text: "orphan", priority: "could" });
  g.criteria.push({ id: "AC-3", title: "nobody delivers me", covers: ["FR-1"] });
  g.phases[1].tasks.push(task("P2.T2"));
  assert.deepEqual(codes(validatePlan(g)), [
    "criterion-undelivered",
    "requirement-without-criterion",
    "task-without-requirement",
  ]);
});

test("a non-functional requirement needs no criterion", () => {
  const issues = validatePlan(goodGraph());
  assert.ok(!issues.some((i) => i.message.includes("NFR-1")));
});

test("unknown references, duplicates and a misplaced task id are refused", () => {
  const g = goodGraph();
  g.criteria[0].covers = ["FR-9"];
  g.phases[0].exit = ["AC-1", "AC-9"];
  g.phases[0].tasks[1].depends_on = ["P1.T1", "P7.T1"];
  g.phases[1].tasks.push(task("P1.T1", { serves: ["FR-2"] }));
  const got = codes(validatePlan(g));
  assert.ok(got.includes("unknown-ref"));
  assert.ok(got.includes("duplicate-id"));
  assert.ok(got.includes("task-phase-mismatch"));
});

test("a forward dependency, a cycle and an exit only a later phase delivers are refused", () => {
  const g = goodGraph();
  g.phases[0].tasks[0].depends_on = ["P2.T1"];
  g.phases[0].exit = ["AC-2"];
  const got = codes(validatePlan(g));
  assert.ok(got.includes("forward-dependency"));
  assert.ok(got.includes("dependency-cycle"));
  assert.ok(got.includes("exit-delivered-later"));
});

test("dependencyCycles names each cycle as a closed path", () => {
  const cycles = dependencyCycles([
    task("P1.T1", { depends_on: ["P1.T2"] }),
    task("P1.T2", { depends_on: ["P1.T1"] }),
    task("P1.T3"),
  ]);
  assert.equal(cycles.length, 1);
  assert.equal(cycles[0][0], cycles[0].at(-1));
});

test("a phase with no tasks or no exit is reported", () => {
  const g = goodGraph();
  g.phases.push({ id: "P3", name: "empty", goal: "x", exit: [], rollback: "x", tasks: [] });
  const got = codes(validatePlan(g));
  assert.ok(got.includes("phase-empty"));
  assert.ok(got.includes("phase-without-exit"));
});

test("requirement and criterion edits are significant; task wording is not", () => {
  const before = goodGraph();
  const wording = goodGraph();
  wording.phases[0].tasks[0].title = "renamed";
  assert.deepEqual(significantChanges(before, wording), []);

  const edited = goodGraph();
  edited.requirements[0].text = "export a PDF";
  edited.criteria.pop();
  const reasons = significantChanges(before, edited);
  assert.ok(reasons.includes("requirement FR-1 changed"));
  assert.ok(reasons.includes("criterion AC-2 removed"));
});

test("removing a task that work already started on is significant", () => {
  const before = goodGraph();
  before.phases[1].tasks[0].links = { card: "007" };
  const after = goodGraph();
  after.phases[1].tasks = [];
  assert.ok(significantChanges(before, after).some((r) => r.includes("P2.T1")));
});

test("keepLinks carries stored links into a graph that omits them", () => {
  const before = goodGraph();
  before.phases[0].tasks[1].links = { card: "003", spec: "export-skeleton" };
  const kept = keepLinks(before, goodGraph());
  assert.deepEqual(kept.phases[0].tasks[1].links, { card: "003", spec: "export-skeleton" });
});

test("bumpMinor", () => {
  assert.equal(bumpMinor("0.1"), "0.2");
  assert.equal(bumpMinor("1.0"), "1.1");
  assert.equal(bumpMinor("1.9"), "1.10");
});

const plan = (status = "approved") => ({
  v: 1,
  slug: "report-export",
  title: "Report export",
  status,
  version: status === "approved" ? "1.0" : "0.3",
  created: "2026-12-04T00:00:00.000Z",
  updated: "2026-12-04T00:00:00.000Z",
  changelog: [],
  ...goodGraph(),
});

const none = () => ({ cardRole: null, specStatus: null });

test("a draft has nothing ready", () => {
  const p = deriveProgress(plan("draft"), none);
  assert.equal(p.stage, "draft");
  assert.deepEqual(p.ready, []);
  assert.equal(p.tasks[0].state, "draft");
});

test("an approved plan with nothing started offers the tasks without dependencies", () => {
  const p = deriveProgress(plan(), none);
  assert.equal(p.stage, "approved");
  assert.deepEqual(p.ready, ["P1.T1"]);
  assert.equal(p.tasks[1].state, "waiting");
  assert.deepEqual(p.tasks[1].waiting_on, ["P1.T1"]);
});

test("progress follows the board and the spec corpus", () => {
  const facts = {
    "P1.T1": { cardRole: "done", specStatus: null },
    "P1.T2": { cardRole: "wip", specStatus: "in-progress" },
  };
  const p = deriveProgress(plan(), (t) => facts[t.id] ?? none());
  assert.equal(p.stage, "in-progress");
  assert.deepEqual(
    p.tasks.map((t) => t.state),
    ["done", "active", "waiting"],
  );
  assert.equal(p.phases[0].state, "active");
  assert.equal(p.phases[1].state, "pending");
  assert.deepEqual(p.ready, []);
});

test("a shipped spec is done even when the card says otherwise; a blocked card blocks", () => {
  const facts = {
    "P1.T1": { cardRole: "wip", specStatus: "shipped" },
    "P1.T2": { cardRole: "blocked", specStatus: null },
  };
  const p = deriveProgress(plan(), (t) => facts[t.id] ?? none());
  assert.equal(p.tasks[0].state, "done");
  assert.equal(p.tasks[1].state, "blocked");
});

test("every task done makes the plan done", () => {
  const p = deriveProgress(plan(), () => ({ cardRole: null, specStatus: "shipped" }));
  assert.equal(p.stage, "done");
  assert.ok(p.phases.every((ph) => ph.state === "done"));
  assert.match(renderProgress(p), /stage: done/);
});
