<div align="center">
  <img src="build/icon.svg" width="100" alt="Stave Logo" />
</div>

# Stave

Stave is a desktop AI coding workspace for Claude, Codex, Cursor Agent, Kiro CLI, and OpenCode. It combines task-oriented chat, repo-aware context, an editor and terminal, workspace memory, and local automation in one app.

![Stave](docs/screenshots/stave-app.png)

## Install the App on macOS

**Before upgrading to 0.38.0**, if you used Tars schedules in 0.35.2 or earlier and skipped the intervening releases, open Tars in each affected profile with [0.37.4](https://github.com/sendbird/stave/releases/tag/v0.37.4) first. Confirm that the conversation loads before updating. Version 0.38.0 no longer converts old schedule actions. A conversation that still contains them may fail to open.

The packaged macOS install flow uses GitHub CLI authentication:

```bash
gh api -H 'Accept: application/vnd.github.v3.raw+json' repos/sendbird/stave/contents/scripts/install-latest-release.sh | bash
```

If this is your first time using `gh`, or you need SSO or scope help, see the full [Install Guide](docs/install-guide.md).

Packaged macOS builds can also check for updates from the top bar and install them in place.

## Build from Source

Requirements:

- Bun
- Node.js >= 20
- a native build toolchain for `better-sqlite3` and `node-pty`

Install dependencies:

```bash
bun install
```

Start the Electron app in development:

```bash
bun run dev:desktop
```

Useful command for validating a packaged desktop build:

```bash
bun run run:desktop:packaged:logged
```

This rebuilds Electron native dependencies, produces the desktop build, launches the packaged app, and writes a timestamped log file for debugging packaged-only issues.

For other development, packaging, and contribution commands, see [Developer and Contributing Guide](docs/developer/contributing.md).

## Provider Setup

To use provider-backed chats, install and authenticate the CLIs you want Stave to drive.

```bash
claude auth login
codex login
agent login
kiro-cli login
opencode auth login
```

Recommended next steps:

- Open `Settings -> Providers` and choose the runtime controls you want.
- Open `Settings -> MCP` if you want to enable the built-in local MCP server.
- If macOS asks for Desktop, Documents, or Downloads access, approve it once or see [macOS Folder Access Prompts](docs/features/macos-folder-access-prompts.md).

## Features

- English (default) and Korean throughout the app; switch in Settings or the home menu, with the choice saved across restarts
- task-based Claude, Codex, Cursor Agent, Kiro CLI, and OpenCode chats with approvals, diffs, and queued follow-ups
- usage-limit pauses with manual or reset-time resume, and restored queues that wait for you after a restart
- plan steps above the composer, a failed-call filter and separate drafts and reading positions for each task
- other tasks attached as context through title search or a sidebar drag, with a choice of the latest reply or recent conversation
- Monaco editor, docked terminal, quick open, command palette, and source control actions
- Lens browser panel for inspecting a live page and pulling DOM, console, or element context into a task draft
- Compare Runs with candidate and judge turns, and Review tasks that run a read-only review on the model you pick beside the task and hand back only the findings, with configurable review presets, installed skills or custom prompts
- Crane connector for queuing repository issues into approval-gated local Claude or Codex runs
- Issues surface listing assigned Crane and Jira Cloud tickets with one-click local kickoff
- workspace documents (plans, reports, specs) that agents revise in place, with every revision recorded
- workspace-scoped notes, todos and links, with a selective Information panel reset that archives plan files and offers Undo
- scheduled Claude and Codex automations with per-run results, repository selection, and reusable Information context
- hand a goal to an agent and leave it: an Auto agent's run keeps going through approvals, turn limits, unanswered questions, pull request checks and usage resets, finishes only when the workspace check Stave runs itself passes, and calls you only for a decision ([how to work this way](docs/features/agent-runs.md#hand-off-a-goal-and-leave-it))
- agents with a workflow: the stages you would otherwise prompt one by one — Stave opens the draft PR, watches checks, and checks in with you only where the agent says
- Agent performance for comparing delegated runs across workspaces, and task Outputs for inspecting saved answers and changes
- git worktree-aware repository and workspace management
- editable workspace kickoff proposals from external sources and prompts
- Radar groups workspaces by status. Bridge lists conversations across repositories with requests first. Answer questions, handle approvals, review results and resume paused tasks there.
- Tars profiles keep conversations and assignments separate. Answer requests, check results and follow pull requests through merge and workspace cleanup.
- notifications, attachments, skill selection, custom model shortcuts, and theme presets
- local-only MCP access for same-machine automation and tool-driven workflows
- sortable tables, math, JSON trees, terminal colors and agent-drawn tables, charts and stat tiles right in the conversation
- a live Scratch panel for screenshots, logs and JSON, with image region annotations that leave the original file intact
- an opt-in Activity page for Claude Code and Codex sessions running outside Stave, and per-project tokens, cost and disk in Usage
- a Task panel with Overview, Outputs and Activity for conversations and agent runs
- manage an open pull request from Stave (edit, reviewers, draft, auto-merge, close, reopen) and hand its failing checks to an agent

## Documentation

- [Install Guide](docs/install-guide.md) for the full macOS install and update flow
- [Lens Browser Guide](docs/features/lens.md) for inspecting a live page and sending its context into a task draft
- [Provider Browser Access](docs/features/provider-browser-access.md) for using `@web` with the active provider's native browser extension
- [Provider Sandbox and Approval Guide](docs/features/provider-sandbox-and-approval.md) for runtime safety and second opinions
- [Workspace Documents](docs/features/workspace-documents.md) for plans and reports an agent writes and revises
- [Turn Activity](docs/features/turn-activity.md) for queued follow-ups, restart recovery, and resuming work after a usage limit
- [Attachments](docs/features/attachments.md) for files, images, and other tasks used as context
- [Review Tasks](docs/features/review-tasks.md) for reviews and second opinions that run in their own read-only task
- [Agent Performance and Task Outputs](docs/features/results.md) for choosing between cross-workspace metrics and a task's saved outputs
- [Local MCP User Guide](docs/features/local-mcp-user-guide.md) for same-machine automation setup
- [Crane Connector Guide](docs/features/crane-connector.md) for pairing Crane with this Stave installation and approving issue runs locally
- [Issues Guide](docs/features/issues.md) for reviewing assigned Crane and Jira tickets and kicking one off locally
- [Bridge Guide](docs/features/bridge-needs-me.md) for working through approvals, questions, and blockers across every workspace
- [Workspace Kickoff](docs/features/workspace-kickoff.md) for source matching, MCP resolution, and Information panel defaults
- [Agent runs](docs/features/agent-runs.md) for assigning an outcome to an agent and following its stages
- [Agents](docs/features/agents.md) for checking assignment settings, filtering requests, reopening failed starts and reviewing recent results
- [Structured Views](docs/features/structured-views.md) for tables, charts and stat tiles an agent draws in the conversation
- [Workspace Scratch](docs/features/workspace-scratch.md) for following what an agent saves while it works
- [External Activity](docs/features/external-activity.md) for watching Claude Code and Codex sessions started outside Stave

## For Developers And Contributors

Development setup, build and packaging commands, architecture pointers, and contribution guidance live in [Developer Docs](docs/developer/index.md) and the [Developer and Contributing Guide](docs/developer/contributing.md).

## License

[Apache-2.0](LICENSE) — see [NOTICE](NOTICE) for attribution.
