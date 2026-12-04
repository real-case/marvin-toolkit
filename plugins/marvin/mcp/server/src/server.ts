import {
  packRootFromMeta,
  promptsDirFromMeta,
  runPackServer,
  type PackBundle,
} from "@marvin-toolkit/mcp-shared";
import { PROMPTS } from "./prompts/index.js";
import { loadEnv } from "./lib/env.js";
import { logUsageEvent } from "./lib/usage.js";
import { buildAdrTool } from "./tools/adr.js";
import { buildTaskTool } from "./tools/task.js";
import { buildTaskDetailTool } from "./tools/task-detail.js";
import { buildTrackerTool } from "./tools/tracker.js";
import { buildHelpTool } from "./tools/help.js";
import { buildDashboardTool } from "./tools/dashboard.js";
import { buildVerifyTool } from "./tools/verify.js";
import { buildSpecTool } from "./tools/spec.js";
import { buildMetricsTool } from "./tools/metrics.js";
import { buildLessonsTool } from "./tools/lessons.js";
import { buildHandoffTool } from "./tools/handoff.js";
import { buildSummaryTool } from "./tools/summary.js";
import { buildAuditTool } from "./tools/audit.js";
import { buildReportTool } from "./tools/report.js";
import { buildPipelineTool } from "./tools/pipeline.js";
import { buildAutopilotReportTool } from "./tools/autopilot-report.js";
import { buildHuntTool } from "./tools/hunt.js";
import { buildPlanTool } from "./tools/plan.js";
import { buildWidgetResources } from "./resources/widgets.js";

// Injected at build time from this server's package.json (see tsup.config.ts) so the
// reported version can never drift from the manifest. `sync-version.mjs` keeps every
// package version equal; `lint-manifests.mjs` guards it. Rebuild dist/ after a bump.
declare const __MARVIN_VERSION__: string;
const VERSION = __MARVIN_VERSION__;

// One env for the whole process: the tools read it, and the usage-log
// middleware (ADR-0030) closes over the same paths. `env` carries only
// resolved directory strings — the config-backed kill-switch is re-read per
// event inside `logUsageEvent`, so toggling `usage.enabled` applies immediately.
const env = loadEnv();

// The plugin root (holds skills/, .mcp.json, and the committed widgets/ HTML the
// resource layer serves — ADR-0008/0024). Computed once and shared with the
// widget-resource builder below.
const packRoot = packRootFromMeta(import.meta.url);

await runPackServer({
  name: "marvin",
  version: VERSION,
  promptsDir: promptsDirFromMeta(import.meta.url),
  packRoot,
  // Usage telemetry (ADR-0030): fire-and-forget, fail-open. The shared hook
  // reports only `{ kind, name }`; the logger owns the kill-switch, the
  // self-ignoring dir, rotation, and error-swallowing.
  onInvoke: (event) => logUsageEvent(env, event),
  build: (server): PackBundle => {
    // No startup config snapshot: every tool that needs .marvin/config.json
    // loads it per call, so `task config` edits (and hand edits) apply
    // immediately — see the loadConfig calls in the tool handlers.
    return {
      prompts: PROMPTS,
      tools: [
        buildTaskTool(server, env),
        buildTaskDetailTool(env),
        buildTrackerTool(env),
        buildHelpTool(env, VERSION, packRoot),
        buildDashboardTool(env, VERSION),
        buildVerifyTool(env),
        buildSpecTool(env),
        buildMetricsTool(env),
        buildLessonsTool(server, env),
        buildHandoffTool(env),
        buildSummaryTool(env),
        buildAdrTool(env),
        buildAuditTool(env),
        buildReportTool(env),
        // The autopilot pipeline's read-only door: where the marvin-pipe CLI and its assets
        // are, resolved from packRoot rather than the session's cwd, and one run's status.
        buildPipelineTool(packRoot),
        // One autopilot status report as a card (ADR-0051): written by marvin-pipe await,
        // read back here, rendered by the autopilot-status widget or as Markdown.
        buildAutopilotReportTool(),
        // The bug hunter's state (ADR-0053/0054): ledger, flow map, coverage, runs, reports.
        buildHuntTool(server, env),
        // Implementation plans for large features (ADR-0063): plan.json, shape rules, derived progress.
        buildPlanTool(env),
      ],
      // MCP Apps `ui://` widget documents (ADR-0024). Registering these advertises
      // the `resources` capability; each is served from the committed HTML under
      // packRoot via the shared registerResource — no ext-apps SDK in this bundle.
      resources: buildWidgetResources(packRoot),
    };
  },
});
