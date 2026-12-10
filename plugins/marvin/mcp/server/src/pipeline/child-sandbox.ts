import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { release } from "node:os";
import { join, posix } from "node:path";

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
 * processes: writes to the worktree and a short list, reads away from the user's credentials,
 * the network to an allowlist of domains.
 *
 * It covers the children only. The engine's own gates, seal and red runs and the bootstrap run
 * the same code on the host, outside any sandbox (ADR-0061, residual risk).
 *
 * The block fails closed four ways: `failIfUnavailable` makes the child exit at startup rather
 * than run unsandboxed, `allowUnsandboxedCommands: false` removes the `dangerouslyDisableSandbox`
 * retry (and makes the block one the project's own settings cannot loosen), the engine refuses
 * a run before its worktree exists on a host where the sandbox cannot start, and it refuses a
 * Claude Code too old to honour these keys, which an older CLI would silently ignore.
 */

/** The `pipeline.child_sandbox` block of `.marvin/config.json`, as the schema parses it. */
export interface ChildSandboxConfig {
  enabled: boolean;
  allowed_domains: string[];
  allow_write: string[];
  deny_read: string[];
  weaker_nested: boolean;
  macos_trustd: boolean;
}

export const DEFAULT_ALLOWED_DOMAINS = [
  "github.com",
  "api.github.com",
  "registry.npmjs.org",
] as const;

/** Where credentials and keys live in a home directory. `~/.config/gh` is added with a token. */
export const DEFAULT_DENY_READ = [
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
] as const;

/**
 * The oldest Claude Code that honours the block as written. From 2.1.285 a project's own
 * settings can no longer turn `allowUnsandboxedCommands` back on over a stricter scope, and
 * repository sandbox keys are ignored under an admin-required sandbox; an older CLI ignores
 * keys it does not know, which would leave a child unsandboxed without a word.
 */
export const MIN_CLAUDE_VERSION = "2.1.285";

/** `host`, `*.host`, either with `:port`. A bare `*` or a scheme is no domain. */
const DOMAIN =
  /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/i;

/** Why `domain` cannot stand in `sandbox.network.allowedDomains`, or null. */
export function domainProblem(domain: string): string | null {
  if (domain === "*") return "a bare * allows every host";
  if (!DOMAIN.test(domain)) return "expected host, *.host or host:port";
  if (domain.startsWith("*.")) {
    const labels = domain.slice(2).replace(/:\d+$/, "").split(".");
    if (labels.length < 2) return "a wildcard over a whole top-level domain allows almost any host";
  }
  return null;
}

/**
 * Paths a child must never be able to write, whatever `allow_write` says: shell start-up files,
 * credentials and the places that hold code the user runs later. A write path equal to one of
 * them, inside one, or above one is refused.
 */
const NEVER_WRITE = [
  "~/.ssh",
  "~/.aws",
  "~/.gnupg",
  "~/.config",
  "~/.local/bin",
  "~/.claude",
  "~/.claude.json",
  "~/.gitconfig",
  "~/.npmrc",
  "~/.bashrc",
  "~/.bash_profile",
  "~/.bash_login",
  "~/.profile",
  "~/.zshrc",
  "~/.zshenv",
  "~/.zprofile",
  "~/.zlogin",
  "~/bin",
];

/** A user's home spelled absolutely: `/root`, `/home/<user>`, `/Users/<user>` or above them. */
const HOME_ROOT = /^\/(root|home|Users)(\/[^/]+)?$/;

const normal = (p: string) => posix.normalize(p).replace(/\/+$/, "") || "/";
const covers = (outer: string, inner: string) => inner === outer || inner.startsWith(`${outer}/`);

/** Why `path` cannot stand in `sandbox.filesystem.allowWrite`, or null. */
export function writePathProblem(path: string): string | null {
  if (/[\n\0]/.test(path)) return "contains a newline or NUL";
  if (!path.startsWith("/") && !path.startsWith("~/")) return "must be absolute or start with ~/";
  const p = normal(path);
  if (p === "/" || p === "~") return "would open the whole filesystem or home";
  if (HOME_ROOT.test(p)) return "would open a whole home directory";
  for (const bad of NEVER_WRITE) {
    if (covers(bad, p) || covers(p, bad)) return `would let a child write ${bad}`;
  }
  return null;
}

/** Why `path` cannot stand in `sandbox.filesystem.denyRead`, or null. */
export function readPathProblem(path: string): string | null {
  if (/[\n\0]/.test(path)) return "contains a newline or NUL";
  if (!path.startsWith("/") && !path.startsWith("~/")) return "must be absolute or start with ~/";
  return null;
}

/** What the engine adds to a child's sandbox beyond the project's config. */
export interface SandboxExtras {
  /** The repository's git common directory. */
  gitCommonDir: string;
  /** The worktree's own git dir (`<common>/worktrees/<id>`): its index, HEAD and logs. */
  worktreeGitDir: string;
  /** The run's npm cache, handed to the child as `npm_config_cache`. */
  npmCache: string;
  /** Further writable paths: the run directory in harness mode. */
  write?: readonly string[];
  /** Further unreadable paths: `~/.config/gh` when the child gets its token through GH_TOKEN. */
  denyRead?: readonly string[];
}

/**
 * The paths of the git common directory a linked worktree's commit and push write: objects,
 * branch and remote-tracking refs, their logs and the worktree's own git dir. Measured on git
 * 2.43: commit, push and fetch write nothing else, except `push -u`, whose upstream entry in
 * `config` fails while the push itself still succeeds (exit 0). `hooks/`, `config`, `info/`,
 * `packed-refs` and tags stay closed, and `objects/info/` (where `alternates` lives) is denied
 * inside the open `objects/`.
 */
export function gitWritePaths(common: string, worktreeGitDir: string) {
  return {
    allow: [
      join(common, "objects"),
      join(common, "refs", "heads"),
      join(common, "refs", "remotes"),
      join(common, "logs"),
      worktreeGitDir,
    ],
    deny: [join(common, "objects", "info")],
  };
}

/** The `sandbox` key of a child's `--settings` file. */
export function childSandboxSettings(
  config: ChildSandboxConfig,
  extras: SandboxExtras,
): Record<string, unknown> {
  for (const d of config.allowed_domains) {
    const problem = domainProblem(d);
    if (problem !== null) throw new Error(`child_sandbox.allowed_domains entry ${d}: ${problem}`);
  }
  for (const p of config.allow_write) {
    const problem = writePathProblem(p);
    if (problem !== null) throw new Error(`child_sandbox.allow_write entry ${p}: ${problem}`);
  }
  const git = gitWritePaths(extras.gitCommonDir, extras.worktreeGitDir);
  const allowWrite = [
    ...new Set([...git.allow, extras.npmCache, ...(extras.write ?? []), ...config.allow_write]),
  ];
  const denyRead = [...new Set([...config.deny_read, ...(extras.denyRead ?? [])])];
  for (const p of denyRead) {
    const problem = readPathProblem(p);
    if (problem !== null) throw new Error(`child_sandbox.deny_read entry ${p}: ${problem}`);
  }
  return {
    enabled: true,
    failIfUnavailable: true,
    allowUnsandboxedCommands: false,
    // The allowlist stays the gate: a sandboxed command is not thereby a permitted one.
    autoAllowBashIfSandboxed: false,
    excludedCommands: [],
    ...(config.weaker_nested ? { enableWeakerNestedSandbox: true } : {}),
    // Seatbelt blocks com.apple.trustd.agent, and Go on macOS verifies TLS only through it
    // (SSL_CERT_FILE is ignored there), so gh fails with x509 OSStatus -26276 without this.
    ...(config.macos_trustd ? { enableWeakerNetworkIsolation: true } : {}),
    network: { allowedDomains: [...config.allowed_domains] },
    filesystem: { allowWrite, denyWrite: git.deny, denyRead },
  };
}

export interface Host {
  platform: NodeJS.Platform;
  /** `os.release()`; a WSL1 kernel ends in `-Microsoft`. */
  release: string;
  env: NodeJS.ProcessEnv;
  /** Whether an executable is on PATH. */
  has: (command: string) => boolean;
  /** Whether bubblewrap can actually create its namespaces here (AppArmor, nested containers). */
  bwrapWorks: () => boolean;
  /** `claude --version`'s output, or null when it does not run. */
  claudeVersion: () => string | null;
}

const run = (file: string, args: string[]): string | null => {
  try {
    return execFileSync(file, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 15_000,
    });
  } catch {
    return null;
  }
};

export const currentHost = (): Host => ({
  platform: process.platform,
  release: release(),
  env: process.env,
  has: (command) => run("sh", ["-c", `command -v ${command}`]) !== null,
  bwrapWorks: () =>
    run("bwrap", ["--ro-bind", "/", "/", "--dev", "/dev", "--unshare-all", "true"]) !== null,
  claudeVersion: () => run("claude", ["--version"]),
});

/** `a.b.c` compared numerically; a missing part counts as 0. */
function versionBelow(version: string, minimum: string): boolean {
  const a = version.split(".").map(Number);
  const b = minimum.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

/** Why the `claude --version` output cannot run a sandboxed child, or null. */
export function claudeVersionProblem(output: string | null): string | null {
  if (output === null)
    return "`claude --version` did not run, so the CLI's sandbox support is unknown";
  const version = /(\d+\.\d+\.\d+)/.exec(output)?.[1];
  if (!version) return `cannot read a version from \`claude --version\`: ${output.trim()}`;
  if (versionBelow(version, MIN_CLAUDE_VERSION)) {
    return `Claude Code ${version} is older than ${MIN_CLAUDE_VERSION} and would ignore part of the sandbox settings; update it`;
  }
  return null;
}

/**
 * Why Claude Code's sandbox cannot confine a child on this host, or null. macOS needs Seatbelt
 * (`sandbox-exec`), Linux and WSL2 need a working `bwrap` and `socat`; WSL1 and native Windows
 * have no sandbox. Anthropic's cloud container is refused too: Claude Code starts there without a
 * sandbox even under `failIfUnavailable`, because the container is its isolation. The child's own
 * `failIfUnavailable` is the last word elsewhere; this check stops a run before it spends a
 * worktree, a bootstrap or a child on the answer.
 */
export function sandboxUnavailable(host: Host = currentHost()): string | null {
  const off = "or set pipeline.child_sandbox.enabled to false to run children unsandboxed";
  const platform = (): string | null => {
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
        if (missing.length > 0) {
          return `Claude Code's sandbox needs ${missing.join(" and ")} on PATH (install bubblewrap and socat); ${off}`;
        }
        if (!host.bwrapWorks()) {
          return `bwrap is installed but cannot create a sandbox here (an AppArmor profile on Ubuntu 24.04+, or a container without user namespaces; pipeline.child_sandbox.weaker_nested may help inside a container); ${off}`;
        }
        return null;
      }
      case "win32":
        return `native Windows has no sandbox in Claude Code; run under WSL2, ${off}`;
      default:
        return `Claude Code's sandbox does not support ${host.platform}; ${off}`;
    }
  };
  if (host.env.CLAUDE_CODE_REMOTE === "true") {
    return `this is Anthropic's cloud container, where Claude Code runs commands without a sandbox even when failIfUnavailable is set; ${off}`;
  }
  const reason = platform();
  if (reason !== null) return reason;
  const version = claudeVersionProblem(host.claudeVersion());
  return version === null ? null : `${version}; ${off}`;
}
