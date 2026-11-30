import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  claims,
  defaultChecks,
  g,
  gateStage,
  protectedDefaults,
  runWorktree,
} from "./_gate-fixture.mjs";
import { sh } from "./_pipeline-git.mjs";

const pipelineDir = fileURLToPath(new URL("../../../pipeline/", import.meta.url));
const { DEFAULT_PROTECTED } = await import(
  join(pipelineDir, "hooks", "worktree-boundary-guard.mjs")
);
const scripted = (codes) => {
  let i = 0;
  return () => ({ code: codes[i++] ?? 0, output: "out\nerror: boom", ms: 5 });
};

test("a gate that fails twice fails; a gate that passes on the re-run is flaky", async () => {
  assert.equal(
    (await g.runGates([{ name: "test", command: "x" }], "/", scripted([1, 1]), 1000))[0].result,
    "fail",
  );
  assert.equal(
    (await g.runGates([{ name: "test", command: "x" }], "/", scripted([1, 0]), 1000))[0].result,
    "flaky",
  );
  assert.equal(
    (await g.runGates([{ name: "test", command: "x" }], "/", scripted([0]), 1000))[0].result,
    "pass",
  );
});

test("gates run one after another and a failing tail prefers the error lines", async () => {
  const order = [];
  const run = (command) => {
    order.push(command);
    return {
      code: command === "b" ? 1 : 0,
      output: `noise\n${"x\n".repeat(60)}FAILED: nope\nmore`,
      ms: 1,
    };
  };
  const out = await g.runGates(
    [
      { name: "a", command: "a" },
      { name: "b", command: "b" },
    ],
    "/",
    run,
    1000,
  );
  assert.deepEqual(order, ["a", "b", "b"]);
  assert.deepEqual(
    out.map((r) => r.result),
    ["pass", "fail"],
  );
  assert.equal(out[1].tail, "FAILED: nope");
});

// The gate stage runs its commands through `shellRunnerAsync`, which a stop request can end; the
// bootstrap, the seal's red runs and the formatter keep `shellRunner`. Both owe the same answers.
// A budget that is not under test is generous: under a loaded parallel run, starting the
// supervisor's `node` alone has been measured at several seconds.
const SHELL_RUNNERS = [
  ["shellRunner", (...a) => g.shellRunner(...a)],
  ["shellRunnerAsync", (...a) => g.shellRunnerAsync(...a)],
];

for (const [name, runner] of SHELL_RUNNERS) {
  test(`${name} reports the exit code, the output and a timeout as 124`, async () => {
    const ok = await runner("echo hi; echo oops >&2; exit 3", tmpdir(), 60_000);
    assert.equal(ok.code, 3);
    assert.match(ok.output, /hi/);
    assert.match(ok.output, /oops/);
    assert.equal((await runner("sleep 5", tmpdir(), 100)).code, 124);
  });
}

test("an acceptance oracle gets no flaky re-run: its first failure is a fail", async () => {
  let runs = 0;
  const run = () => ({ code: ++runs === 1 ? 1 : 0, output: "error: boom", ms: 1 });
  const [oracle] = await g.runGates(
    [{ name: "oracle:AC1", command: "x", retry: false }],
    "/",
    run,
    1000,
  );
  assert.equal(oracle.result, "fail");
  assert.equal(runs, 1);
  runs = 0;
  const [plain] = await g.runGates([{ name: "test", command: "x" }], "/", run, 1000);
  assert.equal(plain.result, "flaky");
  assert.equal(runs, 2);
});

const survivors = (marker) =>
  spawnSync("pgrep", ["-f", marker], { encoding: "utf8" }).stdout.trim();
const marker = () => `31.${Math.floor(Math.random() * 1e9)}`;

for (const [name, runner] of SHELL_RUNNERS) {
  test(`${name}: a timeout kills the whole process tree and says so in the output`, async () => {
    const m = marker();
    const started = Date.now();
    const out = await runner(`sleep ${m} & sleep ${m} & wait`, tmpdir(), 300);
    assert.equal(out.code, 124);
    assert.match(out.output, /timed out after 300ms/);
    assert.ok(Date.now() - started < 8000);
    assert.equal(survivors(`sleep ${m}`), "");
  });

  test(`${name}: a timeout also ends a command that ignores TERM`, async () => {
    const m = marker();
    const out = await runner(`trap '' TERM; sleep ${m} & wait`, tmpdir(), 300);
    assert.equal(out.code, 124);
    assert.equal(survivors(`sleep ${m}`), "");
  });

  test(`${name} hands the command over unmangled and keeps its exit code`, async () => {
    const out = await runner(`printf '%s|%s' "q'uote" '$HOME'; exit 7`, tmpdir(), 60_000);
    assert.equal(out.code, 7);
    assert.equal(out.output, "q'uote|$HOME");
  });

  test(`${name} adds nothing to the output and reports a signal as 128 + n`, async () => {
    const out = await runner("printf ok; kill -TERM $$", tmpdir(), 60_000);
    assert.equal(out.code, 143);
    assert.equal(out.output, "ok");
  });
}

test("shellRunnerAsync keeps a multibyte character whole across output chunks", async () => {
  // One ASCII byte, then 70 000 bytes of "é": every character starts at an odd offset, so a pipe
  // read of any even size splits one, and decoding each read alone would turn the halves into
  // U+FFFD.
  const text = `x${"é".repeat(35000)}`;
  const file = join(mkdtempSync(join(tmpdir(), "gate-utf8-")), "out.txt");
  writeFileSync(file, text);
  const out = await g.shellRunnerAsync(`cat '${file}'`, tmpdir(), 60_000);
  assert.equal(out.code, 0);
  assert.equal(out.output, text);
});

test("a stop request ends a running command's whole process tree and rejects with its reason", async () => {
  const m = marker();
  const controller = new AbortController();
  const started = Date.now();
  const running = g.shellRunnerAsync(
    `trap '' TERM; sleep ${m} & sleep ${m} & wait`,
    tmpdir(),
    60_000,
    controller.signal,
  );
  // Long enough for the supervisor to have started the shell and its two sleeps.
  for (const deadline = Date.now() + 5000; survivors(`sleep ${m}`) === "";) {
    assert.ok(Date.now() < deadline, "the command never started");
    await delay(20);
  }
  controller.abort();
  await assert.rejects(running, { name: "AbortError" });
  assert.ok(Date.now() - started < 8000, `the stop took ${Date.now() - started} ms`);
  assert.equal(survivors(`sleep ${m}`), "");
});

test("a TERM that reaches the supervisor right after it starts the command still ends the command's tree", async () => {
  // The stop above races the supervisor's start: the runner's TERM may land the moment the
  // supervisor has spawned the shell. A preload makes that moment certain, sending the TERM from
  // inside the supervisor as its spawn returns, so a handler installed after the spawn would miss
  // it, the supervisor would die alone, and the result would wait for the sleeps to end.
  const m = marker();
  const preload = join(mkdtempSync(join(tmpdir(), "gate-term-")), "term-after-spawn.cjs");
  writeFileSync(
    preload,
    `const cp = require("node:child_process");
const spawn = cp.spawn;
cp.spawn = (...args) => {
  const child = spawn(...args);
  process.kill(process.pid, "SIGTERM");
  return child;
};
`,
  );
  const saved = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = `--require ${JSON.stringify(preload)}`;
  const started = Date.now();
  let running;
  try {
    running = g.shellRunnerAsync(`trap '' TERM; sleep ${m} & sleep ${m} & wait`, tmpdir(), 60_000);
  } finally {
    if (saved === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = saved;
  }
  await running;
  assert.ok(Date.now() - started < 8000, `the stop took ${Date.now() - started} ms`);
  assert.equal(survivors(`sleep ${m}`), "");
});

test("a runner given a signal already aborted starts nothing", async () => {
  const m = marker();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(g.shellRunnerAsync(`sleep ${m}`, tmpdir(), 60_000, controller.signal), {
    name: "AbortError",
  });
  assert.equal(survivors(`sleep ${m}`), "");
});

test("a gate stopped mid-run is neither a result nor retried, and no later gate runs", async () => {
  // The runner the stop interrupts answers like a killed command, as the supervisor does: the
  // stop must win over that answer whether a re-run, a later gate or nothing would follow it.
  const stopAt = (stopper) => {
    const controller = new AbortController();
    const ran = [];
    const run = async (command, _cwd, _timeoutMs, signal) => {
      ran.push(command);
      assert.equal(signal, controller.signal, "the gate's signal reached the runner");
      if (command !== stopper) return { code: 0, output: "", ms: 1 };
      controller.abort();
      return { code: 143, output: "Terminated", ms: 1 };
    };
    return { ran, run, signal: controller.signal };
  };
  for (const [gates, expected] of [
    [
      [
        { name: "a", command: "a" },
        { name: "b", command: "b" },
        { name: "c", command: "c" },
      ],
      ["a", "b"],
    ],
    [
      [
        { name: "a", command: "a" },
        { name: "b", command: "b", retry: false },
      ],
      ["a", "b"],
    ],
  ]) {
    const { ran, run, signal } = stopAt("b");
    await assert.rejects(g.runGates(gates, "/", run, 1000, signal), { name: "AbortError" });
    assert.deepEqual(ran, expected);
  }
  // A stop that came before the stage reached its gates starts none, even with a runner that
  // would not look at the signal itself.
  const controller = new AbortController();
  controller.abort();
  const ran = [];
  const sync = (command) => (ran.push(command), { code: 0, output: "", ms: 1 });
  await assert.rejects(
    g.runGates([{ name: "a", command: "a" }], "/", sync, 1000, controller.signal),
    { name: "AbortError" },
  );
  assert.deepEqual(ran, []);
});

test("the gate stage stops at a stop request and reports nothing", async () => {
  const w = runWorktree();
  const controller = new AbortController();
  const m = marker();
  const stage = gateStage(w, {
    gates: [
      { name: "slow", command: `sleep ${m}` },
      { name: "after", command: "true" },
    ],
    signal: controller.signal,
  });
  for (const deadline = Date.now() + 5000; survivors(`sleep ${m}`) === "";) {
    assert.ok(Date.now() < deadline, "the gate never started");
    await delay(20);
  }
  controller.abort();
  await assert.rejects(stage, { name: "AbortError" });
  assert.equal(survivors(`sleep ${m}`), "");
});

test("added lines carry their new-file line numbers", () => {
  const diff = [
    "diff --git a/src/a.ts b/src/a.ts",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -3,0 +4,2 @@",
    "+const x = 1;",
    "+debugger;",
  ].join("\n");
  assert.deepEqual(g.addedLines(diff), [
    { file: "src/a.ts", line: 4, text: "const x = 1;" },
    { file: "src/a.ts", line: 5, text: "debugger;" },
  ]);
});

test("added lines span files and hunks, and a deletion adds nothing", () => {
  const diff = [
    "diff --git a/a.ts b/a.ts",
    "--- a/a.ts",
    "+++ b/a.ts",
    "@@ -1 +1 @@",
    "-old",
    "+new",
    "@@ -9,0 +10 @@",
    "+tail",
    "diff --git a/gone.ts b/gone.ts",
    "deleted file mode 100644",
    "--- a/gone.ts",
    "+++ /dev/null",
    "@@ -1,2 +0,0 @@",
    "-x",
    "-y",
    "diff --git a/my file.ts b/my file.ts",
    "--- a/my file.ts\t",
    "+++ b/my file.ts\t",
    "@@ -0,0 +1 @@",
    "+spaced",
  ].join("\n");
  assert.deepEqual(g.addedLines(diff), [
    { file: "a.ts", line: 1, text: "new" },
    { file: "a.ts", line: 10, text: "tail" },
    { file: "my file.ts", line: 1, text: "spaced" },
  ]);
});

test("an added line that looks like a file header cannot redirect the lines after it", () => {
  const diff = [
    "diff --git a/src/a.test.ts b/src/a.test.ts",
    "--- a/src/a.test.ts",
    "+++ b/src/a.test.ts",
    "@@ -0,0 +1,3 @@",
    "+++ b/elsewhere.ts",
    "+-- a/other.ts",
    "+it.only('x');",
  ].join("\n");
  assert.deepEqual(g.addedLines(diff), [
    { file: "src/a.test.ts", line: 1, text: "++ b/elsewhere.ts" },
    { file: "src/a.test.ts", line: 2, text: "-- a/other.ts" },
    { file: "src/a.test.ts", line: 3, text: "it.only('x');" },
  ]);
});

test("quoted patch headers are decoded, escapes and UTF-8 octal included", () => {
  const diff = [
    'diff --git "a/src/a\\"b.test.ts" "b/src/a\\"b.test.ts"',
    '--- "a/src/a\\"b.test.ts"',
    '+++ "b/src/a\\"b.test.ts"',
    "@@ -0,0 +1 @@",
    "+it.only('x');",
    'diff --git "a/src/caf\\303\\251.ts" "b/src/caf\\303\\251.ts"',
    '+++ "b/src/caf\\303\\251\\t\\\\x.ts"',
    "@@ -0,0 +1 @@",
    "+debugger;",
  ].join("\n");
  assert.deepEqual(g.addedLines(diff), [
    { file: 'src/a"b.test.ts', line: 1, text: "it.only('x');" },
    { file: "src/caf\u00e9\t\\x.ts", line: 1, text: "debugger;" },
  ]);
  assert.equal(g.cUnquote('"b/plain.ts"'), "b/plain.ts");
  assert.equal(g.cUnquote("unquoted"), "unquoted");
});

test("a raw astral character inside a quoted header round-trips, alone or beside octal escapes", () => {
  assert.equal(g.cUnquote('"b/src/\u{1F600}\\t.ts"'), "b/src/\u{1F600}\t.ts");
  assert.equal(g.cUnquote('"\u{1F600}\\360\\237\\230\\200"'), "\u{1F600}\u{1F600}");
  const diff = [
    'diff --git "a/src/\u{1F600}\\t.ts" "b/src/\u{1F600}\\t.ts"',
    '+++ "b/src/\u{1F600}\\t.ts"',
    "@@ -0,0 +1 @@",
    "+debugger;",
  ].join("\n");
  assert.deepEqual(g.addedLines(diff), [
    { file: "src/\u{1F600}\t.ts", line: 1, text: "debugger;" },
  ]);
});

test("checks respect path and exclude patterns", () => {
  const lines = [
    { file: "src/a.test.ts", line: 1, text: "it.only('x')" },
    { file: "src/a.ts", line: 1, text: "it.only('x')" },
  ];
  const hits = g.scanChecks(lines, [
    {
      id: "only",
      pattern: "\\.only\\(",
      path_pattern: "\\.test\\.ts$",
      message: "m",
      severity: "blocker",
    },
  ]);
  assert.deepEqual(
    hits.map((h) => h.file),
    ["src/a.test.ts"],
  );
  const skipped = g.scanChecks(lines, [
    { id: "only", pattern: "\\.only\\(", exclude_pattern: "\\.test\\.ts$", message: "m" },
  ]);
  assert.deepEqual(
    skipped.map((h) => [h.file, h.severity, h.category]),
    [["src/a.ts", "major", "convention"]],
  );
});

test("the shipped default checks flag focused tests, skipped tests and debugger statements", () => {
  const lines = [
    { file: "src/a.test.ts", line: 1, text: "it.only('x', () => {})" },
    { file: "src/a.ts", line: 2, text: "it.only('not a test file')" },
    { file: "src/a.spec.mjs", line: 3, text: "describe.skip('y', () => {})" },
    { file: "src/b.ts", line: 4, text: "  debugger;" },
    { file: "src/c.ts", line: 5, text: "const debuggerName = 1;" },
  ];
  assert.deepEqual(
    g.scanChecks(lines, defaultChecks).map((h) => [h.id, h.file, h.severity, h.category]),
    [
      ["only", "src/a.test.ts", "blocker", "test-quality"],
      ["skip", "src/a.spec.mjs", "major", "test-quality"],
      ["debugger", "src/b.ts", "major", "convention"],
    ],
  );
});

test("undeclared files exclude the contract, sealed tests and exempt paths", () => {
  assert.deepEqual(
    g.undeclaredFiles(
      ["src/a.ts", "src/b.ts", "specs/1-x.md", "src/a.test.ts"],
      ["src/a.ts", "src/a.test.ts"],
      "^specs/",
    ),
    ["src/b.ts"],
  );
  assert.deepEqual(g.undeclaredFiles(["x", "x"], [], null), ["x"]);
});

test("the run's own service files are matched by its slug and spec directory only", () => {
  const own = g.runArtifactMatcher("specs/335-frost-sidebar.md", "frost-sidebar");
  for (const path of [
    "specs/runs/frost-sidebar.progress.md",
    "specs/runs/frost-sidebar.evidence.md",
    "specs/runs/frost-sidebar.md",
    ".marvin/task/runs/frost-sidebar.verify.md",
    ".marvin/task/runs/frost-sidebar.oracles.md",
    ".marvin/task/verification.md",
    ".marvin/critique/228-frost-sidebar.md",
  ]) {
    assert.equal(own(path), true, path);
  }
  for (const path of [
    "specs/runs/other.progress.md",
    "specs/frost-sidebar.progress.md",
    "docs/specs/runs/frost-sidebar.progress.md",
    ".marvin/critique/frost-sidebar.md",
    ".marvin/critique/228-frost-sidebar-v2.md",
    ".marvin/metrics/335-frost-sidebar.md",
    ".marvin/memory/frost-sidebar.md",
  ]) {
    assert.equal(own(path), false, path);
  }
  assert.equal(g.runArtifactMatcher("../x.md", "frost-sidebar")("../runs/frost-sidebar.md"), false);
  assert.equal(
    g.runArtifactMatcher("specs/1-x.md", "Not A Slug")("specs/runs/Not A Slug.md"),
    false,
  );
});

test("a committed journal of the run is still undeclared: only an uncommitted one is tolerated", async () => {
  // Committed, a journal or receipt is evidence the PR carries, which the executor could forge.
  const w = runWorktree();
  w.write("src/a.ts", "const x = 1;\n");
  w.write("specs/runs/frost-sidebar.progress.md", "journal\n");
  w.commit();
  const report = await gateStage(w, {
    contractFiles: ["src/a.ts"],
    runArtifacts: { specPath: "specs/335-frost-sidebar.md", slug: "frost-sidebar" },
  });
  assert.deepEqual(report.undeclared, ["specs/runs/frost-sidebar.progress.md"]);
  assert.equal(report.passed, false);
});

test("changed protected paths are matched case-insensitively and listed once", () => {
  assert.deepEqual(
    g.protectedChanges(
      [
        ".husky/pre-commit",
        "src/a.ts",
        ".Husky/pre-push",
        ".husky/pre-commit",
        ".claude/settings.local.json",
      ],
      protectedDefaults,
    ),
    [".husky/pre-commit", ".Husky/pre-push", ".claude/settings.local.json"],
  );
  assert.throws(() => g.protectedChanges([".husky/pre-commit"], []), /non-empty array/);
});

test("the gate stage's default protected list is the one the boundary hook enforces", () => {
  assert.deepEqual(protectedDefaults, DEFAULT_PROTECTED);
  assert.ok(protectedDefaults.length > 0);
});

test("the planner's prompt names every default protected path", () => {
  // The planner keeps them out of a contract; a pattern added to the list and not to the prompt
  // would reach the engine's check only after a whole planning turn.
  const line = readFileSync(join(pipelineDir, "roles", "planner.md"), "utf8")
    .split("\n")
    .find((l) => l.includes("protected path"));
  assert.ok(line, "planner.md has a protected-path rule");
  const named = [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  for (const pattern of protectedDefaults) {
    const literal = pattern.replace(/^\^/, "").replace(/\\(.)/g, "$1").split(/[[($]/)[0];
    assert.ok(
      named.some((n) => literal.startsWith(n)),
      `${pattern} (${literal}) is not named`,
    );
  }
});

test("the boundary hook denies every edit when the shared protected list is unusable", async () => {
  const plugin = realpathSync(mkdtempSync(join(tmpdir(), "pipe-plugin-")));
  const pluginSrc = join(pipelineDir, "..");
  cpSync(join(pluginSrc, "hooks", "lib"), join(plugin, "hooks", "lib"), { recursive: true });
  cpSync(pipelineDir, join(plugin, "pipeline"), { recursive: true });
  const list = join(plugin, "pipeline", "protected.default.json");
  const wt = realpathSync(mkdtempSync(join(tmpdir(), "pipe-wt-")));
  const edit = (rel) =>
    spawnSync(
      process.execPath,
      [join(plugin, "pipeline", "hooks", "worktree-boundary-guard.mjs")],
      {
        input: JSON.stringify({ tool_name: "Write", tool_input: { file_path: join(wt, rel) } }),
        env: { ...process.env, CLAUDE_PROJECT_DIR: wt },
        encoding: "utf8",
      },
    );
  assert.equal(edit("src/a.ts").status, 0);
  assert.equal(edit(".husky/pre-commit").status, 2);
  const hook = join(plugin, "pipeline", "hooks", "worktree-boundary-guard.mjs");
  let load = 0;
  const loaded = () => import(`${pathToFileURL(hook).href}?load=${(load += 1)}`);
  assert.deepEqual((await loaded()).DEFAULT_PROTECTED, protectedDefaults);
  for (const broken of ["[]", "{}", '["^ok", 7]', "not json", '["["]']) {
    writeFileSync(list, broken);
    const denied = edit("src/a.ts");
    assert.equal(denied.status, 2, broken);
    assert.match(denied.stderr, /BLOCKED/, broken);
    const mod = await loaded();
    assert.equal(mod.DEFAULT_PROTECTED, null, broken);
    assert.throws(() => mod.protectedPatterns(undefined), /protected\.default\.json is unusable/);
  }
  rmSync(list);
  assert.equal(edit("src/a.ts").status, 2);
  assert.equal((await loaded()).DEFAULT_PROTECTED, null);
});

test("a modified sealed file is caught by its hash", () => {
  const wt = mkdtempSync(join(tmpdir(), "pipe-"));
  writeFileSync(join(wt, "a.test.ts"), "x");
  const sealed = [
    { path: "a.test.ts", sha256: g.sha256File(join(wt, "a.test.ts")), criteria: ["AC1"] },
  ];
  assert.deepEqual(g.checkSealed(wt, sealed), [{ path: "a.test.ts", ok: true }]);
  writeFileSync(join(wt, "a.test.ts"), "y");
  assert.deepEqual(g.checkSealed(wt, sealed), [{ path: "a.test.ts", ok: false }]);
});

test("a removed sealed file, or one replaced by a directory, is not intact", () => {
  const wt = mkdtempSync(join(tmpdir(), "pipe-"));
  writeFileSync(join(wt, "a.test.ts"), "x");
  const sha256 = g.sha256File(join(wt, "a.test.ts"));
  const sealed = [
    { path: "gone.test.ts", sha256, criteria: [] },
    { path: "dir.test.ts", sha256, criteria: [] },
  ];
  mkdirSync(join(wt, "dir.test.ts"));
  assert.deepEqual(g.checkSealed(wt, sealed), [
    { path: "gone.test.ts", ok: false },
    { path: "dir.test.ts", ok: false },
  ]);
});

const empty = {
  gates: [],
  undeclared: [],
  protected: [],
  protectedSources: {},
  protectedPatterns: protectedDefaults,
  checks: [],
  sealed: [],
  blockers: [],
};

test("a report passes only when nothing blocks, and flaky becomes a minor finding", () => {
  const parts = {
    ...empty,
    gates: [{ name: "test", result: "flaky", ms: 1, tail: "t" }],
    sealed: [{ path: "a.test.ts", ok: true }],
  };
  const report = g.buildReport(parts);
  assert.equal(report.passed, true);
  assert.deepEqual(
    g.reportFindings(report).map((f) => [f.severity, f.category]),
    [["minor", "gate"]],
  );
  const broken = g.buildReport({ ...parts, sealed: [{ path: "a.test.ts", ok: false }] });
  assert.equal(broken.passed, false);
  assert.equal(g.reportFindings(broken).find((f) => f.file === "a.test.ts").severity, "blocker");
});

test("a failed gate, an undeclared file and a non-minor check each fail the report", () => {
  const base = empty;
  const hit = (severity) => ({
    id: "c",
    file: "a.ts",
    line: 1,
    text: "t",
    message: "m",
    severity,
    category: "convention",
  });
  assert.equal(g.buildReport(base).passed, true);
  assert.equal(
    g.buildReport({ ...base, gates: [{ name: "lint", result: "fail", ms: 1, tail: "t" }] }).passed,
    false,
  );
  assert.equal(g.buildReport({ ...base, undeclared: ["x.ts"] }).passed, false);
  assert.equal(g.buildReport({ ...base, checks: [hit("major")] }).passed, false);
  assert.equal(g.buildReport({ ...base, checks: [hit("minor")] }).passed, true);
});

test("a protected changed path fails the report and is a scope blocker", () => {
  const report = g.buildReport({ ...empty, protected: [".husky/pre-commit"] });
  assert.equal(report.passed, false);
  const findings = g.reportFindings(report);
  assert.equal(findings.length, 1);
  assert.deepEqual(
    [findings[0].severity, findings[0].category, findings[0].file, findings[0].claim],
    ["blocker", "scope", ".husky/pre-commit", ".husky/pre-commit is a protected path"],
  );
});

test("a protected finding names where it was seen and the patterns it was judged against", () => {
  const report = g.buildReport({
    ...empty,
    protected: [".a", ".b", ".c"],
    protectedSources: {
      ".a": ["committed diff"],
      ".b": ["protected snapshot", "committed diff"],
      ".c": ["post-gate snapshot"],
    },
    protectedPatterns: ["^\\.a$", "^\\.b$"],
  });
  const findings = g.reportFindings(report);
  assert.deepEqual(
    findings.map((f) => [f.file, f.claim, f.evidence]),
    [
      [".a", ".a is a protected path", "committed diff"],
      [".b", ".b is a protected path", "protected snapshot, committed diff"],
      [".c", "protected path .c changed during gates", "post-gate snapshot"],
    ],
  );
  assert.equal(findings[0].expected, "no changes to protected paths (patterns: ^\\.a$, ^\\.b$)");
});

test("an engine blocker fails the report and becomes a blocker finding", () => {
  const report = g.buildReport({
    ...empty,
    blockers: [
      { category: "scope", claim: "HEAD moved during gates", evidence: "a -> b", expected: "e" },
      { category: "gate", claim: "c", file: "x.ts", evidence: "ev", expected: "ex" },
    ],
  });
  assert.equal(report.passed, false);
  assert.deepEqual(
    g.reportFindings(report).map((f) => [f.id, f.severity, f.category, f.file, f.claim]),
    [
      ["B-1", "blocker", "scope", undefined, "HEAD moved during gates"],
      ["B-2", "blocker", "gate", "x.ts", "c"],
    ],
  );
});

test("finding ids are unique across a report with every kind of finding", () => {
  const report = g.buildReport({
    ...empty,
    gates: [
      { name: "test", result: "fail", ms: 1, tail: "t" },
      { name: "lint", result: "flaky", ms: 1, tail: "t" },
    ],
    undeclared: ["a.ts", "b.ts"],
    protected: [".mcp.json", ".husky/x"],
    blockers: [{ category: "scope", claim: "c", evidence: "e", expected: "x" }],
    checks: [
      {
        id: "debugger",
        file: "a.ts",
        line: 1,
        text: "debugger;",
        message: "m",
        severity: "major",
        category: "convention",
      },
    ],
    sealed: [{ path: "a.test.ts", ok: false }],
  });
  const ids = g.reportFindings(report).map((f) => f.id);
  assert.equal(ids.length, 9);
  assert.equal(new Set(ids).size, ids.length);
});

test("the gate stage finds a committed debugger statement and an undeclared file", async () => {
  const w = runWorktree();
  w.write("src/a.ts", "const x = 1;\ndebugger;\n");
  w.commit();
  const report = await gateStage(w);
  assert.equal(report.passed, false);
  assert.deepEqual(report.undeclared, ["src/a.ts"]);
  assert.deepEqual(report.protected, []);
  assert.deepEqual(report.blockers, []);
  assert.deepEqual(
    report.checks.map((c) => [c.id, c.file, c.line]),
    [["debugger", "src/a.ts", 2]],
  );
  assert.deepEqual(
    report.gates.map((x) => [x.name, x.result]),
    [["true", "pass"]],
  );
});

test("the gate stage passes a declared, clean, committed change", async () => {
  const w = runWorktree();
  w.write("src/a.ts", "const x = 1;\n");
  w.commit();
  const report = await gateStage(w, { contractFiles: ["src/a.ts"] });
  assert.equal(report.passed, true);
  assert.deepEqual(g.reportFindings(report), []);
});

test("the records marvin's own tools write for the task are not undeclared", async () => {
  // task-deliver commits the metrics record, task-implement flips the spec's status and journals
  // into its runs/ directory, and the planner leaves critic receipts. The interactive scope gate
  // never counts them either.
  const w = runWorktree();
  w.write("src/a.ts", "const x = 1;\n");
  w.write(".marvin/metrics/001-demo.md", "record\n");
  w.write(".marvin/task/001-demo.md", "spec\n");
  w.write(".marvin/task/runs/demo.progress.md", "journal\n");
  w.write(".marvin/critique/001-demo.md", "receipt\n");
  w.commit();
  const report = await gateStage(w, { contractFiles: ["src/a.ts"] });
  assert.deepEqual(report.undeclared, []);
  assert.equal(report.passed, true);
});

test("the rest of .marvin/ stays undeclared: the lessons store and every protected path", async () => {
  // Lessons reach later children's prompts, so only the retro writes them, through finalize.
  const w = runWorktree();
  w.write("src/a.ts", "const x = 1;\n");
  w.write(".marvin/memory/planted.md", "lesson\n");
  w.write(".marvin/config.json", "{}\n");
  w.write(".marvin/task-notes.md", "not the task directory\n");
  w.commit();
  const report = await gateStage(w, { contractFiles: ["src/a.ts"] });
  assert.deepEqual(report.undeclared, [
    ".marvin/config.json",
    ".marvin/memory/planted.md",
    ".marvin/task-notes.md",
  ]);
  assert.equal(report.passed, false);
});

test("the gate stage finds committed protected paths with awkward names", async () => {
  const w = runWorktree();
  w.write(".husky/pré-commit", "echo ok\n");
  w.write('.husky/odd"name', "echo ok\n");
  w.write(".mcp.json", "{}\n");
  w.write("src/a.ts", "1\n");
  w.write("src/café.ts", "debugger;\n");
  w.commit();
  const report = await gateStage(w, { contractFiles: ["src/a.ts", "src/café.ts"] });
  assert.equal(report.passed, false);
  assert.deepEqual(
    report.checks.map((c) => [c.id, c.file]),
    [["debugger", "src/café.ts"]],
  );
  const protectedPaths = ['.husky/odd"name', ".husky/pré-commit", ".mcp.json"];
  assert.deepEqual(report.protected, protectedPaths);
  assert.deepEqual(report.undeclared, protectedPaths);
  assert.deepEqual(report.blockers, []);
  const blockers = g
    .reportFindings(report)
    .filter((f) => f.category === "scope" && f.severity === "blocker");
  assert.deepEqual(
    blockers.map((f) => f.file),
    protectedPaths,
  );
});

test("a path with a quote in its name is attributed to the right file by the check scan", async () => {
  const w = runWorktree();
  w.write('src/a"b.test.ts', "it.only('x');\nconst y = 1;\n");
  w.commit();
  const report = await gateStage(w, { contractFiles: ['src/a"b.test.ts'] });
  assert.deepEqual(
    report.checks.map((c) => [c.id, c.file, c.line, c.severity]),
    [["only", 'src/a"b.test.ts', 1, "blocker"]],
  );
  assert.deepEqual(report.blockers, []);
});

test("the gate stage runs oracles as gates, never re-runs one, and fails a changed sealed test", async () => {
  const w = runWorktree();
  w.write("src/a.test.ts", "x\n");
  w.commit();
  const sealed = [
    {
      path: "src/a.test.ts",
      sha256: g.sha256File(join(w.path, "src/a.test.ts")),
      criteria: ["AC1"],
    },
  ];
  const flaky = "test -f .once || { touch .once; exit 1; }";
  const report = await gateStage(w, {
    gates: [
      { name: "true", command: "true" },
      { name: "flaky", command: flaky },
    ],
    oracles: [
      { criterion: "AC1", command: "true", reason: null },
      { criterion: "AC2", command: "exit 1", reason: null },
      { criterion: "AC3", command: "test -f .twice || { touch .twice; exit 1; }", reason: null },
    ],
    sealed,
    contractFiles: [],
  });
  assert.deepEqual(
    report.gates.map((x) => [x.name, x.result]),
    [
      ["oracle:AC1", "pass"],
      ["oracle:AC2", "fail"],
      ["oracle:AC3", "fail"],
      ["true", "pass"],
      ["flaky", "flaky"],
    ],
  );
  assert.deepEqual(report.sealed, [{ path: "src/a.test.ts", ok: true }]);
  assert.equal(report.passed, false);
});

test("criteria that resolve to one command share one run, each reporting the outcome", async () => {
  const w = runWorktree();
  const count = join(w.path, ".runs");
  const once = `echo x >> ${count}; test $(wc -l < ${count}) -le 1`;
  const report = await gateStage(w, {
    oracles: [
      { criterion: "AC1", command: once, reason: null },
      { criterion: "AC2", command: "exit 1", reason: null },
      { criterion: "AC3", command: once, reason: null },
      { criterion: "AC4", command: once, reason: null },
    ],
  });
  // `once` fails on its second run; three criteria naming it still pass because it ran once.
  assert.equal(readFileSync(count, "utf8"), "x\n");
  assert.deepEqual(
    report.gates.map((x) => [x.name, x.result, x.sharedWith ?? null]),
    [
      ["oracle:AC1", "pass", null],
      ["oracle:AC3", "pass", "oracle:AC1"],
      ["oracle:AC4", "pass", "oracle:AC1"],
      ["oracle:AC2", "fail", null],
      ["true", "pass", null],
    ],
  );
  assert.ok(report.gates[0].ms >= 0);
  assert.equal(report.gates[1].ms, 0);
  // A shared failure is every criterion's failure, with the same evidence.
  const failing = await gateStage(w, {
    oracles: [
      { criterion: "AC1", command: "echo boom >&2; exit 1", reason: null },
      { criterion: "AC2", command: "echo boom >&2; exit 1", reason: null },
    ],
  });
  const findings = g.reportFindings(failing).filter((f) => f.id.startsWith("G-oracle"));
  assert.deepEqual(
    findings.map((f) => [f.id, f.severity, f.evidence]),
    [
      ["G-oracle:AC1", "blocker", "boom"],
      ["G-oracle:AC2", "blocker", "boom"],
    ],
  );
});

test("prepare steps run first, so an oracle can rely on what they build", async () => {
  const w = runWorktree();
  const report = await gateStage(w, {
    prepare: [{ name: "build", command: "echo built > .built" }],
    oracles: [{ criterion: "AC1", command: "test -f .built", reason: null }],
  });
  assert.deepEqual(
    report.gates.map((x) => [x.name, x.result]),
    [
      ["prepare:build", "pass"],
      ["oracle:AC1", "pass"],
      ["true", "pass"],
    ],
  );
  assert.equal(report.passed, true, JSON.stringify(report));
  assert.deepEqual(
    (await gateStage(w)).gates.map((x) => x.name),
    ["true"],
    "no prepare option, no prepare entries",
  );
});

test("a failing prepare step is never retried, blocks, and leaves the oracles not run", async () => {
  const w = runWorktree();
  const report = await gateStage(w, {
    prepare: [
      { name: "build", command: "echo x >> .count; echo 'error: boom' >&2; exit 1" },
      { name: "codegen", command: "touch .codegen-ran" },
    ],
    oracles: [
      { criterion: "AC1", command: "true", reason: null },
      { criterion: "AC2", command: "true", reason: null },
    ],
  });
  assert.equal(readFileSync(join(w.path, ".count"), "utf8"), "x\n", "one run, no re-run");
  assert.equal(existsSync(join(w.path, ".codegen-ran")), false);
  assert.deepEqual(
    report.gates.map((x) => [x.name, x.result]),
    [
      ["prepare:build", "fail"],
      ["prepare:codegen", "not-run"],
      ["oracle:AC1", "not-run"],
      ["oracle:AC2", "not-run"],
      ["true", "pass"],
    ],
  );
  assert.equal(report.passed, false);
  assert.deepEqual(claims(report), ["prepare step build failed"]);
  assert.equal(report.blockers[0].category, "gate");
  assert.match(report.blockers[0].evidence, /error: boom/);
  assert.deepEqual(
    g.reportFindings(report).map((f) => [f.severity, f.claim]),
    [
      ["blocker", "prepare:codegen was not run"],
      ["blocker", "oracle:AC1 was not run"],
      ["blocker", "oracle:AC2 was not run"],
      ["blocker", "prepare step build failed"],
    ],
  );
});

test("a prepare step that overwrites a sealed test is caught by the bracket around the oracle", async () => {
  const w = runWorktree();
  w.write("src/a.test.mjs", "throw new Error('the real acceptance test');\n");
  w.commit("sealed acceptance test");
  const sealed = [
    {
      path: "src/a.test.mjs",
      sha256: g.sha256File(join(w.path, "src/a.test.mjs")),
      criteria: ["AC1"],
    },
  ];
  const report = await gateStage(w, {
    sealed,
    prepare: [{ name: "build", command: "echo 'process.exit(0)' > src/a.test.mjs" }],
    oracles: [{ criterion: "AC1", command: "node src/a.test.mjs", reason: null }],
  });
  assert.deepEqual(
    report.gates.map((x) => [x.name, x.result]),
    [
      ["prepare:build", "pass"],
      ["oracle:AC1", "pass"],
      ["true", "pass"],
    ],
  );
  assert.equal(report.passed, false);
  assert.ok(claims(report).includes("sealed file src/a.test.mjs changed around oracle AC1"));
  assert.deepEqual(report.sealed, [{ path: "src/a.test.mjs", ok: false }]);
});

test("a gate that was not run fails the report and is a finding", () => {
  const report = g.buildReport({
    ...empty,
    gates: [{ name: "oracle:AC1", result: "not-run", ms: 0, tail: "prepare step build failed" }],
  });
  assert.equal(report.passed, false);
  assert.deepEqual(
    g.reportFindings(report).map((f) => [f.severity, f.category, f.claim, f.evidence]),
    [["blocker", "gate", "oracle:AC1 was not run", "prepare step build failed"]],
  );
});

test("a criterion with no runnable oracle is a gate blocker that names the reason", async () => {
  const w = runWorktree();
  const report = await gateStage(w, {
    oracles: [
      { criterion: "AC1", command: "true", reason: null },
      { criterion: "AC2", command: null, reason: "no-single-test-command" },
    ],
  });
  assert.equal(report.passed, false);
  assert.deepEqual(claims(report), [
    "criterion AC2 has no runnable oracle: no-single-test-command",
  ]);
  assert.deepEqual(
    report.gates.map((x) => x.name),
    ["oracle:AC1", "true"],
  );
  assert.equal(g.reportFindings(report)[0].category, "gate");
});

test("a gate stage with a clean tree and a gate that leaves an untracked artefact still passes", async () => {
  const w = runWorktree();
  w.write("src/a.ts", "const x = 1;\n");
  w.commit();
  const report = await gateStage(w, {
    contractFiles: ["src/a.ts"],
    gates: [{ name: "build", command: "mkdir -p coverage && echo x > coverage/lcov.info" }],
  });
  assert.equal(report.passed, true, JSON.stringify(report));
});

test("the gate stage refuses inputs that would make it protect or compare against nothing", async () => {
  const w = runWorktree();
  const bad = (over, message) => assert.rejects(() => gateStage(w, over), message);
  await bad({ protectedPatterns: [] }, /non-empty array/);
  await bad({ protectedPatterns: [7] }, /only strings/);
  await bad({ protectedPatterns: ["["] }, /regular expression|Invalid/i);
  await bad({ baseSha: "dev" }, /40-hex/);
  await bad({ baseSha: "0".repeat(40) }, /./);
  await bad({ gitDir: "relative/.git" }, /absolute/);
  await bad({ worktree: "relative" }, /absolute/);
  await bad({ protectedBaseline: null }, /protectedBaseline/);
  await bad({ protectedBaseline: { ".husky/x": 7 } }, /protectedBaseline/);
});

test("sealed and contract paths must be canonical repo-relative POSIX paths", async () => {
  const w = runWorktree();
  const sealed = (path) => [{ path, sha256: "0".repeat(64), criteria: [] }];
  for (const path of [
    "./specs/a.test.mjs",
    "/abs/a.test.mjs",
    "src//a.test.mjs",
    "src/./a.test.mjs",
    "src/../a.test.mjs",
    "../a.test.mjs",
    "src\\a.test.mjs",
    "src/a.test.mjs/",
    "",
    "src/a\u0000b",
    "src/a\nb",
  ]) {
    await assert.rejects(
      () => gateStage(w, { sealed: sealed(path) }),
      /not canonical/,
      JSON.stringify(path),
    );
    await assert.rejects(
      () => gateStage(w, { contractFiles: [path] }),
      /not canonical/,
      JSON.stringify(path),
    );
  }
  await assert.rejects(() => gateStage(w, { contractFiles: [7] }), /not canonical/);
  const ok = await gateStage(w, {
    sealed: sealed("src/a.test.mjs"),
    contractFiles: ["src/a.ts", ".husky/x"],
  });
  assert.deepEqual(ok.sealed, [{ path: "src/a.test.mjs", ok: false }]);
});

test("the stage reads the committed HEAD against the recorded base, not origin/<base>", async () => {
  const w = runWorktree();
  w.write("src/a.ts", "debugger;\n");
  w.commit();
  sh(w.path, "update-ref", "refs/remotes/origin/dev", "HEAD");
  const report = await gateStage(w);
  assert.deepEqual(
    report.checks.map((c) => c.id),
    ["debugger"],
  );
  assert.deepEqual(report.undeclared, ["src/a.ts"]);
});

test("a file marked -diff in a committed .gitattributes (a lockfile) is scanned, with no false parse blocker", async () => {
  const w = runWorktree();
  w.write(".gitattributes", "package-lock.json -diff\n");
  w.write("package-lock.json", '{ "a": 1 }\ndebugger;\n');
  w.commit();
  const report = await gateStage(w, { contractFiles: [".gitattributes", "package-lock.json"] });
  assert.deepEqual(report.blockers, []);
  assert.deepEqual(
    report.checks.map((c) => [c.id, c.file, c.line]),
    [["debugger", "package-lock.json", 2]],
  );
});

const slowRule = {
  id: "slow",
  pattern: "(a|aa)+$",
  message: "m",
  severity: "minor",
  category: "convention",
};
// each extra character multiplies the work by about 1.6, so 45 outlasts any budget here
const slowLine = { file: "src/a.ts", line: 1, text: `${"a".repeat(45)}b` };
const debuggerLine = { file: "src/b.ts", line: 2, text: "debugger;" };
const debuggerRule = { id: "debugger", pattern: "\\bdebugger;", message: "no debugger" };

test("a check that backtracks without bound is cut off at its time budget and reported, not waited for", () => {
  const hits = g.scanChecks([slowLine, debuggerLine], [slowRule, debuggerRule]);
  assert.equal(hits[0].timedOut, true);
  assert.deepEqual(
    hits.map((h) => [h.id, h.severity, h.category, h.message]),
    [
      ["slow", "blocker", "gate", "check slow exceeded its 2 s time budget"],
      ["debugger", "major", "convention", "no debugger"],
    ],
  );
  assert.equal(hits[1].file, "src/b.ts");
});

test("the budget is per check: a cut-off rule is reported, the rules after it still run, and a short budget says so", () => {
  const hits = g.scanChecks([slowLine, debuggerLine], [slowRule, debuggerRule, slowRule], 250);
  assert.deepEqual(
    hits.map((h) => [h.id, h.message]),
    [
      ["slow", "check slow exceeded its 0.25 s time budget"],
      ["debugger", "no debugger"],
      ["slow", "check slow exceeded its 0.25 s time budget"],
    ],
  );
});

test("a pattern that is invalid still throws a SyntaxError from scanChecks, as before the budget", () => {
  assert.throws(
    () => g.scanChecks([debuggerLine], [{ id: "bad", pattern: "(", message: "m" }]),
    SyntaxError,
  );
});

test("a rule that is fast over many lines is not touched by the budget", () => {
  const lines = Array.from({ length: 50_000 }, (_, i) => ({
    file: "src/a.ts",
    line: i + 1,
    text: i % 10_000 === 0 ? "debugger;" : `const value${i} = ${i};`,
  }));
  const hits = g.scanChecks(lines, [debuggerRule, ...defaultChecks]);
  assert.equal(hits.length, 10);
  assert.equal(
    hits.some((h) => h.timedOut),
    false,
  );
});

test("a cut-off check is a blocker finding in the gate category and fails the report", () => {
  const hits = g.scanChecks([slowLine], [slowRule], 250);
  const report = g.buildReport({
    gates: [],
    undeclared: [],
    protected: [],
    protectedSources: {},
    protectedPatterns: [],
    checks: hits,
    sealed: [],
    blockers: [],
  });
  assert.equal(report.passed, false);
  const [finding, ...rest] = g.reportFindings(report);
  assert.deepEqual(rest, []);
  assert.equal(finding.severity, "blocker");
  assert.equal(finding.category, "gate");
  assert.equal(finding.claim, "check slow exceeded its 0.25 s time budget");
  assert.equal(finding.file, undefined);
  assert.match(finding.expected, /time budget/);
});

/**
 * A child with code execution can write into the common git dir. Make `w`'s HEAD commit (which
 * holds the hook) read as another commit whose tree lacks it, through a replace ref.
 */
function replaceHeadWithoutHook(w) {
  const real = w.git("rev-parse", "HEAD");
  const branch = w.git("rev-parse", "--abbrev-ref", "HEAD");
  w.git("checkout", "-q", "--detach", "HEAD^");
  w.write("src/a.ts", "export const a = 1;\n");
  w.git("add", "-A");
  w.git("commit", "-q", "-m", "replacement without the hook");
  const replacement = w.git("rev-parse", "HEAD");
  w.git("checkout", "-q", branch);
  w.git("replace", real, replacement);
  w.git("rm", "-q", "--cached", "--", ".husky/pre-commit");
  rmSync(join(w.path, ".husky", "pre-commit"));
  return { real, replacement };
}

test("a replace ref over the child's HEAD commit does not hide a protected path from the gate", async () => {
  const w = runWorktree();
  w.write(".husky/pre-commit", "echo hi\n");
  w.write("src/a.ts", "export const a = 1;\n");
  w.commit("work");
  const options = { contractFiles: ["src/a.ts", ".husky/pre-commit"] };
  assert.deepEqual((await gateStage(w, options)).protected, [".husky/pre-commit"]);

  const { real, replacement } = replaceHeadWithoutHook(w);
  assert.notEqual(real, replacement);
  assert.equal(
    w.git("ls-tree", "-r", "--name-only", real).includes(".husky/pre-commit"),
    false,
    "the replace ref works: an ordinary git no longer sees the hook",
  );

  assert.equal(w.git("status", "--porcelain"), "", "an ordinary git sees a clean worktree");
  const report = await gateStage(w, options);
  assert.deepEqual(report.protected, [".husky/pre-commit"]);
  assert.equal(report.passed, false);
});

test("the engine's git ignores replace refs, hooks and fsmonitor whatever the common git dir says", () => {
  const w = runWorktree();
  w.write(".husky/pre-commit", "echo hi\n");
  w.commit("work");
  const real = w.git("rev-parse", "HEAD");
  replaceHeadWithoutHook(w);
  const engine = g.isolatedGit(w.path, w.gitDir);
  assert.equal(engine.text("config", "--get", "core.hooksPath").trim(), "/dev/null");
  assert.equal(engine.text("config", "--get", "core.fsmonitor").trim(), "false");
  assert.match(engine.text("ls-tree", "-r", "--name-only", real), /\.husky\/pre-commit/);
  assert.equal(engine.text("rev-parse", "HEAD").trim(), real);
  const hardened = g.hardenedGitEnv({}, { PATH: "/bin", GIT_DIR: "/elsewhere" });
  assert.equal(hardened.GIT_NO_REPLACE_OBJECTS, "1");
  assert.deepEqual(
    Object.keys(hardened).filter((key) => key.startsWith("GIT_")),
    ["GIT_NO_REPLACE_OBJECTS"],
  );
  assert.equal(g.hardenedGitEnv({ GIT_INDEX_FILE: "/x" }).GIT_INDEX_FILE, "/x");
  assert.equal(g.hardenedGitEnv({ GIT_NO_REPLACE_OBJECTS: "0" }).GIT_NO_REPLACE_OBJECTS, "1");
});

test("seal.ts and worktree.ts take their git hardening from gate.ts: there is one definition", () => {
  const read = (name) =>
    readFileSync(fileURLToPath(new URL(`../src/pipeline/${name}`, import.meta.url)), "utf8");
  for (const name of ["seal.ts", "worktree.ts"]) {
    const source = read(name);
    assert.match(source, /HARDENED_GIT_OPTIONS/, name);
    assert.match(source, /hardenedGitEnv/, name);
    assert.doesNotMatch(source, /core\.fsmonitor|core\.hooksPath|no-replace-objects/, name);
  }
  assert.equal(read("gate.ts").match(/core\.hooksPath=\/dev\/null/g).length, 1);
  assert.equal(read("gate.ts").match(/--no-replace-objects/g).length, 1);
});
