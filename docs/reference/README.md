# Contributor reference

The root [`CLAUDE.md`](../../CLAUDE.md) is loaded into every Claude Code session and every
autopilot child, so it carries only the rules and commands a session needs every time. The
reference material behind those rules lives here, one page per subject:

- [The `.marvin/` working directory](./working-directory.md): every subdirectory, its writer, its contents and whether it is committed, plus how the spec directory is resolved.
- [Instruments, entry points and the shared library](./instruments.md): the annotated plugin tree, the three doors to one `SKILL.md`, the audit family, the full per-instrument and per-tool contracts, and `packages/marvin-mcp-shared/`.
- [MCP Apps widget layer](./widgets.md): the widget workspace, the terminal fallback, visual baselines, and how to see a widget render in the desktop app.
- [Development loop](./dev-loop.md): why the drift guards read `HEAD`, committable builds, this repository's `verify` gates and single-test command, local plugin testing, and driving a tool by hand.
- [Key files](./key-files.md): manifests, linters, CI and the ADRs behind each subsystem.
