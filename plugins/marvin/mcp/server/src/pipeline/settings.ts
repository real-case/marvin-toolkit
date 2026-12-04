import { realpathSync } from "node:fs";
import { join } from "node:path";
import type { Role } from "./run-store.js";

const EDIT_TOOLS = "Edit|Write|MultiEdit|NotebookEdit";

/**
 * Hook commands name the REAL hooks directory: a guard launched through a symlinked spelling
 * must still run (the guards also compare real paths, but a command that names the real file
 * does not depend on that). Throws if the directory does not exist, rather than writing a
 * settings file whose every guard is a dead path. `sandbox` is the OS sandbox block
 * (`child-sandbox.ts`), written as the settings file's `sandbox` key.
 */
export function buildRoleSettings(
  role: Role,
  hooksDir: string,
  sandbox: Record<string, unknown> | null = null,
): Record<string, unknown> {
  const realHooksDir = realpathSync(hooksDir);
  const hook = (file: string) => ({
    type: "command",
    command: `node "${join(realHooksDir, file)}"`,
    timeout: 10,
  });
  const pre: { matcher: string; hooks: unknown[] }[] = [
    { matcher: "Bash", hooks: [hook("child-git-guard.mjs")] },
    {
      matcher: "mcp__.*marvin.*__(task|tracker|spec|adr|lessons|verify|report|plan)$",
      hooks: [hook("child-mcp-guard.mjs")],
    },
    { matcher: "SendMessage|ListAgents", hooks: [hook("message-guard.mjs")] },
  ];
  if (role === "verifier" || role === "retro")
    pre.push({ matcher: "Bash", hooks: [hook("readonly-guard.mjs")] });
  if (role === "planner" || role === "test-author" || role === "executor")
    pre.push({ matcher: EDIT_TOOLS, hooks: [hook("worktree-boundary-guard.mjs")] });
  if (role === "executor") pre.push({ matcher: EDIT_TOOLS, hooks: [hook("sealed-guard.mjs")] });
  if (role === "test-author")
    pre.push({ matcher: EDIT_TOOLS, hooks: [hook("test-path-guard.mjs")] });
  const post = [
    { matcher: "SendMessage", hooks: [hook("message-log.mjs")] },
    { matcher: "*", hooks: [hook("heartbeat.mjs")] },
  ];
  return {
    outputStyle: "default",
    hooks: { PreToolUse: pre, PostToolUse: post },
    // `childSandboxSettings` (ADR-0061); null only when the project turned the sandbox off.
    ...(sandbox ? { sandbox } : {}),
  };
}
