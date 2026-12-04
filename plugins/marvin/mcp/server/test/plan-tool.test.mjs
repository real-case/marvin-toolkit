import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importTs } from "./_tsload.mjs";
import { goodGraph } from "./_plan-fixture.mjs";

/**
 * The `plan` tool (ADR-0063) driven through its handler in a throwaway project: a plan's life
 * from init to done, the refusals that keep it consistent, and the state-version refusal.
 */

const { buildPlanTool, PLAN_ACTIONS } = await importTs("src/tools/plan.ts");

const textOf = (r) => r.content.map((c) => c.text).join("\n");

function project() {
  const root = mkdtempSync(join(tmpdir(), "marvin-plan-"));
  const env = {
    projectDir: root,
    configPath: join(root, ".marvin", "config.json"),
    tasksDir: join(root, ".marvin", "track"),
    planDir: join(root, ".marvin", "plan"),
  };
  return { root, env, tool: buildPlanTool(env) };
}

const withProject = (fn) => async () => {
  const p = project();
  try {
    await fn(p);
  } finally {
    rmSync(p.root, { recursive: true, force: true });
  }
};

function card(root, id, status, title = "a card") {
  const dir = join(root, ".marvin", "track");
  mkdirSync(dir, { recursive: true });
  const now = "2026-12-04T00:00:00.000Z";
  writeFileSync(
    join(dir, `${id}-card.md`),
    `---\nid: "${id}"\ntype: feature\nstatus: ${status}\ntitle: ${title}\nbranch: feat/${id}\ncreated: ${now}\nupdated: ${now}\n---\n\nbody\n`,
  );
}

function spec(root, slug, status, num = "001") {
  const dir = join(root, ".marvin", "task");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${num}-${slug}.md`),
    `---\nslug: ${slug}\nstatus: ${status}\n---\n\n# ${slug}\n`,
  );
}

const stored = (env, slug = "report-export") =>
  JSON.parse(readFileSync(join(env.planDir, slug, "plan.json"), "utf8"));

async function ok(tool, input) {
  const r = await tool.handler(input);
  assert.notEqual(r.isError, true, textOf(r));
  return r;
}

async function refused(tool, input, pattern) {
  const r = await tool.handler(input);
  assert.equal(r.isError, true, `expected a refusal, got: ${textOf(r)}`);
  if (pattern) assert.match(textOf(r), pattern);
  return r;
}

const revise = (graph, over = {}) => ({
  action: "revise",
  slug: "report-export",
  graph,
  change: "graph",
  reason: "review",
  ...over,
});

test("the tool is named plan, text first, and its input is strict", () => {
  const { tool } = project();
  assert.equal(tool.name, "plan");
  assert.equal(tool.meta, undefined, "no widget bound");
  assert.deepEqual([...PLAN_ACTIONS].sort(), [
    "approve",
    "init",
    "link",
    "next",
    "revise",
    "status",
    "validate",
  ]);
  assert.equal(tool.inputSchema.safeParse({ action: "status", snapshot: true }).success, false);
});

test(
  "a plan's life: init, revise, approve, link, next, status, done",
  withProject(async ({ root, env, tool }) => {
    await ok(tool, { action: "init", slug: "report-export", title: "Report export" });
    let p = stored(env);
    assert.equal(p.status, "draft");
    assert.equal(p.version, "0.1");
    assert.ok(
      !existsSync(join(env.planDir, ".gitignore")),
      "a shared record: nothing self-ignored",
    );

    const draft = await ok(
      tool,
      revise({ ...goodGraph(), criteria: goodGraph().criteria.slice(0, 1) }),
    );
    assert.match(textOf(draft), /Still to fix before approval/, "a draft may be incomplete");
    await ok(tool, revise(goodGraph()));
    p = stored(env);
    assert.equal(p.version, "0.3");
    assert.equal(p.changelog.length, 3);

    const valid = await ok(tool, { action: "validate", slug: "report-export" });
    assert.equal(valid.structuredContent.valid, true);

    await refused(tool, { action: "next", slug: "report-export" }, /draft/);
    await refused(tool, { action: "approve", slug: "report-export" }, /user_approved/);
    writeFileSync(join(env.planDir, "report-export", "plan.md"), "# Report export\n");
    const approved = await ok(tool, {
      action: "approve",
      slug: "report-export",
      user_approved: true,
    });
    assert.match(textOf(approved), /Nothing was started/);
    p = stored(env);
    assert.equal(p.status, "approved");
    assert.equal(p.version, "1.0");
    assert.ok(existsSync(join(env.planDir, "report-export", "plan.approved.json")));
    assert.ok(existsSync(join(env.planDir, "report-export", "plan.approved.md")));
    assert.ok(!existsSync(env.tasksDir), "approval creates no cards");

    let next = await ok(tool, { action: "next", slug: "report-export" });
    assert.deepEqual(next.structuredContent.ready, ["P1.T1"]);

    card(root, "001", "done");
    await ok(tool, { action: "link", slug: "report-export", task: "P1.T1", card: "001" });
    next = await ok(tool, { action: "next", slug: "report-export" });
    assert.deepEqual(next.structuredContent.ready, ["P1.T2"]);
    const brief = next.structuredContent.briefs[0];
    assert.equal(brief.phase.goal, "export end to end");
    assert.deepEqual(
      brief.delivers.map((a) => a.id),
      ["AC-1"],
    );
    assert.deepEqual(
      brief.serves.map((r) => r.id),
      ["FR-1"],
    );

    spec(root, "export-skeleton", "in-progress");
    await ok(tool, {
      action: "link",
      slug: "report-export",
      task: "P1.T2",
      spec: "export-skeleton",
    });
    const status = await ok(tool, { action: "status", slug: "report-export" });
    assert.equal(status.structuredContent.plan.stage, "in-progress");
    assert.match(textOf(status), /\| P1\.T2 — task P1\.T2 \| active \|/);

    spec(root, "export-skeleton", "shipped");
    await ok(tool, {
      action: "link",
      slug: "report-export",
      task: "P2.T1",
      pr: "https://github.com/o/r/pull/9",
      spec: "email-report",
    });
    spec(root, "email-report", "shipped", "002");
    const done = await ok(tool, { action: "status", slug: "report-export" });
    assert.equal(done.structuredContent.plan.stage, "done", textOf(done));

    const all = await ok(tool, { action: "status" });
    assert.equal(all.structuredContent.plans[0].slug, "report-export");
    assert.equal(all.structuredContent.plans[0].stage, "done");
  }),
);

test(
  "init refuses a bad slug, a missing title and an existing plan",
  withProject(async ({ tool }) => {
    await refused(tool, { action: "init", slug: "Report Export", title: "x" }, /kebab-case/);
    await refused(tool, { action: "init", slug: "report-export" }, /title/);
    await ok(tool, { action: "init", slug: "report-export", title: "x" });
    await refused(tool, { action: "init", slug: "report-export", title: "x" }, /already exists/);
  }),
);

test(
  "approve refuses an invalid plan and lists the problems",
  withProject(async ({ tool, env }) => {
    await ok(tool, { action: "init", slug: "report-export", title: "x" });
    const g = goodGraph();
    g.phases[0].tasks[0].depends_on = ["P2.T1"];
    await ok(tool, revise(g));
    await refused(
      tool,
      { action: "approve", slug: "report-export", user_approved: true },
      /forward-dependency/,
    );
    assert.equal(stored(env).status, "draft");
  }),
);

test(
  "an approved plan: wording changes pass, significant ones need the user, and it must stay valid",
  withProject(async ({ tool, env }) => {
    await ok(tool, { action: "init", slug: "report-export", title: "x" });
    await ok(tool, revise(goodGraph()));
    await ok(tool, { action: "approve", slug: "report-export", user_approved: true });

    const wording = goodGraph();
    wording.phases[1].goal = "send the report by email";
    const r = await ok(tool, revise(wording));
    assert.equal(r.structuredContent.significant, false);
    assert.equal(stored(env).version, "1.1");

    const req = goodGraph();
    req.requirements[0].text = "export a PDF";
    await refused(tool, revise(req), /significant.*FR-1 changed/);
    assert.equal(stored(env).version, "1.1", "nothing written");
    await refused(tool, revise(goodGraph(), { significant: true }), /flagged significant/);
    const yes = await ok(tool, revise(req, { user_approved: true }));
    assert.equal(yes.structuredContent.significant, true);
    assert.equal(stored(env).changelog.at(-1).significant, true);

    const broken = goodGraph();
    broken.requirements[0].text = "export a PDF";
    broken.phases[1].tasks = [];
    await refused(tool, revise(broken, { user_approved: true }), /must stay valid/);
  }),
);

test(
  "revise keeps links the new graph leaves out",
  withProject(async ({ root, tool, env }) => {
    await ok(tool, { action: "init", slug: "report-export", title: "x" });
    await ok(tool, revise(goodGraph()));
    await ok(tool, { action: "approve", slug: "report-export", user_approved: true });
    card(root, "004", "wip");
    await ok(tool, { action: "link", slug: "report-export", task: "P1.T1", card: "004" });
    await ok(tool, revise(goodGraph()));
    assert.equal(stored(env).phases[0].tasks[0].links.card, "004");
  }),
);

test(
  "link refuses a draft, an unknown task, a missing card and a card linked twice",
  withProject(async ({ root, tool }) => {
    await ok(tool, { action: "init", slug: "report-export", title: "x" });
    await ok(tool, revise(goodGraph()));
    await refused(
      tool,
      { action: "link", slug: "report-export", task: "P1.T1", card: "001" },
      /draft/,
    );
    await ok(tool, { action: "approve", slug: "report-export", user_approved: true });
    await refused(
      tool,
      { action: "link", slug: "report-export", task: "P9.T1", card: "001" },
      /no task/,
    );
    await refused(tool, { action: "link", slug: "report-export", task: "P1.T1" }, /at least one/);
    await refused(
      tool,
      { action: "link", slug: "report-export", task: "P1.T1", card: "001" },
      /not on the board/,
    );
    await refused(
      tool,
      { action: "link", slug: "report-export", task: "P1.T1", card: "1" },
      /three digits/,
    );
    card(root, "001", "todo");
    await ok(tool, { action: "link", slug: "report-export", task: "P1.T1", card: "001" });
    await refused(
      tool,
      { action: "link", slug: "report-export", task: "P1.T2", card: "001" },
      /already linked/,
    );
  }),
);

test(
  "an archived card counts as done",
  withProject(async ({ root, tool }) => {
    await ok(tool, { action: "init", slug: "report-export", title: "x" });
    await ok(tool, revise(goodGraph()));
    await ok(tool, { action: "approve", slug: "report-export", user_approved: true });
    card(root, "002", "done");
    await ok(tool, { action: "link", slug: "report-export", task: "P1.T1", card: "002" });
    const dir = join(root, ".marvin", "track");
    mkdirSync(join(dir, "archive"), { recursive: true });
    writeFileSync(join(dir, "archive", "002-card.md"), readFileSync(join(dir, "002-card.md")));
    rmSync(join(dir, "002-card.md"));
    const next = await ok(tool, { action: "next", slug: "report-export" });
    assert.deepEqual(next.structuredContent.ready, ["P1.T2"]);
  }),
);

test(
  "validate checks a graph passed in without touching any plan",
  withProject(async ({ tool, env }) => {
    const r = await ok(tool, {
      action: "validate",
      graph: { requirements: [], criteria: [], phases: [] },
    });
    assert.equal(r.structuredContent.valid, false);
    assert.ok(!existsSync(env.planDir));
    await refused(tool, { action: "validate", graph: { phases: [{ id: "X" }] } }, /contract/);
  }),
);

test(
  "status with no plans says how to start; a plan from a newer marvin is refused",
  withProject(async ({ tool, env }) => {
    const empty = await ok(tool, { action: "status" });
    assert.match(textOf(empty), /plan-create/);
    mkdirSync(join(env.planDir, "future"), { recursive: true });
    writeFileSync(join(env.planDir, "future", "plan.json"), JSON.stringify({ v: 2 }));
    await refused(tool, { action: "status", slug: "future" }, /newer marvin/);
    const all = await ok(tool, { action: "status" });
    assert.match(textOf(all), /Unreadable: future/);
  }),
);
