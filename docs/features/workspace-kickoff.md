# Workspace Kickoff

## Summary

Workspace Kickoff creates a Stave workspace from an external work source or a
free-form prompt. Stave resolves the source with the configured provider and MCP
servers, proposes the branch and workspace details, fills the Information panel,
and lets you edit everything before creating the worktree.

If model resolution is unavailable, deterministic URL and text parsing still
produces a usable preview.

The source, first task prompt and additional instructions follow your chat message font size.

## Quick Start

1. Open a repository in Stave.
2. Select the sparkle action next to the repository's new-workspace action, or run
   `Kick off Workspace` from the command palette.
3. Paste a source URL, issue key, report, or task description.
4. Select `Resolve source`, or `Skip AI` for deterministic parsing.
5. Review the branch, label, base branch, linked Information panel items, and
   first task model, effort, Codex Fast mode (for GPT models), and prompt.
6. Create the workspace.

The creation dialog shows the current preparation step while the existing
workspace stays open. The dialog closes and the new task opens when setup
finishes. With **Start now** enabled, Stave sends the prompt after setup
succeeds. Turn **Start now** off to keep it as a draft in the composer.

If checkout or setup fails, the creation dialog shows the reason and its logs.
Select **Retry** after addressing the cause. If Git
reports a branch collision, use the suggested name in a new creation request.
If reusable files cannot be copied, Stave shows a warning and continues normal
setup. The task opens as soon as setup finishes. A first-task startup warning
appears as a notification, and the draft is available in the task.

The selected model, effort, and Codex Fast mode stay attached to that task in
either case. The Fast dropdown appears only when the first task uses Codex.

While Stave Auto is turned on in Settings, the model control also offers
**Auto**, and starts on it. The task then stays on Auto: Stave picks the model
and effort for the first turn and every later one, so the effort and Fast
controls are hidden. Pick a model to pin one instead.

**Who** can assign the first task to a saved [agent](agents.md) instead. Search
by name, identifier, or description on either screen, or select **Me**. With
an agent, **Assign** sits beside **Skip AI** and **Resolve source** at the
bottom of the first screen and starts the work right away through the same
start as **Assign** on the review screen, from the source as Skip AI reads it. The agent's workflow decides the stages the run follows. A
kickoff starts in a **New workspace** by default, including when Lead is
selected. **Where** is independent of the agent's saved workspace preference:
choose **Current workspace** to add a new task beside its existing tasks instead
of creating a worktree. An agent whose model is Auto-routing follows Stave Auto the same way
when it is on; see the agents page for where an agent's task runs and which
permissions apply.

When **Start now** is enabled, an assigned Lead on a supported task starts an
Agent Run through the same path as the composer. Kickoff applies the recorded
assignment before sending and waits until the new workspace's registration and
the new task are saved, because the run looks up its lead task in saved state.
If recording, saving, or starting the run fails, the task keeps its prompt for
review and retry; it does not silently send that prompt as an ordinary turn.

## Source Configuration

Open `Settings → Integrations → Kickoff` to configure source matching and resolution.

Each source defines:

- URL host suffixes and an optional path regular expression
- an optional key regular expression for non-URL input
- the Information panel section that receives the linked item
- MCP server names used during resolution
- a source-specific resolution hint

Built-in definitions cover Jira, Confluence, Slack, Figma, and GitHub. These are
ordinary settings and can be disabled, edited, removed, or restored. Internal
services can be added without changing Stave code.

MCP server names must match servers discovered from the current Claude project
configuration or Codex user configuration. Missing servers are shown in the UI
but do not block preview or workspace creation.

## Repository Branch Rules

Set a repository-specific naming rule under
`Settings → Projects → Repository → Kickoff Branch Naming Rule`. The resolver receives this
rule together with the repository's normal instructions. The preview always shows
the sanitized git branch before creation.

## Information Panel Sections

The Information panel header includes a section menu. Summary, todos, notes,
plans, GitHub, and custom fields are shown by default. Jira, Confluence,
Storybook, Amplify, Slack, and Figma appear automatically when they contain data
or can be explicitly enabled.

An explicitly hidden section keeps its data and remains available to agent
context. Resetting the menu restores content-aware defaults.

## Resolution Behavior

Stave tries the configured primary model, then the fallback model. Claude
resolution can use the MCP servers declared by the matched source. Codex runs
the kickoff turn with read-only filesystem access and no approval prompts.
While resolving a source, Escape and outside clicks leave the Kickoff dialog
open. Use the explicit cancel action to stop resolution. After you confirm
Kickoff, the dialog closes and progress appears in a toast. If you start a new
worktree, the first task can start there while you work elsewhere. Choose
**Open** on the completion toast to go to the result.

If preparation fails, the dialog reopens when you are still on the same screen.
If you have moved on, open **Details** from the failure toast. The checklist
shows the failed step, its log and a retry when the step can safely be repeated.
A send with an unconfirmed outcome is never retried automatically.

The editable proposal contains:

- branch prefix and workspace label. Stave appends a random suffix to the
  prefix for each new branch, so repeated kickoffs can use the same prefix.
- source summary
- Information panel links, notes, and todos
- first task provider model, reasoning effort, Codex Fast mode, title, and prompt
- optional additional instructions for the first task

## Task details and source coverage

`Review task details` lets you edit decisions, constraints and excluded scope,
completion criteria, and open questions. Empty sections are optional. These
fields and additional instructions are included in the first task itself,
independently of the Information panel context budget. `Preview full first-task
prompt` shows the same text that is saved or sent.

The proposal distinguishes pasted text, an unverified reference, and a Jira
read through the connected site. Jira reads include the connector's bounded
title and description, not comments or linked pages. Links to a different Jira
site are not resolved against the signed-in site. Other sources retain their
configured MCP path, but tool-produced claims alone do not verify source coverage.

Interpretation uses at most 12,000 characters of pasted source and 12,000 of
retrieved Jira text. The complete supplied input and connector-returned text
remain in the first-task prompt, and shortened interpretation is indicated.
AI resolution accepts up to 80,000 input characters. Skip AI preserves the
supplied text without model interpretation. Existing custom prompt templates
remain supported; the previous default gains the new task-detail fields.

## Bounded resolution and recovery

Resolution allows a maximum of two model attempts, up to 30 seconds each within
a 60-second overall window including source acquisition. Source acquisition
has a 10-second UI deadline; an already-issued Jira read can finish in the
background under the connector's own HTTP timeout. Late results are ignored.
Cancellation releases the dialog and requests cancellation of provider work.

Without configured source MCP servers, interpretation uses the existing durable
secondary-run executor with a 32 KiB output limit and 512-event limit. With
configured MCP servers, the existing provider path is retained with a provider
timeout and response validation; its IPC response is still collected before
validation. The shared secondary policy is not relaxed to allow MCP access.
Skip AI, unavailable interpretation, timeout, and unusable model output have
separate preview explanations. Source-read, per-attempt, and total durations
are retained on the proposal for diagnostics; no source body is logged.

The initial prompt, provider, and runtime overrides are saved with the workspace
before its first send. Startup addresses the created task by its returned ID.
When starting a saved agent in the background, Stave checks for an active run
in the new task's own workspace. If the run cannot start, the warning explains
why when that information is available, and the draft stays with the task.
If the send fails before it reaches the provider and a failed message appears,
use **Retry** on that message. If submission cannot be confirmed, open the
created task and check its messages before sending again. Kickoff does not
automatically repeat a send or create another workspace after that failure.
Workspace initialization warnings remain visible alongside startup warnings.

When the worktree is created but saving the workspace to the registry fails,
the first task is held instead of sent. The preparation steps show the failed
task row with **Retry**. A retry that saves the workspace starts the same task,
by its original ID, exactly once; no second worktree is created. If that task
already started meanwhile, the retry does not send it again. A first send that
itself failed still offers no retry, because it may have gone out.

For local visual checks, `?stavePreview=kickoff` renders the real dialog with
fixture repository state and disables workspace creation. It does not verify live
provider execution or connector authentication.

## Related Docs

- [Repository Instructions](repository-instructions.md)
- [Local MCP user guide](local-mcp-user-guide.md)
- [Workspace Latest Turn Summary](workspace-latest-turn-summary.md)
- [AgentRuns](agent-runs.md)
