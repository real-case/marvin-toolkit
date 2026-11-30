import { test } from "node:test";
import assert from "node:assert/strict";
import { importTs } from "./_tsload.mjs";

const { childSandboxSettings, domainProblem, sandboxUnavailable, writePathProblem } =
  await importTs("src/pipeline/child-sandbox.ts");
const { Config } = await importTs("src/storage/schema.ts");

const block = (over = {}) => ({
  enabled: true,
  allowed_domains: ["api.github.com"],
  allow_write: [],
  weaker_nested: false,
  ...over,
});

test("the settings block fails closed: no fallback, no escape hatch, no auto-allowed Bash", () => {
  const s = childSandboxSettings(block(), ["/repo/.git"]);
  assert.equal(s.enabled, true);
  assert.equal(s.failIfUnavailable, true);
  assert.equal(s.allowUnsandboxedCommands, false);
  assert.equal(s.autoAllowBashIfSandboxed, false);
  assert.deepEqual(s.excludedCommands, []);
  assert.deepEqual(s.network, { allowedDomains: ["api.github.com"] });
  assert.deepEqual(s.filesystem, { allowWrite: ["/repo/.git"] });
  assert.equal("enableWeakerNestedSandbox" in s, false);
  assert.equal(
    childSandboxSettings(block({ weaker_nested: true })).enableWeakerNestedSandbox,
    true,
  );
});

test("an empty allowlist means no network at all, not every host", () => {
  assert.deepEqual(childSandboxSettings(block({ allowed_domains: [] })).network.allowedDomains, []);
});

test("write paths merge without duplicates, engine paths first", () => {
  const s = childSandboxSettings(block({ allow_write: ["~/.npm", "/repo/.git"] }), ["/repo/.git"]);
  assert.deepEqual(s.filesystem.allowWrite, ["/repo/.git", "~/.npm"]);
});

test("domains: hosts, wildcard subdomains and ports pass; a bare * or a URL does not", () => {
  for (const ok of ["github.com", "*.npmjs.org", "registry.npmjs.org:443", "localhost"])
    assert.equal(domainProblem(ok), null, ok);
  for (const bad of ["*", "https://github.com", "github.com/path", "*github.com", "", "a b"])
    assert.notEqual(domainProblem(bad), null, bad);
  assert.throws(() => childSandboxSettings(block({ allowed_domains: ["*"] })), /bare \*/);
});

test("write paths must be absolute or home-relative, and never the whole tree", () => {
  for (const ok of ["/tmp/build", "~/.npm"]) assert.equal(writePathProblem(ok), null, ok);
  for (const bad of ["relative", "./x", "/", "~", "~/", "/a\nb"])
    assert.notEqual(writePathProblem(bad), null, JSON.stringify(bad));
  assert.throws(() => childSandboxSettings(block(), ["/"]), /whole filesystem/);
});

test("the config block defaults to on, with GitHub and the npm registry", () => {
  const { child_sandbox } = Config.parse({}).pipeline;
  assert.deepEqual(child_sandbox, {
    enabled: true,
    allowed_domains: ["github.com", "api.github.com", "registry.npmjs.org"],
    allow_write: ["~/.npm"],
    weaker_nested: false,
  });
});

test("the schema refuses an unusable domain or write path", () => {
  const bad = Config.safeParse({ pipeline: { child_sandbox: { allowed_domains: ["*"] } } });
  assert.equal(bad.success, false);
  assert.match(JSON.stringify(bad.error.issues), /allowed_domains entry \* is refused/);
  const rel = Config.safeParse({ pipeline: { child_sandbox: { allow_write: ["node_modules"] } } });
  assert.equal(rel.success, false);
});

const host = (platform, have = [], rel = "6.8.0") => ({
  platform,
  release: rel,
  has: (c) => have.includes(c),
});

test("Linux and WSL2 need bwrap and socat; the reason names what is missing", () => {
  assert.equal(sandboxUnavailable(host("linux", ["bwrap", "socat"])), null);
  assert.equal(
    sandboxUnavailable(host("linux", ["bwrap", "socat"], "5.15.167.4-microsoft-standard-WSL2")),
    null,
  );
  assert.match(sandboxUnavailable(host("linux", ["bwrap"])), /needs socat on PATH/);
  assert.match(sandboxUnavailable(host("linux", [])), /needs bwrap and socat/);
});

test("WSL1, native Windows and other platforms have no sandbox", () => {
  assert.match(
    sandboxUnavailable(host("linux", ["bwrap", "socat"], "4.4.0-19041-Microsoft")),
    /WSL1/,
  );
  assert.match(sandboxUnavailable(host("win32")), /native Windows/);
  assert.match(sandboxUnavailable(host("freebsd")), /does not support freebsd/);
  for (const p of ["win32", "freebsd"])
    assert.match(sandboxUnavailable(host(p)), /child_sandbox\.enabled to false/);
});

test("macOS needs sandbox-exec", () => {
  assert.equal(sandboxUnavailable(host("darwin", ["sandbox-exec"])), null);
});
