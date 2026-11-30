# ADR 0059 — External documentation MCP servers are opt-in

| Field         | Value |
| ------------- | ----- |
| Status        | **Accepted** |
| Date          | 2026-11-30 |
| Supersedes    | [ADR-0016](0016-bundled-external-mcp-deps.md) |
| Superseded by | — |
| Related       | [ADR-0016](0016-bundled-external-mcp-deps.md) (the bundling this replaces), [ADR-0015](0015-verify-shell-trust-boundary.md) (trust-boundary disclosure), `plugins/marvin/.mcp.json`, `plugins/marvin/agents/marvin-researcher.md`, `SECURITY.md` |

## Context

[ADR-0016](0016-bundled-external-mcp-deps.md) registered two external MCP servers in the
plugin's `.mcp.json`: `context7` (library documentation, run locally through `npx`) and
`gitmcp` (repository documentation, a remote HTTP service). Installing Marvin therefore
started both in every session of every project, whether or not that session ever looked up a
library.

An audit against Simon Willison's "lethal trifecta" (private data, untrusted content and an
outbound channel within one agent) flagged this default. A Claude Code session already holds
the first leg, the user's repository and environment. The bundled servers add the other two
without the user choosing them:

- **Untrusted content.** Both servers return text written by third parties (library docs,
  arbitrary GitHub READMEs and source), which reaches the model as tool output and can carry
  prompt injection.
- **An outbound channel.** Every query, including the library names, topics and code
  fragments the model chooses to send, leaves the machine for a third-party service.

They also cost every request of every session the tokens of their tool definitions, and
`context7` executes a package from npm at session start. Only the `marvin-researcher` agent
uses them; no command depends on them, and the autopilot children never see them
(`--strict-mcp-config`).

## Decision

**The plugin registers only its own `marvin` server. `context7` and `gitmcp` become opt-in,
added by the user with Claude Code's own MCP configuration.**

1. **`plugins/marvin/.mcp.json` holds the `marvin` key alone.** Installing or updating the
   plugin adds no external server and no outbound documentation channel.
2. **Enabling is one command per server**, documented in
   [`docs/configuration.md`](../configuration.md#external-mcp-servers) with the same pinned
   launch lines ADR-0016 used (`@upstash/context7-mcp@3.2.1`, `https://gitmcp.io/docs`). The
   user picks the scope (`user` for every project, `project` for a shared `.mcp.json`,
   `local` for one checkout), so the choice and its trust are theirs and visible in their
   own configuration.
3. **`marvin-researcher` degrades explicitly.** It treats both servers as optional, falls
   through to web search and official pages when they are absent, records which servers were
   unavailable in its Sources section, and points to the enable instructions. Its source
   hierarchy and confidence rules are unchanged, so an answer without Context7 cannot claim
   High confidence on Context7's authority.
4. **Disclosure stays.** `SECURITY.md` describes what each server adds once enabled, so the
   trade-off is stated where the user decides.

## Consequences

### Positive

- A default install no longer joins untrusted third-party content and an outbound channel to
  the user's private repository; the trifecta needs a deliberate step by the user.
- Sessions that never research a library stop paying the servers' tool-definition tokens and
  stop running an npm package at start-up.
- The user's MCP configuration shows exactly which external servers are active.

### Negative / accepted trade-offs

- `marvin-researcher` answers from web search alone until the user enables a server, so its
  answers are slower and more often capped at Medium or Low confidence.
- Existing users lose both servers on update. The CHANGELOG entry carries the commands that
  restore them.
- The pinned `context7` version is now the one in the documentation, which the user copies;
  bumping it no longer reaches installed setups automatically.
