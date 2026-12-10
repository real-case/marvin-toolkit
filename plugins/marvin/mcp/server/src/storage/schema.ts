import { z } from "zod";
import { validatePrefix } from "../pipeline/command.js";
import { volatileEntryProblem } from "../pipeline/volatile.js";
import {
  DEFAULT_ALLOWED_DOMAINS,
  DEFAULT_DENY_READ,
  domainProblem,
  readPathProblem,
  writePathProblem,
} from "../pipeline/child-sandbox.js";

export const TaskType = z.enum(["bug", "feature", "chore", "spike"]);
export type TaskType = z.infer<typeof TaskType>;

/**
 * Closed lifecycle roles (ADR-0026). Status keys are open, per-project data
 * (`Config.statuses`); the lifecycle commands reason about roles only. Mirrors
 * `StatusRole` in `marvin-mcp-shared/contracts` — the contract stays imported
 * type-only, so the value schema is duplicated here on purpose.
 */
export const StatusRole = z.enum(["todo", "wip", "review", "done", "blocked"]);
export type StatusRole = z.infer<typeof StatusRole>;

/** One configured board status: a local key, its lifecycle role, and (later,
 * at tracker-connection time) the exact remote workflow name. */
export const StatusDef = z.object({
  key: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "lowercase alphanumerics and hyphens"),
  role: StatusRole,
  tracker_status: z.string().min(1).optional(),
});
export type StatusDef = z.infer<typeof StatusDef>;

/**
 * Default vocabulary: five statuses whose key equals the role, so boards
 * created before ADR-0026 parse unchanged with no configuration.
 */
export const DEFAULT_STATUSES: StatusDef[] = [
  { key: "todo", role: "todo" },
  { key: "wip", role: "wip" },
  { key: "review", role: "review" },
  { key: "done", role: "done" },
  { key: "blocked", role: "blocked" },
];

/** Roles the lifecycle cannot run without; `review` and `blocked` are optional. */
const REQUIRED_ROLES: StatusRole[] = ["todo", "wip", "done"];

export const Statuses = z.array(StatusDef).superRefine((statuses, ctx) => {
  const seen = new Set<string>();
  for (const s of statuses) {
    if (seen.has(s.key)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `duplicate status key "${s.key}"` });
    }
    seen.add(s.key);
  }
  for (const role of REQUIRED_ROLES) {
    if (!statuses.some((s) => s.role === role)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `at least one status with role "${role}" is required`,
      });
    }
  }
});

/**
 * Title contract — any printable Unicode, 3..120 chars. Only control
 * characters (C0, DEL, C1) are excluded; the exclusion is spelled as
 * `\uXXXX` ranges (no `\p{…}`/`u`-flag) so the pattern stays a portable
 * ECMA-262 regex after `zodToElicitSchema` copies its source into the
 * elicitation form's JSON Schema.
 */
export const TaskTitle = z
  .string()
  .min(3)
  .max(120)
  // eslint-disable-next-line no-control-regex -- the control-char exclusion is the point
  .regex(/^[^\u0000-\u001F\u007F-\u009F]+$/, "printable characters only (no control characters)");

/** External tracker ID, e.g. OSI-123. */
export const TrackerId = z.string().regex(/^[A-Z]+-\d+$/, "Expected SHORT-123 format");

export const TaskFrontmatter = z.object({
  id: z.string().regex(/^\d{3}$/),
  type: TaskType,
  /**
   * A configured status key (ADR-0026). The schema only requires a string;
   * membership in the configured set is checked by `readAllTasks`, which
   * routes unknown keys through the malformed-file channel.
   */
  status: z.string().min(1),
  title: TaskTitle,
  tracker_id: TrackerId.optional(),
  branch: z.string(),
  /**
   * PR URL captured by the `task` tool's `link-pr` action (ADR-0024/0025).
   * Stored, never live-resolved; absent until a PR is opened for the task.
   */
  pr: z.string().url().optional(),
  created: z.string().datetime(),
  updated: z.string().datetime(),
});
export type TaskFrontmatter = z.infer<typeof TaskFrontmatter>;

export interface Task {
  frontmatter: TaskFrontmatter;
  body: string;
  /** File path relative to MARVIN_TASKS_DIR. */
  filename: string;
}

/**
 * Runtime validation schema for the YAML frontmatter on a handoff artifact
 * (`.marvin/handoff/<NNN>-<slug>.md`, ADR-0024). Mirrors the `HandoffCard`
 * data contract in `marvin-mcp-shared/contracts`; the contract is imported
 * type-only by the tool so zod never bundles into `dist/server.js`. `pr_url`
 * is `.optional()` here (the writer omits the line when no PR exists) and
 * maps to the contract's nullable field when the card is built.
 */
export const HandoffFrontmatter = z.object({
  id: z.string().regex(/^\d{3}$/),
  slug: z.string().min(1),
  objective: z.string().min(1),
  branch: z.string().min(1),
  base: z.string().min(1).optional(),
  pr_url: z.string().url().optional(),
  spec_slug: z.string().min(1).optional(),
  created: z.string().datetime(),
});
export type HandoffFrontmatter = z.infer<typeof HandoffFrontmatter>;

export interface Handoff {
  frontmatter: HandoffFrontmatter;
  body: string;
  /** File path relative to the handoff dir. */
  filename: string;
}

/** The four standard gate names; an extra gate may not reuse one. */
const STANDARD_GATE_NAMES = ["test", "lint", "typecheck", "build"];

/** Name prefixes the pipeline's gate stage uses for its own entries (`prepare:`, `oracle:`). */
const RESERVED_GATE_PREFIXES = ["prepare:", "oracle:"];

/**
 * One project gate that runs after the standard four (`gates.extra`). Names are compared
 * case-insensitively, so `Build` cannot shadow `build` in a report and `Format`/`format`
 * cannot both be declared.
 */
export const GateExtra = z
  .object({
    name: z.string(),
    command: z.string().min(1),
  })
  .superRefine((gate, ctx) => {
    const name = gate.name.toLowerCase();
    const problem = RESERVED_GATE_PREFIXES.some((p) => name.startsWith(p))
      ? `gate name "${gate.name}" is reserved: names starting with ${RESERVED_GATE_PREFIXES.join(" or ")} belong to the pipeline's gate stage`
      : STANDARD_GATE_NAMES.includes(name)
        ? `gate name "${gate.name}" is a standard gate (${STANDARD_GATE_NAMES.join(", ")}); extra gates need their own name`
        : /^[a-z0-9][a-z0-9_.-]*$/i.test(gate.name)
          ? null
          : `gate name "${gate.name}" must start with a letter or digit and use only letters, digits, "_", "." and "-"`;
    if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem, path: ["name"] });
  });
export type GateExtra = z.infer<typeof GateExtra>;

/** The whole `gates.extra` list: every entry valid and no name used twice. */
export const GateExtraList = z.array(GateExtra).superRefine((extra, ctx) => {
  const seen = new Set<string>();
  for (const gate of extra) {
    const name = gate.name.toLowerCase();
    if (seen.has(name)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `duplicate gate name "${gate.name}"` });
    }
    seen.add(name);
  }
});

/**
 * Per-gate command overrides for the `verify` tool, declared once per project
 * (ADR-0009). Any gate set here wins over auto-detection (config-first); gates
 * left unset fall back to stack detection. Keys match the verify gate names.
 */
export const GateCommands = z.object({
  test: z.string().min(1).optional(),
  lint: z.string().min(1).optional(),
  typecheck: z.string().min(1).optional(),
  build: z.string().min(1).optional(),
  /**
   * **Not a gate.** The template that runs ONE test — how a `kind: test`
   * acceptance oracle resolves to a command (ADR-0036). It is never scheduled,
   * never appears in a verdict and never reaches `verification.md`, and that is
   * mechanical rather than a convention: all three gate paths
   * (`gatesFromStacks`, `mergeConfigGates`, `gateSpecsFromConfig`) iterate the
   * `GATE_NAMES` tuple, so a key outside that tuple is structurally unreachable
   * as a gate. Leave those loops as they are.
   *
   * It must nonetheless be DECLARED here, because zod strips unknown keys
   * silently — ADR-0009 records that as an accepted trade-off ("a typo
   * (`tests:`) is stripped by the schema"). An undeclared `test_one` would
   * vanish inside `loadConfig` with no error anywhere to observe.
   *
   * Placeholders: `{file}`, `{name}`, `{ref}`. See docs/configuration.md.
   */
  test_one: z.string().min(1).optional(),
  /**
   * Project gates that run AFTER the four standard ones, one at a time, in declaration order
   * (autopilot pipeline). Unlike `test`/`lint`/`typecheck`/`build` they are never detected from
   * the stack, and `verify`'s `only` and explicit per-call `gates` leave them out: the project
   * names them and `verify` runs them last. Entries are checked by `GateExtra`.
   */
  extra: GateExtraList.default([]),
});
export type GateCommands = z.infer<typeof GateCommands>;

/**
 * ADR corpus configuration (ADR-0027), owned by the `adr` tool. `dir` points
 * at the corpus (project-root-relative; wins over detection), `index_file` at
 * the file carrying the managed corpus-index block. Both optional — resolution
 * falls back to detection (`docs/adr/`, `docs/decisions/`, `adr/`) and then
 * the `docs/adr/` default.
 */
export const AdrConfig = z.object({
  dir: z.string().min(1).optional(),
  index_file: z.string().min(1).optional(),
});
export type AdrConfig = z.infer<typeof AdrConfig>;

/**
 * Spec corpus configuration (ADR-0037), owned by the `spec` tool.
 *
 * The field is obvious; the reason the tier exists is not. `/marvin:task-start`
 * already asks the user to CHOOSE where this repository keeps its specs, and
 * until now that choice was recorded nowhere — so the next session re-derived it
 * from a directory listing and could answer differently. Detection cannot help:
 * a directory the host has not created yet is invisible to it by construction,
 * which is exactly the state a freshly chosen location is in. `spec.dir` is the
 * place that answer survives the session that made it.
 *
 * Absent means detection (`.marvin/task/`, `specs/`, `docs/specs/`,
 * `docs/rfcs/`, `rfcs/`) and then the `.marvin/task/` default. It moves where
 * NEW specs are allocated and which directory the readers consult first; it
 * never moves the `.marvin/`-pinned verification artifacts (ADR-0007).
 */
export const SpecConfig = z.object({
  dir: z.string().min(1).optional(),
});
export type SpecConfig = z.infer<typeof SpecConfig>;

/**
 * Task-scope configuration (ADR-0045), read by the `spec` tool's scope gate and
 * the metrics roll-up — both through `partitionScope` in `lib/scope.ts`.
 *
 * `exempt` lists path patterns for files a task writes as a BY-PRODUCT: a
 * reviewer subagent's memory notes, a lock file rewritten by an allowed
 * dependency, a typed sidecar the host requires beside every module. No spec
 * author can plan them, so without this list each one is a SPEC GAP recorded by
 * hand and an `undeclared` path in the task's metrics. Matching paths are not
 * scope violations and are reported separately, never silently.
 *
 * Absent means no exemptions — marvin ships no defaults, so a host's scope gate
 * widens only by its own decision. Each entry is a string here; whether it is a
 * usable pattern is decided by `compileExemptions`, which ignores a bad entry
 * rather than failing the whole file, and the loader reports it as a setting
 * warning. A non-array value still fails the schema, like any mistyped key.
 */
export const ScopeConfig = z.object({
  exempt: z.array(z.string()).optional(),
});
export type ScopeConfig = z.infer<typeof ScopeConfig>;

/**
 * Usage-telemetry configuration (ADR-0030), owned by the usage-log middleware.
 * The single kill-switch: `enabled` defaults to `true`, so an absent `usage`
 * block (and an absent config file) means logging is ON — telemetry is
 * opt-OUT. Set `usage: { enabled: false }` to turn all writes off. Read through
 * the same fail-closed config path as the other tool-owned blocks; a malformed
 * config yields defaults (enabled), which the fail-open logger then tolerates
 * anyway.
 */
export const UsageConfig = z.object({
  enabled: z.boolean().default(true),
});
export type UsageConfig = z.infer<typeof UsageConfig>;

/** A string that must also compile as a JavaScript regular expression; the issue names the field. */
const regexField = (field: string) =>
  z
    .string()
    .min(1)
    .superRefine((value, ctx) => {
      try {
        new RegExp(value);
      } catch (err) {
        const why = err instanceof Error ? err.message : String(err);
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${field} is not a valid regular expression: ${why}`,
        });
      }
    });

/** A string list whose every entry `problem` accepts; the issue names the field and the entry. */
const listOf = (field: string, problem: (entry: string) => string | null) =>
  z.array(z.string()).superRefine((list, ctx) => {
    list.forEach((entry, i) => {
      const why = problem(entry);
      if (why !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${field} entry ${entry} is refused: ${why}`,
          path: [i],
        });
      }
    });
  });

/**
 * Settings of the autopilot pipeline (`marvin-pipe`), read from the BASE commit's
 * `.marvin/config.json`, never from a run worktree. Every key has a default, so an absent
 * `pipeline` block means the defaults. The parent objects use `.default({})` because zod 3
 * parses a default through its inner schema, which is what fills the nested defaults.
 */
export const PipelineConfig = z.object({
  /** Run branch name; placeholders `{tracker}` and `{slug}`. */
  branch_template: z.string().min(1).default("feature/{tracker}--{slug}"),
  /** Tracker id used in the branch name when the spec names none. */
  tracker_default: z.string().min(1).default("TBD"),
  /** Command run once in a fresh run worktree before any child starts (e.g. `npm ci`). */
  bootstrap: z.string().min(1).nullable().default(null),
  /** The lockfile the bootstrap installs from. */
  lockfile: z.string().min(1).nullable().default(null),
  github: z
    .object({
      /** Command printing the GitHub token the pipeline's `gh` calls use. */
      token_command: z.string().min(1).nullable().default(null),
    })
    .default({}),
  /** Minutes without child output before the child counts as stalled. */
  stall_minutes: z.number().int().min(1).default(15),
  /** Minutes after a push with no CI run appearing before the pipeline concludes there is no CI. */
  no_ci_minutes: z.number().int().min(1).default(10),
  /** Minutes a single gate may run before it is killed. */
  gate_timeout_minutes: z.number().int().min(1).default(20),
  /** Seconds between CI status polls. */
  ci_poll_seconds: z.number().int().min(1).default(60),
  /** JavaScript regex over repo-relative paths: which files are tests (the test-author writes only these). */
  test_path_pattern: regexField("test_path_pattern").default(
    "(^|/)(__tests__/|[^/]+\\.(test|spec)\\.[cm]?[jt]sx?$)",
  ),
  /** JavaScript regex over repo-relative paths the scope gate tolerates as by-products. */
  scope_exempt_pattern: regexField("scope_exempt_pattern").nullable().default(null),
  /**
   * Protected paths that are the host's own state, not configuration: what its hooks and gate
   * scripts write under a protected directory (`.claude/.rules-loaded/`, a stamp file). A
   * trailing `/` covers a directory. The gate skips a covered path only while git ignores it,
   * and refuses an entry that is executed or read as configuration (`NEVER_VOLATILE`).
   */
  protected_volatile: z
    .array(z.string())
    .superRefine((list, ctx) => {
      list.forEach((entry, i) => {
        const problem = volatileEntryProblem(entry);
        if (problem !== null) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `protected_volatile entry ${entry} is refused: ${problem}`,
            path: [i],
          });
        }
      });
    })
    .default([]),
  /** Formatter run, with each written file appended, over files the pipeline itself writes. */
  format_command: z.string().min(1).nullable().default(null),
  /** Project conventions handed to the verifier. */
  conventions: z.string().default(""),
  /** Bash command prefixes the writing roles (planner, test-author, executor) may run. */
  allowed_commands: z
    .array(z.string())
    .superRefine((list, ctx) => {
      list.forEach((prefix, i) => {
        try {
          validatePrefix(prefix);
        } catch (err) {
          const why = err instanceof Error ? err.message : String(err);
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `allowed_commands entry is not usable: ${why}`,
            path: [i],
          });
        }
      });
    })
    .default(["git", "npm run", "npm ci", "npx --no"]),
  /**
   * Claude Code's OS sandbox around every child's Bash commands (ADR-0061): writes confined to
   * the worktree, git's paths, a per-run npm cache and `allow_write`; reads kept from `deny_read`;
   * network confined to `allowed_domains`. Fails closed.
   */
  child_sandbox: z
    .object({
      enabled: z.boolean().default(true),
      allowed_domains: listOf("allowed_domains", domainProblem).default([
        ...DEFAULT_ALLOWED_DOMAINS,
      ]),
      /** Paths outside the worktree a child may write; the engine adds git's and the npm cache. */
      allow_write: listOf("allow_write", writePathProblem).default([]),
      /** Paths a child may not read: credentials and keys in the home directory. */
      deny_read: listOf("deny_read", readPathProblem).default([...DEFAULT_DENY_READ]),
      /** Linux only: bubblewrap inside an unprivileged container (weaker isolation). */
      weaker_nested: z.boolean().default(false),
      /** macOS only: lets Go tools such as gh reach trustd to verify TLS (weaker isolation). */
      macos_trustd: z.boolean().default(false),
    })
    .default({}),
});
export type PipelineConfig = z.infer<typeof PipelineConfig>;

export const Config = z.object({
  base_branch: z.string().default("dev"),
  /**
   * URL template for a task's external tracker item, with `{tracker_id}`
   * marking where the id goes. Whether it can actually substitute is checked
   * on the way out of `loadConfig`, not here: a `.refine()` would fail the
   * whole parse, so one mistyped template would reset `statuses`, `gates` and
   * `base_branch` to their defaults as well. The loader drops this field alone
   * and reports why (`trackerTemplateIssue`).
   */
  tracker_url_template: z.string().nullable().default(null),
  gates: GateCommands.optional(),
  /** ADR corpus location + index target (ADR-0027); absent means detect/default. */
  adr: AdrConfig.optional(),
  /** Spec corpus location (ADR-0037); absent means detect/default. */
  spec: SpecConfig.optional(),
  /** By-product path patterns the scope gate and Q1 exempt (ADR-0045); absent means none. */
  scope: ScopeConfig.optional(),
  /**
   * What this host needs before a PR can merge — a version bump, a committed
   * build artefact, a changelog entry (ADR-0046). It used to be rewritten into
   * every spec's host-bindings block; `/marvin:task-start` now proposes it once
   * per project and turns each entry that touches a file into a contract row.
   * Absent means none recorded.
   */
  merge_obligations: z.array(z.string().min(1)).optional(),
  /** Usage-log kill-switch (ADR-0030); absent means enabled (opt-out telemetry). */
  usage: UsageConfig.optional(),
  /** The board's status vocabulary (ADR-0026); defaults to key == role. */
  statuses: Statuses.default(DEFAULT_STATUSES),
  /**
   * Branch-name template for new tasks (WP4). Placeholders: {type_prefix},
   * {type}, {seq}, {tracker}, {slug} — see `renderBranchTemplate`. Absent
   * means the default ADR-0019 scheme; a template that renders an invalid
   * git ref falls back to that default at create time (with a warning).
   */
  branch_template: z.string().min(1).optional(),
  /** Autopilot pipeline settings; absent means every default. */
  pipeline: PipelineConfig.default({}),
});
export type Config = z.infer<typeof Config>;

// ── status helpers (ADR-0026) ────────────────────────────────────────────

/** Board render order: role priority first, configuration order within a role. */
export const ROLE_ORDER: StatusRole[] = ["wip", "review", "todo", "blocked", "done"];

/** The configured statuses in render order (see ROLE_ORDER). */
export function orderedStatuses(config: Config): StatusDef[] {
  return ROLE_ORDER.flatMap((role) => config.statuses.filter((s) => s.role === role));
}

/** First configured status of a role — what the lifecycle commands target. */
export function firstOfRole(config: Config, role: StatusRole): StatusDef | null {
  return config.statuses.find((s) => s.role === role) ?? null;
}

/** `firstOfRole` for the roles the config schema guarantees (todo/wip/done). */
export function requireRole(config: Config, role: StatusRole): StatusDef {
  const status = firstOfRole(config, role);
  if (!status) throw new Error(`no status with role "${role}" is configured`);
  return status;
}

/**
 * Role of a configured status key. Callers pass keys already validated by
 * `readAllTasks`; an unknown key here is a programming error, not user input.
 */
export function roleOfStatus(config: Config, key: string): StatusRole {
  const status = config.statuses.find((s) => s.key === key);
  if (!status) throw new Error(`unknown status key "${key}"`);
  return status.role;
}

/** All configured status keys, in configuration order. */
export function statusKeys(config: Config): string[] {
  return config.statuses.map((s) => s.key);
}

/** Keys of the statuses with one of the given roles, in configuration order. */
export function keysOfRoles(config: Config, roles: StatusRole[]): string[] {
  return config.statuses.filter((s) => roles.includes(s.role)).map((s) => s.key);
}
