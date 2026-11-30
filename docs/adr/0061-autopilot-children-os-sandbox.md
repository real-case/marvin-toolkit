# ADR 0061 — Autopilot children run Bash in Claude Code's OS sandbox

| Field         | Value |
| ------------- | ----- |
| Status        | **Accepted** |
| Date          | 2026-11-30 |
| Supersedes    | — |
| Superseded by | — |
| Related       | [ADR-0060](0060-external-mcp-servers-opt-in.md) (the first trifecta fix), [ADR-0040](0040-runtime-enforcement-hooks.md) (hooks as guards), `plugins/marvin/mcp/server/src/pipeline/child-sandbox.ts`, `src/pipeline/settings.ts`, `src/pipeline/runtime.ts`, `SECURITY.md` |

## Context

The autopilot (`marvin-pipe`) launches headless `claude -p` children. The writing ones (planner,
test-author, executor) run with `--permission-mode acceptEdits`, receive the run's GitHub token
as `GH_TOKEN` when `pipeline.github.token_command` is set, and may run the Bash prefixes in
`pipeline.allowed_commands`, by default `git`, `npm run`, `npm ci` and `npx --no`.

Against Simon Willison's "lethal trifecta" (private data, untrusted content and an outbound
channel within one agent) a writing child holds all three legs:

- **Private data**: the repository, the user's environment and the token.
- **Untrusted content**: the spec, the issue it came from, the repository's own files and its
  dependencies, any of which can carry a prompt injection.
- **An outbound channel**: a child that writes a test and runs it with `npm run test` executes
  arbitrary code, and that code can open any socket.

The PreToolUse guards under `plugins/marvin/pipeline/hooks/` see the command line a child asks
for (`npm run test`), never what the test it starts does. A guard cannot close a channel that
opens inside a process it approved. Until now `SECURITY.md` could only advise running the
autopilot in a container.

Claude Code ships an OS-level sandbox for exactly this layer. It confines every Bash command and
all of its child processes to the working directory for writes and to an allowlist of domains
for the network, using Seatbelt on macOS and bubblewrap with a socat relay on Linux and WSL2.
It is configured through the `sandbox` settings key, which a child already receives through its
per-role `--settings` file.

## Decision

**Every autopilot child runs its Bash commands in Claude Code's sandbox, with a network
allowlist, and the pipeline fails closed where the sandbox cannot start.**

1. **The per-role settings file carries a `sandbox` block** (`childSandboxSettings`, written by
   `buildRoleSettings`) for every role, writing and read-only alike, because the verifier also
   runs probe commands over code a writing child produced:
   - `enabled: true`;
   - `failIfUnavailable: true`, so a child whose sandbox cannot start exits at startup instead of
     falling back to unsandboxed commands, which is Claude Code's default;
   - `allowUnsandboxedCommands: false`, which removes the `dangerouslyDisableSandbox` retry and,
     set through `--settings`, keeps the target project's own `.claude/settings.json` from
     loosening the block;
   - `autoAllowBashIfSandboxed: false`, so the `--allowedTools` list stays the gate on which
     commands run; a sandboxed command is not thereby a permitted one;
   - `excludedCommands: []`;
   - `network.allowedDomains` from the config;
   - `filesystem.allowWrite`: the repository's git common directory, which `git commit` in a
     linked worktree writes, plus the config's `allow_write`. In harness mode
     (`MARVIN_PIPELINE_SANDBOX=1`) the run directory is added, because the `gh` shim keeps its
     pull request there. The run directory is otherwise not writable from a child's Bash.
2. **The config is `pipeline.child_sandbox`** in `.marvin/config.json`, read from the base
   commit like the rest of the block:
   - `enabled` (default `true`);
   - `allowed_domains` (default `github.com`, `api.github.com`, `registry.npmjs.org`): `github.com`
     for `git push` over HTTPS, `api.github.com` for `gh api`, the npm registry for `npm ci`. The
     list replaces the default; an empty list means no network;
   - `allow_write` (default `~/.npm`, npm's cache);
   - `weaker_nested` (default `false`): bubblewrap inside an unprivileged container, which Claude
     Code calls weaker isolation and which only a container host that cannot do better needs.
   An entry the schema refuses (a bare `*`, a URL, a relative path, `/` or `~`) resets the
   subtree, and the pipeline already refuses to start on a reset subtree.
3. **The engine checks the host before it launches a real child** (`sandboxUnavailable`): macOS
   needs `sandbox-exec`, Linux and WSL2 need `bwrap` and `socat` on PATH, and WSL1, native
   Windows and every other platform are refused. The refusal names what is missing and the
   opt-out. A faked child (`MARVIN_PIPELINE_FAKE_*`) runs no Bash and is not checked.
4. **Turning the sandbox off is explicit and recorded.** `child_sandbox.enabled: false` writes no
   `sandbox` block, and the run's journal gets one note saying children run Bash unsandboxed.

## Consequences

### Positive

- Code a child runs can no longer reach an arbitrary host: the token, the repository and the
  user's environment can leave only toward the allowlist, which the project chooses.
- Writes from Bash outside the worktree, the git common directory and `allow_write` fail, which
  backs up the worktree-boundary guard for writes that a script makes rather than the Edit tool.
- The defence sits below the hooks, so it holds for whatever a test or script does.

### Negative

- **Platforms without the sandbox cannot run the autopilot** unless the project sets
  `child_sandbox.enabled: false`. That covers native Windows, WSL1 and Linux hosts without
  bubblewrap and socat, which includes many CI images and the Claude Code cloud container.
  Ubuntu 24.04 and later may also need an AppArmor profile before `bwrap` can create user
  namespaces.
- A project whose tests reach other hosts (a private registry, a test service) must list them,
  and one whose tests bind a local port may fail on macOS, where `allowLocalBinding` stays off.
- Writes to caches other than `~/.npm` (Yarn, pnpm, Bun, Playwright browsers) fail until the
  project adds them to `allow_write`.

### Residual risk

- The sandbox covers Bash and its child processes only. Hooks, the `marvin` MCP server and the
  Claude Code process itself run outside it, as do built-in tools such as WebFetch, which no
  child's allowlist grants.
- The allowlist is a domain list. A child that may reach `github.com` can push to any repository
  its token can write; the child guards still bound `git push` and `gh api` to the run's branch
  and pull request.
- `allow_write` includes the git common directory, so a script could plant a git hook there.
  The engine's existing snapshot of the git common directory before and after every child (D19)
  reports that.
- The target project's own settings are loaded (`--setting-sources project`) and may add
  domains, because allowlists merge across scopes. Only managed settings can pin the list
  (`allowManagedDomainsOnly`).

## Alternatives considered

- **A network guard in a PreToolUse hook.** It sees the command line, not the traffic, so it
  cannot see a test that opens a socket. Rejected; that gap is the reason for this ADR.
- **Sandboxing only the executor and test-author.** The planner runs the same command prefixes
  and the verifier runs probes over the produced code, so the same channel exists there.
  Rejected in favour of every role.
- **Falling back to unsandboxed children where the sandbox is missing.** That is Claude Code's
  default and the opposite of fail-closed. Rejected; the opt-out is a config line the project
  commits, so the choice is visible in review.
