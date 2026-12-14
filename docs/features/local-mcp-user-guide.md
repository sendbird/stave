# Local MCP User Guide

This guide explains how a packaged Stave desktop user can expose the built-in local MCP server to same-machine automation tools.

![Settings dialog showing the Local MCP server and request log cards](../screenshots/mcp-settings.png)

This screenshot captures the Local MCP controls in `Settings > MCP`. The
current view also places a shared Claude and Codex connection manager above
the Local MCP Server and request log cards (the request log card needs **Developer mode** in `Settings > General`). See
[MCP Server Management](./mcp-server-management.md) for adding, editing, and
removing external provider servers.

## Who This Is For

Use this when:

- Stave is installed as a desktop app
- the bot and Stave run on the same machine
- you want the bot to create workspaces, run tasks, and respond to structured questions through Stave

This is not a remote internet-facing setup. Stave's embedded server is loopback-only, and the app also publishes a companion stdio proxy path for hosts that cannot reach `127.0.0.1` directly.

## What Stave Exposes

When Local MCP is enabled, Stave exposes:

- a localhost MCP endpoint for same-machine clients that can reach loopback directly
- a stdio proxy script for clients such as Codex exec hosts that need a subprocess transport instead of direct loopback HTTP

Both transports provide the same tools and task flows:

- register a repository in Stave
- create a git-worktree workspace
- run a task prompt in that workspace
- read task status and turn events
- respond to structured user-input requests when the task allows it
- read and update the workspace Information panel
- search tasks across projects, find saved agents, check the state of agent runs, and restore archived workspaces

From a Stave chat, try "Find my recent tasks about billing", "Which saved agents can I delegate to?", "Show recent agent runs and their current stages", or "Restore the archived workspace for the billing fix." The tools also cover workspace cleanup, schedules and check-backs, delegation, repository memory, tracker issues and pull request context. Approvals are answered by the user in Stave. Permanent workspace deletion and turning on unattended schedules are user actions.

The server also publishes a short MCP `instructions` string that names the tool families and repeats the two rules that most often waste a round trip (injected context is current; prefer Lens snapshots over raw dumps). Hosts that defer tool schemas until a tool is looked up still show these instructions, so the model can pick the right family without probing. The Lens sentence is dropped when the Lens browser tools are turned off.

When any bundled provider runs inside Stave — Claude, Codex, Cursor, or Kiro — it also injects the same local MCP server directly into that in-app runtime. Task chats can call the workspace-information tools even when the provider's own setting sources are limited to repository-local config. Cursor and Kiro receive the catalog over ACP stdio; Claude uses the SDK HTTP connection; Codex receives per-thread config overrides. Secondary read-only lanes do not get this connection. Every task turn names itself on the connection with a host caller key, so the subagent tools act only for the calling task.

The same Local MCP server also exposes optional `stave_lens_*` tools for workspace browser sessions. They are registered by default and can be turned off under `Settings → MCP → Local MCP Server → Lens browser tools`; every tool schema is part of the prompt of each new provider session, so turning them off measurably shrinks the prompt in workspaces that never drive a browser from an agent turn. Operational tools reuse the visible/recent Lens tab or create a hidden default session automatically, so `stave_lens_open_session` is optional. Visual inspection and page interaction follow `Settings > Browser > Lens > Agent Activity`; navigation and read-only diagnostics alone stay hidden. Use `stave_lens_present_session` only when the user must immediately interact with or explicitly see the same page. The first CDP-backed action for an unapproved host shows an app-wide Stave approval dialog, even if no Lens tab is visible. Agents can manage OS-encrypted accounts with `stave_lens_list_saved_accounts`, `stave_lens_create_saved_account`, `stave_lens_update_saved_account`, and `stave_lens_delete_saved_account`. Passwords are accepted only by create/update inputs, are redacted from Stave's Local MCP request log, and are never returned by the tools. When the current exact hostname has a saved account, `stave_lens_fill_saved_account` can fill it without returning the password to the MCP client. If multiple accounts share the host, Lens uses the account enabled for automatic fill; pass `username` to select a different saved account.

One tool family exists only inside turns Stave starts for a supervisor, and never in an external client's session:

- **Agent run tools** (`stave_get_agent_run`, `stave_report_stage`, `stave_block_stage`, `stave_wait_for_event`, `stave_run_workspace_script`) are registered for an [agent run](agent-runs.md)'s stage turns, which carry a per-turn agent run key. The agent reads its stage and reports it done or blocked through them, or asks the run to [wait for an outside event](agent-runs.md#waiting-for-an-outside-event) without ending. Stave resolves the agent run from the key, so a turn can act only for its own.
  - `stave_run_workspace_script({ scriptId })` runs a configured action in a write-capable primary run's AI stage. Use the ID listed in the stage's workspace-check instruction and run it on the final revision before reporting. It returns `{ exitCode, verified, sourceRevision, completedRevision, outputTail, reason? }`; Stave stores the definition hash and bounded executed commands with the host result on the stage. A required `stave-check` needs exit 0 at the report's revision. Read-only agents, unknown scripts and action-stage callers are refused, and a second concurrent invocation on the same run is refused. The definition must match its admission hash. Pause, Stop and Cancel abort it; execution is capped at 30 minutes.

Agent runs need Local MCP on; without it a run cannot start, because its stages cannot be reported.

If a provider needs extra user input while using Local MCP, Stave surfaces that request through the same inline task-chat input card used for approvals and other structured question flows. Form-mode elicitation is answered directly in chat, and URL-mode elicitation shows the target link plus an explicit continue / decline action.

## Open The Settings

In Stave:

1. Open `Settings`
2. Go to `MCP`
3. Find the `Local MCP Server` card
4. Use the separate `Local MCP Request Log` card to inspect inbound requests. It appears while **Developer mode** in `Settings → General` is on

You can manage:

- `Server`: turn the local MCP server on or off
- `Port`: defaults to a fixed localhost port so the endpoint survives restarts. Set another fixed port, or `0` for automatic selection. If a fixed port is already taken, Stave falls back to an automatic one and records the real endpoint in the manifest
- `Claude Code`: automatically add or remove Stave's managed user-scope MCP entry in Claude Code's `.claude.json` (inside `CLAUDE_CONFIG_DIR`, or `~/.claude.json` when unset)
- `Codex`: automatically add or remove Stave's managed MCP entry in `~/.codex/config.toml`
- `Token`: the Bearer token required by local clients
- `Rotate`: immediately replace the token and restart the server
- `Local MCP Request Log`: inspect recent inbound `/mcp` requests with paginated browsing, latest-page auto-refresh, response codes, timings, and on-demand sanitized payload loading

Every change is applied by restarting the local MCP server inside the app.

Both `Claude Code` and `Codex` auto-registration toggles are opt-in and default to off. Stave only writes to the user's CLI config files after the user explicitly enables those settings.

When `Claude Code` is on, Stave also keeps a user-scoped `stave-local-mcp` entry in:

- `<CLAUDE_CONFIG_DIR>/.claude.json`, or `~/.claude.json` when `CLAUDE_CONFIG_DIR` is unset

This is the same file and shape `claude mcp add --transport http --scope user` writes, so the entry appears in `claude mcp list`. Stave resolves `CLAUDE_CONFIG_DIR` from the host process environment first and then from the login shell, matching how the CLI locates its own config. Earlier releases wrote the entry into `settings.json` under `mcpServers`; the CLI does not read user-scope servers from there, so Stave now removes that stale entry when it syncs.

Turning that setting off removes only Stave's managed entry. Other Claude Code MCP servers remain untouched.

When `Codex` is on, Stave also keeps a managed `stave-local` entry in:

- `~/.codex/config.toml`

That toggle removes only Stave's managed Codex block. Other Codex MCP servers remain untouched.

## Connection Info

When the server is running, the Settings card shows:

- `MCP URL`
- `Health URL`
- `Config file`
- one or more `Manifest` paths

Stave also writes a machine-readable manifest for local tools:

- `<user-home>/.stave/local-mcp.json` — the shared manifest for tools outside Stave
- `<user-home>/.stave/local-mcp-instances/<pid>/local-mcp.json` — this instance's own manifest
- `<Stave userData>/stave-local-mcp.json`

Stave's own provider runtimes (Claude, Codex, Cursor, Kiro and other ACP agents), the stdio proxies it launches, and processes started from a Stave terminal connect through the instance manifest of the Stave that launched them. Stave sets `STAVE_LOCAL_MCP_OWNER_PID` on them for this. The shared manifest is for tools launched outside Stave.

The manifest includes:

- `url` and `token` for loopback HTTP clients
- `stdioProxyScript` for subprocess-based clients that should launch `node <stdioProxyScript>`

If `Claude Code` auto-registration is enabled, Stave also keeps the current loopback URL and bearer token synced into Claude Code's user-scope `.claude.json` under `mcpServers.stave-local-mcp`.

If `Codex` auto-registration is enabled, Stave also keeps the current loopback URL synced into `~/.codex/config.toml` under `[mcp_servers.stave-local]`.

## Typical Local Automation Flow

1. Start Stave
2. Enable `Local MCP Server` in Settings if needed
3. Let the automation client read `<user-home>/.stave/local-mcp.json`
4. Choose the transport:
   - if the host can reach loopback HTTP directly, connect to the manifest `url` with `Authorization: Bearer <token>`
   - if the host cannot reach `127.0.0.1` directly, launch `node <stdioProxyScript>` and use it as the MCP stdio server
5. Call tools in this order:
   - `stave_register_repository`
   - `stave_create_workspace` — records the calling task as the creator. Set `independent: true` only for a separate handoff. For a managed subagent, use `stave_delegate_task` with `workspace.mode: "new-worktree"`
   - `stave_run_task` — starts or continues an independent task. For work tracked as a subagent of the calling task, use `stave_delegate_task`
   - `stave_get_task` — `{ workspaceId, taskId, turnId? }`; `turnId` reads the answer of that turn instead of the latest
   - `stave_respond_user_input` when the task asks a question
   - `stave_stop_task` — `{ workspaceId, taskId }`; stops the running turn of a task a Local MCP client started. The conversation stays, so `stave_run_task` with the same `taskId` continues it. Stave refuses, with a `reason`, a task that runs in Stave itself — yours, or one an agent run, schedule or tracker kickoff started (`notManaged`) — a task Stave holds managed control of (`notExternal`), a subagent (`delegated`; use `stave_stop_delegated_task`), the calling turn's own task (`self`) and a task with no running turn (`notRunning`). It asks for approval like `stave_run_task`, and read-only runs cannot call it

To find a task you did not start yourself, such as one of your tasks waiting on an answer, use:

- `stave_search_tasks` — `{ query, repositoryPath?, since?, includeArchived?, limit? }`; searches titles, workspace names, branches and project names across registered projects. An empty query finds recent tasks. It returns task and workspace IDs for `stave_get_task`, up to 50 rows (20 by default). Message bodies and delegated children are outside the search scope
- `stave_list_tasks` — `{ workspaceId?, includeArchived?, includeSubagents?, limit? }`; read only. Lists one workspace's tasks, most recently updated first (20 by default, up to 100), with `control` (`interactive` for a task that runs in Stave itself, including agent runs and schedules; `external` for one a Local MCP client or a subagent delegation drives; `stave` for one Stave holds managed control of), `activeTurnId`, and `pendingApprovalCount` and `pendingUserInputCount` from the task's latest 40 messages (`null` when its history cannot be read; `stave_get_task` reads 120 messages). Inside a Stave turn `workspaceId` defaults to the calling workspace. Archived tasks and subagents are left out unless you ask for them; `total` counts every match, `shown` the rows returned

To clean up finished workspaces, use:

- `stave_list_workspace_cleanup` — `{ repositoryPath?, includeArchived?, preview?, taskOnly?, suggestCleanup? }`; read only. In a Stave turn, set `taskOnly: true` to check the calling task and its descendants. Set `suggestCleanup: true` to offer a composer review when finished. Both use task safety checks instead of the project preview and never archive anything. Set `preview: true` for a [worktree cleanup preview](resource-manager.md#preview-worktree-cleanup), including disk use, merge and dirty status, and the blockers already listed by the tool. Lists workspaces with `blockers` (what stops archiving now: uncommitted changes, unpushed commits, a running turn, run or script, an open terminal, something waiting on you, unfinished Tars work or an open draft pull request, the default or selected workspace) and `reasons` (signs the work is finished, such as `branchMerged`, `prMerged` or `responsibilityEnded`). An active workspace a delegated subagent created, whose parent workspace is also active, also has `subagent`: its parent workspace and why Stave keeps it (`kept`, for example `subagentResultPending`; see [Child workspaces](delegated-tasks.md#child-workspaces)). Archived rows, children of an archived parent and rows whose delegation could not be read leave it out, so a missing `subagent` does not prove the workspace has no parent. `subAgentWorktrees` lists the [worktrees Claude Code sub-agents left](resource-manager.md#worktrees-left-by-sub-agents) with their `blockers`; no tool removes them, only the user in the cleanup center
- `stave_archive_workspace` — `{ repositoryPath, workspaceId, deleteBranch? }`; archives one workspace through the same host path as the [cleanup center](resource-manager.md#clean-up-workspaces): Stave removes its worktree and keeps its tasks and history under Archived, where you can restore it. The host re-checks every blocker and refuses with their codes. `deleteBranch` deletes the local branch only when it is merged or pushed, never forced. A squash-merged branch counts as merged when its changes are already in the default branch or its pull request merged; see [squash merges](resource-manager.md#clean-up-workspaces). There is no permanent delete. It is not on the always-allowed list, so it asks for approval unless the task runs in a prompt-free permission mode, and read-only runs cannot call it
- `stave_restore_workspace` — `{ repositoryPath, workspaceId }`. Find the IDs with `stave_list_workspace_cleanup({ includeArchived: true })`. Restore follows the cleanup center's checks and the caller's normal permission path. Read-only turns cannot call it. If recreating the checkout requires a saved setup command, the host returns `preparationRequiresUser`. Restore it in **Clean up workspaces**. If the branch is missing and Stave can only open the history, the result has `readOnly: true` and no setup command runs. A workspace restored through MCP remains eligible for automatic cleanup under the usual rules
- `stave_tidy_workspaces` — `{ repositoryPath, dryRun? }`; [tidies one project](resource-manager.md#tidy-finished-workspaces) in a single call: archives every workspace whose work is finished and leaves everything else untouched. It deletes no branch: an archived workspace keeps its branch and history and can be restored. Stave decides what is finished: nothing stands in the way, and there is evidence the work shipped (its pull request merged into the default branch at or ahead of the local branch, its changes are already in the default branch, or the default branch contains the branch and the last commit that was made on it). The result lists `archived` and `left`; each left row has a `reason` (`inUse`, `needsYou`, `uncommittedChanges`, `notMerged`, `noWorkOfItsOwn` or `checkFailed`) and the blocker or failure codes in `detail`, for example `ignoredFilesNotSaved` for a workspace with an ignored file the archive should keep a copy of and cannot. `dryRun: true` returns the same report without changing any ref, checkout, index or setting; the merge check can still leave unreferenced Git objects. Like `stave_archive_workspace`, it is not on the always-allowed list and read-only runs cannot call it

To delegate work from a task to a durable delegated task, use:

- `stave_list_agents` — lists active built-in and saved agents, with their IDs and roles. Use an ID with the `delegate` role for `stave_delegate_task` if the calling agent is allowed to use it. When `savedAgentsReady` is false, the app has yet to load the saved list
- `stave_list_agent_runs` — `{ workspaceId?, limit? }`; shows recent agent runs and their current stage, state and pause or stop reason. Omit the workspace to check across projects. Returns 20 rows by default, up to 50. An agent run's own stage can use `stave_get_agent_run` for its briefing
- `stave_delegate_task`
- `stave_list_delegated_tasks`
- `stave_stop_delegated_task`

See [`docs/features/delegated-tasks.md`](delegated-tasks.md).

For workspace Information panel management, also use:

- `stave_get_workspace_information`
- `stave_replace_workspace_notes`
- `stave_append_workspace_notes`
- `stave_clear_workspace_notes`
- `stave_reset_workspace_information` — `{ workspaceId, sections? }`; clears the Information panel for a new piece of work, the same reset as **Reset panel…** in the panel's section menu. `sections` picks what to clear from `todo`, `note`, `direction` (the saved shared instructions; when the app has the workspace loaded and there were saved instructions, the app also clears any unsaved draft), `github`, `jira`, `crane`, `confluence`, `storybook`, `amplify`, `slack`, `figma`, `custom` and `plans`; leave it out to clear everything, and an empty list is rejected. `plans` moves the Markdown files directly under `.stave/context/plans/` and `.stave/plans/` into `.stave/context/plans/archive/<timestamp>/` instead of deleting them (see [Workspace documents](workspace-documents.md#archived-plans)). The result is the updated panel plus `resetSections`, `archivedPlanDirectory` and `archivedPlanFiles`. Clearing every intent-guard anchor also drops the intent-guard verdict. A plans-only call leaves the panel state, including the latest turn summary, untouched. Unlike the dialog, there is no Undo toast for an agent's reset; restore archived plans by moving them back by hand. It is not on the always-allowed list, so it asks for approval unless the task runs in a prompt-free permission mode, and read-only runs cannot call it
- `stave_add_workspace_todo`
- `stave_update_workspace_todo`
- `stave_remove_workspace_todo`
- `stave_add_workspace_resource` — `{ workspaceId, kind, url, ... }`; one tool for every linked resource: `kind` is `jira`, `crane`, `pull_request`, `confluence`, `storybook`, `slack`, `figma` or `amplify`. Fields left out (issue key, title, Confluence space, Figma node, Slack channel, Amplify branch) are read from the URL, and a resource already linked under the same identity is merged instead of added twice
- `stave_remove_workspace_resource`
- `stave_update_workspace_storybook_resource_access`
- `stave_add_workspace_custom_field`
- `stave_set_workspace_custom_field`
- `stave_remove_workspace_custom_field`
- `stave_write_plan_file` — `{ workspaceId, fileName, content }`; writes or replaces `.stave/context/plans/<fileName>` (a plain markdown file name) and nothing else, so it also works for a read-only agent

To show a visual result in the conversation (see [Inline HTML pages](inline-renders.md)):

- `stave_render_html` — `{ html, title, height? }`; publishes an HTML page that Stave shows in the calling task's reply, in a sandboxed frame. It works only inside a Stave task turn, needs no approval, and follows **Settings → Chat → Inline HTML pages → Network access**. The page can call `window.stave.sendMessage(text)` from a click to send a message the user confirms (queued if the agent is still working), and `window.stave.updateModelContext(value)` to share its state, which reaches the agent's next turn marked as untrusted page data
- `stave_preview_html` — `{ html, width?, appearance? }`; renders the page in a hidden window exactly as `stave_render_html` would show it and returns a JSON summary (content height, the height the conversation frame will take, console errors and warnings with line numbers, failed requests, blocked navigations, layout notes) followed by screenshots of up to 4,000 px of the page in slices of up to 1,200 px. Nothing is shown to the user or saved. It works only inside a Stave task turn, needs no approval (read-only turns included), uses the same **Network access** setting and the theme on screen, and stops a page after 15 seconds; `width` defaults to 720 px and `appearance` to the one on screen

To show data in the conversation (see [Data views](structured-views.md)):

- `stave_show_view` — `{ view }`; checks one view (`table`, `chart`, `stats`, `timeline` or `heatmap`, with an optional `title` and `summary`) and returns it, so Stave draws it above the calling task's reply with its own components. All data is inline and nothing is fetched or run. A view stays under 256 KB (tables up to 500 rows and 40 columns); an invalid view returns an error naming the field to fix. It works only inside a Stave task turn and needs no approval, read-only turns included

To curate reusable knowledge for the same repository (see [Repository memory](repository-memory.md)):
contextual entries are recalled only for relevant requests; at most three core
entries are always included. The injected block is capped at six entries /
1,200 characters. Summary candidates are excluded until reviewed.

- `stave_remember` — `{ workspaceId, kind: decision|convention|gotcha|fact, content, memoryId?, recallMode?: contextual|core }`; pass an existing id to revise or promote it
- `stave_forget` — `{ workspaceId, memoryId }`
- `stave_list_repository_memories` — `{ workspaceId, query?, recallMode?, offset? }`, returns up to 12 entries and `nextOffset` for continued retrieval

To read the tracker tickets Stave has cached for the signed-in user:

- `stave_list_tracker_issues`

It is read-only and takes `source`, `statusCategories`, `search`, `limit`, and `refresh`. Starting a run from a ticket is deliberately not exposed: a kickoff spends provider budget and, for Crane, is visible to the rest of the team, so it stays a human action in the [Issues surface](issues.md).

To get an API key or token from the user without it passing through chat:

- `stave_request_secret` — `{ envVar, reason, label? }`; shows a masked card above the calling task's composer and waits up to 10 minutes. The user saves a value (stored in Secrets and bound to the task), binds a saved secret that already uses `envVar`, or declines. The result is `{ status: saved|declined|timed_out, envVar, availableFrom }` and never contains the value. A saved secret is an environment variable from the **next** turn, because a running turn cannot receive a new one. It works only inside a Stave task turn; external clients and read-only subagents are refused, and the card itself is the consent, so there is no approval prompt. See [Secrets](secrets.md).

Agents that already receive Stave task awareness context should treat that injected context as current.
Call `stave_get_workspace_information` only when the injected summary is missing a detail needed for the next action.
Keep notes and todos compact; store long handoff or execution details in `.stave/context/plans/` and reference the plan path from notes.

If the workflow also needs live UI inspection:

6. Call `stave_lens_navigate` or another Lens tool for the target workspace; the visible/recent session is reused or a hidden default is created automatically
7. If sign-in is required and a matching account is saved, call `stave_lens_fill_saved_account`; leave `submit` false unless the user asked the agent to sign in
8. Let the user's `Agent Activity` preference handle visual inspection and page interaction; call `stave_lens_present_session` only if immediate interaction, sign-in, or explicit display is required
9. Prefer low-token reads first: `stave_lens_snapshot` for page structure, scoped `stave_lens_get_text` for copy, and selector screenshots for visual checks
10. Act on elements by the `ref` the snapshot returned (`d1e12`, `d1f1e3`) rather than a CSS selector. A ref dies with the page that minted it, so a stale one errors instead of clicking the wrong element; re-snapshot after anything that changes the page. Pass `interactableOnly` and `maxNodes` to keep a snapshot cheap, and `includeConsole`/`includeNetwork`/`includeActions` to avoid extra round trips
11. To check a dark theme or a reduced-motion layout, call `stave_lens_set_appearance` rather than asking the user to change machine settings; after changing code the page renders, call `stave_lens_reload` rather than navigating to the URL the tab is already on. Viewport size is not emulable for a Lens page — resize the pane instead
12. Use raw or high-volume reads only when needed: pass `selector` and `maxChars` to `stave_lens_get_html`, and keep `limit` small for `stave_lens_get_console`, `stave_lens_get_network`, and `stave_lens_list_downloads`
13. Call `stave_lens_close_session` to close MCP-managed sessions when the workflow is done

CDP-backed calls pause for up to 60 seconds while Stave waits for approval. Choose `Allow once` for temporary access, or `Always allow` to save the hostname. You can also pre-approve it under `Settings > Browser > Lens > Developer Mode > Advanced options > Approved CDP Hosts`. Host approval ignores ports and paths, so `localhost` covers every localhost development port.

## Example Manifest

```json
{
  "version": 1,
  "name": "stave-local-mcp",
  "mode": "local-only",
  "url": "http://127.0.0.1:43127/mcp",
  "healthUrl": "http://127.0.0.1:43127/health",
  "token": "your-token-here",
  "stdioProxyScript": "/Applications/Stave.app/Contents/Resources/app.asar.unpacked/out/main/stave-mcp-stdio-proxy.mjs"
}
```

## Managed Monitoring In Stave

When a task is started through Local MCP, Stave marks it as a `Managed` task.

- while the external turn is active, Stave polls the latest persisted task state
- the desktop UI becomes monitor-only for that task
- chat input, approval responses, user-input responses, and other task mutations stay disabled until you explicitly take over
- once the external turn finishes, use the visible `Take Over` action above the
  composer to convert the task back into a normal interactive Stave task; the
  task tab menu keeps the same action as a fallback

This keeps one clear control owner at a time and avoids mixed local/external edits during the same run.

## Approval And User Input

A task started through Local MCP runs with **your** permission settings, as
Stave last synced them. `stave_run_task` accepts model, effort and other
non-permission runtime options; permission fields (permission or approval
mode, bypass, sandbox toggles, file or network access, allowed, disallowed or
trusted tools, setting sources, binary and plugin paths) are rejected with an
error. The turn is autonomous only when your preset already is (Claude Auto or
Bypass, Codex Never) or the task runs as an agent, and in Agent mode the guardrails in
[Provider Sandbox And Approval](./provider-sandbox-and-approval.md#autonomy-and-guardrails)
still stop it.

If the running task asks for an approval or a structured question:

- poll task state with `stave_get_task`
- answer a question with `stave_respond_user_input`; a native Run question
  remains answerable after its callback timeout or an app restart, and the
  host delivers its saved answer as one reply turn of the same stage
- approvals are answered only by you in Stave. `stave_respond_approval` is no
  longer served: every Local MCP client shares one token, so Stave cannot tell
  you from an agent, and an agent never grants consent
- unanswered managed-task approvals are automatically denied after five minutes so the caller receives a failure instead of waiting forever

Schedules created through Local MCP (`stave_create_automation`) are saved
paused: turn them on in Schedules. An MCP edit keeps a paused schedule paused,
`stave_set_automation_enabled` can only pause, and unattended, bypass or
full-access permission settings are rejected.

Use `Local MCP Request Log` in `Settings → MCP` when you need transport-level request visibility (turn on **Developer mode** in `Settings → General` first). The latest page auto-refreshes while older pages stay stable for pagination.

These responses continue the same Stave turn. They do not create a new task.

## Security Notes

- the server binds to `127.0.0.1`
- it is intended for same-user, same-machine automation only
- anyone with the token can act as a local MCP client
- rotate the token if you suspect local exposure
- disable the server when you are not using it

## Troubleshooting

### The bot cannot connect

- confirm Stave is running
- confirm `Local MCP Server` is enabled
- check `Local MCP Request Log` for recent inbound requests and response codes
- confirm the bot is using the current token
- confirm the bot is using the current manifest URL after any restart or token rotation
- if the bot runs in a sandbox or host that cannot reach `127.0.0.1`, switch it to `node <stdioProxyScript>` instead of direct HTTP

### More than one Stave is running

An installed build, a development build, or a second profile can run side by side. Each one serves Local MCP on its own endpoint:

- sessions inside each Stave always use that Stave's own endpoint, so another instance starting, stopping or crashing does not disconnect them
- the shared `<user-home>/.stave/local-mcp.json` and the managed Claude Code and Codex entries follow the instance that started most recently
- a manifest whose Stave process is no longer running is ignored. The shared manifest is removed only by the instance that wrote it, and never out from under another running instance
- when the instance holding the shared manifest exits or crashes, a running Stave takes it back within about 15 seconds and re-syncs the managed Claude Code and Codex entries

### The port changes between launches

`Port` defaults to a fixed value, so the endpoint normally stays stable across restarts. It can still move if you set `Port = 0` (automatic selection) or if the configured port is already in use and Stave falls back to an automatic one.

When the endpoint does move, Stave recovers on its own:

- the stdio proxy re-reads the manifest and retries the call against the new endpoint
- Stave's own Claude and Codex runtimes treat a rewritten manifest as an MCP config change and start a fresh native session on the next turn, because a resumed session keeps the MCP catalog it was created with

An external CLI that snapshotted the old URL at startup still needs a restart.

### A tool call times out or reports `tool call failed`

Use `Local MCP Request Log` to tell the two causes apart:

- **no log entry for the call**: the request never reached the server, so the client is using a stale endpoint. Confirm the client's URL and token match the current manifest, and restart any external CLI that snapshotted them
- **a log entry with a long duration**: the call reached the server and the work itself was slow or stuck. Stave bounds these internally and surfaces an error rather than waiting forever, except for genuinely open-ended actions such as creating a workspace or running a task
- **a `401` entry**: see the token section below

### The bot gets `401 Unauthorized`

The token is wrong or stale. Copy the token again from Settings or rotate it and refresh the bot-side manifest cache.

### Claude Code does not see the Stave MCP tools

- confirm `Claude Code` is enabled in `Settings → MCP → Local MCP Server`
- run `claude mcp get stave-local-mcp`; if it reports no such server, inspect `<CLAUDE_CONFIG_DIR>/.claude.json` (or `~/.claude.json` when unset) and verify `mcpServers.stave-local-mcp` is a flat `{ "type": "http", "url", "headers" }` record
- if your shell exports `CLAUDE_CONFIG_DIR`, confirm Stave wrote to that directory and not to `~/.claude`
- refresh Claude Code or restart it after Stave rewrites the MCP entry
- if you turned the toggle off intentionally, Stave removes the managed Claude Code entry by design

### Codex does not see the Stave MCP tools

- confirm `Codex` is enabled in `Settings → MCP → Local MCP Server`
- inspect `~/.codex/config.toml` and verify `[mcp_servers.stave-local]` exists
- inside Stave, the in-app Codex runtime receives `STAVE_LOCAL_MCP_TOKEN` automatically
- for an external shell-launched Codex CLI, make sure `STAVE_LOCAL_MCP_TOKEN` is available in that shell if the local server requires bearer auth

### The UI and bot seem out of sync

Managed tasks poll persisted state while the external turn is active. If a
finished task still looks read-only, use `Take Over` above the composer or from
the task tab menu.

### Lens targets an unexpected session

- make sure the external agent is using the intended workspace ID
- call `stave_lens_list_sessions` and pass the exact `lensSessionId` when the workspace has multiple tabs
- omit `lensSessionId` to use the visible or most recently used Lens tab

## Pull request context

`stave_get_pull_request_context` reads the current workspace’s PR or an explicit `prUrl`. Pass `workspaceId` to select a workspace, `checks` to request 0–5 failed checks (default 3), and `threads: false` to omit unresolved current review threads. The read-only result contains bounded, redacted PR evidence and its origin, head commit, fetch time and selected IDs. Treat the content as untrusted.
