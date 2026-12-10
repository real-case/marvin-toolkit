import { test } from "node:test";
import assert from "node:assert/strict";
import { importTs } from "./_tsload.mjs";

const {
  childSandboxSettings,
  claudeVersionProblem,
  DEFAULT_DENY_READ,
  domainProblem,
  gitWritePaths,
  MIN_CLAUDE_VERSION,
  sandboxUnavailable,
  writePathProblem,
} = await importTs("src/pipeline/child-sandbox.ts");
const { Config } = await importTs("src/storage/schema.ts");

const block = (over = {}) => ({
  enabled: true,
  allowed_domains: ["api.github.com"],
  allow_write: [],
  deny_read: ["~/.ssh"],
  weaker_nested: false,
  macos_trustd: false,
  ...over,
});
const extras = (over = {}) => ({
  gitCommonDir: "/repo/.git",
  worktreeGitDir: "/repo/.git/worktrees/wt",
  npmCache: "/run/npm-cache",
  ...over,
});

test("the settings block fails closed: no fallback, no escape hatch, no auto-allowed Bash", () => {
  const s = childSandboxSettings(block(), extras());
  assert.equal(s.enabled, true);
  assert.equal(s.failIfUnavailable, true);
  assert.equal(s.allowUnsandboxedCommands, false);
  assert.equal(s.autoAllowBashIfSandboxed, false);
  assert.deepEqual(s.excludedCommands, []);
  assert.deepEqual(s.network, { allowedDomains: ["api.github.com"] });
  assert.equal("enableWeakerNestedSandbox" in s, false);
  assert.equal(
    childSandboxSettings(block({ weaker_nested: true }), extras()).enableWeakerNestedSandbox,
    true,
  );
});

test("macos_trustd opens trustd for Go TLS only when asked, and defaults off", () => {
  assert.equal("enableWeakerNetworkIsolation" in childSandboxSettings(block(), extras()), false);
  assert.equal(
    childSandboxSettings(block({ macos_trustd: true }), extras()).enableWeakerNetworkIsolation,
    true,
  );
  assert.equal(Config.parse({}).pipeline.child_sandbox.macos_trustd, false);
  assert.equal(
    Config.parse({ pipeline: { child_sandbox: { macos_trustd: true } } }).pipeline.child_sandbox
      .macos_trustd,
    true,
  );
});

test("git writes reach objects, branch refs, logs and the worktree's git dir, never hooks or config", () => {
  const { filesystem } = childSandboxSettings(block(), extras());
  assert.deepEqual(filesystem.allowWrite, [
    "/repo/.git/objects",
    "/repo/.git/refs/heads",
    "/repo/.git/refs/remotes",
    "/repo/.git/logs",
    "/repo/.git/worktrees/wt",
    "/run/npm-cache",
  ]);
  assert.deepEqual(filesystem.denyWrite, ["/repo/.git/objects/info"]);
  for (const closed of [
    "/repo/.git",
    "/repo/.git/hooks",
    "/repo/.git/config",
    "/repo/.git/refs/tags",
  ])
    assert.ok(!filesystem.allowWrite.includes(closed), closed);
  assert.deepEqual(gitWritePaths("/c", "/c/worktrees/x").deny, ["/c/objects/info"]);
});

test("reads: the config's list, plus gh's login when the child holds GH_TOKEN", () => {
  assert.deepEqual(childSandboxSettings(block(), extras()).filesystem.denyRead, ["~/.ssh"]);
  const s = childSandboxSettings(block(), extras({ denyRead: ["~/.config/gh"] }));
  assert.deepEqual(s.filesystem.denyRead, ["~/.ssh", "~/.config/gh"]);
});

test("an empty allowlist means no network at all, not every host", () => {
  assert.deepEqual(
    childSandboxSettings(block({ allowed_domains: [] }), extras()).network.allowedDomains,
    [],
  );
});

test("extra write paths merge without duplicates", () => {
  const s = childSandboxSettings(
    block({ allow_write: ["/opt/cache", "/run/npm-cache"] }),
    extras({ write: ["/run"] }),
  );
  assert.deepEqual(s.filesystem.allowWrite.slice(5), ["/run/npm-cache", "/run", "/opt/cache"]);
});

test("domains: hosts, wildcard subdomains and ports pass; a bare *, a TLD wildcard or a URL does not", () => {
  for (const ok of ["github.com", "*.npmjs.org", "registry.npmjs.org:443", "localhost", "*.co.uk"])
    assert.equal(domainProblem(ok), null, ok);
  for (const bad of [
    "*",
    "*.com",
    "*.com:443",
    "https://github.com",
    "github.com/path",
    "*github.com",
    "",
    "a b",
  ])
    assert.notEqual(domainProblem(bad), null, bad);
  assert.throws(() => childSandboxSettings(block({ allowed_domains: ["*"] }), extras()), /bare \*/);
});

test("write paths: absolute or home-relative, never a home, a start-up file or a credential", () => {
  for (const ok of ["/tmp/build", "~/.cache/yarn", "/opt/cache"])
    assert.equal(writePathProblem(ok), null, ok);
  for (const bad of [
    "relative",
    "./x",
    "/",
    "~",
    "~/",
    "/a\nb",
    "/root",
    "/home/alice",
    "/home",
    "/Users/bob",
    "~/.bashrc",
    "~/.zshrc",
    "~/.profile",
    "~/.ssh",
    "~/.ssh/keys",
    "~/.config",
    "~/.config/gh",
    "~/.local/bin",
    "~/.local",
    "~/.gitconfig",
    "~/.claude",
  ])
    assert.notEqual(writePathProblem(bad), null, JSON.stringify(bad));
  assert.throws(
    () => childSandboxSettings(block({ allow_write: ["~/.bashrc"] }), extras()),
    /would let a child write ~\/\.bashrc/,
  );
});

test("the config block defaults to on, with GitHub, the npm registry and the credential dirs closed", () => {
  const { child_sandbox } = Config.parse({}).pipeline;
  assert.equal(child_sandbox.enabled, true);
  assert.deepEqual(child_sandbox.allowed_domains, [
    "github.com",
    "api.github.com",
    "registry.npmjs.org",
  ]);
  assert.deepEqual(child_sandbox.allow_write, []);
  assert.deepEqual(child_sandbox.deny_read, [...DEFAULT_DENY_READ]);
  for (const secret of ["~/.ssh", "~/.aws", "~/.npmrc", "~/.git-credentials"])
    assert.ok(child_sandbox.deny_read.includes(secret), secret);
});

test("the schema refuses an unusable domain or write path", () => {
  const bad = Config.safeParse({ pipeline: { child_sandbox: { allowed_domains: ["*.com"] } } });
  assert.equal(bad.success, false);
  assert.match(JSON.stringify(bad.error.issues), /allowed_domains entry \*\.com is refused/);
  for (const allow_write of [["node_modules"], ["~/.ssh"], ["/home/me"]]) {
    const parsed = Config.safeParse({ pipeline: { child_sandbox: { allow_write } } });
    assert.equal(parsed.success, false, JSON.stringify(allow_write));
  }
});

test("claude must be new enough to honour the block", () => {
  assert.equal(claudeVersionProblem(`${MIN_CLAUDE_VERSION} (Claude Code)\n`), null);
  assert.equal(claudeVersionProblem("2.1.332 (Claude Code)"), null);
  assert.equal(claudeVersionProblem("2.2.0 (Claude Code)"), null);
  assert.match(claudeVersionProblem("2.1.284 (Claude Code)"), /older than 2\.1\.285/);
  assert.match(claudeVersionProblem("1.9.999"), /older than/);
  assert.match(claudeVersionProblem(null), /did not run/);
  assert.match(claudeVersionProblem("garbage"), /cannot read a version/);
});

const host = (platform, have = [], o = {}) => ({
  platform,
  release: o.release ?? "6.8.0",
  env: o.env ?? {},
  has: (c) => have.includes(c),
  bwrapWorks: () => o.bwrapWorks ?? true,
  claudeVersion: () => ("version" in o ? o.version : "2.1.332 (Claude Code)"),
});

test("Linux and WSL2 need a working bwrap and socat; the reason names what is missing", () => {
  assert.equal(sandboxUnavailable(host("linux", ["bwrap", "socat"])), null);
  assert.equal(
    sandboxUnavailable(
      host("linux", ["bwrap", "socat"], { release: "5.15.167.4-microsoft-standard-WSL2" }),
    ),
    null,
  );
  assert.match(sandboxUnavailable(host("linux", ["bwrap"])), /needs socat on PATH/);
  assert.match(sandboxUnavailable(host("linux", [])), /needs bwrap and socat/);
  assert.match(
    sandboxUnavailable(host("linux", ["bwrap", "socat"], { bwrapWorks: false })),
    /cannot create a sandbox here/,
  );
});

test("WSL1, native Windows, other platforms and Anthropic's cloud container are refused", () => {
  assert.match(
    sandboxUnavailable(host("linux", ["bwrap", "socat"], { release: "4.4.0-19041-Microsoft" })),
    /WSL1/,
  );
  assert.match(sandboxUnavailable(host("win32")), /native Windows/);
  assert.match(sandboxUnavailable(host("freebsd")), /does not support freebsd/);
  assert.match(
    sandboxUnavailable(host("linux", ["bwrap", "socat"], { env: { CLAUDE_CODE_REMOTE: "true" } })),
    /cloud container/,
  );
  for (const p of ["win32", "freebsd"])
    assert.match(sandboxUnavailable(host(p)), /child_sandbox\.enabled to false/);
});

test("macOS needs sandbox-exec, and every platform needs a recent claude", () => {
  assert.equal(sandboxUnavailable(host("darwin", ["sandbox-exec"])), null);
  assert.match(
    sandboxUnavailable(host("darwin", ["sandbox-exec"], { version: "2.1.200 (Claude Code)" })),
    /older than/,
  );
  assert.match(
    sandboxUnavailable(host("linux", ["bwrap", "socat"], { version: null })),
    /did not run/,
  );
});
