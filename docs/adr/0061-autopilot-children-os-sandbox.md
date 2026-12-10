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

This ADR closes the channel in the **children only**. The engine itself runs the same code on the
host: the bootstrap, the gate stage, the seal stage and the red runs execute the project's
commands and the tests a child wrote, outside any sandbox, with the engine's environment and
network. A malicious test that a child cannot run usefully still runs at the gate. Sandboxing
those runs is a separate change (see Residual risk); this ADR says so rather than claiming the
channel is closed.

## Decision

**Every autopilot child runs its Bash commands in Claude Code's sandbox, with a network
allowlist and closed credential paths, and the pipeline fails closed where the sandbox cannot
start or the CLI cannot honour it.**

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
   - `filesystem.allowWrite`: the parts of the git common directory that a linked worktree's
     `commit`, `push` and `fetch` write (`objects/`, `refs/heads/`, `refs/remotes/`, `logs/` and
     the worktree's own `worktrees/<id>/`, measured on git 2.43), a per-run npm cache, and the
     config's `allow_write`. `hooks/`, `config`, `info/`, `packed-refs` and tags stay closed, and
     `filesystem.denyWrite` closes `objects/info/`, where `alternates` lives. `git push -u` then
     cannot record its upstream in `config`, which git reports and survives (the push exits 0).
     In harness mode (`MARVIN_PIPELINE_SANDBOX=1`) the run directory is added, because the `gh`
     shim keeps its pull request there; otherwise a child's Bash cannot write the run directory;
   - `filesystem.denyRead` from the config, by default the home directory's credential and key
     paths (`~/.ssh`, `~/.aws`, `~/.azure`, `~/.config/gcloud`, `~/.gnupg`, `~/.kube`,
     `~/.docker`, `~/.netrc`, `~/.npmrc`, `~/.yarnrc.yml`, `~/.pypirc`, `~/.git-credentials`,
     `~/.claude`, `~/.claude.json`), plus `~/.config/gh` for a child that receives `GH_TOKEN`,
     whose `gh` and git credential helper then need no stored login.
   The child's environment also gets `npm_config_cache` pointing at the run's own cache
   (`<run dir>/npm-cache`), so code a child runs cannot plant a package in the user's `~/.npm`,
   where a later `npx` outside the sandbox would run it.
2. **The config is `pipeline.child_sandbox`** in `.marvin/config.json`, read from the base
   commit like the rest of the block:
   - `enabled` (default `true`);
   - `allowed_domains` (default `github.com`, `api.github.com`, `registry.npmjs.org`): `github.com`
     for `git push` over HTTPS, `api.github.com` for `gh api`, the npm registry for `npm ci`. The
     list replaces the default; an empty list means no network;
   - `allow_write` (default empty): further paths, such as another package manager's cache;
   - `deny_read` (default the list above);
   - `weaker_nested` (default `false`): bubblewrap inside an unprivileged container, which Claude
     Code calls weaker isolation and which only a container host that cannot do better needs;
   - `macos_trustd` (default `false`): macOS only, Claude Code's `enableWeakerNetworkIsolation`,
     the mach-lookup of `com.apple.trustd.agent` that Go's TLS verification needs (`gh` fails
     with `x509: OSStatus -26276` without it). Weaker isolation: trustd can be a way out.
   An entry the schema refuses resets the subtree, and the pipeline already refuses to start on
   a reset subtree. Refused domains: a bare `*`, a wildcard over a top-level domain (`*.com`), a
   URL. Refused write paths: relative ones, `/`, `~`, a whole home (`/root`, `/home/<user>`,
   `/Users/<user>`), and any path equal to, inside or above a shell start-up file, a credential
   directory, `~/.config`, `~/.local/bin`, `~/bin`, `~/.gitconfig` or `~/.claude`.
3. **The engine checks the host at `prepare`**, once the base config is read and before the
   bootstrap installs anything on the host (`sandboxUnavailable`), and again before each real
   child, for a run resumed elsewhere:
   - macOS needs `sandbox-exec`; Linux and WSL2 need `bwrap` and `socat` on PATH, and `bwrap`
     must actually create its namespaces (`bwrap --unshare-all true`), which an AppArmor
     profile on Ubuntu 24.04+ or a container without user namespaces prevents;
   - WSL1, native Windows and every other platform are refused;
   - Anthropic's cloud container (`CLAUDE_CODE_REMOTE=true`) is refused: Claude Code starts
     there without a sandbox even under `failIfUnavailable`, because the container is its
     isolation;
   - `claude --version` must be at least **2.1.285**. An older CLI ignores keys it does not know
     and, before 2.1.285, let a project's own settings turn `allowUnsandboxedCommands` back on,
     so the block would fail open without a word.
   The refusal names what is missing and the opt-out. A faked child (`MARVIN_PIPELINE_FAKE_*`)
   runs no Bash and is not checked; a run whose children are all fakes skips the prepare check.
4. **Turning the sandbox off is explicit and recorded.** `child_sandbox.enabled: false` writes no
   `sandbox` block, and the run's journal gets one note saying children run Bash unsandboxed.

## Consequences

### Positive

- Code a child runs can no longer reach an arbitrary host: the token, the repository and the
  user's environment can leave only toward the allowlist, which the project chooses, and the
  home directory's keys and credentials are not readable to send there.
- Writes from Bash outside the worktree, git's own paths, the run's npm cache and `allow_write`
  fail, which backs up the worktree-boundary guard for writes that a script makes rather than
  the Edit tool, and keeps hooks and `config` of the shared git dir out of reach.
- The defence sits below the hooks, so it holds for whatever a test or script does.

### Negative

- **Platforms without the sandbox cannot run the autopilot** unless the project sets
  `child_sandbox.enabled: false`. That covers native Windows, WSL1 and Linux hosts without
  a working bubblewrap and socat, which includes many CI images, and Anthropic's cloud
  container. Ubuntu 24.04 and later may need an AppArmor profile before `bwrap` can create user
  namespaces.
- A project that relies on a private registry token in `~/.npmrc`, or on `gh`'s stored login
  without `pipeline.github.token_command`, must adjust `deny_read` or set the token command.
- A project whose tests reach other hosts (a private registry, a test service) must list them,
  and one whose tests bind a local port may fail on macOS, where `allowLocalBinding` stays off.
- Writes to other package managers' caches (Yarn, pnpm, Bun, Playwright browsers) fail until the
  project adds them to `allow_write`. Every run downloads into a fresh npm cache.

### Residual risk

- **The engine's own runs are not sandboxed.** The bootstrap, the gate stage, the seal stage and
  the red runs execute the project's commands and the children's tests on the host, with the
  engine's environment (including any token it holds) and full network. A test a child wrote to
  exfiltrate runs there unconfined. Until those runs go through the same sandbox (a follow-up),
  the autopilot is safe only on repositories and specs whose content you trust, as `SECURITY.md`
  says.
- The sandbox covers Bash and its child processes only. Hooks, the `marvin` MCP server and the
  Claude Code process itself run outside it, as do built-in tools such as WebFetch, which no
  child's allowlist grants.
- The allowlist is a domain list. Code a child runs can reach `api.github.com` and `github.com`
  with every credential the child holds, and the child guards see only the command line, not
  that traffic: with a classic token, a test could write the repository into an issue or a gist
  of the attacker's choosing. Use a fine-grained token scoped to the one repository for
  `pipeline.github.token_command`.
- `refs/heads/` and `refs/remotes/` are writable as wholes, because a branch lock file sits
  beside the ref it locks, so a script could move another local branch. That changes no code
  that runs; the push guard still pushes only the run branch.
- Whether the target project's own `.claude/settings.json` can add domains depends on the CLI:
  2.1.285 and later ignore repository sandbox keys under the admin-required block that
  `--settings` writes, which the version floor enforces; only managed settings can pin the list
  outright (`allowManagedDomainsOnly`).

## Alternatives considered

- **A network guard in a PreToolUse hook.** It sees the command line, not the traffic, so it
  cannot see a test that opens a socket. Rejected; that gap is the reason for this ADR.
- **Sandboxing only the executor and test-author.** The planner runs the same command prefixes
  and the verifier runs probes over the produced code, so the same channel exists there.
  Rejected in favour of every role.
- **Falling back to unsandboxed children where the sandbox is missing.** That is Claude Code's
  default and the opposite of fail-closed. Rejected; the opt-out is a config line the project
  commits, so the choice is visible in review.
