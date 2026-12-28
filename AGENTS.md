## Engineering Guidelines

- Follow a structured component architecture and modular codebase.
- Avoid writing unnecessary code or premature abstractions.
- Store custom hooks inside the hooks directory.
- Reuse existing components before creating new ones.
- Keep business logic separate from UI components.
- Never hardcode colors, spacing, or typography when design tokens exist.
- Do not install unnecessary dependencies.
- Do not modify unrelated files or existing UI without explicit instructions.
- Maintain cross-platform compatibility across macOS, Windows, and Linux.
- Prioritize runtime performance and low memory consumption.
- Follow existing naming conventions and directory structure.
- Do not introduce features that were not requested.
- Give every new feature an end-to-end step in `e2e/specs` and run `pnpm e2e`. Releases are blocked without it. See `e2e/README.md`.


<!-- oneminute:graph-first:start padding=2 -->
## Optional OMA relationship graph
OMA is an optional tool. Choose whichever tools best serve the task; OMA calls are
never a prerequisite for reading, editing, testing or completing work. No notes,
assessments, skip explanations or extra completion steps are required.
If graph navigation would help, see .agents/skills/oma-project-intelligence/SKILL.md.
If OMA is unavailable, unhelpful or connected to the wrong workspace, continue with
ordinary source inspection. Do not pause the task or troubleshoot OMA unless asked.
<!-- oneminute:graph-first:end -->

## Development and Production Isolation

The installed production version of OneMinute Build is the developer's primary workspace. Never stop, restart, rebuild, replace, update, uninstall, or modify the installed production application without explicit user approval.

All implementation, debugging, and testing must occur within the isolated development environment. Keep development processes, ports, application data, and runtime configurations separate from production. Never terminate production processes or their associated AI agent sessions.

When changes are complete, verify them in the development build and report the results. Wait for explicit approval before packaging or deploying a new production version.
