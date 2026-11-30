import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { release } from "node:os";

/**
 * The OS sandbox every autopilot child runs its Bash commands in (ADR-0061). Not to be confused
 * with `sandbox.ts`, the test harness switch (`MARVIN_PIPELINE_SANDBOX`) that fakes GitHub for a
 * live rehearsal run.
 *
 * A writing child runs with `acceptEdits`, a `GH_TOKEN` and `allowed_commands` such as
 * `npm run` and `npx --no`, so the code it writes runs with network access. The PreToolUse
 * guards see the command line, never what the test or script it starts does, so a prompt
 * injected into the repository could have a test post the token or the code anywhere: private
 * data, untrusted content and an outbound channel in one agent. Claude Code's own sandbox
 * (Seatbelt on macOS, bubblewrap on Linux and WSL2) confines every Bash command and its child
 * processes to the worktree for writes and to an allowlist of domains for the network, which
 * closes that channel below the hooks.
 *
 * The block fails closed three ways: `failIfUnavailable` makes the child exit at startup rather
 * than run unsandboxed, `allowUnsandboxedCommands: false` removes the `dangerouslyDisableSandbox`
 * retry (and makes the block one the project's own settings cannot loosen), and the engine
 * refuses to launch a child at all on a platform where the sandbox cannot start.
 */

/** The `pipeline.child_sandbox` block of `.marvin/config.json`, as the schema parses it. */
export interface ChildSandboxConfig {
  enabled: boolean;
  allowed_domains: string[];
  allow_write: string[];
  weaker_nested: boolean;
}

export const DEFAULT_ALLOWED_DOMAINS = [
  "github.com",
  "api.github.com",
  "registry.npmjs.org",
] as const;

export const DEFAULT_ALLOW_WRITE = ["~/.npm"] as const;

/** `host`, `*.host`, either with `:port`. A bare `*` or a scheme is no domain. */
const DOMAIN =
  /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/i;

/** Why `domain` cannot stand in `sandbox.network.allowedDomains`, or null. */
export function domainProblem(domain: string): string | null {
  if (domain === "*") return "a bare * allows every host";
  if (!DOMAIN.test(domain)) return "expected host, *.host or host:port";
  return null;
}

/** Why `path` cannot stand in `sandbox.filesystem.allowWrite`, or null. */
export function writePathProblem(path: string): string | null {
  if (/[\n\0]/.test(path)) return "contains a newline or NUL";
  if (!path.startsWith("/") && !path.startsWith("~/")) return "must be absolute or start with ~/";
  if (path === "/" || path === "~/" || path === "~")
    return "would open the whole filesystem or home";
  return null;
}

/**
 * The `sandbox` key of a child's `--settings` file. `extraWrite` holds the paths the engine adds
 * itself: the repository's git common directory, which `git commit` in a linked worktree writes,
 * and the run directory in harness mode, where the `gh` shim keeps its state.
 */
export function childSandboxSettings(
  config: ChildSandboxConfig,
  extraWrite: readonly string[] = [],
): Record<string, unknown> {
  for (const d of config.allowed_domains) {
    const problem = domainProblem(d);
    if (problem !== null) throw new Error(`child_sandbox.allowed_domains entry ${d}: ${problem}`);
  }
  const allowWrite = [...new Set([...extraWrite, ...config.allow_write])];
  for (const p of allowWrite) {
    const problem = writePathProblem(p);
    if (problem !== null) throw new Error(`child_sandbox write path ${p}: ${problem}`);
  }
  return {
    enabled: true,
    failIfUnavailable: true,
    allowUnsandboxedCommands: false,
    // The allowlist stays the gate: a sandboxed command is not thereby a permitted one.
    autoAllowBashIfSandboxed: false,
    excludedCommands: [],
    ...(config.weaker_nested ? { enableWeakerNestedSandbox: true } : {}),
    network: { allowedDomains: [...config.allowed_domains] },
    filesystem: { allowWrite },
  };
}

export interface Host {
  platform: NodeJS.Platform;
  /** `os.release()`; a WSL1 kernel ends in `-Microsoft`. */
  release: string;
  /** Whether an executable is on PATH. */
  has: (command: string) => boolean;
}

const onPath = (command: string): boolean => {
  try {
    execFileSync("sh", ["-c", `command -v ${command}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

export const currentHost = (): Host => ({
  platform: process.platform,
  release: release(),
  has: onPath,
});

/**
 * Why Claude Code's sandbox cannot start on this host, or null. macOS needs Seatbelt
 * (`sandbox-exec`), Linux and WSL2 need `bwrap` and `socat`; WSL1 and native Windows have no
 * sandbox at all. The child's own `failIfUnavailable` is the last word; this is the check that
 * stops a run before it spends a child on the answer.
 */
export function sandboxUnavailable(host: Host = currentHost()): string | null {
  const off = "or set pipeline.child_sandbox.enabled to false to run children unsandboxed";
  switch (host.platform) {
    case "darwin":
      return existsSync("/usr/bin/sandbox-exec") || host.has("sandbox-exec")
        ? null
        : `macOS has no sandbox-exec, which Claude Code's sandbox needs; ${off}`;
    case "linux": {
      if (/-Microsoft$/.test(host.release)) {
        return `WSL1 has no sandbox support in Claude Code; run under WSL2, ${off}`;
      }
      const missing = ["bwrap", "socat"].filter((c) => !host.has(c));
      return missing.length === 0
        ? null
        : `Claude Code's sandbox needs ${missing.join(" and ")} on PATH (install bubblewrap and socat); ${off}`;
    }
    case "win32":
      return `native Windows has no sandbox in Claude Code; run under WSL2, ${off}`;
    default:
      return `Claude Code's sandbox does not support ${host.platform}; ${off}`;
  }
}
