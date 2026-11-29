# MCP Apps widget layer

Moved out of the root [`CLAUDE.md`](../../CLAUDE.md) so it is not loaded into every session; the rules stay there, the reference lives here. Paths are relative to the repository root.

## MCP Apps widget layer (ADR-0024)

Rich MCP hosts can render a tool's `structuredContent` in a sandboxed `ui://` iframe. Marvin's
widgets live in a dedicated browser workspace and are wired to tools without pulling any browser SDK
into the server bundle:

- **`packages/marvin-widgets/`** — the browser widget bundle (`@modelcontextprotocol/ext-apps`). Vite
  + `vite-plugin-singlefile` build each widget to **one self-contained, minified HTML** file (a strict
  host CSP blocks external hosts) written to the committed `plugins/marvin/widgets/<name>.html`. Widgets
  are React-shaped code that renders on **Preact**: `react`/`react-dom` are aliased to `preact/compat`
  via `@preact/preset-vite` (the ADR-0024 bundle-size escape hatch — the inlined bundle is ~95% zod via
  ext-apps, so the committed HTML is a compact, hash-guarded build artifact, minified like `dist/`).
  Tests use `@testing-library/preact`; Storybook keeps `@storybook/react-vite` with the compat aliases
  injected via `viteFinal`. Two reusable primitives are the foundation: `<ListDetail>` (master-detail) and
  `<Markdown>` (a dependency-free GFM-subset renderer that emits DOM elements via the JSX runtime — no
  `dangerouslySetInnerHTML`, no sanitiser; text is JSX-escaped and link `href`s are scheme-allowlisted), plus
  a 3-type link model (`links.ts`, over the shared `LinkRef`). A `mock-host` util (a fake ext-apps host over
  an in-memory transport) drives the real handshake in vitest and Storybook without a real iframe.
- **The server stays ext-apps/React free.** `src/resources/widgets.ts` returns `ResourceDef[]` for the
  `ui://marvin/<name>.html` documents (mimeType `text/html;profile=mcp-app`), served through the shared
  `registerResource` (NOT ext-apps' `registerAppResource`); its `read` loads the committed HTML from
  `packRoot` at request time (ADR-0008). The `task` tool binds its widget with a plain
  `meta.ui.resourceUri` object literal — so `tsup` never bundles ext-apps/React into `dist/server.js`.
- **The terminal fallback is unchanged for a client that does not advertise the extension.** `_meta`
  is additive; such a client ignores it and receives byte-identical `content`, exactly as before. A
  client that *does* advertise `extensions["io.modelcontextprotocol/ui"]` receives a one-line digest
  in place of the markdown panel, plus a `_rendered` key injected into `structuredContent` telling
  the model the payload is already on screen — otherwise the host draws the widget and the model
  rebuilds the same panel from the payload, and the user sees it twice. The rule is decided once in
  the shared `registerTool` rather than per tool, so a tenth widget-bound tool inherits it; it is
  declined whole if the tool binds no widget, the result carries no `structuredContent`, the result
  is an error, or the payload already owns a `_rendered` key (ADR-0041).
- **No host in the Claude Code loop renders these.** Measured 2026-07-31: the CLI that spawns the
  plugin server contains no MCP Apps implementation (`resourceUri` / `profile=mcp-app` / `ui://` all
  absent), so every widget-bound tool shows its markdown fallback there. The desktop app does
  implement the extension, but only for the servers *it* connects (`claude_desktop_config.json`),
  not for plugin servers the CLI spawns. `mcp/server/bin/widget-preview.mjs` is the escape hatch
  (ADR-0034): it drives the committed `dist/server.js` over stdio, resolves the widget generically
  from `tools/list` `_meta.ui.resourceUri`, and writes the document + payload + a ~90-line
  postMessage host into one self-contained file under `.marvin/preview/`. Surfaced as
  `/marvin:widget-preview`.
- **`scripts/verify-widgets.mjs`** guards the committed HTML like `verify-dist` guards `dist/`: it
  rebuilds `@marvin-toolkit/mcp-shared` then `@marvin-toolkit/widgets`, hash-compares each committed
  `plugins/marvin/widgets/*.html` against the fresh build, and asserts each file is self-contained.
- **Visual regression baselines are committed** under
  `packages/marvin-widgets/__image_snapshots__/<platform>/` (darwin only today, ~5 MB of PNGs — one
  per story, jest-image-snapshot via the `test-storybook` postVisit hook). They are NOT regenerable
  junk and NOT guarded by CI (ubuntu has no committed baseline dir, so it skips the comparison by
  design): after an intentional visual change, update them **on darwin** with
  `npm run test-storybook:update -w @marvin-toolkit/widgets` and commit the changed PNGs alongside
  the source. Full workflow (theming, `parameters.visual` opt-out, platform bootstrap) in
  `packages/marvin-widgets/README.md`.

The committed widgets — `task-list`, `task-detail`, `tracker-list`, `handoffs`, `audit`,
`task-summary`, `dashboard`, `help`, `reports`, and `autopilot-status` — reuse this foundation (`<ListDetail>` for the
master-detail browsers, single-object panels for the rest). The whole family renders on one theme
module, `packages/marvin-widgets/src/theme/`: a token stylesheet scoped to a `.mvroot` class (light
+ dark via `prefers-color-scheme`, pinnable with `data-theme`), the `MvRoot` boundary component
that injects it once, and TS token constants (`TOKENS`/`SEVERITY_TOKENS`/`BAR_TOKENS`) widgets
reference inline — literal colors live only in the theme module. The `help` widget renders the
welcome dashboard from the `help` tool's `HelpState`: a CSS gradient wordmark, the project summary,
the configured MCP servers lit/dim by enabled state, and the full curated command index — the rich
counterpart to the tool's markdown/emoji terminal fallback. The `reports` widget is the unified
viewer over every generated `.marvin/` report (`report` tool, `/marvin:reports`): KPI strip, group
segments, local search, per-kind detail bodies, copy-only continuation-command chips.

## Seeing the widgets render in chat

The plugin server is spawned by the Claude Code CLI, which implements no part of the MCP Apps
extension, so a widget-bound tool always falls back to markdown there (ADR-0034). The desktop
application's own MCP client does implement it — it advertises
`extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } }` —
but only for the servers listed in `claude_desktop_config.json`. The local plugin symlink is no
help either: it resolves to the main checkout, so a feature branch's widgets are invisible twice
over.

`npm run dev:widget-host` closes both gaps. It rebuilds the three artefact workspaces of the
checkout it is run from, then writes `mcpServers.marvin-dev` in `claude_desktop_config.json`
pointing at that checkout, with `CLAUDE_PROJECT_DIR` set to it so the tools read that tree's
`.marvin/`. Run it again from another worktree to follow another branch. Every other key in the
config survives the read-modify-write, and the previous file is kept as `.marvin-backup`.

Restart the desktop application afterwards — the server process is spawned once per connection.
A rebuilt **widget document** needs no restart: the `ui://` resource is read from disk per request
(ADR-0008), so `build:watch` is live. Only a new `dist/server.js` requires one.

### Routing rule: which copy to call

Both copies of the tools are then in scope, `marvin-dev` (renders widgets) and the plugin's own
(markdown fallback). They expose identical names, so the choice of server — not the tool, not the
prompt — decides whether the user sees a widget. The intended contract is a widget in chat and the
markdown fallback only in a terminal, so in this repository:

- **In the desktop application, a widget-bound tool is always invoked on `marvin-dev`.** This
  overrides the prompt bodies, which name the `marvin` server: those bodies ship to end users, who
  have no second registration, and must stay as they are.
- **In the terminal, only the plugin's copy is connected**, and it returns the markdown fallback by
  design. Nothing needs to be selected there, and `marvin-dev` must not be assumed present.
- **Ten tools bind a widget:** `audit`, `autopilot-report`, `dashboard`, `handoff`, `help`,
  `report`, `summary`, `task`, `task-detail`, `tracker`. Every other tool is text-only, so either
  copy will do.

`marvin-dev` follows whichever checkout `dev:widget-host` was last run from, and a merged worktree
leaves the entry pointing at a path that still exists. Before trusting a rendered widget, confirm
the entry resolves to the tree you are working in:

```shell
node -p "require(require('os').homedir()+'/Library/Application Support/Claude/claude_desktop_config.json').mcpServers['marvin-dev'].args[0]"
```

`/marvin:widget-preview` remains the answer for terminal users and for anyone who does not want a
second server: it renders one widget plus its live payload into a self-contained file under
`.marvin/preview/`.
