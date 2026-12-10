import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { withSession } from "./_driver.mjs";
import { importTs } from "./_tsload.mjs";

const { Config } = await importTs("src/storage/schema.ts");
const { loadConfig } = await importTs("src/storage/config.ts");

/** The D2 example vocabulary from the kanban-rework plan (ADR-0026). */
const CUSTOM_STATUSES = [
  { key: "backlog", role: "todo" },
  { key: "in-progress", role: "wip", tracker_status: "In Progress" },
  { key: "code-review", role: "review", tracker_status: "In Review" },
  { key: "qa", role: "review", tracker_status: "QA" },
  { key: "done", role: "done", tracker_status: "Done" },
  { key: "blocked", role: "blocked" },
];

/**
 * Drive the live server over stdio (same harness as input-contract): run the
 * given tools/call requests in order. Options:
 *   - elicitation: declare the client capability (default true).
 *   - accept: content used to answer every elicitation/create (cancel if null).
 * Resolves to { results, elicitations }.
 */
async function drive(env, calls, { elicitation = true, accept = null } = {}) {
  let elicitations = 0;
  const results = await withSession(
    {
      env,
      capabilities: elicitation ? { elicitation: {} } : {},
      onServerRequest: () => {
        elicitations += 1;
        return accept ? { action: "accept", content: accept } : { action: "cancel" };
      },
    },
    async (s) => {
      const out = [];
      for (const params of calls) {
        out.push(await s.request("tools/call", params));
      }
      return out;
    },
  );
  return { results, elicitations };
}

const textOf = (result) => result.content.map((c) => c.text).join("\n");

function seedTask(tasksDir, { id = "001", status = "todo", branch = `${id}--seeded-task` } = {}) {
  mkdirSync(tasksDir, { recursive: true });
  const md = [
    "---",
    `id: "${id}"`,
    "type: bug",
    `status: ${status}`,
    `title: Seeded task ${id}`,
    `branch: ${branch}`,
    'created: "2026-06-20T10:00:00.000Z"',
    'updated: "2026-06-20T10:00:00.000Z"',
    "---",
    "",
    "Body.",
    "",
  ].join("\n");
  writeFileSync(join(tasksDir, `${id}--seeded-task.md`), md);
}

// ── read side ────────────────────────────────────────────────────────────

test("config view without a file shows defaults and works on hosts without elicitation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  try {
    const { results, elicitations } = await drive(
      { CLAUDE_PROJECT_DIR: dir },
      [{ name: "task", arguments: { action: "config" } }],
      { elicitation: false },
    );

    assert.equal(elicitations, 0, "the view never opens a form");
    const [view] = results;
    assert.notEqual(view.isError, true);
    const text = textOf(view);
    assert.match(text, /# Board configuration/);
    assert.match(text, /not created yet — the first edit creates it/);
    assert.match(text, /\*\*base_branch:\*\* `dev` _\(default\)_/, "no repo, no file → default");
    assert.match(text, /\*\*tracker_url_template:\*\* _not set_/);
    assert.match(text, /\*\*branch_template:\*\* _not set — default scheme/);
    // the default vocabulary rendered as the statuses table
    for (const key of ["todo", "wip", "review", "done", "blocked"]) {
      assert.match(text, new RegExp(`\\| ${key} \\| ${key} \\| — \\|`));
    }
    assert.ok(!existsSync(join(dir, ".marvin", "config.json")), "viewing creates nothing");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("config view with an existing file marks base_branch as from config and lists tracker_status", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  try {
    mkdirSync(join(dir, ".marvin"), { recursive: true });
    writeFileSync(
      join(dir, ".marvin", "config.json"),
      JSON.stringify({
        base_branch: "main",
        tracker_url_template: "https://acme.atlassian.net/browse/{tracker_id}",
        statuses: CUSTOM_STATUSES,
      }),
    );

    const { results } = await drive({ CLAUDE_PROJECT_DIR: dir }, [
      { name: "task", arguments: { action: "config" } },
    ]);

    const text = textOf(results[0]);
    assert.match(text, /\*\*base_branch:\*\* `main` _\(from config\)_/);
    assert.match(text, /`https:\/\/acme\.atlassian\.net\/browse\/\{tracker_id\}`/);
    assert.match(text, /\| in-progress \| wip \| In Progress \|/);
    assert.match(text, /\| qa \| review \| QA \|/);
    assert.match(text, /\| blocked \| blocked \| — \|/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ── write side ───────────────────────────────────────────────────────────

test("config update via args round-trips statuses JSON and applies within the same session", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  try {
    const { results, elicitations } = await drive({ CLAUDE_PROJECT_DIR: dir }, [
      {
        name: "task",
        arguments: {
          action: "config",
          base_branch: "main",
          tracker_url_template: "https://t/{tracker_id}",
          statuses: JSON.stringify(CUSTOM_STATUSES),
        },
      },
      { name: "task", arguments: { action: "config" } },
      { name: "task", arguments: { action: "create", type: "bug", title: "After the config" } },
    ]);

    assert.equal(elicitations, 0, "argument-complete update needs no form");
    const [update, view, create] = results;
    assert.notEqual(update.isError, true);
    assert.match(textOf(update), /Created `.*config\.json` — set/);

    // on disk: exactly what was sent, valid JSON
    const onDisk = JSON.parse(readFileSync(join(dir, ".marvin", "config.json"), "utf8"));
    assert.deepEqual(onDisk.statuses, CUSTOM_STATUSES);
    assert.equal(onDisk.base_branch, "main");

    // the same session sees the new configuration without a restart
    assert.match(textOf(view), /\*\*base_branch:\*\* `main` _\(from config\)_/);
    assert.match(textOf(view), /\| backlog \| todo \| — \|/);

    // and creation targets the new todo-role status
    assert.notEqual(create.isError, true);
    const taskFile = readFileSync(
      join(dir, ".marvin", "track", "001--after-the-config.md"),
      "utf8",
    );
    assert.match(taskFile, /status: backlog/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("invalid statuses JSON is fail-closed with the exact issues; nothing is written", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  try {
    const missingWip = JSON.stringify([
      { key: "backlog", role: "todo" },
      { key: "done", role: "done" },
    ]);
    const badKey = JSON.stringify([
      { key: "Backlog!", role: "todo" },
      { key: "wip", role: "wip" },
      { key: "done", role: "done" },
    ]);
    const duplicate = JSON.stringify([
      { key: "todo", role: "todo" },
      { key: "todo", role: "wip" },
      { key: "done", role: "done" },
    ]);

    const { results } = await drive({ CLAUDE_PROJECT_DIR: dir }, [
      { name: "task", arguments: { action: "config", statuses: missingWip } },
      { name: "task", arguments: { action: "config", statuses: badKey } },
      { name: "task", arguments: { action: "config", statuses: duplicate } },
      { name: "task", arguments: { action: "config", statuses: "not json at all" } },
    ]);

    assert.equal(results[0].isError, true);
    assert.match(textOf(results[0]), /at least one status with role "wip" is required/);
    assert.equal(results[1].isError, true);
    assert.match(textOf(results[1]), /lowercase alphanumerics and hyphens/);
    assert.equal(results[2].isError, true);
    assert.match(textOf(results[2]), /duplicate status key "todo"/);
    assert.equal(results[3].isError, true);
    assert.match(textOf(results[3]), /not valid JSON/);
    for (const r of results) assert.match(textOf(r), /Invalid `statuses`/);

    assert.ok(!existsSync(join(dir, ".marvin", "config.json")), "fail-closed: nothing written");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("read-modify-write preserves keys owned by other tools (gates regression) — via MARVIN_TASKS_CONFIG", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  try {
    const configPath = join(dir, "custom-config.json");
    const seeded = {
      base_branch: "dev",
      gates: { test: "npm test", lint: "eslint ." },
      x_future_tool: { keep: ["me", 42] },
      statuses: CUSTOM_STATUSES,
    };
    writeFileSync(configPath, JSON.stringify(seeded, null, 2));

    const { results } = await drive({ CLAUDE_PROJECT_DIR: dir, MARVIN_TASKS_CONFIG: configPath }, [
      {
        name: "task",
        arguments: { action: "config", tracker_url_template: "https://t/{tracker_id}" },
      },
    ]);

    assert.notEqual(results[0].isError, true);
    assert.match(textOf(results[0]), /Updated `.*custom-config\.json`/);

    const onDisk = JSON.parse(readFileSync(configPath, "utf8"));
    assert.deepEqual(onDisk.gates, seeded.gates, "verify tool's gates survive untouched");
    assert.deepEqual(onDisk.x_future_tool, seeded.x_future_tool, "unknown keys survive");
    assert.deepEqual(onDisk.statuses, CUSTOM_STATUSES, "unpatched managed keys survive");
    assert.equal(onDisk.tracker_url_template, "https://t/{tracker_id}");
    assert.equal(onDisk.base_branch, "dev");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a broken existing config.json is never clobbered by an update", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  try {
    mkdirSync(join(dir, ".marvin"), { recursive: true });
    const configPath = join(dir, ".marvin", "config.json");
    writeFileSync(configPath, "{ this is not json");

    const { results } = await drive({ CLAUDE_PROJECT_DIR: dir }, [
      { name: "task", arguments: { action: "config", base_branch: "main" } },
    ]);

    assert.equal(results[0].isError, true);
    assert.match(textOf(results[0]), /not valid JSON/);
    assert.match(textOf(results[0]), /nothing was written/);
    assert.equal(readFileSync(configPath, "utf8"), "{ this is not json", "file untouched");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("empty string clears a setting; invalid base_branch is rejected", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  try {
    mkdirSync(join(dir, ".marvin"), { recursive: true });
    const configPath = join(dir, ".marvin", "config.json");
    writeFileSync(
      configPath,
      JSON.stringify({ base_branch: "main", tracker_url_template: "https://t/{tracker_id}" }),
    );

    const { results } = await drive({ CLAUDE_PROJECT_DIR: dir }, [
      { name: "task", arguments: { action: "config", tracker_url_template: "" } },
      { name: "task", arguments: { action: "config", base_branch: "not a branch" } },
    ]);

    assert.notEqual(results[0].isError, true);
    const onDisk = JSON.parse(readFileSync(configPath, "utf8"));
    assert.ok(!("tracker_url_template" in onDisk), "cleared key removed from the file");
    assert.match(textOf(results[0]), /\*\*tracker_url_template:\*\* _not set_/);

    assert.equal(results[1].isError, true);
    assert.match(textOf(results[1]), /not a valid git branch name/);
    assert.equal(JSON.parse(readFileSync(configPath, "utf8")).base_branch, "main", "unchanged");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("switching statuses on a live board warns about tasks stranded outside the new set", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  const tasksDir = join(dir, ".marvin", "track");
  try {
    seedTask(tasksDir, { id: "001", status: "todo" }); // "todo" is not in CUSTOM_STATUSES

    const { results } = await drive({ CLAUDE_PROJECT_DIR: dir }, [
      { name: "task", arguments: { action: "config", statuses: JSON.stringify(CUSTOM_STATUSES) } },
    ]);

    assert.notEqual(results[0].isError, true);
    const text = textOf(results[0]);
    assert.match(text, /1 existing task file\(s\) use statuses outside the new set/);
    assert.match(text, /001--seeded-task\.md/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ── elicitation fallback (WP3 pattern) ───────────────────────────────────

test("edit=true elicits the scalar fields and applies the answers", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  try {
    const { results, elicitations } = await drive(
      { CLAUDE_PROJECT_DIR: dir },
      [{ name: "task", arguments: { action: "config", edit: true } }],
      { accept: { base_branch: "release", tracker_url_template: "https://t/{tracker_id}" } },
    );

    assert.equal(elicitations, 1, "one form for the scalar settings");
    assert.notEqual(results[0].isError, true);
    const onDisk = JSON.parse(readFileSync(join(dir, ".marvin", "config.json"), "utf8"));
    assert.equal(onDisk.base_branch, "release");
    assert.equal(onDisk.tracker_url_template, "https://t/{tracker_id}");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("host without elicitation: edit=true answers with the exact arguments to pass", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  try {
    const { results, elicitations } = await drive(
      { CLAUDE_PROJECT_DIR: dir },
      [{ name: "task", arguments: { action: "config", edit: true } }],
      { elicitation: false },
    );

    assert.equal(elicitations, 0);
    assert.equal(results[0].isError, true);
    const text = textOf(results[0]);
    assert.match(text, /does not support interactive forms/);
    for (const arg of ["base_branch", "tracker_url_template", "branch_template", "statuses"]) {
      assert.match(text, new RegExp(`\`${arg}\``), `names ${arg} as a retry argument`);
    }
    assert.ok(!existsSync(join(dir, ".marvin", "config.json")), "nothing written");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ── branch_template consumption ──────────────────────────────────────────

test("branch_template drives new-task branches; {tracker} collapses when absent", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  const tasksDir = join(dir, ".marvin", "track");
  try {
    mkdirSync(join(dir, ".marvin"), { recursive: true });
    writeFileSync(
      join(dir, ".marvin", "config.json"),
      JSON.stringify({ branch_template: "{type}/{seq}-{tracker}--{slug}" }),
    );

    const { results } = await drive({ CLAUDE_PROJECT_DIR: dir }, [
      {
        name: "task",
        arguments: { action: "create", type: "bug", title: "Login timeout", tracker_id: "OSI-9" },
      },
      { name: "task", arguments: { action: "create", type: "feature", title: "Dark mode" } },
    ]);

    assert.notEqual(results[0].isError, true);
    const withTracker = readFileSync(join(tasksDir, "001-OSI-9--login-timeout.md"), "utf8");
    assert.match(withTracker, /branch: bug\/001-OSI-9--login-timeout/);

    // no tracker: the {tracker} placeholder and its leading "-" collapse
    const withoutTracker = readFileSync(join(tasksDir, "002--dark-mode.md"), "utf8");
    assert.match(withoutTracker, /branch: feature\/002--dark-mode/);
    assert.doesNotMatch(textOf(results[1]), /invalid git branch name/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a bad branch_template falls back to the default scheme and warns instead of failing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  const tasksDir = join(dir, ".marvin", "track");
  try {
    mkdirSync(join(dir, ".marvin"), { recursive: true });
    writeFileSync(
      join(dir, ".marvin", "config.json"),
      JSON.stringify({ branch_template: "{nope}/{seq}" }),
    );

    const { results } = await drive({ CLAUDE_PROJECT_DIR: dir }, [
      { name: "task", arguments: { action: "create", type: "bug", title: "Broken template" } },
    ]);

    assert.notEqual(results[0].isError, true, "the create itself succeeds");
    const text = textOf(results[0]);
    assert.match(text, /Created task \*\*001\*\*/);
    assert.match(text, /renders an invalid git branch name/);
    const onDisk = readFileSync(join(tasksDir, "001--broken-template.md"), "utf8");
    assert.match(onDisk, /branch: fix\/001--broken-template/, "ADR-0019 default applied");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("setting branch_template previews the rendered branch; a bad one warns at set time", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  try {
    const { results } = await drive({ CLAUDE_PROJECT_DIR: dir }, [
      {
        name: "task",
        arguments: { action: "config", branch_template: "{type_prefix}/{seq}-{tracker}--{slug}" },
      },
      { name: "task", arguments: { action: "config", branch_template: "bad//{seq}" } },
    ]);

    assert.notEqual(results[0].isError, true);
    assert.match(textOf(results[0]), /branch preview: `fix\/007-ABC-123--sample-task`/);
    assert.match(textOf(results[0]), /`fix\/007--sample-task` \(without\)/);

    // a template rendering an unsafe ref still saves (create falls back), but says so up front
    assert.notEqual(results[1].isError, true);
    assert.match(textOf(results[1]), /renders an invalid git branch name/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ── scope.exempt (ADR-0045) ──────────────────────────────────────────────

test("scope_exempt round-trips into scope.exempt, keeps foreign keys under scope, and shows in the view", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  try {
    mkdirSync(join(dir, ".marvin"), { recursive: true });
    const configPath = join(dir, ".marvin", "config.json");
    const seeded = {
      base_branch: "main",
      gates: { test: "npm test" },
      scope: { x_future: true },
    };
    writeFileSync(configPath, JSON.stringify(seeded, null, 2));

    const patterns = [".claude/agent-memory/**", " **/*.d.mts ", "bun.lock", "bun.lock"];
    const { results } = await drive({ CLAUDE_PROJECT_DIR: dir }, [
      { name: "task", arguments: { action: "config" } },
      { name: "task", arguments: { action: "config", scope_exempt: JSON.stringify(patterns) } },
    ]);

    const [before, set] = results;
    assert.match(textOf(before), /## Scope exemptions/);
    assert.match(textOf(before), /None configured/);

    assert.notEqual(set.isError, true, textOf(set));
    assert.match(textOf(set), /set `scope_exempt`/);
    assert.match(textOf(set), /- `\.claude\/agent-memory\/\*\*`/);
    assert.match(textOf(set), /- `\*\*\/\*\.d\.mts`/);

    const onDisk = JSON.parse(readFileSync(configPath, "utf8"));
    assert.deepEqual(
      onDisk.scope,
      { x_future: true, exempt: [".claude/agent-memory/**", "**/*.d.mts", "bun.lock"] },
      "trimmed, de-duplicated, and merged beside the foreign key",
    );
    assert.deepEqual(onDisk.gates, seeded.gates);
    assert.equal(onDisk.base_branch, "main");

    // An empty string clears the list; an emptied `scope` object is dropped, a non-empty one kept.
    const { results: cleared } = await drive({ CLAUDE_PROJECT_DIR: dir }, [
      { name: "task", arguments: { action: "config", scope_exempt: "" } },
    ]);
    assert.notEqual(cleared[0].isError, true, textOf(cleared[0]));
    assert.deepEqual(JSON.parse(readFileSync(configPath, "utf8")).scope, { x_future: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("scope_exempt is fail-closed: bad JSON or an unusable pattern writes nothing and names the entry", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  try {
    const configPath = join(dir, ".marvin", "config.json");
    const { results } = await drive({ CLAUDE_PROJECT_DIR: dir }, [
      { name: "task", arguments: { action: "config", scope_exempt: "not json" } },
      { name: "task", arguments: { action: "config", scope_exempt: '["bun.lock", 7]' } },
      { name: "task", arguments: { action: "config", scope_exempt: '["bun.lock","/abs","**"]' } },
    ]);
    const [notJson, notStrings, unusable] = results;
    for (const r of results) assert.equal(r.isError, true, textOf(r));
    assert.match(textOf(notJson), /not valid JSON/);
    assert.match(textOf(notStrings), /array of strings/);
    assert.match(textOf(unusable), /"\/abs": it starts with `\/`/);
    assert.match(textOf(unusable), /"\*\*": it is only wildcards/);
    assert.match(textOf(unusable), /Nothing was written/);
    assert.equal(existsSync(configPath), false, "no file was created");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a hand-edited unusable scope.exempt pattern is reported by the view, not by the tracker list", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  try {
    mkdirSync(join(dir, ".marvin"), { recursive: true });
    writeFileSync(
      join(dir, ".marvin", "config.json"),
      JSON.stringify({ scope: { exempt: ["bun.lock", "/abs"] } }),
    );
    const { results } = await drive({ CLAUDE_PROJECT_DIR: dir }, [
      { name: "task", arguments: { action: "config" } },
      { name: "tracker", arguments: {} },
    ]);
    const [view, tracker] = results;
    assert.match(
      textOf(view),
      /⚠ `scope\.exempt` pattern "\/abs" is ignored — it starts with `\/`/,
    );
    assert.match(textOf(view), /- `bun\.lock`/, "the usable entry is still listed");
    assert.doesNotMatch(
      textOf(tracker),
      /scope\.exempt/,
      "the tracker only explains missing links",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ── autopilot pipeline settings: `pipeline` and `gates.extra` ──

const PIPELINE_DEFAULTS = {
  branch_template: "feature/{tracker}--{slug}",
  tracker_default: "TBD",
  bootstrap: null,
  lockfile: null,
  github: { token_command: null },
  stall_minutes: 15,
  no_ci_minutes: 10,
  gate_timeout_minutes: 20,
  ci_poll_seconds: 60,
  test_path_pattern: "(^|/)(__tests__/|[^/]+\\.(test|spec)\\.[cm]?[jt]sx?$)",
  scope_exempt_pattern: null,
  protected_volatile: [],
  format_command: null,
  conventions: "",
  allowed_commands: ["git", "npm run", "npm ci", "npx --no"],
  child_sandbox: {
    enabled: true,
    allowed_domains: ["github.com", "api.github.com", "registry.npmjs.org"],
    allow_write: [],
    deny_read: [
      "~/.ssh",
      "~/.aws",
      "~/.azure",
      "~/.config/gcloud",
      "~/.gnupg",
      "~/.kube",
      "~/.docker",
      "~/.netrc",
      "~/.npmrc",
      "~/.yarnrc.yml",
      "~/.pypirc",
      "~/.git-credentials",
      "~/.claude",
      "~/.claude.json",
    ],
    weaker_nested: false,
    macos_trustd: false,
  },
};

test("an empty config parses to every pipeline default, inner ones included", () => {
  assert.deepEqual(Config.parse({}).pipeline, PIPELINE_DEFAULTS);
});

test("a partial pipeline block keeps the defaults of the keys it omits", () => {
  const { pipeline } = Config.parse({
    pipeline: { stall_minutes: 30, github: {}, bootstrap: "npm ci" },
  });
  assert.deepEqual(pipeline, {
    ...PIPELINE_DEFAULTS,
    stall_minutes: 30,
    bootstrap: "npm ci",
  });
  const withToken = Config.parse({ pipeline: { github: { token_command: "gh auth token" } } });
  assert.equal(withToken.pipeline.github.token_command, "gh auth token");
  assert.equal(withToken.pipeline.ci_poll_seconds, 60);
});

test("the default test-path pattern matches test files and nothing else", () => {
  const pattern = new RegExp(Config.parse({}).pipeline.test_path_pattern);
  for (const p of ["src/a.test.ts", "a.spec.tsx", "src/__tests__/x.ts", "test/b.test.mjs"]) {
    assert.ok(pattern.test(p), p);
  }
  for (const p of ["src/a.ts", "src/contest.ts", "src/latest/x.ts"]) {
    assert.ok(!pattern.test(p), p);
  }
});

test("a pipeline time or cadence below one is refused", () => {
  for (const key of ["stall_minutes", "no_ci_minutes", "gate_timeout_minutes", "ci_poll_seconds"]) {
    assert.equal(Config.safeParse({ pipeline: { [key]: 0 } }).success, false, key);
    assert.equal(Config.safeParse({ pipeline: { [key]: 1.5 } }).success, false, key);
  }
});

test("gates.extra defaults to empty and keeps declaration order", () => {
  assert.deepEqual(Config.parse({ gates: {} }).gates.extra, []);
  assert.equal(Config.parse({}).gates, undefined, "a config with no gates stays that way");
  const extra = [
    { name: "css-types", command: "npm run css-types:check" },
    { name: "format", command: "npm run format:check" },
    { name: "a11y", command: "npm run a11y" },
  ];
  assert.deepEqual(Config.parse({ gates: { test: "npm test", extra } }).gates.extra, extra);
});

test("gates.extra refuses each malformed entry, naming the problem", () => {
  const problem = (extra) => {
    const parsed = Config.safeParse({ gates: { extra } });
    assert.equal(parsed.success, false, JSON.stringify(extra));
    return parsed.error.issues.map((i) => i.message).join(" | ");
  };
  assert.match(problem([{ name: "", command: "x" }]), /name/);
  assert.match(problem([{ name: "-lead", command: "x" }]), /name/);
  assert.match(problem([{ name: "has space", command: "x" }]), /name/);
  assert.match(problem([{ name: "slash/y", command: "x" }]), /name/);
  assert.match(problem([{ name: "ok", command: "" }]), /command|at least 1/i);
  assert.match(problem([{ name: "ok" }]), /command|required/i);
  for (const name of ["test", "lint", "typecheck", "build", "Build", "TEST"]) {
    assert.match(problem([{ name, command: "x" }]), /standard gate/i, name);
  }
  for (const name of ["prepare:deps", "oracle:AC1", "Prepare:x", "oracle:"]) {
    assert.match(problem([{ name, command: "x" }]), /reserved/i, name);
  }
  assert.match(
    problem([
      { name: "fmt", command: "x" },
      { name: "fmt", command: "y" },
    ]),
    /duplicate/i,
  );
  assert.match(
    problem([
      { name: "fmt", command: "x" },
      { name: "FMT", command: "y" },
    ]),
    /duplicate/i,
  );
});

test("gates.extra accepts the allowed name characters", () => {
  const names = ["css-types", "a11y", "9lives", "check_1", "lint.docs", "X"];
  const parsed = Config.parse({ gates: { extra: names.map((name) => ({ name, command: "x" })) } });
  assert.deepEqual(
    parsed.gates.extra.map((g) => g.name),
    names,
  );
});

/** Write `json` as a project config in a fresh temp dir, hand it to `fn`, then clean up. */
async function withConfigFile(json, fn) {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  try {
    mkdirSync(join(dir, ".marvin"), { recursive: true });
    const configPath = join(dir, ".marvin", "config.json");
    writeFileSync(configPath, JSON.stringify(json, null, 2));
    return await fn(configPath, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const SURVIVORS = {
  base_branch: "main",
  statuses: CUSTOM_STATUSES,
  gates: { test: "npm test" },
};

test("a bad gates.extra entry drops the extras alone and the rest of the config stands", async () => {
  const bad = {
    ...SURVIVORS,
    gates: { test: "npm test", extra: [{ name: "oracle:AC1", command: "x" }] },
  };
  await withConfigFile(bad, (configPath) => {
    const { config, warning, settingWarnings, pipelineIssues } = loadConfig(configPath);
    assert.equal(warning, null, "no whole-file fallback");
    assert.equal(config.base_branch, "main");
    assert.deepEqual(config.statuses, CUSTOM_STATUSES);
    assert.equal(config.gates.test, "npm test");
    assert.deepEqual(config.gates.extra, []);
    assert.deepEqual(config.pipeline, PIPELINE_DEFAULTS);
    assert.equal(pipelineIssues.length, 1);
    assert.match(pipelineIssues[0], /`gates\.extra` is ignored/);
    assert.match(pipelineIssues[0], /gates\.extra\.0\.name/);
    assert.match(pipelineIssues[0], /reserved/);
    assert.deepEqual(settingWarnings, [], "the tracker's per-setting list stays about the tracker");
  });
});

test("a bad pipeline value resets the pipeline block alone and records the issue", async () => {
  const bad = { ...SURVIVORS, pipeline: { stall_minutes: 0, bootstrap: "npm ci" } };
  await withConfigFile(bad, (configPath) => {
    const { config, warning, pipelineIssues } = loadConfig(configPath);
    assert.equal(warning, null);
    assert.equal(config.base_branch, "main");
    assert.deepEqual(config.statuses, CUSTOM_STATUSES);
    assert.equal(config.gates.test, "npm test");
    assert.deepEqual(config.pipeline, PIPELINE_DEFAULTS, "the whole block resets, valid keys too");
    assert.equal(pipelineIssues.length, 1);
    assert.match(pipelineIssues[0], /`pipeline` is ignored/);
    assert.match(pipelineIssues[0], /pipeline\.stall_minutes/);
  });
});

test("both subtrees can fail at once, one issue each, and a valid config records none", async () => {
  const bad = {
    ...SURVIVORS,
    gates: { extra: [{ name: "test", command: "x" }] },
    pipeline: { allowed_commands: ["git", "npm run(x)"] },
  };
  await withConfigFile(bad, (configPath) => {
    const { config, pipelineIssues } = loadConfig(configPath);
    assert.equal(pipelineIssues.length, 2);
    assert.match(pipelineIssues.join("\n"), /gates\.extra\.0\.name.*standard gate/);
    assert.match(pipelineIssues.join("\n"), /pipeline\.allowed_commands\.1/);
    assert.equal(config.base_branch, "main");
  });
  await withConfigFile({ ...SURVIVORS, pipeline: { stall_minutes: 30 } }, (configPath) => {
    const loaded = loadConfig(configPath);
    assert.deepEqual(loaded.pipelineIssues, []);
    assert.equal(loaded.config.pipeline.stall_minutes, 30);
  });
  assert.deepEqual(loadConfig(join(tmpdir(), "marvin-no-such-config.json")).pipelineIssues, []);
});

test("protected_volatile takes host state paths and refuses what is executed or configures", async () => {
  const state = [".claude/.rules-loaded/", ".claude/.tier1-stamp"];
  assert.deepEqual(
    Config.parse({ pipeline: { protected_volatile: state } }).pipeline.protected_volatile,
    state,
  );
  for (const entry of [
    ".claude/",
    ".husky/",
    ".claude/hooks/",
    ".claude/settings.local.json",
    ".husky/_/",
    "/abs",
    "a/../b",
    "",
  ]) {
    await withConfigFile(
      { ...SURVIVORS, pipeline: { protected_volatile: [entry] } },
      (configPath) => {
        const { config, pipelineIssues } = loadConfig(configPath);
        assert.match(pipelineIssues.join("\n"), /pipeline\.protected_volatile\.0/, entry);
        assert.deepEqual(
          config.pipeline.protected_volatile,
          [],
          "the block resets to its defaults",
        );
      },
    );
  }
});

test("an unrelated schema error still falls back as a whole, bad pipeline or not", async () => {
  await withConfigFile({ base_branch: 7, pipeline: { stall_minutes: 0 } }, (configPath) => {
    const { config, warning } = loadConfig(configPath);
    assert.match(warning, /failed schema validation/);
    assert.equal(config.base_branch, "dev");
  });
});

test("the config view and the dashboard name an ignored pipeline subtree", async () => {
  const bad = { ...SURVIVORS, pipeline: { stall_minutes: 0 } };
  await withConfigFile(bad, async (_configPath, dir) => {
    const { results } = await drive({ CLAUDE_PROJECT_DIR: dir }, [
      { name: "task", arguments: { action: "config" } },
      { name: "dashboard", arguments: {} },
    ]);
    const [view, dashboard] = results;
    assert.match(textOf(view), /⚠ `pipeline` is ignored — pipeline\.stall_minutes/);
    assert.match(textOf(view), /- \*\*base_branch:\*\* `main` _\(from config\)_/);
    assert.match(textOf(dashboard), /⚠ config: `pipeline` is ignored/);
  });
});

test("a config update works while the pipeline block is invalid and leaves it as written", async () => {
  const bad = { ...SURVIVORS, pipeline: { stall_minutes: 0 } };
  await withConfigFile(bad, async (configPath, dir) => {
    const { results } = await drive({ CLAUDE_PROJECT_DIR: dir }, [
      { name: "task", arguments: { action: "config", base_branch: "release" } },
    ]);
    assert.notEqual(results[0].isError, true, textOf(results[0]));
    const onDisk = JSON.parse(readFileSync(configPath, "utf8"));
    assert.equal(onDisk.base_branch, "release");
    assert.deepEqual(onDisk.pipeline, bad.pipeline, "the invalid block is not rewritten");
    assert.deepEqual(onDisk.statuses, CUSTOM_STATUSES);
  });
});

test("the regex fields must compile, and the issue names the field", () => {
  const issue = (pipeline) => {
    const parsed = Config.safeParse({ pipeline });
    assert.equal(parsed.success, false, JSON.stringify(pipeline));
    return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(" | ");
  };
  assert.match(
    issue({ test_path_pattern: "(unclosed" }),
    /pipeline\.test_path_pattern: test_path_pattern is not a valid regular expression/,
  );
  assert.match(
    issue({ scope_exempt_pattern: "[" }),
    /pipeline\.scope_exempt_pattern: scope_exempt_pattern is not a valid regular expression/,
  );
  const ok = Config.parse({
    pipeline: { test_path_pattern: "\\.test\\.", scope_exempt_pattern: "^specs/" },
  });
  assert.equal(ok.pipeline.scope_exempt_pattern, "^specs/");
  assert.equal(
    Config.parse({ pipeline: { scope_exempt_pattern: null } }).pipeline.scope_exempt_pattern,
    null,
  );
});

test("allowed_commands entries must be usable prefixes at config load", () => {
  const issue = (allowed_commands) => {
    const parsed = Config.safeParse({ pipeline: { allowed_commands } });
    assert.equal(parsed.success, false, JSON.stringify(allowed_commands));
    return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(" | ");
  };
  for (const bad of [
    "npm run(x)",
    "a)",
    "a,b",
    "git *",
    "a[0]",
    "line\nbreak",
    "  npm run  ",
    "",
  ]) {
    assert.match(issue(["git", bad]), /pipeline\.allowed_commands\.1/, JSON.stringify(bad));
  }
  assert.match(issue(["a,b"]), /invalid allowlist prefix/);
  const ok = Config.parse({
    pipeline: { allowed_commands: ["git", "npm run test:run", "npx --no"] },
  });
  assert.deepEqual(ok.pipeline.allowed_commands, ["git", "npm run test:run", "npx --no"]);
});

test("an update leaves a hand-written pipeline block and gates.extra exactly as written", async () => {
  const dir = mkdtempSync(join(tmpdir(), "marvin-config-"));
  try {
    mkdirSync(join(dir, ".marvin"), { recursive: true });
    const configPath = join(dir, ".marvin", "config.json");
    const seeded = {
      base_branch: "dev",
      gates: { test: "npm test", extra: [{ name: "format", command: "npm run format:check" }] },
      pipeline: { bootstrap: "npm ci", github: { token_command: "gh auth token" } },
    };
    writeFileSync(configPath, JSON.stringify(seeded, null, 2));
    const { results } = await drive({ CLAUDE_PROJECT_DIR: dir }, [
      { name: "task", arguments: { action: "config", base_branch: "main" } },
    ]);
    assert.notEqual(results[0].isError, true, textOf(results[0]));
    const onDisk = JSON.parse(readFileSync(configPath, "utf8"));
    assert.deepEqual(onDisk.gates, seeded.gates, "no default leaked into gates");
    assert.deepEqual(onDisk.pipeline, seeded.pipeline, "no default leaked into pipeline");
    assert.equal(onDisk.base_branch, "main");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
