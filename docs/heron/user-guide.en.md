---
locale: en
title: Stave User Guide
product: Stave
brandSub: Guide
versionLabel: v1
status: Current · Stave 0.36.1
statusTone: current
captured: 2026-11-09
updated: 2026-11-23
recorder: jacob.kim
footer: Stave User Guide v1 · Stave 0.36.1 · Source in the repository's docs/heron, screenshots in docs/screenshots/guide.
---

@page start | Getting started | Stave at a glance | guide
@lead Stave is a Mac desktop AI coding workspace for Claude Code, Codex, Cursor Agent, Kiro CLI and OpenCode in one window. Each repository is split into workspaces (git worktrees); inside a workspace you open tasks (conversations), hand work to an AI and review the result.

```meta
Audience | Developers new to Stave | From installing to handing a goal to an agent
Version | Stave 0.36.1 | the 0.36.1 release
Screens | Captures with synthetic data | English UI, in the repository's `docs/screenshots/guide/en`
UI language | English (default) and Korean | Change it in Settings > General > Language
```

## What this guide covers

```cards
Install | Install and first setup | Install the app and sign in to an AI CLI. | #install
Concepts | Core concepts | See how repositories, workspaces, tasks and turns relate. | #concepts
Work | Everyday flow | Open a task, approve, review, and get to a PR. | #everyday
Hand off | Agents and runs | Hand a goal to an agent and walk away. | #agents
Automate | Schedules and Bridge | Start work on a schedule and see only what needs you. | #automation
Tools | Workspace tools | Use the terminal, command palette, Lens and Information panel. | #tools
```

## The window

Heron documents cannot embed images, so each section's **Screens** link opens the screenshot on GitHub.
Screens: [Whole window](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/overview.png)

```diagram architecture "Regions of the Stave window"
box sidebar 1,1 | Sidebar | Repositories and workspaces | Tars · Bridge · Agents · AI usage · Activity
box topbar 2,1 | Top bar | Path · branch · Create PR | Go to file · Schedules · Notifications
box center 2,2 primary | Work area | Task · terminal · Lens tabs | Composer at the bottom
box rail 3,2 | Right panels | Explorer · Source Control · Information | Skills · Runner · Task · Scratch
edge sidebar -> center : pick a workspace
edge topbar -> center dashed : navigate and PR
edge rail -> center dashed : context and tools
@caption A conceptual layout of the window regions. See the whole-window screenshot for the real placement.
```

| Region       | What is there                                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Sidebar      | **Tars**, **Bridge**, **Agents**, **AI usage** and **Activity** at the top; repositories and workspaces below. The list has two views: **Repositories** and **Radar** |
| Top bar      | Workspace path and branch, **Commit graph**, **Create PR**, go to file (Cmd/Ctrl+P), Bridge, Issues, Schedules, Standalone CLI, notifications, app update |
| Work area    | Tasks (conversations), terminals, CLI sessions, editors and Lens open as tabs. The composer for writing messages sits under a task tab |
| Right panels | **Explorer**, **Source Control**, **Information**, **Skills**, **Runner**, **Task**, **Scratch**, Lens and **Terminal** buttons. They stay disabled until a repository is open |
| Status bar   | Account and usage per provider                                                                                                        |

@page install | Getting started | Install and first setup | guide
@lead Install the app with GitHub CLI, sign in to the AI CLIs you want in a terminal, then open a repository in the app. Check the permission preset once at the start.

```pipeline "First setup"
Install | Run the install script with GitHub CLI.
Sign in | Sign in to the AI CLIs you want in a terminal.
! Check accounts | See readiness in Settings > Accounts > Getting started.
Open a repository | Register a local git repository with Open a repository on the first screen.
Pick permissions | Choose a Mode Preset in Settings > Providers.
```

## 1. Install the app

```bash
brew install gh
gh auth login
gh api -H 'Accept: application/vnd.github.v3.raw+json' repos/sendbird/stave/contents/scripts/install-latest-release.sh | bash
```

The install script downloads `Stave-macOS.zip` from the latest release, installs it in `~/Applications` (or `/Applications`) and opens the app.
If you hit an SSO or scope error, run `gh auth refresh -h github.com -s repo,read:org` and install again.
Full install guide: https://github.com/sendbird/stave/blob/main/docs/install-guide.md

When a new version is out, the top bar shows **App update**; **Install & Restart** switches to it in place.

## 2. Install and sign in to an AI CLI

Stave runs the CLIs installed on your computer with your own sign-in. Install and sign in to at least one.

| Provider     | Sign-in command       | Note                                             |
| ------------ | --------------------- | ------------------------------------------------ |
| Claude Code  | `claude auth login`   | Install: `npm install -g @anthropic-ai/claude-code` |
| Codex        | `codex login`         | Install: `npm install -g @openai/codex`          |
| Cursor Agent | `agent login`         | Its Settings tab appears once installed and signed in |
| Kiro CLI     | `kiro-cli login`      | Its Settings tab appears once installed and signed in |
| OpenCode     | `opencode auth login` | Its Settings tab appears once installed          |

For Claude and Codex you can add more accounts or connect an API gateway in **Settings > Accounts**.

## 3. First setup in the app

1. On the first screen, select **Open a repository** and pick a local git repository folder.
2. If no provider can take a turn yet, the first screen shows **Getting started** and **Open Accounts**. Follow the steps in **Settings > Accounts > Getting started** (install a provider CLI, sign in, add another account, connect a gateway, pick a model). Adding an account and connecting a gateway are optional.
3. Pick Korean in **Settings > General > Language** if you prefer.
4. Check the permission preset in **Settings > Providers**. Read [Permissions and safety](#safety) first.

If macOS asks for Desktop, Documents or Downloads access, allow it once.

## Settings map

Open Settings with Cmd/Ctrl+,.
Screens: [Settings > Providers](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/settings-providers.png)

| Group    | Pages                                                                   | What you do there                                                                |
| -------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| App      | General, Appearance, Chat, Editor & Terminal, Keyboard & Commands, Browser | Language, theme, chat display and conversation width, shortcuts, Lens and `@web` scope |
| Projects | Projects (Repository, Runner, Memory)                          | Repository instructions, post-create command, saved commands and processes, repository memory |
| Agents   | Accounts, Providers, Models, Presets & Macros, Prompts & Skills, MCP, Integrations, Secrets | Sign-in accounts, permission presets, default models and Auto, skills, MCP servers, Jira and Crane, secrets |
| System   | Developer (Developer mode only), Changelog                              | Diagnostics and release notes                                                    |

In **Settings > MCP > Shared with all providers**, add a stdio or Streamable HTTP server or use **Import from…** to copy selected servers from Claude, Codex, Cursor, or VS Code. Stave encrypts connection data with the OS keychain. Enable, disable, or remove a server for new sessions. The last session status shows whether each provider received the server or skipped it because a native server has the same name. Set up OAuth through the provider's own controls.

In **Settings > Accounts**, a Claude account's **Check connections for [account]** shows connected MCP servers, servers that need sign-in on that account, and connection failures. It sends no model prompt. Connected names and the check time are remembered for up to 12 hours, including after restart. The list uses saved configuration when there is no recent check.

**Cross-account MCP for Codex** is an app-wide option and starts off. Turn on **Let Codex tasks use MCP servers from a Claude account**, then choose the Claude account (initially **System default**). The list shows the additional servers Codex can use through that account. After an account subagent answers, it stays open for follow-up for up to 24 hours.

For a Personal Claude task, turn on **Hand MCP work to another account when this one cannot do it** on that account. With **Local MCP Server** on, ask for a specific MCP step through **System default** or another signed-in Claude account. Codex uses the Claude account selected in its settings. You can name a server that has not appeared in the list and request a specific Claude model for the step. The child uses Sonnet by default and returns the result to the parent task. Retries and follow-ups require delegation to the original account to still be allowed.

@page concepts | Concepts | Core concepts | concept
@lead Everything in Stave nests as repository → workspace → task → turn. Once these four words are clear, you can see where every other feature attaches.

```diagram architecture "From repository to turn"
box repo 1,1 primary | Repository | A registered local git folder | Register as many as you need
box ws 2,1 primary | Workspace | git worktree + one branch | One Default + as many as needed
box task 3,1 primary | Task | One conversation | Many per workspace
box turn 4,1 primary | Turn | One request and its response | Many per task
box info 2,2 | Information panel | Notes · todos · links · documents | One per workspace
box provider 4,2 | Provider and model | Claude · Codex · Cursor · Kiro · OpenCode | Picked per turn
edge repo -> ws main : contains
edge ws -> task main : contains
edge task -> turn main : accumulates
edge info -> task dashed : context
edge provider -> turn dashed : runs
@caption A conceptual diagram of the relationships, based on the app's data model.
```

## The four basic units

| Unit       | What it is                              | Worth knowing                                                                                                              |
| ---------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Repository | A local git folder registered in the sidebar | In Settings, the **Projects** page holds repository settings                                                          |
| Workspace  | A dedicated git worktree bound to one branch | Each repository has one **Default** workspace at the repository root; others are created under `<repo>/.stave/workspaces/` |
| Task       | One conversation inside a workspace     | Closing its tab does not archive it; archive with **Archive** in the tab menu. You can switch providers mid-task          |
| Turn       | One response to one request             | Tool calls, approval requests and questions happen inside a turn. Messages sent while a turn runs wait in the queue       |

When you switch back, Stave can send the returning session an excerpt of the messages it missed, up to 12,000 characters. For the saved session, Stave can look up the text of up to 72 earlier messages when there is room in that budget. This lookup skips tool output and other message parts. A different known session uses the currently loaded conversation.

The default workspace label and branch share one line in the sidebar (`Default · main`); long branches truncate, and the dot is hidden when there is no branch. Hover the leading status mark to read its meaning. Screen readers announce that status with the workspace name.

## Why split work into workspaces

You can work directly in the Default workspace.
But a workspace per piece of work keeps branches and files apart, so several AI tasks can run at once without overwriting each other's changes.
When the work is done and the PR is merged, archive the workspace and, if you like, delete its branch too.

## Related concepts

| Concept             | Attached to | Description                                                                                                                       |
| ------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Information panel   | Workspace   | Shared instructions, summary, todos, notes, memory, documents, PR, Jira, Slack and Figma links, custom fields. What you write here reaches this workspace's tasks as context |
| Workspace documents | Workspace   | Plans and reports that agents write and revise, stored in `.stave/context/plans/` with every revision recorded                    |
| Task panel          | Task        | One screen: state, what you need to do, result, conditions still open, then tabs (Overview, Outputs, Activity) |
| Agent               | Whole app   | A saved worker with instructions, model, permissions and stages. Assigning one to a task starts a run                             |
| Bridge          | Whole app   | Where everything that needs you, across all workspaces, comes together                                                            |
| Schedule            | Repository or task | Starts a new task, or wakes an existing one, at a set time                                                                 |

@page everyday | Working | Everyday flow | guide
@lead Create a workspace, open a task and send a request, check approvals and changes, then create a PR.

```pipeline "The flow of one task"
Workspace | Create a branch with New workspace on the repository row.
Task | Open a new task and pick a model.
Request | Send what to do together with what done looks like.
! Approve | Allow or deny when the AI wants a tool that needs permission.
Review | Check the changes in Source Control and Review mode.
PR | Open it with Create PR in the top bar.
```

## 1. Create a workspace

In **Repositories**, open a workspace’s **⋮** or right-click menu and choose
**Pin workspace**. The workspace moves to the top of its repository, and
repositories with a pinned workspace move above the others. On the collapsed
icon rail, pinned workspaces appear first across repositories. Pins stay
after a restart. Choose **Unpin workspace** to return the item to its regular
order. Reordering pinned rows keeps their regular positions. Archiving a
workspace clears its pin. Radar still sorts by attention.

Hover a repository row in the sidebar for **New workspace**, **Kick off workspace** and the **⋯** menu. Open **Repository settings** from **⋯** or from the row's right-click menu.
In the **New workspace** dialog, enter the **Workspace Branch Prefix** and the optional **Workspace Label**, then pick how to create it.
Screens: [New workspace](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/new-workspace.png)

| Method                     | What it does                                                                     |
| -------------------------- | -------------------------------------------------------------------------------- |
| Create From Branch (default) | Search and pick a base branch, then create the worktree from it               |
| Create Clean Workspace     | Create a new isolated worktree with a fresh branch                               |
| Link Existing Worktree     | Symlink a worktree that lives elsewhere into `.stave/workspaces/` and keep its branch |
| Open From Pull Request | Open a GitHub PR from this repository using its URL or a number such as `#123` |

The PR head determines the default workspace branch name. PR checkout runs in the **Create worktree** step. The PR appears in Information and in the PR status control. Pushing from fork PR workspaces is disabled. Run setup commands manually after reviewing the code.

Confirm creation to close the dialog and follow checkout, file reuse, setup and first-task progress in a toast. You can keep working in the current workspace or switch to another one. Choose **Open** on the completion toast to enter the new workspace.

For a newly created branch, Stave adds a random suffix to the prefix you enter. You can use the same prefix for several workspaces. Linked worktrees keep their branch. PR checkouts use the PR head or the exact local branch name you provide.

If preparation fails while you remain on the same screen, the dialog reopens at the failed step. If you moved on, choose **Details** from the failure toast. Use **Open logs** to see the error and **Retry** after fixing it. The workspace’s own page also keeps the failed setup details.
Screens: [Workspace creation progress](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/workspace-creation-progress.png)

A **Post-Create Command** (for example `bun install`) runs right after creation.
Before setup runs, new worktrees can reuse ignored `node_modules` (including package workspaces) and `.venv` from the source checkout on macOS and Linux. A root `.worktreeinclude` replaces these defaults with gitignore-style allowlist rules; environment and credential files require explicit inclusion. Copying is limited to 30 seconds; failures or timeouts show a short notice, then normal setup continues. Setup still checks dependency compatibility.

### Start from a kickoff

To start from existing material such as a Jira issue, a PR or a report, use **Kick off workspace**.
Paste a link or a description and select **Resolve source**: Stave reads it and proposes the branch, label, Information panel links, and the first task's model and prompt. Edit anything before creating.
**Skip AI** proposes the same from the link and text alone, without an AI.
In **Who**, pick **Me** or a saved agent. In **Where**, pick a new workspace or the **Current workspace**. Confirm Kickoff to close the dialog and follow preparation in a toast. With **Start now** on, Stave sends the prompt in its assigned workspace after setup. Turn **Start now** off to keep it as a draft. Choose **Open** on the completion toast to see the task.

If the workspace is created but saving it to the list fails, the first prompt is held. The preparation steps show the failed row with **Retry**; once a retry saves it, the same task sends its first prompt once. If that prompt already started meanwhile, it is not sent again.

If an agent run cannot start, open the task from the warning to review its saved draft. If a failed message appears in the conversation, you can retry it there.

Screens: [Kick off workspace](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/kickoff.png)

## 2. Open a task and send a request

1. Press Cmd/Ctrl+N, or select **New Task** in an empty workspace.
2. In the model button under the composer (**Select model**, Alt+P), pick the provider, model and effort. With **Stave Auto**, Stave picks the model to match the request's difficulty. When Auto uses local rules, asking how code review works counts as research, while asking to review a diff counts as a review. The model button shows the model and effort recorded for the turn, including when an Agent Run continues automatically or you steer the running turn.
   When you pick a model instead of Auto, a line under the model list reads “<model> pinned from now · until you switch to Auto · helpers pick their model when they run”. The kickoff dialog shows the same line under the first task's model. While Auto is selected, no line appears, because the model is not decided in advance.
3. Write what to do and what done looks like. Example: "Return to the original page after login, and add a passing redirect test."
4. Select **Send**.

Model names have their own line. Details and compatibility notices wrap beside
the published token prices, when available.

Screens: [Select model](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/model-picker.png)

The composer has four trigger characters.

| Key | What it does                                   |
| --- | ---------------------------------------------- |
| `/` | Commands (for example `/aside` for a side question) |
| `$` | Attach a skill to this message                 |
| `!` | Run a saved macro                              |
| `@` | Reference a task, an Information item or a file |

## 3. While a turn runs

Five lines indicate thinking. During search, file reads, edits and commands, the icon repeats a short movement. A blocking question or approval pauses the movement. With reduced motion, read the status text next to the static icon. Expand the steps to revisit progress messages. The final answer stays outside the folded history.

```sequence "What happens in one turn"
participant U You | composer
participant S Stave | desktop app
participant P Provider | Claude Code · Codex and others
U -> S: Send a request | with instructions and context
S -> P: Start the turn
P => S: Thinking · tool calls · reply
P -> S: Approval request | a tool that needs permission
S -> U: Show the approval row
U --> S: Allow once · Always allow · Deny
S --> P: Pass the decision
P => S: Continue
P --> S: Turn ends
S --> U: Reply · changed files · summary
@caption A simplified turn. The approval step may not appear, depending on the permission preset.
```

**Reading and composing**: code blocks without a language have no syntax colors. In a finished reply, a table of plain text sorts when you select a column header and gets a **Filter rows** field past 10 rows; `$…$`, `$$` blocks and `math` fences are typeset as math; `json` fences show a folding tree with **Show code**; and `ansi`, `console`, `terminal` and `output` fences show terminal colors. The composer follows the conversation reading size. Side chat answers, run prompts and quoted answers in panels follow your message and code sizes. The minimal composer scales its monospace text and caret together.

**Task header** shows **Approval**, **Question**, **Needs you**, **Problem**, **Working**, **Done · unseen**, or **Idle**. Select **Approval**, **Question**, **Needs you** or **Problem** to jump to the waiting request, failed turn, Agent Run, or Tars decision or report. The header works in Review too. Approvals and delegated requests open in the composer, and stage sign-offs open the stage in Review. Use the PR status control for check failures, conflicts and requested changes.

**Approvals**: when the AI wants a tool that needs permission, a row with **Allow once**, **Always allow** and **Deny** appears above the composer. **Always allow** shows on every approval surface whenever the grant can be kept: by the provider itself, or as an entry in your trusted approvals. A saved Bash approval covers this command and added plain arguments. The row shows a risk the request reports, such as **Network access**. Its disclosure names a subagent that asked and adds **guide instead** and **Deny & guide**. Typing while an approval waits turns the send button into **Decline and steer**. Cmd/Ctrl+Enter allows the request once on the row, in an approval card and in Bridge and notification rows; a plain Enter never allows it, and Esc never denies it. If the provider does not confirm a sent decision within about 30 seconds while the request is still waiting, the row says **Couldn't confirm delivery** and offers the decisions again. A request nobody answers is denied automatically after a time limit, and the card and the row's disclosure say when (**Auto-denies at 16:24 if nobody answers**). After **Always allow**, the answered card shows **Trusted: <entry> · Remove**, and **Remove** takes the entry back out.

If the command ends with an ellipsis, expand the row before deciding. The arguments wrap inside the details area. Scroll there to read the last line.

Screens: [Approval request](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/approval.png)

**Reading a turn** — Enable interim messages to keep progress updates above a finished answer while tool history stays folded. Open the history to see each update in context. The plan above the composer opens with every step and a single progress count. You can collapse it independently. Open **Activity** in the Task panel for changes, verification and usage. The conversation percentage matches the composer for the same task and provider. The current account allowance and reset time are separate.

**Progress line**: while a turn runs, the line above its steps shows only the step in progress (for example **Reading search.ts**). Before a step is available, it shows **Thinking**. The activity icon is a 5×5 grid that stays still when reduced motion is on. The elapsed time remains in the message footer. Once the turn ends it becomes the turn's title. A turn that searched or fetched the web ends with **Sources** and a count under the answer; open it to list each page once.

Codex tool durations use the start and finish times reported by the server when available. If Claude reports a disk space or quota problem, a warning below the answer says whether messages, settings or both may be missing. The warning stays visible when you collapse the turn history. Free up space before resuming. A successful answer can still be incomplete in Claude’s saved history.

Thinking bodies render Markdown, including bold text, lists and code, both while running and after completion. Tool arguments, output and command lines have a copy icon; a check mark confirms success, and a failed copy reports an error. Completed command details show the reported exit code or **Exit unknown**. Select **Copy output** to copy the command’s output.

Tool output, reasoning, and folded tool groups load their bodies on first open and keep them after closing. Open a body before using browser find or printing its contents.

**Questions**: when the AI asks a question with choices, the number keys pick an option. A Claude option can carry a preview, such as a code snippet; it shows under the options while that option has focus or the pointer. Its space stays reserved while you browse, including choices without a preview, so the question and choices stay in place. While you answer an open question, incoming turn events preserve your text and choices. A new request starts with its own answers. Once you answer, the question folds to one line under the reply that names your answer (**Question · Density: Compact · Answered**); select the line to see the original question with every option and your picks marked.

**Quiet turns**: a running tool, provider retry or background task can keep a quiet turn open. Stave warns after 20 minutes without updates and stops it after 60 minutes of silence. If the provider reports no activity, Stave offers to continue from a new message after five minutes and stops the turn after 20 minutes. It keeps waiting while an approval or blocking question needs your answer. Open an earlier turn in the Task panel to see the decision and its reason.

**Silent turns in a Run**: a turn that a Run or a delegated Agent started is also watched with no window open. After 5 minutes without a first response, or 10 minutes of silence while it runs, Stave nudges the agent once in its own conversation. After 5 more silent minutes it stops the turn and starts it again with the same instruction. After two restarts that stay silent, the stage becomes **Stuck** with **No response from the agent** (or **from the helper**), and you can use **Retry stage** or **Stop run**. Time is not counted while a tool runs, an approval or question waits, or the Run is paused or at a usage limit.

Pasted files and images finish loading in the original task draft when you switch tasks or workspaces in this window. Return to that task to check them before sending.

**Drafts and recent models** beside the paperclip holds one draft per task until the window closes. Restore it into an empty composer or swap the two drafts, including attachments and staged comments. The menu also recalls up to three model and effort combinations for the current account in this window. A missing model or effort stays unavailable.

Switching tasks preserves the selection and recent undo history for up to 12 nonempty drafts of 32,000 characters or fewer in the current window. The latest typing is included when the app saves on normal quit. The undo stack and the set-aside draft do not survive a restart.

Use **Quote** on a reply to stage a selected passage or the whole reply. Repeat to collect excerpts in order, then remove individual entries or send them with your correction. On a supported child task, use the side-question action to preview and edit the quote before sending. On the conversation rail, mark a turn, step through marks or return to the previous turn. Marks last while the rail is open.

**Queue**: messages sent while a turn runs wait on the shelf above the composer. When the turn finishes, the next queued message sends in the original task, even if you have switched to another task, workspace, or project. Stave can also send it when a workspace refresh recovers the completed turn and its reply. Each has **Steer** (fold it into the running turn), **Send**, **Edit** and **Delete**; **Clear all** empties the shelf. A queue restored after a restart waits until you select **Resume**. Select **Stop** to stop the turn.

**Transcript**: messages you send back to back, such as steers, stack together with one note under the last (**Steered into active turn · 3**); hover any of them for its own copy and time actions. When a reply ran on a different provider, model or effort than the reply before it, a line above it names the change (**Claude Sonnet 4.6 · Medium → Claude Opus 4.8 · High**).

Use **Next loaded restore point** in a turn preview to visit saved snapshots. The combined restore option tells you how many turns will be removed. After restart, retry a blocked continuation manually. Retry a failed outgoing message on its bubble.

**Restore files from a turn**: **Mark as accepted** and **Mark as rejected** on a changed-file card record your review decision. To undo file edits, open a completed response's actions and choose **Restore files to before this turn**. **Keep conversation, restore files** preserves the messages. The combined restore option appears only when conversation rollback is supported; otherwise, use **Fork here** to continue from that point. The host saves tracked, staged and untracked files before each user turn, excluding ignored files and the worktrees under `.stave/workspaces/`. Capture leaves your branch, index and files unchanged. Unchanged states reuse a snapshot; the default retention is 50 snapshots per task and is configurable. If saving fails, the turn still runs and shows **No snapshot for this turn** with the reason instead of the restore button. A restore changes only the files that differ, keeps their permissions, and stops before changing anything when something is in the way. It first saves the current files, and **Undo restore** brings them back. Restoration is blocked while this task runs, while another running task shares its worktree, while a terminal in the worktree runs a command, or when files may have changed after the turn. The action explains the reason. Claude conversations from before this feature keep **Preview Claude file rewind** on each user message.

**Return a fork's result**: in a fork, choose **Send result to original** after its final answer. The original task's composer opens with the answer as a quote and a link to the fork. The fork is attached as task context so its details are available when you send. Review the draft before sending; returning a result never sends it automatically. The parent link is saved across restarts.

**Usage limits**: when a provider hits its usage limit, a usage-limit line appears on the shelf. **Resume at reset** continues automatically when the limit resets; **Resume now** tries again right away. Stave saves the pause and schedule across restarts. If a crash leaves delivery uncertain, Stave keeps the remaining queue idle for you to review.

**Restart recovery**: in **Settings > General > Desktop Notifications**, **After a restart, continue interrupted work** offers **Ask** (default), **Automatically**, and **Never**. Ask lists interrupted ordinary tasks in one notice with **Continue all**, **Continue**, and **Dismiss**. Restored queues stay held under Ask. A continuation asks the agent to check state before repeating actions because earlier commands may have finished, and to confirm an irreversible action (push, deploy, delete, send messages, migrations) did not already run. Only turns the app's closing cut short are offered: reloading the window never starts a second turn beside one that is still running. Automatic recovery allows at most three continuations per task in five minutes, then asks. It excludes stopped work, pending approvals or input, and managed work; each excluded turn is decided once, and interruptions older than a day are not offered. Usage-limit pauses and reset-time reservations survive restart; an overdue reservation checks usage once before continuing.

**System notification answers**: on macOS, **Answer from notifications** is on by default. Use **Allow once** or **Deny** for approval; a risk-flagged request, or one longer than the banner shows (80 characters), offers **Open to review** and **Deny** instead. Use up to three option buttons for a short question, or **Reply** where the in-app card takes typed text; number questions accept only valid numbers. Persistent allowances are never offered; ownership and pending-request guards still apply. Expired requests show **Already answered**, and duplicates do nothing; when Stave cannot confirm or deliver the answer it shows **Could not answer — open Stave** and the buttons stay usable. Turning the setting off disables existing actions too. Windows and Linux system notifications show the title and body and open Stave when clicked. The setting controls the in-app bell on these platforms. Multi-part questions, multiple selection and questions answered by a later message stay in the app so their full answer is preserved. OS permissions can restrict delivery.

Screens: [Queue and usage limit](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/queue-usage-limit.png)

**Task panel**: the right rail's Task panel is one screen. Its first line is the task's state, one of **Working** (followed by the step it runs now, such as `Run command · bun test`), **Waiting** (a run waits for a usage reset, PR checks or a set time; nobody has to act, and the panel says when it resumes), **Waiting for you**, **Blocked**, **Finished** or **Stopped**. Below it: what you need to do (only while a question, approval or sign-off waits, with **Answer** or **Review request**), the result (the pull request, the files changed with **Review changes**, which opens the same files the count names, and **Show answer**) or why it stopped, and the completion conditions still open. In Agent mode, the current action replaces the visible **Working** label. **Overview** shows the assignment, plan and decisions with their reasons. Expand **Subagents** or **Background** here. **Outputs** holds saved results. Use the **Turn** picker in **Activity** to inspect an earlier turn without changing the run in the other two tabs. Requests stay above the tabs. The **Agent tree** folds branch by branch and moves with the arrow keys. In the conversation, a tool call's arguments and output each have **Copy**, and long output scrolls inside a fixed height with a line count under it.

Tool icons indicate the action. A browser window marks a page check and a folder marks a workspace lookup. Expand a tool call in the conversation to inspect its result. **Read** shows the path and any reported range. Select the path to open the file at the reported starting line. **Grep** and **Glob** turn recognized results into file links and count matches beyond the first 50. Results in other formats stay as text. Expand JSON objects and arrays to inspect their fields, or choose **Copy raw output** to copy the recorded JSON. Bash output and its copy omit terminal control sequences.

Screens: [Expanded tool details](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/tool-details.png)

Task panel > **Overview** > **Background** shows work Claude reported for the current turn or the most recently finished turn in this session. Each row shows the provider, a description, when Stave first saw it, elapsed time, and whether the provider confirmed the status. Expand **Recent output** to follow the tail when available. **Stop** appears while the provider can stop that individual task.

## 4. Check the changes and open a PR

1. Use **Source Control** in the right panels to see changed files and history.
2. Open Review mode with the **Conversation / Review** switch above the task tab (Cmd/Ctrl+Alt+R). Leave line comments on the diff and send them with **Send review to agent**. See [Review and delegation](#review).
3. Select **Create PR** in the top bar to open the pull request dialog, where you pick **Draft**, the merge method and auto-merge. A draft PR is never queued for auto-merge; mark it ready from the status chip or on GitHub. **Settings → Prompts → PR Completion → Open as draft by default** sets whether the dialog starts with Draft on, and each repository can override it in its repository settings. The generated description follows the repository's pull request template in `.github/`, the root or `docs/` (any letter case), or the first template in a `PULL_REQUEST_TEMPLATE/` folder. If the workspace has uncommitted changes, choose which files to commit. Unchecked staged changes stay staged. GitHub CLI (`gh`) must be signed in. Confirm to close the dialog and follow reviews, checks and publishing in a toast. If you stay on the same screen, the form reopens for failures and decisions. If you moved on, return to the original workspace and choose **Details** in the toast. If the selected files or source commit change while checks run, review the updated changes and confirm again. If automatic lint fixes change selected files, Stave also asks you to review those fixes before confirming again. Open the created PR from the success toast. If auto-merge could not be confirmed, the warning stays visible with the PR link and the reason. Confirmed edits, closes, merges and child PR base changes also run in the background.
4. Once the PR exists, a status chip in the top bar lets you mark it ready, update the branch, merge, or open it on GitHub. Stave also checks the workspace branch's tracked remote branch if it has a different name.
5. When the work is done, choose **Archive Workspace** from the workspace row's ⋮ menu. The confirmation tells you whether the folder will be removed or the external link will be archived.

The same status chip manages the pull request after it is open. **Edit details…** changes the title, the description and the requested reviewers: pick a suggested person, search by name or login, or type `@login` and press Enter. Saving sends only what you changed, and if someone edited the title or description on GitHub while the dialog was open, Stave keeps your text and warns before overwriting. **Convert to draft**, **Turn on auto-merge** or **Turn off auto-merge**, and **Close pull request…** act on an open pull request; closing asks first and keeps the branch. **Reopen pull request** is offered for a closed one. After a merge, **Archive workspace…** opens **Clean up workspaces** on this workspace, and Stave offers it once in a notice when it sees the merge. A pull request opened from **Source Control → Reviews** has the same actions under **More actions**.

Open **Source Control → Reviews**, select a PR, and use **Conversation** to post a comment, reply to a review thread, or resolve or unresolve it. The thread retains its file location, comment dates, and outdated status. In **Checks**, expand a GitHub Actions run to see jobs and failed steps, open a failed log tail, or choose **Re-run failed jobs**. Use **Refresh** to see the latest attempt. **Draft a fix request** opens a Tars draft you can review and send. GitHub actions use the account signed in to GitHub CLI.

With a task selected, **Attach evidence for the agent…** adds selected PR evidence to that task. Send the agent a message to investigate or fix the issue.

@page context | Working | Giving the AI context | concept
@lead The AI does not see only the sentence you typed. Stave bundles repository instructions, workspace information, attachments and skills into every turn. Knowing what goes in saves you from repeating yourself.

```diagram architecture "What goes into a turn"
box instr 1,1 | Repository instructions | Settings > Projects > Repository | Claude and Codex turns
box files 1,2 | Project files | CLAUDE.md · AGENTS.md | Read by the provider itself
box info 1,3 | Information panel | Shared instructions · notes · links | When the Local MCP Server is on
box attach 3,1 | Attachments and references | Files · images · @task · @info | This message only
box skills 3,2 | Skills | $skill name | The whole SKILL.md
box memory 3,3 | Repository memory | When relevant · always included | Collection is off by default
box turn 2,2 primary | Turn | Your message | Sent to the provider
edge instr -> turn
edge files -> turn dashed
edge info -> turn
edge attach -> turn
edge skills -> turn
edge memory -> turn
@caption A simplified view of how the app assembles a request. Whether repository instructions reach Cursor, Kiro and OpenCode turns was not confirmed.
```


Choose **Fix with agent** in the PR menu to attach evidence and append a fix request to the current task. Review and send the draft after any running turn. **Watch PR** shows the task, events and remaining wake budget. Toggle it to start or stop watching, and opt into review comments from owners, members and collaborators.

### Watch agent-opened PRs and manage a stack

**Settings → Prompts → PR Completion → Watch pull requests** is on by default,
and each repository can override it in its settings. It covers PRs you open
with Create PR and PRs an agent opens during a task turn. Stave adopts an
agent's PR only when that turn ran a command that opens a PR (or reported its
link), the PR is on a non-default branch of this repository, you are its
author, and it was created during the turn. If two tasks could have opened it,
Stave watches neither and says so in both tasks. The watch covers failed
checks and merge conflicts; review feedback stays opt-in. The task shows which
PR is watched. **Stop watching** appears only for watches Stave added itself;
for a watch you scheduled, **Open in Schedules** takes you to it. Watches stop
when the PR merges or closes. Merged work is eligible for the cleanup center's
**PR merged** rule.

For related branches, choose **Create stacked PR** in the creation dialog.
The top-bar PR area and Bridge show the stack position and parent/child links.
Long-lived branches such as `develop`, `release/*` and `staging` (editable in
**Settings → Prompts → PR Completion → Long-lived branches**) never count as a
stack parent. After a parent merges, **Retarget children…** lists each of your
PRs with its base change and author, and changes nothing until you confirm.
Other people's PRs are listed but never changed. Each PR reports its own
result; conflicts are left for you to resolve, and you can retry the rest.
This action never force-pushes.

## Ways to give context

For a primary task resumed by a check-back or an Agent run event, **Always** browser access also applies without typing `@web` again. An explicit `@web` in a primary Agent run’s assignment or a user reply also stays active for that same run’s continuations, including event wakes and app restarts. It ends with the run and is not inherited by another run or delegated task. Browser site-access and sensitive-action confirmations still apply.

| Method                  | How                                                          | Worth knowing                                                                |
| ----------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Files and images        | The paperclip in the composer (**Attach files**); paste or drop files on the composer | A drop shows **Drop to attach** and attaches the way a paste does |
| Long pasted text        | Paste at least five lines or 800 characters into the desktop task composer  The composer shows one numbered chip and sends the full text in the message. Backspace removes the block. In a workspace, open the chip and choose **Attach as file** to save the original as a `.txt` attachment. Choose **Keep as text** on the attachment to restore the chip. |
| Other tasks             | `@` and part of a task title, or drag a task from the sidebar | Choose **Latest reply** or **Recent conversation**; up to 5 per message     |
| Skills                  | Type `$` and pick one                                        | The skill's whole SKILL.md goes with the message                             |
| `@web`                  | Write `@web` in the message                                  | Uses the selected browser connection; scope in Settings > Browser > Mentions |
| Information panel       | Keep notes, todos and links there                            | Jira and PR links pasted into a prompt are added to the panel automatically  |
| Repository instructions | Settings > Projects > Repository > **Repository Instructions** | Included in every Claude and Codex turn in this repository                 |
| Repository memory       | Information > **Memory**                                     | Collection is off by default; 280 characters per entry, up to 6 per turn. Forgetting asks nothing; **Undo** in the notice that follows restores the entry. Search and kind chips appear from 8 entries |

In Settings > Browser > Mentions > Browser access, choose Provider Chrome connection (Claude Code, Codex)
(default) or browse extension for Claude Code and Codex. Install the browse CLI
(`@opencode/browse`), add its extension from the Chrome Web Store, then run
`browse install` to pair. Check connection reads installation, relay, and
connected browser status on demand without storing the result. The same browser
mode applies to either connection; unattended automation and secondary read-only
runs never receive a Stave-added browser connection. OpenCode, Cursor, and Kiro
are excluded from this managed `@web` connection. A server in your provider's
own configuration remains under that provider's control.

For browse login, 2FA, or payment, the agent hands control to you. Finish in the
browser and click Continue. Tool calls follow your normal permission mode.
Missing browse tools are reported with a pointer to Settings > Browser; Lens
is not substituted. Never share cookies, passwords, or tokens with the agent.

When a repository already has 50 memory candidates, a new candidate replaces the
one least recently confirmed. Promoted memories and records of forgotten
memories are preserved.

On regular Claude turns, Stave sends workspace IDs and fixed workspace instructions separately from your text. Files, retrieved notes and replayed conversation history can still appear in your message. Earlier messages stay as saved.

When you continue a Stave conversation in another Codex client, messages sent with Codex CLI 0.177.3 or later usually show only your text and supported images. Codex keeps the separately delivered workspace guidance and supporting context in the local session record. Earlier messages stay as saved. Older runtimes and turns with very large context can still show the combined text.

Select an image you sent or a screenshot under a reply. Use the arrows to browse images in loaded messages, Home and End to jump, and **Download image** to save the current image. Escape closes the viewer. For a text file with content, expand it and choose **Download file** to save the text shown in the message. **Open in editor** opens the current workspace file.

In a sent message's file list, each file says in text and an icon how it reached the AI. **Content included** means its text went into the message. **Image included** means an image went to the model as an image: Claude always takes PNG, JPEG, GIF and WebP this way, and Codex does when the selected model accepts images. **Path only** means only its path went, because it was too large, binary, an image the model cannot take, or a pasted preview. **Excluded from send** means Stave could not find it when you sent. Hover the label for the reason. Agent first runs and scheduled sends carry no labels.

```callout note "For the Information panel to reach the AI"
The Information panel, task context and the latest turn summary are attached to a turn only while **Settings > MCP > Local MCP Server** is on. If the AI seems unaware of your notes or links, check this first.
```

## Use one skill folder across accounts

1. Put each skill in its own folder, for example `~/shared-skills/review-ui/SKILL.md`. Use real files and folders. Stave skips symbolic links inside the shared folder.
2. Open **Settings > Prompts & Skills > Skills**. Turn on **Enabled** and **Auto suggest**, then set **Shared skills root** to `~/shared-skills`.
3. Choose **Refresh** under **Detected skills**. Check the count under **Roots**. Refresh again after updating the files.
4. Type `$` in the composer and select the skill. You can use the same picker after switching accounts or providers.

Stave attaches the selected instructions to that message. Configure each provider profile separately if you want the provider to find skills automatically or offer its own slash commands.

## Features that keep you in flow

- **Side question**: the **Side question** icon (a speech bubble with a question mark) beside Attach in the composer, `/aside`, or Cmd/Ctrl+K then Q. The answer is read-only and never added to the task. Claude and Codex only.
- **Conversation width**: **Settings > Chat > Layout > Conversation width** picks **Narrow**, **Default** or **Wide** for the messages and the message box in tasks and Tars. Each choice widens in steps as the conversation area gets wider, and a narrow area uses its full width. Code blocks keep to the message column and scroll sideways inside it; only a table whose columns need more room grows past the column, centred on it.
- **Welcome back**: after you have been away for more than 15 minutes, a card in the conversation, right after the last message you had seen, lists what waits on you, each turn that finished and the last decision, one action each. For a failed turn, **View failed message** jumps to that turn's failed reply; when no reply matches, the button reads **Open task panel** instead. **Got it** folds it into a one-line divider at the same place; click the divider to open it again.
- **Handoff**: the Task panel no longer has a Handoff tab. A handoff record saved earlier is kept, and a provider still receives it first when it starts on or returns to the task. For a resume, it states the last verified source state and the first check needed. If files changed during the interruption, it reruns their affected checks before relying on the recorded results. It acts on remaining work only when your current request calls for it.
  On a task with a saved handoff record, the newest reply's action row offers **New task from handoff**. Check the goal, decisions, verified results or remaining work you need and review the preview: Stave creates a task in the same workspace whose draft holds only those items and a link to the source task. It does not send, and the source conversation is not included. If the record changed after you opened the dialog, nothing is created and you are asked to reopen it. Fork is unchanged.
- **Enhance prompt**: the wand icon in the composer rewrites your request. In **Settings > Models > Background AI > Prompt enhancement > Rewrite depth**, **Clarify** (the default) improves wording and structure. **Sharpen** keeps the same scope and adds how to investigate and verify the work. For wording-only tasks such as translating a button label, it keeps the requested output format. When a vague symptom could mean different things, it asks the agent what to check before choosing a target. The **Prompt enhanced** toast offers **Undo** and **View changes**, which shows removed words struck through and added words underlined, with **Keep** and **Revert to original**. Before sending, check that the rewrite keeps your language and scope, and preserves paths and `$skill` tokens exactly.
- **Context meter**: in the composer, shows how full the conversation is and the tokens left. For Claude, **Composition** lists what fills it (system prompt, tools, MCP tools, memory files, skills and an estimated conversation); other providers report only the total. **Compact context** shortens a long conversation. Wide composers show used / limit tokens; narrow composers show the percentage. During compaction, the notice shows elapsed time when known; inactive restored messages stop counting.
- **Idle compaction (beta)**: when a completed Codex reply reports at least 85% usage for its native session, open the meter to schedule one compaction after 15 seconds of inactivity. Keep the task focused with no draft or pending requests. Switch tasks or cancel in the meter to disarm it. Summarizing can consume quota. Messages sent during compaction wait in the queue.
- **Macros**: in the composer toolbar, opens your saved macros with a search over name, `!slug` and description.

@page safety | Working | Permissions and safety | guide
@lead Each provider has a Mode Preset that sets what the AI may do without asking. New installs start every provider on the widest preset, **Auto**, so check it once at the start.

```callout warning "The default is Auto"
On a new install, Claude, Codex, Cursor, Kiro and OpenCode all start on **Auto**. Codex starts with full disk access, no approvals and network on. For a repository that needs confirmations, switch to **Guided** or **Manual** in **Settings > Providers > Mode Preset**.
```

## What each preset does

Screens: [Settings > Providers](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/settings-providers.png)

| Provider | Manual                                         | Guided                                     | Auto                                                     |
| -------- | ---------------------------------------------- | ------------------------------------------ | -------------------------------------------------------- |
| Claude   | Default permission mode, sandbox on            | File edits allowed automatically, sandbox off | Claude's classifier decides, sandbox off              |
| Codex    | Read-only, approvals on request, network off   | Workspace write, approval for untrusted commands, network off | Full disk access, no approvals, network on, live search |
| Cursor   | Asks before every tool call                    | Cursor's own auto-review                   | Runs every tool call and trusts MCP servers              |
| Kiro     | Asks before every tool call                    | None                                       | Approves everything                                      |
| OpenCode | Asks every time, reads included; no subagents  | None                                       | Approves every request; your OpenCode `deny` rules still apply |

The composer's preset menu and **Settings > Providers** list, under the selected preset, what it does on its own and what it asks about first, one row per kind of action (reading files, editing files, running commands, web tools, MCP tools and so on). For Claude the list also shows the guardrails you left on (G1–G3), which always ask in Agent mode whatever the preset. Other providers have no such fixed rows.

Changing an individual field turns the preset into **Custom**. The runtime chip in the composer shows the current state as **Safe**, **Custom** or **Elevated**.

## Different settings per repository

Pick a repository in the scope picker at the top of Settings (it starts on **All projects**) to set model, effort and permissions for that repository only. To return to the shared value, use the field's global-value option.

## Guardrails for agent runs

When a task runs as an agent, guardrails G1 to G3 are on by default: they block writes outside the repository, access to credential paths, and irreversible remote actions. Claude enforces all three with a hook; Codex enforces only G1, writes outside the repository, through its sandbox.

## Secrets

Do not paste values such as API keys into the chat. When an agent asks for one, a masked input card appears above the composer. Save it with **Save and bind**, or pick one with **Use saved secret**. Values are stored in the operating system's credential store, and the AI only receives the variable name. To manage them yourself, use **Settings > Secrets > Add secret**.

@page agents | Hand off | Agents and runs | concept
@lead An agent is a saved worker with instructions, model, permissions and stages. Assigning an agent to a task starts a run, and Stave carries it through, checking each stage and the done-when conditions.

```diagram architecture "Agents, tasks and runs"
box agent 1,1 primary | Agent | A saved definition | Instructions · model · permissions · stages
box task 2,1 | Task | A conversation with an assigned agent | One run at a time
box run 3,1 primary | Run | Goes through the stages in order | Done when · team limits
box stage 4,1 | Stage | An AI stage or a Stave action | Draft PR · watch checks · script
box sub 3,2 | Delegated task | A subagent | A reviewer, for example
box bridge 4,2 | Bridge | When you are needed | Answer · approve · sign off
edge agent -> task main : assign
edge task -> run main : starts
edge run -> stage main : in order
edge run -> sub dashed : delegate
edge run -> bridge dashed : needs a person
@caption A conceptual diagram based on the app's agent model. An agent starts nothing by itself; a run exists once it is assigned.
```

Select a turn's failed call count to inspect the original steps, including
attempts that later succeeded on retry. Expand the activity header for all
steps. On a subagent result, **Included in a parent turn** confirms that the
parent sent this answer to its provider. **Task unread** refers to the child
task and is independent of delivery.

## Create an agent

Open **Agents** in the sidebar (Cmd/Ctrl+K then G). The tabs are **Agents**, **My standards** and **Performance**.

In **My standards**, expand **How rules apply** to check which runs use your rules and whether exports include them.

Select **New agent**, use **Draft agent** to draft one from a description, then edit it.
Agents come from three sources: built-in, custom, and from the repository (files such as `.claude/agents/`).
Select an agent to see its model, workspace, saved permission, completion criteria and recent results. Select the **Needs you** count to see requests, then select it again to restore the list. The list covers the latest 100 assignments. Use the failed filter to find work that never started. **Reopen as draft** lets you check the request before starting a new assignment. Use **Agent settings** to edit the configuration.
Screens: [Agents](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/agents.png)

Main settings under **How it runs**:

| Setting              | Choices                                        | Meaning                                                   |
| -------------------- | ---------------------------------------------- | --------------------------------------------------------- |
| Permission           | Auto and others                                | Saved settings alone do not predict approval prompts. Check the provider and execution mode. |
| Check in with me     | Only when stuck (default), Before publishing, Every stage | When the run waits for your confirmation between stages |
| Review before done   | When behavior changes (default), Always, Off   | Source and settings changes get reviewed unless Stave confirms they already merged into the default branch. Verified low-risk answers, docs and previews can also finish in Work. |

## Stages of a run

```pipeline "A run with Review before done"
Work | Does the work against the instructions and done-when conditions.
Review | Another agent reviews the changes read-only.
Fix | Fixes what the review found. A fix that changed files goes back to Review once. A confirmed first independent review limits the scope to the fixes. Otherwise the Reviewer checks the original work too.
! Done check | Stave runs the workspace check command itself and confirms it passes.
@caption Source and settings changes get reviewed unless Stave confirms they already merged into the default branch. Verified low-risk answers, docs and previews can also finish in Work.
```

New assignments select up to eight in-turn agents in the configured order. Editing a worker’s behavior or archiving it removes it from later turns. Reassign to use a new version. Unless you choose another workspace, Shipper validates the current workspace, opens a draft PR and watches CI. Request review readiness and auto-merge separately.

Implementer, Lead, Supervisor, Debugger and UI Polisher each own a single Work
stage. Debugger reproduces, diagnoses and verifies the fix in that stage. UI
Polisher captures the defect in Lens, then captures the same page and workflow
state after the fix. The report gives both images, the matching conditions and
the intended visible differences.
When Lead or Supervisor delegates work, the brief names the problem, the
evidence to start from and how the helper can verify the result. An AI
planning stage defines acceptance criteria that a test, command, rendered
page or real run can check. Reviewer traces a changed value to its caller. For design rationale, Researcher looks for the decision in the original commit or discussion.
The stage report distinguishes the scripts that passed on the reported revision from the last independent review. After a second review requests changes, the final repair ends the automatic review cycle.

On a turn that can finish the run, including a review that passes, Stave asks the agent to summarize the original request's outcome, what was verified, and anything still open in its final reply. The result card shows the recorded stage summaries once the run completes.

Lead and Supervisor match helper results to each completion criterion. If a helper checked only the web app, desktop stays unverified. When a criterion comes back twice for the same reason, Supervisor first tests what the two fixes assumed, within the run's retry limits.

For a code flow, Researcher can show the normal and failure paths with sources and tests in **Outputs**. For a lifecycle failure, Debugger can link the log and regression check from a state diagram, and can map an attached CPU profile to the relevant source. For recurring bugs, ask Implementer or Debugger for a check that fails on the old defect and passes on the valid change. A performance comparison should show successful work, errors and timing variation before and after.

To compare two UI proposals, ask UI Polisher for interactive previews with the same example data and one task to try in both, such as finding a pending decision. Its recommendation should explain what you can find or do in each preview.

Under the default setting, Work can recommend skipping Review and Fix for merged changes. Stave checks the exact clean commit against the remote default branch or a merged GitHub PR. New changes, uncertain merge status or outstanding checks or approvals keep the review in place. The Run checks the assignment's completion criteria at the end.
Only an AI stage followed by another AI stage may leave criteria it adds for
later stages. The stage before a Stave action must meet the criteria it adds.
Each stage still reports its result and meets its own configured requirements.
A criterion the agent reports **Not verified**, because it could not check it,
does not block a stage. It stays in the report and shows as **Not verified**
under **Done when** and in the result report. A criterion reported **Not
met**, a required criterion missing from the report, and the checks Stave runs
itself block as before.

The result card at the end of the task conversation shows what the run did,
including the original work, any repair, the latest review outcome and the
checks Stave confirmed on the final revision.
When Stave records an independent review of a pinned commit, the card shows the
reviewed commit and whether the review covers the final workspace revision.

You can define stages for a custom agent. A stage is either an AI stage (an instruction plus done-when) or a Stave action: Open draft PR, Watch checks, Ready for review, or Run script.

An Agent send uses Claude or Codex. For another provider, Stave keeps the draft and asks you to switch models or choose Chat before sending. The run receives long requests in full and saves the first 8,000 characters as its assignment in Run history.

## Run states

```diagram architecture "Moving between run badges"
box running 1,2 primary | Running | Working or waiting | Waiting uses no turns
box answer 2,1 | Needs your answer | Question · approval · stage sign-off | Back to Running once answered
box paused 2,2 | Paused | You paused · taken over | Back to Running on resume
box halted 2,3 | Halted | Blocked · limit · wait expired | Continue with the run line buttons
box done 3,1 | Completed | Done-when met | Report in Outputs
box stopped 3,3 | Stopped | Cancelled · reason card | Retry · Take control
edge running -> answer : needs a person
edge running -> paused dashed : pause
edge running -> halted : cannot continue
edge running -> done main : done check passes
edge halted -> stopped dashed : stop
@caption A simplified view of the run states and badges in the app code. From Needs your answer, Paused and Halted, answering or resuming returns the run to Running.
```

| Badge             | Meaning                                                                            | What to do                                |
| ----------------- | ---------------------------------------------------------------------------------- | ----------------------------------------- |
| Running           | Working. A waiting reason such as PR checks or a usage limit may be shown; waiting uses no turns | Wait                         |
| Needs your answer | A question or approval card is open, or the next stage waits for your sign-off     | Answer the card                           |
| Paused            | You paused it, or you have taken control                                           | **Resume** in Task panel > Overview          |
| Halted            | Blocked, recovery needed, wait expired, usage limit, or limit reached (earlier versions) | Continue with the run line buttons below  |
| Completed         | The done-when conditions are met                                                   | Read the run report in Outputs            |
| Stopped           | Cancelled, or ended with a reason card                                             | **Retry** or **Take control**             |

A run's time is its **Active for** time: pauses, waits for your answer or sign-off, and the time Stave was closed are not counted. Each stage in Task panel > **Overview** shows what its turns spent: a cost for Claude, tokens for Codex.

An agent reports a block when a specific prerequisite prevents progress. For an environment or external service problem, Stave requires the agent to describe what failed or which dependency was unavailable. The blocked stage card shows the agent's evidence, and Tars can use it when deciding what to check next.

The run line above the composer shows the buttons that fit: **Retry**, **Resume**, **Resume now**, **Continue**, **Stop**, and **Take control** (ends the run and continues as a normal chat on the same model). On a run Tars holds, marked **Tars**, **Stop** (here, in the composer or with Esc) halts that turn and holds the run instead of cancelling it; Tars still owns the work and goes on after your next turn in the task, or when you resume. **Take control** is Tars's take over, the only control that hands the work to you; it keeps the run paused for you.
The conversation summary follows your chat message font size. In the Task panel, stage summaries use compact text. Open the PR from the Result heading and expand long summaries beside the stage name. The result card below the conversation shows unmet and unverified conditions. Expand **Met criteria** to see the evidence for completed checks. Select **Full summary** to read a long stage summary.

The Task panel lists outstanding task conditions under **Still open**. Default conditions appear only when the agent reports them as unmet or unverified. Under **Overview**, expand **Met criteria** to check the evidence or **Run details** to inspect stages, permissions, team limits and usage. Blocked and stuck stages show recovery actions directly.

Select **Show rules** under **What this run does** for general approval rules and usage resets.

Each done-when condition shows **Met · checked by Stave**, **Met · agent reported**, **Not met** or **Not verified**.
Search earlier runs of this task and open one in a read-only view. Select **Current task** to return.

Screens: [Run in the Task panel](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/agent-run-panel.png) · [Stage sign-off card](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/run-sign-off.png)

## Hand off a goal and walk away

1. In the agent's **How it runs**, set the permission to **Auto**.
2. Add a check command (for example `bun run typecheck && bun test`) in **Settings > Projects > Runner**. A run that changed files ends only when Stave runs this command itself and it passes.
3. Keep **Review before done** at **When behavior changes** to review implementation changes. The agent checks standalone HTML previews, proposals, and plans during Work and can get targeted feedback there when needed. Choose **Always** to send those results through independent Review as well, or define your own stages.
4. Turn on **Settings > MCP > Local MCP Server**, and run `gh auth login` if you use PR stages.
5. In the agent's detail view select **Assign…**, write the outcome and how to prove it, pick **Where**, and assign. Picking the agent in the composer and sending also works.
6. Walk away. The run handles safe approvals, waits for PR checks and reviews, and waits for usage resets on its own.
7. Come back when Bridge's **Attention** or a notification points at the run, then answer the card or continue with the run line buttons.
8. At the end, add the run report from Outputs to the PR description or share it to Slack.

In the run report, choose **More** > **Save decisions to memory** to save up to
eight decisions for review in **Memory**. Enable memory collection for the run's
repository first. The report shows how many decisions were saved and tells you
if any were skipped.

## Keep responsibilities with Tars

Ask Tars to look up a Jira issue, summarize a Slack thread, or use another tool configured for Claude or Codex. Include the issue key, link, or search terms. Tars proposes a task in a registered workspace and asks which workspace to use if needed. Select **Start work** to start it, even in **Hands-off** mode. The task uses your provider's tool and permission settings. Answer any tool approvals or questions as usual, then open the work's report for the result or access error.

From a pull request's menu, choose **Summarize CI failures in Tars**, or paste its GitHub PR link into Tars and send it. The reply identifies the checked commit and failed checks. If GitHub provides logs, use the linked checks to inspect the evidence. If access is missing or the commit changes during the read, the reply explains what to do next. Reading CI leaves the branch and checks untouched. When a check failed, choose **Draft a fix request** under that reply to prepare a follow-up for the same PR. Review the request before sending it.

In a task Tars started, choose **Open original Tars request** in the task header to read what you asked for and find related work. The original request follows your message font size. A pending decision opens the proposal with its full context. If the request was refused before a task was created, open **Activity**, expand the request and edit its text to try again. If the changes were verified and only PR creation failed, choose **Retry publishing** to continue from that step. Until publishing succeeds, the work stays in **Needs you** with the reason it failed.

If the original base branch is missing from origin, Tars opens the PR against origin's default branch without asking, whether it publishes automatically or you confirmed the card. The publishing record and the PR description say which branch was missing. If origin has no default branch Tars can use, publishing fails with that reason. You can also ask Tars whether the work branch reached origin to see its current remote commit, even before a PR exists.

Screens: [Original request in a task](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/tars-task-request.png)

For work Tars still owns, **Needs you** or a blocked helper first goes to Tars for judgment. Under **Balanced** and **Hands-off**, Tars can answer a complete ordinary task question from the original mandate or project evidence and return bounded instructions to a blocked or stuck helper in the same Run. Recovery keeps the helper's permissions, account and model constraints. A changed report or stage invalidates older guidance. **Careful** still asks for confirmation. Tool approvals, explicit stage sign-offs, credentials, new authority and choices that only you can make remain yours; Tars asks when the mandate cannot resolve them. Paused, taken-over and cancelled work is not resumed this way.

Working in a task Tars delegated does not take the work from Tars. A message you send there, or a **Stop**, applies to that turn only; only **Take over** (or **Take control** in the task) hands the work to you. While your own turn runs in the task, the work reads **Working** with "You are working in this task", and Tars starts nothing there: a resume or stage command is refused as busy until your turn ends, and then Tars carries on. After a **Stop** the run is held and the work reads **Paused**; Tars resumes it once your next turn in the task has ended, or when you press **Resume**.

You can also continue the task yourself after Tars's run ended (for example "implement it and open the PR"). The work stays open and follows the task: within a few seconds it follows the run you started, which keeps your own permission, and the work's state, report and outputs, including a PR that run opened, follow it. Tars follows only runs in that task, in its own workspace and repository. While your run is going Tars observes it and does not act in it: it does not answer its questions, control it, send it queued follow-ups or publish its work by itself. If something should be done there, Tars asks on a card and only your confirmation applies it; a control approved before you started a newer run is refused without effect. When your run ends, Tars still owns the work. If your run opened the PR the goal asks for (in the work's own repository, from the work's branch, carrying its commits), the work is recorded as finished by you, without Tars's verification. If your run reports completion, choose **Accept as done** when it finished the original work, **Resume** to have Tars check and continue, or **Cancel work**. A result ready for a PR or merge stays ready. Tars asks before publishing it and asks separately before merging it or enabling auto-merge. If you cancelled or stopped your run, the work is never cancelled with it: work whose PR was already open stays finished with that PR, and otherwise the work is **Blocked** with **Resume** (a new run in the same task checks what is there and finishes the request), **Accept as done** and **Cancel work**. A PR Tars already opened stays on the work throughout. Releasing or changing the task's agent also removes Tars.


Automatic execution reads usage for the captured Claude and Codex accounts before assigning new work. It prefers a provider with confirmed room when the current one is low, critical, exhausted or unknown; an unknown reading never counts as room. Explicit model pins and fixed-agent provider constraints stay in place. Each admitted Run keeps its provider and accounts, and refreshes missing or expired usage before starting another turn.

One work owner implements, debugs and verifies a unit in the same task. Independent units may run in parallel; implementation, debugging and validation are not separate hand-offs for one unit. Changed files receive one independent review after Work, and only findings open the fix stage. Routine completion and internal Run updates from Tars-managed tasks and their descendants stay as read notification history without pop-ups or sounds. Tars announces the final result, a decision or a blocker. Direct approvals, questions and stage sign-offs still notify you; taking over a task restores its normal notifications.


In **Issues**, **Ask Tars** drafts a GitHub, Jira or Crane issue's title, link and body excerpt with its mapped target. Enable GitHub in **Settings > Integrations > Issues** after `gh auth login`; it reads up to 200 assigned issues without writing back. The kickoff form can remember the GitHub repository mapping.

In a Markdown editor's **More** menu, **Ask Tars** attaches the current document, including `.stave/context/plans/*.md` (32 KB total text). To share a document by link, paste the link into your message. Existing draft text and files stay; edit your direction and send to start. Pasted Slack thread links tell the execution lead to read with your Slack tools read-only, or ask for pasted text if unavailable; no Slack token setup is needed.


Tars answers in plain, complete sentences sized to the question, reads short follow-ups such as "why?" from the conversation, puts what needs you first and ends a status answer with the next step. When it cannot do something, it says what stops it and offers the closest alternative. Results show a one-line headline; open Full summary for the original text, criteria, evidence and diagnostics. Long record lines show their full text on hover.

While Stave has work it continues without you (a turn in progress, a running agent run or Tars execution, or a run waiting for a usage reset or an outside event such as pull request checks), it keeps the Mac from idle sleep. Once everything left waits for you (an approval, a question, a secret request, a sign-off or a pause only you can lift), the Mac may sleep again. The screen may turn off; a closed lid can still put a Mac to sleep. Unattended work can continue through long turns and wait for a provider usage reset on its own. A run can end at its deadline or at the 200-turn ceiling it shares with its supervised helpers. The lead integrates changes, commits them and runs final checks itself in the reporting turn, using Stave workspace check scripts when configured. Helpers must not push or open pull requests.

When a helper cannot start yet, or a reply to a helper cannot be delivered yet, for a reason that clears by itself (an account, model or daily usage limit holds a new helper, the run waits for a usage reset or is paused, as many helpers as may run at once are running, a turn is in progress), Stave queues it instead of refusing it. The list shows **Queued** with the reason, such as "the provider limit resets at 14:00", and Stave starts or delivers it by itself, in the order queued, once the reason is gone. The queue survives a restart. If the run ends or is stopped first, what still waits is dropped with the reason recorded. A spent total helper budget or team turn ceiling, a stopped run, a missing workspace and a model or provider that is not allowed are refused with the reason, as before.

When Tars proposes work, its summary of recent work can include the assigned agent, how many times reviewers requested changes during a run and whether you requested changes. Review feedback can help Tars adjust the agent, instructions or work split in its next proposal.

Tars can read a responsibility’s report, changes, recent execution conversation, recorded checks and pull request state before answering about it. A status line names what it is reading. It can make up to two additional reading rounds per message; large results are excerpts, and missing evidence stays unknown. Opening a view for you remains separate from reading it. If Stave closes before an answer is saved, the message is marked interrupted and does not automatically run again.

When you check earlier work and ask for a correction or addition, Tars proposes
**Send to task** for that work instead of another workspace. Confirm the words
on its card. Messages wait in order for the same execution task. Completed
work starts a fresh reviewed and verified run there, keeping its branch, code,
conversation, artifacts and previous run reports. Independent requests still
start new work; an ambiguous reference gets a short question. Paused,
cancelled or taken-over work does not restart from a follow-up alone. If its
execution location cannot be reused, Stave reports why instead of replacing it.
Follow-ups use the existing text message limit. Select the work and attach a
saved Markdown report copy from that task's report archive. The chip says
**Sent with the request**. The selected revision arrives once with the next
turn or the first turn of a new continuation. If that revision is missing
or changed, the delivery record explains why the request was not sent.
Reports from other work and other files say **Text only to** the selected work. Attach
them directly in the execution task if it needs them. If opening a task fails,
choose **Retry opening task** or **Close**. Leaving Tars cancels a pending open.

If Codex has already rolled back, Stave retries only the local update once. If it still fails, Stave keeps the displayed messages and disconnects the changed session. Check the transcript before continuing.

On narrow screens, open **More conversation actions** below a reply to fork or roll back. Expand consecutive approvals to see who decided each request and when beside the tool name. Pending requests keep their own allow and deny buttons.

Select the plan header above the composer to fold or reopen the steps. A long list follows the current step until you scroll it yourself. An unfinished plan stays visible until the next prompt. A workflow can show both its stage track and the current plan. Active work labels animate unless you prefer reduced motion. An ellipsis marks a shortened command. Expand the tool call to read the full command before acting.

To follow up on something a task said, choose **Draft in Tars** under the
message. Tars opens a draft with an excerpt of it; above the message box,
**Context from:** names the task it came from and **Sends to:** the work it
goes to. If they differ, nothing is sent until you choose **Keep target**,
**Choose again** or **Cancel import**, which restores your earlier draft.

When Tars asks about a request waiting in a task, the card names where the
request waits (workspace and task, or **Helper task**) and why Tars did not
answer it itself: the **Never do** rules that held its answer, or **No reason
recorded**.

A pending message's record offers **Withdraw request**. It withdraws only that
request and keeps earlier completed work and the other requests. If Stave is
still confirming whether execution started, withdrawal remains pending and
prevents a new start across restart. Stave keeps an execution already started;
open its task to use the existing controls instead.

Open **How Tars works** in the header for three steps: give a task, follow progress and check the result. Confirmation requirements and keeping Stave open stay visible; **More about running tasks** expands the other conditions. Selecting an example fills the message box without sending it. Hover or focus an icon button to see its action.

Running work cards show the selected model and effort below the branch, including while an Agent Run answers a user reply, for example **GPT-6.1 Sol · High**. Effort is omitted when unreported; **Checking model** means the current turn selection is unavailable. This is the execution lead’s routing selection, not confirmation from the provider or the helpers’ models. Paused, queued and ended work does not show a current model.

Beside the Work tray title, the **Group by project** icon adds project groups and card/output counts within each lane. Its tooltip names the option, and it highlights while on. Names come from registered projects or repository folders; missing ownership says **Unknown project**. Queued work keeps its order across all projects outside the groups. Drag and earlier/later actions still change that global queue. Clear and Undo apply to the whole lane. The grouping choice lasts while the tray is open.

The Work tray and result report show the requested completion goal separately from an execution ending. A PR goal stays **Result ready** until Stave records that execution’s PR under the autonomy policy. Stave reuses an open PR only when its base branch, head branch and commit match the publication. A failed publish remains unfinished. A PR link does not confirm CI or merge; merge completion is not observed here. If the endpoint is unclear, confirm it before closing the goal. Older saved work without an endpoint keeps its history and appears as result ready until checked or explicitly accepted. For further edits, ask Tars to correct the same work (Careful asks you to confirm its message card). A completed or result-ready execution continues as a new run in the existing task, workspace and branch. The original goal, earlier reports, artifacts and PR links stay available; historical reports open their own execution. Each new run needs fresh verification; publication follows the autonomy policy. Follow-ups survive restart. Messages cannot restart paused, cancelled or taken-over work.

Open **Tars** in the sidebar to delegate an outcome across registered
repositories. Unlike the saved Supervisor Agent, Tars keeps one personal
name, standing instructions and responsibility list outside any one task.

The main surface is one ongoing conversation. Write a message to ask about
progress, shape a plan, change priorities or explicitly delegate work. You can
keep talking while work runs. There is no per-message workspace, mode or task
setup form; an unclear execution target is resolved in the conversation.
Switching workspaces keeps the same history, and you can chat before adding a
repository.

Use **Attach files** beside **Send**, or drop or paste text files and PNG, JPEG, GIF or WebP images. Files can be outside a workspace. Attach up to eight files: text up to 32 KB total; images up to 4 MB each and 6 MB total. Files with the same name stay separate, with a number added to distinguish them. Before you send, each image shows as a small preview and each text file as a chip; use its remove button to leave it out. Unsupported or oversized selections show an error and preserve your draft. Stave saves the selected contents with the message for the conversation model, and the attachments remain visible after restart. A sent message shows its images as the same previews and its text files as chips with their name, type and size. Open a sent image to browse the images in the loaded conversation with the arrow keys or buttons. Choose **Download image** to save the current image. Escape returns to the original thumbnail. Draft images stay separate. Select a sent text file to view its saved copy and choose **Download file**. If the copy is unavailable, Stave will not substitute a current file. Select a web link to open it, or select the work name above a targeted message to see details. Its arrow opens the task when available. You can discuss attachments on their own; to start delegated work, write what you want Tars to do along with the files.

The attachments also go to the work the message delegates, so you can send a screenshot with "fix this" and the agent doing the work sees it. The work's run receives them with its first turn, as attached files and images, and does not send them again on later turns; its helpers get only what the lead passes on. When one message starts several works, each gets every attachment unless Tars gives a work only the ones it needs, such as one screenshot per bug. Queued work keeps them through a restart. If the saved attachments cannot be read when the work starts, its first turn waits with the reason instead of running without them. The work's **Request** view lists them by name.

Open **Tars settings** in the header. **General** contains the name, standing
instructions and ended-work retention. **Models** contains the conversation
model and account, execution model and allowed agents. **Work** contains
autonomy, rules and work limits. Draft edits survive switching tabs; **Save**
applies all changes. Initial model/account choices come from your app
settings and are saved for this conversation. The conversation model is only
for talking with Tars. **Execution model** defaults to **Automatic**: Stave
Auto uses the shared policy selected in Task's Stave Auto controls, including
**Quality-first**, **Balanced**, **Cost-saver** and custom rules, even when the
app-wide Auto toggle is off. This does not change your saved settings. Helpers
use the same policy for their role and provider, including after a restart;
fixed Agent models and explicit model or effort pins take priority. Reviews
can run on the other provider. Pin a
model only when every step and its review should stay on it. With a pinned
model, helpers may still use app-wide Auto to select effort within that model
unless effort is pinned too. Tars runs work only on Claude or Codex.

**Standing instructions** start with a short default in your app language for a
profile that has never used Tars. Empty saved instructions also open with the
default filled into the draft; custom text is preserved. **Reset to default**
restores the default after an edit. You can clear the field, and **Use default**
fills it again. Opening settings changes nothing until you choose **Save**.
**Keep ended work in the panel** hides ended work's card and outputs from the
tray once it last changed 1, 3, 7 (the default), 14 or 30 days ago, or keeps
them **Until I clear it**.

**Edit workspace information.** Ask Tars to add or replace notes, add/update/remove
a todo, update/remove an existing custom field, or link/remove a resource in a
registered workspace. For example: “Add a release-check todo to the API workspace.”
Tars edits the Information panel without starting a coding task. An existing
item's ID must be available; Tars asks when it cannot identify the target.
Edits apply immediately, except **Careful** asks before replacing notes or
removing a todo, field or resource. A matching **Never do** rule still asks first.
Each edit leaves a receipt with **Undo**. Undo restores the saved prior information
and refuses if the panel changed afterward or the workspace moved out of its
registered repository. Retrying does not duplicate the edit. Automatic follow-ups
cannot make these edits. Creating fields or workspaces and reading/inspection are
outside this action.

**How independently Tars acts** offers three levels.
**Actions and confirmations** expands what Tars does on its own,
asks first, always asks and never does at the level you picked.
**Careful** keeps confirmations for starting, reordering and continuing work.
**Balanced** (default) and **Hands-off** immediately resume, retry, instruct
Tars's own run and request changes, including in automatic follow-ups. A run's
turn ceiling cannot be extended, and a run that reached it has stopped; a run
paused at the turn limit of an earlier version resumes only when you confirm. Each action leaves a visible record. Resume and
retry offer **Undo** to pause that execution; already sent instructions and
consumed turns cannot be undone.
Work that changes repository files ends at a PR unless you named another
endpoint or said not to publish. A result with a PR or merge goal opens a
**PR** automatically at Balanced or Hands-off. Verified work opens ready for review. When no check Stave ran and
no independent review passed on the final revision, the PR opens as a draft and
its description says **Not verified by Stave**, so you can judge it from its CI
and review. Other publication asks
"Open a PR?"; Careful always asks. The host rechecks the revision and branches,
never pushes the default branch and never force-pushes. Tars does not deploy.
When you ask it to merge the pull request it published, Careful asks first
and Balanced and Hands-off merge at once; a follow-up Tars starts by itself
always asks before merging, except that Hands-off turns on auto-merge for work
whose goal is a merge. Cancel, skip, accept completion, approve a tool request, hand back
work you took over, sign off, answer for you and clear always need confirmation.
Pause, take over and deny always apply immediately. Automatic follow-ups never
start new work or reclaim work you paused or took over.
**Always allow** on an eligible confirmation applies the action and saves a rule
for its repository (up to 24). Balanced and Hands-off skip that confirmation
for user requests and automatic follow-ups, including eligible PRs.
Careful, always-confirmed actions and matching Never-do rules keep asking.
The record's **Undo** and Settings' **Remove** delete only the saved rule;
they do not revert the action.

**Never do** holds rules in your own words, such as "never touch production
branches". Tars receives them as hard limits, and Stave asks you first and shows
the rule on the card when a proposed action names the rule's repository, branch
or action. The rules guide Tars's decisions; Stave does not block an action
because of them. A saved change applies from Tars's next decision.
Use **⋯** in the header to open **How Tars works**, **What Tars knows**, or
**Usage**. **What Tars knows** lists what Tars carries between messages: under
**Everywhere**, the standing instructions (whether you wrote them or they are
Stave's default, and when they were last saved) and the agents it may hand work
to; under **Per repository**, each repository's branch naming rule and its
repository memory. Tars does not read the memories itself: the tasks it starts
in that repository receive the relevant ones, at most 6 per turn. Each item's
**Edit** opens the editor that already owns it (**Conversation settings** or
**Settings > Repository**), and a memory is edited or forgotten on its own row.
Tars consults the last 8 messages, excerpts of earlier user instructions, the selected work’s original request and follow-ups, and recent choices for that work. After you clear the conversation, Tars leaves earlier messages out of planning and is prompted to confirm the scope if instructions are missing. This includes corrections and withdrawals. History has length limits. Save lasting rules in settings.
**Usage** shows what the work Tars started spent for **Today**, **7 days** and
**30 days** in your local time: tokens, turns and time working, by work and by
model, and each work's title opens that work. A cost appears only when a
provider reported one; nothing is estimated. Tars's own replies are counted but
their tokens are not recorded. Recorded helper turns during delegation are
included in the work total and shown separately. The report follows up to
500 delegation records and flags incomplete totals.

At the bottom of **Settings > Providers**, **Today’s daily limits** sets a
daily token limit per provider, or a USD limit once that provider reports a
cost. Limits start off. In **AI usage > Quota**, expand **Today’s daily limits**
below the account quota report. This section and Tars usage insights show
today’s recorded task usage across all accounts and workspaces, including
helpers. Completed turns count on their
local start date; limits reset at local midnight. Only reported usage counts;
Tars conversation replies are excluded. At the limit, new work on that
provider is refused. Active turns finish, then the run pauses before its next
stage; concurrent turns may exceed the limit. **Change daily limit** opens
Settings. A Run paused at the daily limit resumes automatically when the limit
clears, including at local midnight or after an app restart.

New queue-move records offer **Undo**, which restores the earlier priorities,
including any neighboring work that the move renumbered. A pause or takeover
of queued work also offers **Undo** if execution had never started. Undo
refuses if the work, its queue or its registered scope changed meanwhile; it
never overwrites newer work. Older records without saved prior values, active
run controls, starts, task replies, completion decisions and publication have
no Undo. Clearing keeps its separate Undo.

To tidy up, use **⋯ → Clear conversation** in the header or **Clear**
in the tray's **Done** group and in the **Outputs** list, or ask, such as "clear the
chat" or "done 정리해줘"; Tars then shows a card, and only your **Clear**
(Enter) applies it. Clearing hides and never deletes: every clear leaves a
record with **Undo** (**Restore** for the conversation) and stays after a
restart. A cleared conversation shows the start screen again and Tars's recent
conversation memory starts fresh, but a message still being answered, a
decision or clear card still waiting for you and words waiting for a task stay
in view, and **Done** and **Outputs** keep their **Undo**. Only
ended work leaves **Done** and **Outputs**; running, waiting, blocked and
taken-over work, and work whose PR is unfinished or waits for your
confirmation, stay. Hidden work stays in Bridge and in its task.

In the **Clear conversation** dialog, **Also reset Work** also empties the Work
panel (In Progress, Needs You and Done). Before you confirm it lists how many
unfinished work items will be cancelled, how many ended cards and outputs will
be hidden, and how many are kept. Tars's unfinished work is cancelled through
the normal **Cancel**, so each run stops, and Tars's questions waiting on that
work close instead of being asked again. Questions whose targets have all
finished also close, including targets that finish during the reset; natural
completion is not reported as cancellation. Work you took over or paused, and work
still publishing a PR, stays as it is; a refused cancel keeps that work
and the record names it as kept; its waiting question stays visible. Retrying a
failed reset keeps the original scope and work membership. A reset with more
than 1,000 work items is refused before any cancellation. Asking "reset Work" or "In Progress 정리해줘"
shows one clear card without a question first, and only **Clear and cancel**
applies it. **Restore** brings the cards back but never restarts cancelled
work. A card with nothing left to clear offers **Close**, so it does not come
back after a restart. **Not now** also saves the dismissal, so the card stays closed
after re-entry or restart.

Tars starts work when you ask and cannot run it later or on a repeat. For
that, create a schedule in **Schedules** (see [Automation](#automation)).

While the message box is empty, Tars's saved conversation model generates up
to four suggestions about your work in a separate read-only turn with tools
disabled. Generating, failure and no suggestions are shown separately. Choose
a Tars model if none is saved; use **Try again** after failure. Facts, language
or model changes request a new result; older responses are hidden. Reopening
Tars can generate again. A suggestion only fills and focuses the message box
with the generated prompt; nothing is sent until you send it.

An empty or cleared conversation shows a start screen: a greeting, **Right
now** (how many pieces of work need you, are running and finished in the last
day; each count opens its section of the work list), **Try asking** (example
requests grouped by what Tars can do, from handing off work to tidying up,
which also only fill the message box)
and **Where Tars can work** (your registered repositories, or how to add one
with **Open repository** in the sidebar).

Built-in agents are always available to Tars. Allow a saved agent under
**Agents Tars may use** before Tars can hand it work. Agents that publish,
such as Shipper, are never used: only Stave publishes through its guarded
publication path under the autonomy policy.
Tars refuses an agent that is unknown, not allowed, unable to take delegated
work, unable to run on a pinned execution model or above the permission
delegated work allows, and the conversation shows why. Admitted
work retains its account and execution choice. A reply is a proposal; action
outcomes show whether work was admitted, and saved status changes appear back
in the conversation.


**Activity** in the Tars header (Ctrl/Command+Shift+A while Tars has focus)
shows retained actions and work events, newest first and grouped by day. Filter
by **All**, **Done by Tars** or **Needs you**. Each row shows the time, work,
what happened and who initiated it. **Undo** appears only for actions the host
can safely reverse; it refuses changed work. Cleared and expired history is
not included. You can also ask “Open Bridge”, “Open Activity”, or ask to open
a task Tars owns or a registered workspace. Opening a screen is recorded and
applies immediately; it grants no permission and changes no work.
If opening a task fails, choose **Retry opening task** to open the same task.

The header shows where your work stands, such as "1 needs you · 2 in progress ·
3 done", in the tray's own lane names and with the same numbers its lane
headers show; running work that needs you is counted under **Needs you**.
Each number is the cards in that lane: work with several things waiting on
you is one card and counts once.
Select it to open the work tray; on a wide window the tray stays open
beside the conversation. The tray lists **Needs you**, **In progress** and **Done** together. On wide screens, collapse the tray to a single line. Use the answer button to open a pending request. When nothing needs you, the line shows the most recently updated work. A lane header stays at the top of the tray while you scroll its
cards. Empty lanes are hidden unless they have tools or a notice. Each card reads top to bottom:
its title; one line that says who has to do what next; and shortcuts with at
most one button. The title is a link that opens the work's task. Work that has
no task yet (queued, or its workspace is still being prepared) shows the title
as plain text. The chevron button at the end of the title's line opens the
card's detail.
The line reads "who: what", and its first word is one of four: **You** (such
as "You: answer the request waiting in the task" or "You: check the result
and accept it"), **Tars** ("Tars: on stage Cause, attempt 2"), **Waiting**
(nobody has to act: "Waiting: global limit · 1/1 slots used", "Waiting: provider
limit resets 3:00 PM", "Waiting: paused by you", "Waiting: you took this
over") and **Done** ("Done: PR #12 open"). That word decides the group: a
**You** card is under **Needs you**, **Tars** and **Waiting** cards are under
**In progress**, and **Done** cards are under **Done**. Work you paused or
took over is under **In progress**, since it goes on when you say.
The shortcuts lead to what the work made: **PR #12** opens the pull request in
the browser, **3 changed files** opens the changes beside the conversation,
and **Workspace** switches to the work's workspace. A shortcut whose target
does not exist is left out. The one button is the step the line calls for:
**Confirm resume** and the like when Tars proposes something and waits for
you, **Answer** when Tars asks a question (it shows the decision card above
the message box), **Open task** when a question or an approval waits in a task
(it opens the task that asks, a helper's task included), **Review** for a
stage sign-off, **Open report** for a result to check or work that stopped
short, **Publish** when a result waits to become a pull request, **Resume**
for paused work, **Hand back** for work you took over, **Start now** for
queued work, **Retry stage**, **Change limit**, **Follow up** or **Cancel
work** where the line says so, and **Open PR #12** or **Open report** for
finished work. A card whose next step is not yours shows no button: Tars is
working, or the work waits for a usage reset, PR checks or a set time. A pull
request that is ready to merge or a turn that has been quiet for a while does
not move the card; the card's detail lists it.
Work you are working on in its task says so: "Waiting: you are working in
the task — Tars continues when you finish"; "Waiting: your next message in the
task, or resume" with **Resume** after you stopped a turn there; "Done:
finished by you in the task — not verified by Tars" when your run opened the
pull request; or "You: resume so Tars can check what your run did" with
**Resume** when your run ended and Tars cannot tell whether the work is done.
That last card's **Manage** menu also offers **Accept as done** and
**Cancel work**. While a run you started goes on, the run's
badge says **Tars observing** and Bridge lists the task under **You**.
Select the chevron beside the title to expand or collapse the card.
Requests that need your attention come first. The stage count, progress
bar and elapsed time share one line. Below it, check what Stave last
observed, such as “Running the tests”. An amber warning appears when a
running task has gone five minutes without an update. The card keeps
the last known activity and announces the change without repeating the
elapsed time. Helpers, branch, model and goal appear when known. Select **Timeline** to see
recent changes and when they happened. When this is the only running task, its timeline takes the place of the composer’s running-work shortcut. A value Stave
does not know is left out, never shown as zero, and work whose run Stave has
not observed says "No progress information yet". When work stops or its step
could not start, the card says so in your language and the detail keeps the
tool's own message under **Technical details**. Select **Manage** next to the title to pause, resume, take over, follow up, open Bridge or cancel work. Available actions depend on the work's state. Selecting **Follow up** targets the next message without sending it. **Create PR** is available in the detail when the work can be published.

With six or more cards, use the filters above the list to show **All**, **Needs you**, **In progress** or **Done**. Search within that group by title, project, branch, agent, work ID or task ID. You can combine terms. Press Escape to clear the search and keep the selected group. Choose **All** to see every group. Clear the search before reordering or cleaning up.

The card shows who asked when known and where work is waiting in a queue of several items. **Done** initially shows 12 cards plus any pending reviews. Select **Show more** for the next 12. Grouping gives each project its own pages and total. Closing and reopening Work keeps the current search and filter in this profile view. **Search all work** widens an empty search.

If Work cannot refresh, Tars shows the last list and retries automatically.
Choose **Reload work** to check now. You can inspect tasks and keep drafting.
Wait for the list to refresh before controlling work, answering a request or
sending to a selected task. If only one run is quiet, its card shows the time
since its last update. Its detail shows the last observed stage without a running clock. **Open task** lets you check without restarting it.

**Cancel work** asks you to confirm the named work even when no messages are queued. It ends supervision and keeps existing changes. If a Work action could cancel messages still awaiting delivery, a confirmation shows the number Tars can see. **Go back** keeps them queued. Delivered instructions cannot be recalled. If the action is refused, the notice names the work and the reason.

If Tars stops continuing automatically, choose **Follow up** in the notice to select that work in an empty composer. This sends nothing. The shortcut disappears if the work changes or you have another draft. Check the report for outdated verification or a result accepted without verification. The criteria count reflects what was reported. Open the details to see the evidence.

When a reply delegates several tasks, expand **Work from this request** to see the workspaces, confirmations and queue reasons. Tasks may start in a different order.

Select the request count to open a specific question or approval. Selecting it never approves it. **New request** takes you to a new arrival. Expand work to find known helper runs. In Activity, **Issues** shows recorded failures and blocks. In the away summary, **Needs attention** shows waiting and blocked work. **Open source run** in Outputs leads to a linked result’s timeline.

In Changes, select lines and use **Add review note** across files. **Prepare feedback** checks the files and fills an empty message box for the work. Sending rechecks files while the same Tars view is open. Remove and reselect stale notes. If sending is blocked, use **Remove review quotes**. If you edited the quotes, confirm **Unlink review** to keep the draft without further file checks. You still choose when to send it. Leaving the view discards unprepared notes and automatic checks. Review saved text before sending it later. **Compare with the previous run** shows summaries and recorded file paths. A changed work revision requires a fresh publication preview.

**Clean up finished work** opens a preview dialog. If the check fails, retry or close the dialog. If a task or the work list fails to open, use the retry action above the message box.

The **Request** icon at the bottom of the detail opens the original
request. Queued work follows the work that started, in
the order it will start; its menu adds **Do first** and **Do later**, and the
grip at the start of its state line lets you drag it among the queued cards or
move it with **Alt+Up** and **Alt+Down**. Each move leaves a one-line record
with the new priority. The conversation has a **While you were away** card: when you
come back ten minutes or more after you last saw the end of the conversation and
something happened meanwhile, one card sits where you left. It counts and names
the decisions waiting for you, work that is blocked or failed, work that
finished and PRs that opened, each with a link to its report, timeline or
decision. **Jump to first new item** moves to the first new entry, and
**Dismiss** removes the card for good, also after a restart; the records under
it stay as they are. Before the first read the tray says it is checking, and it
never reports "no work" unless the read succeeded. The tray counts
the same rows Bridge shows for Tars work, so the two always agree. When Tars
delegates work, its message carries a work flow: request, Tars's decision,
each stage of the run and completion. It is folded to the work's title; where
the work stands now is on its card, so the conversation does not repeat it.
Open it and select the request to see what
the work was handed, a stage to see it on the run timeline, the review stage to
see the review, or completion to see the result report; **Show in Bridge** is in
each stage's more menu.
For ordered work, ask "Start C only after A and B finish." Name up to eight
earlier items in the request or existing items in the same profile. Choose
**View prerequisite** to see what is holding up C. Expand C to see how many
conditions are met and select another prerequisite by its title and status.
Go back to return to C with the same search and filter. If an item fails,
is cancelled, needs confirmation or has a pending instruction, changing
priority or choosing **Start now** cannot bypass the wait.

If C needs the files, ask "Start C with A and B’s changes after both PRs
merge." **Open prerequisite PR** opens the PR holding up the work. If a PR is missing or inaccessible, check **Needs you**. Tars
checks that each published revision merged into the same remote base branch
in the same repository, then starts C in a new workspace at the verified
commit. Expand C to see the starting branch and commit. A later PR targets
that same base branch. This request does not
authorize publishing or merging. Leave
**Include working changes** off. If verification fails, check the PRs and
repository access before resuming.

If Tars cannot complete an automatic check, look in **Needs you** or the
conversation. Choose **Draft a status check** to prepare a message for the
affected work. Tars leaves existing drafts intact. Review and send the message
yourself. If CI or review assessment fails before Tars can decide on a fix,
the unused attempt for that revision is returned.

While work runs, one status line above the message box says "2 running now",
and adds "1 not updated recently" when Stave has observed nothing from a
piece of work for a while. Select the line to open the oldest running card
without recent updates, or the oldest running card if there is no alert.
Queued cards distinguish the profile limit from the global limit. Preparation
and recovery can hold slots even before a run starts. Where a
reply Tars is still writing will appear, **Thinking** shimmers beside the moving
mark. Replies have no name line. A thin rule names each day, and a message's
clock time shows beside your bubble only while you hover or focus it; records
sit on a timeline rail between messages, with the time on the first of a run.
The conversation's text follows the chat font size setting. The sidebar's **Tars**
entry shows the moving mark with the number of running work and an amber count
of what needs you; collapsed, it shows one dot, amber when something needs you,
blue when work only runs. The conversation keeps only words, decisions and the
moments work completes, is blocked or is cancelled, each with the state tag's
word. The timeline connector stops around result cards; text-only records still
join on the rail. Completed, blocked and failed work shows a result card there, aligned with the other conversation cards: the completion
criteria with short **Check passed**, **Reviewed**, **Reported**, **Not met**,
**Unconfirmed** or **Not reported** badges under **Full summary, criteria and evidence**.
The detail header counts confirmed criteria; agent-only results say **2/2 reported met**.
**Evidence & review** unfolds sources and stage-wide checks, with **Open review**.
Only checks or reviews of the final version confirm an item. More space above
Completed separates it from the preceding result. The card and **Report** open with a short final summary and the recorded output links. Expand the details for the full stage summaries, criteria, sources, revisions and evidence. Missing summaries are labeled explicitly. Unmet or unverified criteria, remaining work and explicit limitations in the summary stay visible, including completion accepted without a Stave check. Earlier-stage limitations appear as stage-labeled historical notes that may have changed later, rather than current unresolved warnings. Stop or cancellation reasons appear before the summary. Result text follows your chat font size; Report uses the panel font size. The card also shows **Open report**, the changed files with **View changes**,
the review's result and the pull request. Blocked or failed work adds the reason,
the tool's own message under **Technical details** and the controls it admits, such as
**Resume**. A cancel stays one line. Updates arrive as soon as Tars saves them, without
waiting for a refresh.

The **Outputs** button in the tray's title bar, such as "Outputs (4)", opens
a list of what work produced: the
**Result report** once a run ended, **Changes** when it changed files, the
**Review** once the reviewer reported, and links the report recorded, such as a
pull request (which opens in the browser). Each output shows its kind's icon,
and at its end whether it opens beside the conversation or in the browser. The button shows only when
there is something to list, and the header's counts are about work only. An output, or
the **Request** icon at the bottom of any work card, opens the side view beside the
conversation; on a wide window it takes the tray's place at the tray's width, so
the conversation does not move, and the tray folds to its header until you close
it. Each panel names itself in its title bar: the tray's **Work**, and the side
view's kind, such as **Run timeline**, with the work's title under it. On a
narrow window it opens between the conversation and the message box, at most 40%
of the height, and scrolls. Switch between
**Request**, **Report**, **Changes**, **Timeline** and **Review** at its top; Esc or the
close button closes it and returns focus to what opened it. You can also ask,
such as "show me the report" or "보고서 보여줘"; Tars only opens the view and
cannot change work that way. Opening and closing it is never recorded in the
conversation.

- **Request**: what you handed the work, readable as soon as it is admitted,
  even while it waits in the queue with no task or run yet, and after it
  changes state or Stave restarts. **Your message** is the message that started
  the work exactly as you sent it, with when you sent it (or, when it was your
  choice on a Tars question, that question). **Tars's instruction** is what
  Tars wrote for this work; the run receives it together with your message.
  **N attachments** names the files and images from your message that the
  work carries; its run receives them with its first turn.
  **Completion criteria** lists the saved criteria. Long text, line breaks and
  code are shown whole, and each text has a copy button. For work Tars took on
  before this view existed, Stave reads the message that started it back from
  the conversation and shows it as **Your message**, next to the whole
  instruction the run received. When that message is no longer in the
  conversation, or the work was not started from a message, it says **The
  original message was not saved for this work** and shows the whole
  instruction the run received instead. You can also ask Tars for your
  requests in the order you sent them, for example "show the queued ones in
  the order I asked". Tars answers from up to the 20 most recent requests:
  when each was sent, its first 300 characters and the work it started. It
  says when an excerpt was cut and points you to this view for the full text.
- **Result report**: each criterion's status and what decided it (the agent's
  report in a stage, or a Stave check and its result), with the revision it was
  checked on and whether that is the final revision. Evidence is listed once
  under the stage that reported it, labelled **Verified by Stave**, **Provider
  result** or **Agent reported**.
  It shows what was true when the run ended, with that time, then what is unmet
  and what the run left behind.
- **Changes**: the execution workspace's changed files and each file's diff, as
  the workspace is now (not frozen with the report); **Refresh** reads it again.
  Select lines in the diff and choose **Ask about this** to quote the file, line
  range and lines into the message box; nothing is sent until you send it.
- **Timeline**: **Now** first (the state, the stage the run is on, what Stave
  observed and how current it is, and the run's recent progress, newest
  first), then stages with attempts (the current stage's time keeps counting),
  the run's own decisions (routes, waits, retries), hand-offs and controls, and
  the commands and tool calls, folded. Work without a run says whether its run
  has not started yet or the work ended before one started.
- **Review**: the reviewer's verdict and findings in its own words.

Completed work that Stave verified can open a PR ready for review. Choose
**Create PR** in the detail of its card in **Done** or in its report, or ask Tars
("open a PR for it"). At Balanced or Hands-off, a verified PR or merge
goal opens a PR automatically. Otherwise a confirmation card shows the repository, the base
and head branch, the changed files, the commit message and pull request title
(you can edit both and change the commit type) and the body built from the
report, rendered as markdown; **Raw text** shows exactly what is sent. **Open
PR** or Enter publishes. An existing pull request uses **Update PR** and keeps
its current review status. **Decline** or Esc publishes
nothing. Stave then pushes the verified commit to the work's branch and opens a pull
request. If creation reports an error, Tars checks GitHub for a PR matching
the repository, branches and commit before asking you to retry. Publishing never merges, deploys or force-pushes. After opening the PR,
Tars watches its checks for up to three hours, with one-to-five-minute intervals.
At Balanced or Hands-off, it can continue the same work to fix CI at most twice
and update the same PR after verification. Further failures ask you. For a draft PR, when all
reported checks pass, choose **Mark ready for review** or **Keep as draft**.
A PR already ready for review receives a notice without a decision. If GitHub CLI is unavailable,
Tars says so once and stops monitoring. The card folds to a record row such as "PR #12 opened · the work · click", and the pull
request appears in **Outputs** and the report. If a step fails, **Retry** opens
the card again and continues from that step.

Current-head unresolved code comments and changes-requested reviews wake Tars once per review round. At Balanced or Hands-off it continues the same work, branch and PR, then republishes only after verification; Careful asks first. Review rounds have a separate limit of two per PR across restarts and new heads, then Tars asks you. Approvals and reviews without requested changes only leave a short notice. Reads follow the same bounded PR-watch window; Tars does not post review replies on GitHub.

Tars publishes only a clean workspace matching its verified revision. Commit and verify changed work again. PR monitoring retries temporary errors; when monitoring stops, choose **Keep watching** in its notice to watch for another three hours without resetting automatic fix limits. A merge goal finishes when Tars observes the PR merge at the published commit. If a different commit merged, the work card appears in **Needs you** with a link to the PR.

To merge a PR Tars published, ask for it ("merge it") or ask for auto-merge ("merge it once the checks pass"). Tars merges only the open PR it published, only while its head is still the commit Tars published, and with the repository's default merge method. Merging now needs GitHub to report the PR mergeable with every reported check passed; Tars never overrides a failing check. Auto-merge lets GitHub merge once the required checks pass. A draft PR is marked ready for review first, and the remote branch is kept. When Tars cannot merge, the record says why: no PR, closed or already merged, head moved, not mergeable, checks not passed, or auto-merge unavailable. A merge cannot be undone, so its card has no **Always allow**. The work completes when Tars observes the merge.

A blocked card in the tray shows why and offers **Open report** (at the end of
its **Blocked** line when the card lists the block), which opens
the report on its unmet criteria with the next steps that work allows:
**Resume**, **Take over** or **Cancel work**, or for a completion Stave
could not verify, its decision card. A blocked or stuck stage in the work flow
shows its reason and opens the same place.

Work runs in an
isolated worktree on its own branch. When Tars names a built-in agent that
edits files (Implementer, Debugger or UI Polisher), that one agent does the
whole unit itself: it reads the code, makes the change, runs the narrowest
checks while it works and the full checks once at the end, and commits verified
work on that branch. Other work is led by the Supervisor, which does small work
itself and hands the rest to helpers. An independent
review on the other provider runs only when files changed, and a fix stage only
when that review asks for changes. Nothing is pushed until you confirm
publishing.
Uncommitted source changes are not copied unless you turn on **Include my
working changes**, the icon button next to **Send**, for that message: Stave
then snapshots the workspace's uncommitted changes (ignored files stay out)
without touching your files, starts the work from that snapshot and says so on
its tray card with the short commit. The toggle turns off after each send. What you type stays as a
draft, with that choice, when you leave Tars and after a restart; attached
files stay with it until Stave quits. A sent message clears it and a failed
send keeps it, with **Retry** in a notice at the end of the conversation. If the draft cannot be saved, sending stops and keeps it, and
quitting offers to keep Stave open, retry saving or quit without saving.
This also covers drafts from profiles you switched away from. Each draft is
saved to its own profile. **Pause**, **Resume**, **Take
over**, **Hand back** and **Cancel work** control owned work. You can
also ask in words, such as "stop it" or "I'll take it from here"; both go
through the same check, and each click leaves a record row in the
conversation. Work Tars holds shows a **Tars** label in Bridge and on the
task's run line. **Pause** and **Take over** in Tars, **Take
control** on the run line, and every **Stop** of its turn (composer, Esc,
command palette, run line) go through Tars too: the run is held rather than
cancelled, and the record names where you pressed it, such as "Pause ·
Verified result · Bridge · Applied" or "… · task view · Applied". A **Stop** in the task ends that turn only: Tars
keeps the work and resumes the run after your next turn there. Once Tars has paused the work, **Stop** ends only your
own turn. Take the work over before changing its agent in the composer. Asking Tars to run queued work now ("바로 실행해") starts it at once. Resume, hand back and cancel asked in words wait for you as a
decision card whose button says what it does, such as **Resume** or **Cancel work**. So do words you ask Tars to pass to running work ("tell it to go ahead"). If its task is in the middle of a turn, Stave keeps them and says them there once that turn ends: the card shows **Waiting for the run's current turn to end**, then **Said in the task after its turn ended**, or that they were not said because you took the work over, cancelled it or explicitly accepted its unverified completion first. Automatic, verified completion instead continues queued follow-ups in the same task, subject to the configured concurrent-work limit. A stopped run, incomplete report or stale or missing verification leaves the words unsent with a reason; the record keeps their text. Words confirmed while earlier ones for the same work still wait are said after them, in order, and are not said after you hand the work back. They survive a restart and are never said twice, and they grant no permission. Work you take over stays yours until you hand it back, and Tars
verifies handed-back work again before completing it. A run reporting its
criteria as met is not enough on its own: Tars completes work only when Stave
saw a check pass on the current revision in the final stage, or its
independent review passed on that same revision. Otherwise a decision card
asks what to do: **Accept as done**, **Cancel work**, or **Ask Tars
for new verification work**, which only drafts that request in the message box.

Waiting decisions and publish confirmations appear one at a time above the
message box. When several are waiting, open **All requests** to search by
request text, work title, agent or ID. Choose a result to open its card without
sending an answer. The count and **Previous waiting item** / **Next waiting item**
buttons let you review the queue without answering. Choices and edited publish
words stay with each card. Answering advances; a failed or refused answer stays
on its card. **Not now** (Esc) leaves the item waiting and moves to the next, or
returns to the message box when it is the only item. History keeps the question
with **Review above message box**, then its settled record. Long cards scroll
inside the dock while the message box stays reachable.

Approvals and questions from the agents of work Tars owns wait in the same
queue, oldest first, so you can answer them without opening the task. Each
card names who asks and the work, with **Open source task**. An approval shows
the request and **Deny** / **Approve once**; no key approves it. A question
shows up to four options (and **Other answer** when the agent accepts your own
words) or a text field, where **Enter** adds a line and **Cmd/Ctrl+Enter**
sends. A request with more than four options, several choices at once or a
typed value is answered in its task. After the answer is delivered the card
leaves and a record line stays in the conversation. If delivery fails, the
card stays with the reason and **Retry**. A request answered elsewhere, or
whose work ended, leaves the queue by itself.

When Tars needs you to choose, it shows a decision card above the message box:
a question with two to four options, each with a short reason, and a
recommended option when Tars has one. When Tars cites an earlier observation,
**Prior evidence** shows the source and result it cited. Bridge and the task's
return summary show the same choices, reasons, recommendation and evidence.
Choose **Open in Tars** to answer that decision. These summaries also show the choices for an unverified completion.

[Tars question](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/tars-question.png)

A confirmation (a control Tars proposed,
or a completion Stave could not verify) leads with what will happen: what it
does, such as "Cancel this work?", the work it is about, and the effect in one
sentence. A tool request it approves shows as a code block; the repository
and workspace are under a collapsed **Details**. An action that
cannot be undone, such as cancelling, accepting as done or approving a tool
request, says **Can't be undone** once, and its button is red. Its footer
shows **Not now** (Esc), which leaves the decision waiting, and the card's button, named by what it does (**Resume**,
**Cancel work**, **Approve**), with its key. A question's options are
a radio group: each shows its label, its reason on the line under it and its
number key, and the recommended one is marked and starts chosen; **Answer**
sends the chosen option. While it waits, the card has an attention outline.
Choose by clicking an option, or focus the card and press **1** to **4** or the
arrow keys, then **Answer** or **Enter**; keys typed in the message box stay
text. When exactly one decision waits in Tars's latest reply
and you have not written since, a short reply such as "1", "yes" or "응"
answers it: a number picks that option, a yes picks the recommended one.
If another request is showing, the first send reveals the question and keeps
your words in the composer. Check the question before sending again. Retrying
a saved message never turns it into an answer to a new question.
Anything else goes to Tars as a message. Cancelling and accepting as done are
never a default: they never start chosen and "yes" never picks them; choose them
yourself, and **Answer** then carries the danger tone instead of the filled
primary. An answered card folds to a record row such as "Keep it running ·
Should I pause the release check? · click · Answered". Records of controls,
delegations, publishing and words for a busy run share that row: a status mark,
what was done to which work, where it came from and its outcome, with a refusal's
reason on the line under it. Answering twice applies
once, and a different answer to an answered decision is refused; if Stave
could not apply your choice for another reason, the card stays open. If the work
changes before you answer, the card says it is no longer valid and Tars asks
again once by itself. Every waiting card also has **Dismiss**: it closes the
card for good without choosing, applies nothing and removes the decision from
**Needs you** and Bridge; the card folds to a "Dismissed" record. Dismissing
Stave's check for an unverified completion leaves the work blocked in the tray
with its own controls. A question or a proposed control also stops waiting
when a newer request addresses that same work ("the conversation moved on"), and Tars can
withdraw one of its own earlier cards that no longer fits ("Withdrawn by
Tars"). Decision cards also wait in **Needs you** and in Bridge. Cards with several options open Tars from Bridge. In **Agents**, the
Supervisor's work list hides what Tars delegated; turn on **Show Tars work** to
include it. **Cancel message**, the icon button beside **Thinking** or
**Queued**, stops unfinished reasoning; it does not undo admitted work. A
message Tars could not answer, including interrupted reasoning, shows a notice
in its reply's place; **Edit and resend** puts its words back in the message box
to send as a new message. Finish or clear a different draft and deselect other
work first. If a reply to a send is lost, Tars checks for the saved message.
**Retry** reuses the original request only while the draft stays unchanged.
Editing it starts a new request on the next send.

A timeout (five minutes per attempt), a cut-short
answer or a passing model problem is retried once by itself, and the message
says it is trying once more. If the selected conversation model cannot be used,
Tars answers once on the provider's default model, and a note under the answer
says so. A reply the model writes as plain prose, or with any text around its
structured reply, is kept as written, without proposals. A short reply that
only declines, with no reason or next step, gets a note suggesting you add
details or choose another conversation model. Anything
else, or a second failure, is not retried, and the notice says why and what to
do next, such as checking the account or choosing another conversation model.
Before a Codex model turn starts, temporary workspace-routing discovery failures
get up to two short retries. If starting still fails, Stave shows a short error
so you can try again. An executing turn is never replayed by this recovery.
If one action in Tars's reply is malformed, only that action is left out, and
the message says how many were; the reply and the other actions stay. A queued
message says why it waits (an earlier action's result, or your saved agents
loading) and waits at most a minute: then it goes on, or, when your saved
agents still have not loaded, it stops with that reason so you can resend it.

Higher numeric priorities start first, with oldest first on a tie. Independent
responsibilities start concurrently, including work in separate worktrees of
the same repository. Each is prepared on its own, and each run starts, takes
your words, pauses and cancels on its own, so a work whose start or task read
is slow never delays another work's start, words or pause. **Settings → Concurrent responsibilities** defaults to
**0**, which adds no limit. Set a positive number to bound admissions; lowering
it leaves existing runs running. **Start now** explicitly bypasses this admission
limit for the selected queued work. Waiting work yields its slot and admitted runs
may resume when their constraints clear. Queued cards show the observed active count and limit or a database
lock being retried. If the cause has not been observed, they say it has not
been confirmed. Provider/account limits and task ownership still apply.
Other execution preferences guide newly admitted work without changing an
existing run or granting permissions.

Tars also follows up by itself when work needs judgment: it became blocked,
its run or one of its helpers stopped its stage (followed up at once), its completion could not be verified, it ended with criteria unmet,
it waited an hour without change (a run you paused, a usage-limit pause, or
an approval or question you answer in its task), or a question Tars asked
became invalid. The message
reads **Auto-check ·** with its reason and the work's title, and
heads Tars's reply to it, so the two read as one item Tars wrote by itself. A stage
whose agent asks for your input or permission, or that waits for your
sign-off, reads **Needs your answer or approval**, and Tars gets the agent's question
and suggested action. A stage that one of Stave's own checks stopped (a
criterion not met or not verified, no report, a failed action) or that is
blocked on its environment reads **A Stave check stopped progress**, and
Tars says what to verify or do next instead of saying it asked you. It can
ask, propose a resume or cancel that waits for your confirmation, change a
queued priority or open a view. It never starts work by itself (it asks you
instead), never pauses, takes over or accepts work as done, and proposes
nothing about work you paused, took over or that ended. Each change gets one
follow-up; at most six start per hour, and no count since your last message stops them, so work that needs nothing from you does not wait for your next action. If work asks again after two follow-ups without any progress in between (no new run turn, stage attempt or report), Tars stops answering it, says so in the conversation and leaves the question to you until the work moves or you act. The same goes for work whose run ended: at Balanced and Hands-off a follow-up may continue it at once as a new run, and when two such continuations in a row end with the same result (no new commit or other change in the workspace, the same outcome, review verdict and unmet criteria), Tars does not continue it a third time. A part Stave could not read, such as an unknown workspace revision, never counts as a change, results that alternate between two values stop too, and Tars never continues ended work more than five times between two of your actions. The conversation and the work's card say its continuations kept ending with the same result or reached their limit, and the next step (accept, publish, cancel or a message to Tars) is yours. Every automatic continuation counts, whatever proposed it (a follow-up, a CI-fix or review follow-up, or Tars's answer to your message), and one automatic answer continues each work at most once; messages still kept for that work once Tars stops are not sent. A continuation you start yourself is never stopped. Your action toward the work starts the count again, and a restart keeps it. A run paused at the old turn limit of an earlier version gets an immediate follow-up, but Tars only proposes resuming it: it continues when you confirm, at every autonomy level. Unrelated messages leave other work's questions open. A stalled answer delivery explains its wait and releases later conversation messages within one minute; it is not sent twice, and settlement wakes the queue. Storage contention retries automatically at a capped delay.
A tray card's detail shows when Tars looks next, such
as **Next check** on waiting work.

Work continues while Stave runs and is reconciled after restart. It does not
run while Stave is closed or the computer sleeps, and a manual pause remains
paused. Publication and external communication need a separate request; no
publishing action stage is authorized by delegation. Existing provider safety
controls still apply: these instructions are not an extra shell sandbox.
Existing tasks are not adopted automatically. A run's acceptance report is distinct from host-verified checks
or a live external outcome.

Tars notifies you in the bell when a decision waits, a result is ready for
your next step, or work is blocked. A PR review decision and CI fixes that
reach their automatic attempt limit also notify you. Each fact notifies once
and resolves when it no longer needs you; actions Tars applies by itself stay
quiet. Open a notification to focus its decision card in Tars or the work's
report. Your existing sound and desktop notification settings apply; desktop
notifications stay quiet while Stave's window has focus.

Type **@** in the composer, then keep typing to search existing work by title,
repository or ID. Candidates appear only for the active **@** mention; there is
no persistent selector or separate search box. Arrow keys and Enter select a
result; Escape or leaving the input closes candidates. Choosing a result keeps
the surrounding draft and shows a chip with its title, state and short repository
name. The title and arrow open its result report. The separate × (**Clear target**)
removes only the selection and returns focus to your unchanged draft; another
**@** selection replaces it. Hover or keyboard-focus the title for the full path
and work ID. Same-title work uses a distinguishing repository suffix; work with
the same title and repository also has a number. Missing work shows an unavailable
notice and keeps your draft until you clear or replace the selection.
**Follow up** on a work card, result card or side view selects that work and
focuses the composer without sending. **View result** opens its report. Drafts
and selected work survive restart. Follow-up messages and structured reply
choices keep the work's stable ID even when its title or status changes.
While work is selected, Tars acts only on that work: new work, clearing and
actions on other work are refused. Clear the selection before
requesting independent new work or acting on several work items. A follow-up
for selected work, including completed work, continues it in its existing task
with the usual confirmation and ownership checks; when that is refused, nothing
is sent and no replacement work is created. A selection never grants tool
approval or publication permission; PR requests still require the existing
completed-work checks and final confirmation.

Full details: https://github.com/sendbird/stave/blob/main/docs/features/tars.md

### Keep several Tars profiles

A profile is a Tars of its own, with its own conversation, work, instructions and message draft. Every profile's work keeps running whichever one you are looking at.

1. Select the title of the Tars header (the profile's name) to open the switcher. Each profile shows what runs and what needs you in it; the title shows an amber count when another profile needs you.
2. Choose **New profile…**, pick a starting point under **Start from** (**General**, **Bug fixer**, **PR finisher**, **Researcher**, **Docs keeper** or **UI polisher**), change any field and select **Create**. Nothing is created before that.
   When your recent work with the default profile shows a habit (for example mostly bug fixes, or mostly one repository), **Suggested for you** at the top offers up to three profiles with the count behind each. **Use** fills the form and creates nothing; the X hides a suggestion for good. This is counted on your device from the last 60 days of work, from eight pieces of work on.
3. Under **Repositories**, keep **All repositories** or pick the ones the profile works in. Asked for work elsewhere, it says so and names a profile that covers it; it starts there only when you ask in your own message and confirm.
4. Choose a profile in the switcher to change the conversation, the Work tray and where the message box sends. What you typed stays with its profile.
5. **Manage profiles…** reorders, pins, edits, archives and restores. A profile with unfinished work cannot be archived; the list names what is left. The default profile cannot be archived.

**Tars settings** are shared by all profiles. The default profile uses the same name in Settings and **Manage profiles…**. A profile's own autonomy level, reasoning model, concurrent work limit and **Always allow** rules apply only to it. With more than one profile, notifications name the profile, and opening one shows it.

## Tars bulk control and cleanup

Ask Tars to "stop everything", "pause all running work", resume all, or explicitly cancel many responsibilities. Limit the request to one repository or a list of responsibilities when needed. One card lists only the work the action can apply to, with each skipped item's reason; ended work is counted on one line instead of being listed. Confirmation is always required, regardless of autonomy. Pause and resume apply to the work's current state when you confirm; cancel skips work that changed since the card appeared, and never cancels work you took over. Cancellation cannot be undone and has no default Enter shortcut.

Ask to "clean up the finished work" or choose **Clean up finished work** in Done. Each profile has its own preview, and confirmation applies to the items that preview showed. Cleanup archives execution workspaces and does not remove Work cards (use Clear for that). Ended work without a workspace is listed as **No workspace to archive**; when nothing can be archived, the card says why and offers only **Close** instead of a disabled action. Only completed or cancelled work with no running activity, pending/open PR, dirty files or unpushed commits can be archived; unfinished work is counted on one line. The host checks each workspace again when confirmed. When pull request status is unavailable, every item is skipped and one line says to sign in to GitHub CLI or use the cleanup center. The result record offers **Restore** for archives; an archive whose branch was deleted comes back read-only. If Stave stops while a cleanup or bulk control runs, its record shows what ran and offers **Continue** for the rest. Branch deletion and permanent deletion of already archived workspaces require an explicit request and cannot be undone; force deletion is never used.

When the pull request of finished work merges at the commit Tars published, Tars archives the workspace it created for that work by itself. This includes work whose goal was to open the pull request: after the first three hours, eligible work is checked again after 30 minutes, one hour, two hours and then every four hours. If access fails on four retries, use **Keep watching**. These checks do not restart automatic CI fixes. Tars removes the managed worktree and keeps the history, local branch and remote branch. The record this leaves in the conversation, **Archived the workspace after the merge**, offers **Restore**. Turn this off with **Archive the workspace after a merge** in Tars settings, on the **Work** tab. Tars does not archive a workspace you made a request from, one that other unfinished work or another open task of yours uses, or one with changed files, unpushed commits, a running turn, an open terminal or a request waiting for you. It retries for a few minutes while something is still running; otherwise the work's card in Done reads **Done: PR merged — the workspace was kept:** with the reason, and you archive it with **Clean up finished work** when it is ready. Work you accepted or finished yourself, and work without a pull request, is not archived automatically.


@page review | Hand off | Review and delegation | guide
@lead Check changes yourself in Review mode, hand them to another model as an AI review, or let an agent create delegated tasks. Results gather in the Task panel: its Result line, and its Outputs tab.

| Method         | Where to start                                                            | Result                                                                |
| -------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Review mode    | The **Conversation / Review** switch, **Review** on a changed-files card, Cmd/Ctrl+Alt+R | Diff, line comments, **Sign off** or **Ask for changes** |
| AI review      | **Request AI review** in the composer → **Start review**                  | A read-only child task reviews in one turn and returns a verdict      |
| Delegated task | An agent creates a child task, or a stage names another agent             | Watch and stop it in Task panel > **Overview** > **Subagents**                       |
| Outputs        | Task panel > **Outputs**                                                  | Saved answers, changed files, run reports, newest first |

Screens: [Review mode](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/review.png) · [Outputs](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/results.png)

## Send comments from Review mode

1. In Review mode, leave comments on diff lines.
2. Send them all at once with **Send review to agent** (Cmd/Ctrl+Alt+Enter).
3. Review again after the agent fixes them, and **Sign off** when it is good enough.

Use the arrows in a diff to move by changed row. The arrows beside **Diff comments** move by file and line across unresolved comments. Navigation leaves the review decision untouched. Check any changed or unverifiable file before choosing **Send anyway**.

When comparing candidates, check the starting commit and the latest task check counts. Missing checks are not a pass.

Review's **Diff comments** list opens each comment's line when selected. Remove a comment before sending it; a sent one says whether its lines changed since and offers **Resolve**. Sent comments stay after a restart until you resolve them.

**Mark reviewed** shows a notice with **Undo** for a moment. Once a review is decided, the main button becomes **Next review**, the next result or sign-off waiting in Bridge; in Review, J and K move to the next and previous waiting review.

## AI review

An AI review runs as a read-only child task in the same workspace for one turn, and returns approve, approve with changes, or request changes.
Its progress shows on the shelf. When it is done, attach or view the result, run it again, or select **Check fixes** after fixing. Subsequent fix checks keep the original scope and outstanding findings. When the previous review ran on a stable clean commit, the reviewer uses it to locate the repairs.
The agent receives a review's answer only with the message you attach it to.

## Delegated tasks

An agent can hand part of its work to another agent. A delegated task is a real task under the parent task.
The **Subagents** section in **Overview** shows whether each is running, waiting, needs you, completed or failed, and lets you view its progress, open the transcript, or stop it.
**View progress** opens the **Agent** panel in the right rail beside the conversation: where the agent came from, its state and a fact row (kind, model, effort, elapsed time, steps), what it is doing now, then what it was asked, its steps as plain sentences such as `Reading src/main.tsx` and its answer. Consecutive tool calls fold into one block, while running and failed steps stay in view. A subagent it started opens in the same panel with a way back, and the panel follows new steps only while you are at the bottom. Agent rows in Turn Activity, **View progress** on a subagent card in the conversation and **View** on a composer review open the same panel.

Skills listed in a saved agent store only their names. **What it received** marks them **Left out**. To attach a skill’s instructions to a message, select it with `$` in the composer.

From Bridge, open the task and select a subagent. Comparison candidates with a task and Tars work cards with a linked Agent run offer **View progress**. Select **Timeline** under Steps to see when measured steps overlap. Select a step on the chart to read its details. Steps without a measured interval appear below the chart. Switch back to **List** to read messages, tool details and nested agent results. [Agent progress timeline](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/agent-progress-timeline.png)

Open **Outputs** to preview files in the subagent’s assigned Scratch folder or files cited in its result. **Background** shows recorded commands and their available log output. Each tab appears when the selected agent has matching data. [Agent outputs](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/agent-progress-outputs.png)
**Needs you** means it asked a question or an approval and waits for a person; **Waiting** means it sits between turns on its own.
The counts above the list are filters (**All**, **Needs you**, **Failed**, **Running**, **Done**), and **Retry failed (N)** requests another attempt with the same instructions for each failed delegated task. At the concurrency limit, the queue keeps your revised instructions.
When two or more children write in their own worktrees, **Shared files** lists the files more than one of them changed, who changed each, and opens each worktree's diff. It compares files, not lines.
When a delegated agent waits for a person, the shelf tells you; answer in that task or with Reply to the delegated Agent.
A delegated task's approval or question also appears above the parent task's composer. **Continue** and **Decline to answer** close the question once the child accepts the response. If delivery fails and the question is still pending, the card shows the reason and lets you retry. A request already answered elsewhere or expired can be removed with **Close** (×).

The parent receives each subagent answer once, including after a restart. Each answer arrives whole; one longer than 4,000 characters arrives as its beginning with a reference to the full answer. An answer that does not fit the turn arrives whole in the next one. An answer counts as received once the provider accepts a parent turn that carried it, even if you stop that turn; a turn that never started leaves it for the next turn. If Stave cannot record that the parent received an answer, it sends the answer again with the next turn; after three failed tries it stops, tells you once on the task, and you can read the answer in the **Subagents** tab.

Unless you choose a workspace, a writing subagent uses its saved workspace preference or gets a new workspace if none is set. In the sidebar's Repositories view a new workspace is indented under the workspace that delegated it; a subagent's own subagent is indented under it. The parent row shows the number of nested workspaces; select it to hide or show them. A nested row's status mark shows the subagent's state (working, waiting, done, failed or stopped) unless a request needs you. Open, rename and archive a nested row as usual. A detached subagent's workspace becomes an ordinary row; one whose parent is archived returns to the top level.

When a task creates a workspace through Stave, the sidebar groups it under its parent in the same repository. An explicitly independent handoff stays separate. Creating a workspace does not start a subagent.

Select **Wrap up task** above the prompt to review workspaces created by this task and its children. After a successful agent run, or when the model suggests cleanup at the end of a conversation, select **Review** or **Later**. Check the paths and branches, choose the workspaces to archive and confirm the count. Stave rechecks each selection, keeps branches and leaves the current task open. Shared workspaces, uncertain ownership, active work and unmerged changes stay on the list with a reason. Restore archived items in **Clean up workspaces**. Worktrees created directly with Git may have no task record.

If a subagent request ends before Stave records the delegation, Stave tries to archive the prepared checkout with the usual safety checks and keeps its branch. If a name you chose is already in use, Stave reports the collision and suggests an available name when it can.

When you archive a workspace that has nested subagent workspaces, the confirmation lists them with **Also archive N subagent workspaces** (on by default). Each one is archived first with the same checks; if one cannot be archived, the dialog names it and the parent stays.

Stave archives a subagent's workspace automatically, the same way as a manual archive that keeps its branch, only when all of these hold: the subagent finished (completed, or stopped by the parent; a failed one can still be retried there), the parent task received its result, no other subagent workspace is nested under it, it has no uncommitted, untracked or Git-hidden edited files and no unfinished merge or rebase, every commit it has is in the parent workspace or the default branch, you did not restore it after an earlier archive, and the archive's usual checks pass. Any other subagent workspace stays and appears in **Clean up workspaces** as "Subagent workspace of …" with what kept it. Restore an automatically archived workspace from **Recent cleanup**; a restored one stays until you archive it. The optional cleanup policies (inactive, maximum, merged PR) also skip a subagent workspace that is still working, can be retried, has a result the parent has not received, has workspaces nested under it, or that you restored, even after its parent workspace is archived.

Expand **Subagent results** to inspect individual answers. Finished work folds into a summary. Even when folded, the list shows requests, failures, background work and tasks whose status is unknown.

The calling message also shows **Subagent results** above the answer. Each subagent appears as a run monitor card, and several cards sit side by side, wrapping into rows in a narrow window. Progress appears on the card of the subagent it belongs to, including one moved to the background, and never on another card (a resumed subagent's card shows only that run's progress); progress that names none appears only while a single subagent runs. A running card shows its model, current work, observed time and reported history; a returned card shows a summary of the answer. Select **View result** to expand the original answer and execution details across the whole row, or **Collapse result** to close them. Unknown times and costs are omitted. The composer retains its compact summary. **Result received** confirms that the answer reached the parent. The parent still needs to check it. **Open task** takes you to the child; if it is waiting on you, the button points to answering or reviewing approval there. The trace header shows the current activity while work runs. When the turn ends, it folds into one line: **Worked for** and the elapsed time, with the step count on the right. Read the final answer in the message body. Select the header to read every step in order. While the turn runs, the latest interim update and running subagents stay visible. A failed tool call is marked on its own row and does not change the header. Questions and approvals that wait for you stay visible. Activity and conversation search can take you directly to a matching step.

Screens: [Subagent results](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/subagent-results.png)

@page automation | Automation | Schedules, check-backs and Bridge | guide
@lead Put repeating work on a schedule and work to revisit on a check-back. Whatever needs your hand, across all workspaces, gathers in Bridge.

## Schedules and check-backs

| Aspect       | Schedule (new task)                               | Check-back (existing task)                                      |
| ------------ | ------------------------------------------------- | --------------------------------------------------------------- |
| What it does | Creates and runs a new task in a repository each time | Adds a turn to one existing task to wake it again           |
| Where        | Top bar **Schedules** > **New schedule** > **New task in a repository** | **Check back…** in the task tab menu, or **New schedule** > **An existing task** |
| When         | A set time or cadence, or **Run now**             | **On a cadence**, **When subagents finish**, **When its pull request needs fixing** |
| States       | On, Off (runs only from **Run now**)              | On, Paused, Stopped                                             |
| Limits       | 1 to 8 concurrent runs (default 1)                | One per task. Claude and Codex only. Pauses while that task has an active agent run |

Cmd/Ctrl+K then A also opens Schedules. Start-a-task schedules that an agent creates through MCP start Off; check them, then choose **Turn on**. A schedule an agent sets up can also run once at a date and time, shown as **Once on …**, after which it turns itself off.
Saved history separates finished, failed and skipped runs. Open the latest failure directly. **Run now** keeps a paused schedule paused.

Screens: [Schedules](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/schedules.png)

## Bridge

Open **Bridge** in the sidebar or top bar. Work that needs you comes first. Each conversation shows its title, request or current activity, project and branch. Look for the filled row with a right chevron to find the selected conversation. A clock shows how long a request has waited. On wide windows the first conversation opens beside the list. On narrow windows select a conversation and use **Back to list**.

1. In **Attention**, check a command and its permission scope or answer a question. Use **Show request** to inspect another request in the same conversation.
2. Choose **Next request** or press N. In the list, move with the arrow keys or J and K. Answers stay with their requests across filters and a visit to the task in the same window.
3. Check **Progress** for active work and scheduled checks. A run paused at a usage limit without a reservation also needs your attention. **Problems** shows failures and blockers.
4. In **Results**, check the answer and evidence and choose **Mark reviewed**. Reading the conversation leaves the review pending. Use **Next result** or send a follow-up in the same conversation. You can also continue an idle conversation before its first result. **Switch project and stay in Bridge** opens the selected task without sending a message.

Depending on the blocker, resume the run, retry the stage or review the runtime change. In another project, you can approve once, deny or answer a blocking question after the host verifies the request. **Reload** checks an uncertain delivery without sending the response again. Switch project to answer an asynchronous question.

A conversation can count in several views. Unlinked PRs and Tars requests blocked before task creation have their own rows. You can answer across repositories when the host can verify the request. If delivery is uncertain, check the task before retrying.

Screens: [Bridge](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/bridge.png) · [Review an approval in Radar and Bridge](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/bridge-attention.png)

## Notifications and issues

When Stave reopens, requests that can no longer be answered move to history. Requests that still accept an answer stay available. Restoring existing notifications is silent. An agent run that was already stopped for you before the restart or update does not raise a new "Needs you" notification.

- **Notifications** in the top bar collect questions, approvals and completions. The bell and Dock badges count tasks with a live action for you. An agent run notifies once each for a sign-off request, blocked, stuck and completed. Choose **Allow once** or **Deny** (Cmd/Ctrl+Enter or A, and D) for approvals; the row shows the request's summary and command first, and a risk-flagged or long request offers only **Deny** and **Open task**. Click a choice on a short question with up to four fixed options. Use **Open task** for longer questions, multi-step questions, multiple selections, typed answers, and persistent approvals. A sent answer is confirmed briefly before the row moves to History. Unavailable requests move to History without an answer, and delivery errors offer **Open task**. **Answer from notifications** in Desktop Notifications controls these shortcuts. New notices also show as toasts at the top-center. Branch status notices appear at the bottom-right, above the composer and the status bar.
- **Issues** in the top bar lists the Crane and Jira issues assigned to you; **Assign to agent** opens Kickoff from the list, board or detail pane. You can edit the instruction before starting. Stave attaches the issue description, reproduction steps and linked PRs as reference material. If the list is newer, Stave refreshes the detail. If current detail is unavailable, it attaches the issue summary and any PR links available in the list. Connect them in **Settings > Integrations > Issues**. **Filter** opens one searchable list of source, status, priority, project and label values, and **Updated** beside it keeps tickets updated today or in the last 7, 30 or 90 days or this month; the applied filters show as chips you remove one at a time or with **Clear all**, beside the number of matching issues. For a bug with an existing fix PR, ask the agent to try the reporter’s original steps on the PR base and head and report both revisions and results.
From the workspace row menu, choose **Pause completion alerts for 1 hour**.
The bell keeps completed turns and agent runs. Pop-ups and sounds for those
successes pause on this device. Questions, approvals, blockers and failures
still notify you. Reopen the menu to check the end time or resume early.

When you are already looking at the completed answer at the bottom of the
active conversation, Stave skips that turn's in-app toast. Scrolling back,
covering the answer, or switching to a different task keeps the toast.

Screens: [Notification bell](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/notifications.png)

## Activity outside Stave

**Activity** in the sidebar shows Claude Code and Codex sessions you started outside Stave, such as `claude` in a terminal, and the sub-agents a Claude Code session runs. It is off by default: turn on **Settings > General > Activity outside Stave**, or choose **Turn on** on the page. When it is on, Stave reads those tools' transcript files on this computer, in memory only; nothing is saved or sent anywhere, and nothing is read while it is off.

- Sessions written in the last 30 minutes are grouped by the Stave project whose folder contains them. Each shows its status (**Working**, **Waiting for you**, **Idle**), branch, current action, elapsed time, steps, context size and "N of M agents running", with a card per sub-agent.
- On a session or sub-agent card, select **View progress** to read the latest 32 message and tool summaries as they arrive. Select **Back to Activity** or press Esc to return to the cards. The **Close Activity** button at the top closes the Activity page.
- The sidebar badge counts working sessions plus running sub-agents. Sessions Stave started stay in their tasks and are not listed.
- It is read-only: there is no way to steer or stop a session from here. Claude Code and Codex sub-agents appear under their parent session when it is listed.


@page tools | Tools | Workspace tools | reference
@lead Tools you use outside the conversation. Most open from a right-panel button or Cmd/Ctrl+K followed by one letter.

## Tool list

| Tool              | How to open                                                | What you mostly do                                                                    |
| ----------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Terminal          | **Terminal** in the right panels, Cmd/Ctrl+K then the backtick key | A shell in a work-area tab. The tab's + menu has **New Terminal** and **New CLI Session** (Claude, Codex) |
| Command palette   | Cmd/Ctrl+Shift+P                                           | Search app actions, tasks and settings. Scope: **This workspace** or **All repositories** |
| Go to file        | Cmd/Ctrl+P                                                 | Open a workspace file by name                                                         |
| Search in files | Cmd/Ctrl+Shift+F | Search the current workspace for literal text or a pasted multiline block. Editing or clearing the query stops the previous search. Switching workspaces clears the search. **Result limit reached** means some matches or preview text were omitted. |
| Runner   | **Runner** in the right panels, Cmd/Ctrl+K then S | Saved commands, processes such as dev servers, and triggers, stored in `.stave/scripts.json` |
| Lens              | Lens in the right panels, Cmd/Ctrl+K then L                | A built-in browser tab. **Pick element** and **Visual comments** add page context to the task draft |
| Information panel | **Information** in the right panels, Cmd/Ctrl+K then I     | Todos, notes, links, documents, memory. **Create task** from a link row               |
| Scratch           | **Scratch** in the right panels                            | On desktop, **Save a copy** saves the full file outside the workspace before archival. File icons identify types in the list and preview. Choose **Mark an area** on an image to copy a note with its original pixel coordinates. Images in `.stave/scratch/runs/<id>/` can show logs from the same run folder. Use **Hide file list** for more room. If the selected file disappears, another file will not be attached in its place. Results shows HTML, images, Markdown and files in `artifacts/`. Choose a type or select **All files** for screenshots, logs, command output and JSON an agent saved to `.stave/scratch/`, newest first, with a live preview. Lens screenshots land in `.stave/scratch/lens/`; sub-agents' files are grouped under **Sub-agent <id>**. For Claude sub-agents, Stave names the scratch folder using the agent type and a short hash. A dot on the button means files arrived that you have not seen. Expand the preview for more space or zoom into an image. Read long Markdown in sections and open larger HTML on demand (up to 10 MiB). A log over 256 KB shows only its end; **Open in editor** shows all of it. Right-click a row or use the paperclip for **Attach to message**. In a project's main checkout, files older than 30 days are removed automatically If you switch tasks or workspaces while a file is being attached, Stave cancels the attachment. Select the file again in the intended task. Sent Scratch files show the filename above its folder. |
| Inline HTML pages | Shown by an agent in the conversation                      | See charts, tables and mockups in the chat; **View source**, **Save as HTML file**    |
| Data views        | Shown by an agent in the conversation                      | Tables, charts, stat tiles, timelines and heatmaps drawn in your theme; sort, **Filter rows**, page and **Export** a table |
| Standalone CLI    | **Open Standalone CLI** in the top bar                     | Opens a CLI outside any workspace; set its folder in Settings > General              |
| MCP               | Settings > MCP                                             | **Shared with all providers** for Stave sessions. **Add server** for provider files. **Local MCP Server** for Stave tools. |

To start a new piece of work in the same workspace, open the section menu at the top of the Information panel (**Configure information panel sections**) and choose **Reset panel…**. Every section that has content starts checked, with its item count: **Shared instructions** (including an unsaved draft), todos, notes, each kind of link, custom fields and **Plans**. Clear a box to keep that section. **Reset** clears the checked sections. Plan files are not deleted: they move to `.stave/context/plans/archive/<timestamp>/` and leave the list. Select **Undo** in the notice that follows to put the contents and the plan files back; a plan file you recreated with the same name in the meantime is kept. An agent can do the same reset with the `stave_reset_workspace_information` tool. It asks for your approval unless the provider's Mode Preset lets the AI act without asking, and its reset has no **Undo**.

Choose **Copy table** on a Markdown table or **Export** on a data table. Check the row count and order in the menu. Copy all matching rows across pages as Markdown for a document or TSV for a spreadsheet. TSV preserves values such as `-1,234` and `-12.5%` and prefixes potential formulas with an apostrophe. Data tables also offer a CSV download. On a chart or heatmap, choose **Table** to see the values. A dash marks a missing reading. A zero means the reading was zero.

In a long reply, select an appendix heading to expand it. Find opens matching appendices while you search. To read a Mermaid diagram, choose **Enlarge diagram**, drag to move around and press + or − to zoom. Press 0 to fit the diagram or choose **Show source** to read the text.

To copy part of a table in a reply, choose **Select cells** and pick the first cell. Shift-click another cell or press Shift with an arrow key to extend the range, then use the copy button. Sorting, searching or changing pages clears the selection.

Read the answer first, then browse the separate pages and views in publication order. Multiple HTML pages use short previews. **Retry preview** reloads only the selected page and clears its unsaved changes. It does not ask the agent to run again.

Agents show a data view without being asked when a reply holds a table, numbers across groups or over time, headline metrics or a schedule, and an inline HTML page when it explains a flow, architecture or layout or needs a bespoke or interactive page. A data view holds its data inline (up to 256 KB; a table up to 500 rows, 10 per page) and runs nothing; a `stave-view` code block in a reply draws the same view. Page text starts at 14 pixels, the size of the reply around it. A tool from an MCP server you added can show its own view in its tool row; **Show text result** in the view's header opens the tool's plain text result with **Copy**, and it opens by itself when the view has no data to draw, such as after a failed call. Inline HTML pages accept up to 5,120,000 characters, including the agent’s pre-display check. Workspace `.html` and `.htm` file previews accept up to 10 MiB (10,485,760 bytes) without a dev server; the editable limit for other text files is 1 MiB.

In an HTML page shown in the conversation, choose **Comment**, select an
element, write feedback and choose **Add to draft**. The composer shows a
removable **HTML comment** chip. The agent receives the comment and its element
reference when you send the draft.

In an MCP App view, choose **Open beside task** to keep the app visible next
to the conversation. Close its pane or choose **Show here** in the tool row
to return it to the conversation. Stave restores the pane after a reload.
Moving or reloading the view starts a new session from the saved tool result.

In the desktop app, open a PDF from Explorer or a chat link. The read-only
viewer shows the page count and renders pages near the visible area. Use
**Fit width** or **Actual size**. PDFs up to 64 MiB are supported.

Larger UTF-8 text files open in a read-only reader. Use **Previous chunk** and
**Next chunk** to browse, **Find in file** to search for exact text, or **Follow
tail** to keep the newest output in view. Chat links with a line number jump to
that line. Terminal color codes are stripped. If the file changes while you
browse, choose **Reload** to start reading the latest revision.

Use **More browser tools > Find in page** or press `Cmd/Ctrl+F` while Lens is focused. Type to highlight matches. Press `Enter` or `Shift+Enter` to move between matches and `Escape` to close search even when the page is focused. Leaving the preview also closes search.

In Lens Preview, select the phone icon to open **Viewport size**. Choose **Phone**, **Tablet**, or **Desktop**, or enter a width and height and select **Apply**. **Rotate** swaps the dimensions to check the other orientation. Lens scales the preview to fit the pane and keeps the requested CSS layout size. Select **Fit** to follow the pane again. In narrow panes, use **More browser tools** to find **Pick element** and **Visual comments**.

With **Show beside task** enabled, agent previews reuse a separate group with Lens tabs or open a right split. The task keeps focus.

Open a task before turning on **Visual comments**. Comments and captures stay in the draft of the task selected when you add them, including when you navigate or reopen Lens. Each draft holds up to 50 comments per Lens tab. Closing that task's tab stops visual comments until you select an open task. When you compare sent feedback and only the preview size changed, use **Match <width>×<height> and check again** to restore the captured size and compare.

While drafting a visual comment, use Cmd/Ctrl+click to select up to eight elements with one pin number. Paste an image into the comment field to add a thumbnail to the feedback tray. To attach a diagnostic entry, open **Console** or **Network**, select the entry and choose **Add to chat**. You can remove the attachment in the task composer.

An empty Lens lists **Running in this workspace**, the servers this workspace's own processes listen on; select one to open it. A reopened Lens tab whose page did not load offers **Try the original address again** in the same tab. When you compare sent feedback at a different page size, **Match W×H and check again** resizes to a preset width first. In Review, a saved Lens check offers **Show comparison** for the earlier record and **Check the current screen again**, which opens the page in Lens only while this workspace's own server serves that address; otherwise it says why, and the earlier verdict never applies to the new screen. A visual comment stays with the task you made it in, even if you switch tasks before its capture finishes.

Screens: [Command palette](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/command-palette.png) · [Runner](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/workspace-tools.png) · [Information panel](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/information-panel.png) · [Lens toolbar](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/lens.png) · [Settings > MCP](https://github.com/sendbird/stave/blob/main/docs/screenshots/guide/en/settings-mcp.png)

```callout tip "Keep the Local MCP Server on"
The AI can use Stave features such as the Information panel, workspace documents, schedules and Lens only while **Settings > MCP > Local MCP Server** is on. Agent runs need it too.

In chat, ask the AI to find a past task by title or project, list saved agents, check recent agent runs, or restore an archived workspace. If the branch is missing, Stave can reopen the history in read-only mode without running setup. If recreating the checkout requires a saved setup command, restore the workspace yourself in **Clean up workspaces**.

In **Settings > Browser > Lens > Site tools (WebMCP)**, allow agents to run tools that the current page registers. The setting is off by default. Reload an open page after enabling it. Site Access and agent pause still apply, and a tool can change the page using the site’s current session.

With Lens CDP tools enabled, loopback addresses and active Orbit service hosts for the current workspace skip approval by default. Change this in **Settings > Browser > Lens > Developer Mode > Advanced options** under **Skip CDP prompts for local development**. When prompted, **Allow once** grants access in that workspace for 15 minutes after the last CDP action on that host.
```

In the Stave checkout, you can copy the decision and Lens journey commands from `config/workspace-check-candidates.json` into Runner and select them as workspace checks. They run the desktop app with local fixtures and check both successful behavior and recovery or refusal.

In **Runner**, use **Services & commands** to search for and run a service or command. Closing the panel leaves it running. **Command history** shows the latest output of finished entries.

In the desktop app, **Runner > Services & commands > Listening ports** shows local servers associated with the workspace, even when an agent or terminal started them directly. Check the bind address and process name, then select **Open in Lens**. **Owned by Stave** identifies a registered terminal or script. **Inferred** uses the process's working directory or a parent process.

Lens opens only in the desktop app. Closing a CLI tab ends its process.

Lens tells the agent when a page action changes the URL, opens a popup, handles a JavaScript dialog, or changes the DOM. The agent can check the expected URL and choose how to answer a dialog. Lens accepts alerts and dismisses confirmation, prompt, and leave-page dialogs by default while the agent is working. When you drive Lens directly, dialogs use the browser’s usual behavior.

An agent can take a Lens screenshot while the tab is hidden. If Lens cannot prepare a frame, show the Lens tab and retry the screenshot.

Lens masks passwords, payment and one-time-code fields, and cross-origin frames in agent screenshots and visual-comment images. The Screenshot menu saves the original image locally. Stave asks you to approve a download during an agent tool call or within five seconds of an agent action in the same Lens tab. An approval applies to a single file. Stave cancels the download if you deny it or leave the request unanswered for 60 seconds.

## Common shortcuts

macOS uses Cmd; Windows and Linux use Ctrl. See the full list with Cmd/Ctrl+/.

| Keys                     | Action                               |
| ------------------------ | ------------------------------------ |
| Cmd/Ctrl+N               | New task                             |
| Cmd/Ctrl+,               | Settings                             |
| Cmd/Ctrl+Shift+P         | Command palette                      |
| Cmd/Ctrl+P               | Go to file                           |
| Cmd/Ctrl+Shift+T         | Reopen closed tab                    |
| Cmd/Ctrl+Alt+R           | Toggle Review mode                   |
| Alt+P                    | Select model                         |
| Alt+1 to Alt+0           | Switch to the model mapped to that key |
| Cmd/Ctrl+K then G        | Agents                               |
| Cmd/Ctrl+K then A        | Schedules                            |
| Cmd/Ctrl+K then Q        | Side question                        |

@page help | Help | Troubleshooting | reference
@lead Where first-time users usually get stuck, and what to do. The repository's feature guides have the full detail.

## By symptom

| Symptom                                    | What to do                                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------- |
| No provider in the model list              | Install and sign in to a CLI, then check **Settings > Accounts > Getting started**          |
| All right-panel buttons are disabled       | Open a repository first                                                                     |
| The AI does not know your notes or links   | Turn on **Settings > MCP > Local MCP Server**                                               |
| An agent run stops at every approval       | Check that the permission under the agent's **How it runs** is Auto                         |
| A run is halted with limit reached         | Select **Resume** on the run line (only runs paused by an earlier version show this)        |
| Stopped by a usage limit                   | **Resume at reset** or **Resume now**. With several accounts, turn on the run's account pool |
| Create PR or the PR status is missing      | Run `gh auth login` in a terminal                                                           |
| A closed task tab is gone from the list    | Closing is not archiving. Reopen it from Task History                                       |
| A dropped folder was not attached          | Drop or pick its files; attachments are files, not folders                                  |
| The Lens button is disabled                | It works only in the desktop app; also check that a repository is open                      |

## More documentation

- Feature guides: https://github.com/sendbird/stave/tree/main/docs/features
- Install guide: https://github.com/sendbird/stave/blob/main/docs/install-guide.md
- Agent runs: https://github.com/sendbird/stave/blob/main/docs/features/agent-runs.md
- Permissions and sandbox: https://github.com/sendbird/stave/blob/main/docs/features/provider-sandbox-and-approval.md

@page about | Help | About this guide and updates | informative
@lead This guide's source and screenshots live in the Stave repository. When a user-facing feature changes, the same PR updates the source and screenshots, and a new Heron revision is published.

```pipeline "Updating the guide when a feature changes"
Code change | User-facing behavior, labels or flow change.
Edit source | Update docs/heron/user-guide.ko.md and user-guide.en.md together.
Screenshots | Re-capture changed screens with the capture-guide-screenshots script.
! Validate | Heron validation must report no errors.
Publish | Create a new revision; a product owner publishes it.
```

## Where the source and screenshots are

| Item              | Location                                                 |
| ----------------- | -------------------------------------------------------- |
| Korean source     | `docs/heron/user-guide.ko.md`                            |
| English source    | `docs/heron/user-guide.en.md`                            |
| Screenshots       | `docs/screenshots/guide/ko`, `docs/screenshots/guide/en` |
| Screenshot script | `node scripts/capture-guide-screenshots.mjs`             |

Screenshot links point at the `main` branch on GitHub. Once re-captured screenshots are merged, the guide's links show the new screens.

## What this edition checked and did not check

- Labels and behavior were checked against the source and the Korean and English copy files in each change that altered a feature. 0.35.0 as a whole was not re-checked in one pass.
- Screenshots were captured from development screens with synthetic data. Behavior with a real signed-in provider was not re-run for this edition.
- The Lens screenshot comes from the browser build, so only the toolbar is shown.

## Finding text and navigating views

Press Cmd+F / Ctrl+F while focused in the conversation or its composer, or hover the transcript and choose the search button in its top-right corner. The find bar floats over the transcript and does not move messages. Enter at least two characters. It combines loaded messages, including unsaved streaming text and older inline snapshots, with local index hits for unloaded history and readable tool summaries. Each message appears once. Thinking and raw tool payloads are excluded. Selecting a match loads its history window automatically; **Load newer messages** moves forward again. Enter and Shift+Enter move between matching messages. The selected message stays selected after backfill completes. Sending a message or choosing **Back to latest** returns to the live transcript.

In **All repositories**, filter by repository name or path and by the last 7 or 30 days. This limits task results by last activity and message matches by message time. Messages with no recorded time appear only under **Any time**. Commands remain available regardless of these filters.

The command palette shows **In messages** after you type two characters, below
title results. It searches user messages, assistant replies and readable tool
summaries across registered repositories, with Korean and partial-word matching.
Results include highlighted snippets, match counts, last activity and labels for
archived and delegated tasks. Enter opens the matching message, even in older
history. Archived tasks remain read-only with an **Archived · Restore** banner until you restore them.
An indexing progress notice appears while existing history is being prepared.
Content stays local and is never sent to a provider by search.

In a terminal, Cmd+F / Ctrl+F searches the retained terminal buffer. Matches are highlighted. The counter shows your position and the total below 1,000 matches. At the limit it shows 1000+ matches. Enter and Shift+Enter move between matches; Escape closes the search. The terminal header shows Running or the completed command's exit code.

If a terminal or CLI view stops responding during heavy output, the command can continue running. The view shows a notice that some live output may be missing.

Closing Bridge, Agents, Schedules, Issues, or AI usage returns to the previous view. F6 and Shift+F6 cycle window regions. The sidebar view switch has text labels. Bridge without repositories offers Open repository.

When saving conflicts with a file changed on disk, use Compare, Keep mine, or Reload from disk in the editor banner. Saving again does not overwrite disk silently. Chat and Review diffs follow your diff display setting and collapse unchanged lines. Settings aligns short controls at the end of each row, and older changelog releases are collapsed. Markdown previews wrap paragraphs normally and offer highlighted code with copying.


## Saved Tars comparisons

Open a saved HTML output from a Tars report or Outputs to view it inside Stave.
Its local images, CSS and standalone JavaScript are stored with the page, so it
remains available after Stave restarts or the execution workspace is removed.
Original and revised outputs have separate saved copies. Older reports with only
localhost links still need their original source; Stave cannot recover a stopped
server. Saved copies remain in local app data until that app data is removed.

An answer that reported a run stage shows **Saved by this answer · Open <label>** under it. When one run collects comparison A and then B, each answer opens only the pages it submitted. A corrected report in the same turn keeps only the last report's pages, a page already previewed inside the answer is not repeated, and a page the run no longer keeps is counted instead of linked.

A screenshot, log, text, JSON or PDF file from the execution workspace (up to
20 MB) is copied the same way and shows its label with **Saved copy**; selecting it
opens the copy in your system's default app. A larger file, or one outside the
workspace, stays a link to the original.

The preview states whether the agent reported actual component rendering,
example data, a capture, or no source. This label is not independent verification.
A saved comparison does not need a server and cannot access a backend. If an
existing Runner process was linked, use **Start real app**, then
**Open real app** to visit its URL. Login, backend and workspace availability
still matter; starting a process does not prove the app is ready. If it fails,
continue viewing the saved comparison. Stave never starts the process merely
because you opened a saved output.

Saved HTML provenance and timestamps are assigned by the host. Helpers can hand
a local export path inside the execution workspace to the lead task; they cannot
promote another task's inline render. `livePreview` is supported only on saved or
local HTML artifacts. HTTP links must omit it. Root-relative asset paths require
a static export with relative paths. Markdown copied outside Stave describes
saved artifacts as local-only and omits their app-specific URI.

## Workspace cleanup and restore

For a read-only preview, ask the agent to preview worktree cleanup without
taking action. It can use `stave_list_workspace_cleanup` with `preview: true`
to report disk use, branch and pull request merge status, uncommitted changes
and in-use blockers. A merged PR counts only when its head commit matches the
current local branch tip. An unknown status stays unknown, and a partial size
is a lower bound. The preview changes no worktrees, files or branches.

Open **Clean up workspaces** from the command palette or a repository menu. The current project opens first. Use **Show all projects** to widen the scope. Review workspaces and branches, blockers and optional disk sizes. The dialog shows when it is checking
workspaces or scanning disk usage. Choose **Cancel checks**, **Cancel scan**,
or close the dialog to stop the read. During a batch action, choose **Stop
after current item** or close the dialog to leave the remaining items
unprocessed. If you reopen before the current item finishes, the list refreshes
after it finishes. If refreshing after a change is cancelled or fails, the
last checked list and recovery actions remain visible. Run **Refresh checks**
to select rows again. Select rows to archive, restore or delete.
Manual archive removes a managed worktree while preserving its branch, local
commits and history. Use Undo in the cleanup center or the Repositories view's
Archived shelf to restore it. Restore can recreate a branch removed during cleanup from the archived commit. A conflicting branch or folder leaves the workspace archived. If you delete a retained branch outside Stave and the archive has no saved changes, Restore opens the history read-only.

A workspace checked out on a commit rather than a branch (detached HEAD) keeps
that commit on a hidden Git reference, and Restore checks the same commit out
again. If the detached HEAD has commits that are on no branch, tag or remote
branch, archive is blocked: choose **Archive and keep files on disk** or create
a branch first. Such a workspace cannot save uncommitted changes on archive and
has no branch to delete.

You can also choose **Archive** from a workspace's sidebar menu. Confirming
there saves any uncommitted changes before removing the worktree. Include child workspaces explicitly in that confirmation. In the cleanup
center, turn on **Save uncommitted changes and archive** in the confirmation.
Staged, unstaged and untracked files are saved without moving the branch.
Manual and automatic archive save up to 50 sensitive Git-ignored files such as
`.env` files, credentials and keys, up to 1 MiB each. Stave reports files it
skips and keeps the checkout if copying fails. Other ignored files, including
dependencies, build output and caches, are deleted. Restore copies the saved
files back and reports any conflicts while preserving the existing files. When
the initialization command then rewrites one of them (`cp .env.example .env`),
Stave puts your saved copy back.
Conflicting copies stay in Stave app data until you recover them or permanently
delete the workspace. Unfinished Git operations prevent worktree removal.
When removal is blocked, you can show the worktree folder and retry or choose
**Archive and keep files on disk** when offered. Restore reopens those same
files. Restore the workspace before trying to remove a retained worktree.
If Git removes the worktree but cannot delete some files, the workspace is
archived. Choose **Move to Trash** in the sidebar confirmation or cleanup
center before restoring.
**Saved changes** marks these archives. Restore brings back
the files and staged state, stopping with a conflict if files already occupy the
destination. A failed save leaves the worktree in place. Permanent deletion
removes the saved reference. Saved archives can recreate a deleted branch and
skip initialization commands during restore to protect the restored files.
Automatic cleanup never chooses this option.

**Delete permanently** is offered for archived workspaces and separately confirms removal of history and recovery copies. Confirmation opens with Cancel focused; Escape closes only the
confirmation, and Enter never confirms permanent deletion. Linked workspaces
keep the external worktree and branch when archived. Restore re-applies dependency
links and the configured initialization command, with progress and failure shown.
Older workspaces without saved creation options use the observed dependency link
and the current repository initialization command.
Branch deletion is optional, safe by default; forcing an
unmerged branch requires an unchecked-by-default confirmation. A squash-merged
branch counts as merged when its changes are already in the default branch or
its pull request merged, so it needs no forcing.

**Settings > Workspaces** provides independent, disabled-by-default cleanup
rules for merged PRs, inactivity, archived worktrees and a per-repository
worktree limit. The host evaluates them at most hourly; **Run cleanup now**
evaluates them immediately. Current/default workspaces, uncommitted files,
unpushed commits and running work remain protected. Recent cleanup records
results and offers Restore for preserved history. Closing a tab with
Cmd/Ctrl+W does not archive its task or workspace.

**Tidy finished workspaces** previews one project's finished workspaces. Open it
from the project menu or command palette. Select the folders to remove, then
confirm. Stave checks that the selected commits still match. The workspace
history and branches are kept by default, and you can also delete eligible
local branches. Finished means that nothing stands in the way (no running
work, nothing waiting for you, no uncommitted files, not the default or
selected workspace) and that Stave found evidence the work merged: a pull
request merged into the default branch, the same changes already in the
default branch, or a branch whose last own commit the default branch contains.
A branch you never committed to, an open pull request, a pull request merged
into another branch and a workspace you have not used for a long time are left
alone. Archiving removes the checkout, including files Git ignores. Stave keeps
a copy of secret-like files such as `.env`, of files ignored on their own (a
local note) and of ignored folders, and puts them back when you restore
the workspace; only an ignored folder whose name marks build, cache or test
output (`dist/`, `.cache/`, `test-results/`) is not copied. When a file cannot
be copied (over 1 MB, or more than 50 files), the workspace is left alone. The result lists folders removed and workspaces left in place. **Tidy automatically**
is off by default. Before enabling it, review the candidates and choose no delay,
24 hours or seven days from the first eligible check of the same commit. Stave
checks about once an hour and leaves manually restored workspaces in place.
Other cleanup rules and the Tars setting remain independent. Pull request evidence needs the GitHub CLI; without it, Tidy uses Git
evidence only.

Archived workspace history remains available in message search. Archived hits open read-only; Restore restores the workspace before editing. Bulk task archive skips archived workspaces until restored. Cleanup refuses work with unfinished turns, running children or active runs, and names what holds a workspace: work that is executing, waiting for you, paused or taken over, an open pull request, or a publish that did not finish. After the workspace's pull request merges the commit its branch is on, waiting or paused work and a failed publish no longer hold it. When only waiting or paused work refuses an archive, **Archive anyway** archives it and keeps the branch, the history and the work's record; it never overrules executing work, unsaved or unpushed changes or an open terminal.

**Left by sub-agents** lists the worktrees Claude Code sub-agents left at
`<project>/.claude/worktrees/agent-<id>`: "Worktrees left by Claude Code
sub-agents. The branch is kept." Stave's own workspaces and folders reached
through a symbolic link are never listed. Uncommitted or untracked changes,
a detached HEAD with commits on no branch, a locked worktree, a change in the
last 30 minutes, a sub-agent Activity outside Stave sees unfinished (when that
setting is on) or a failed Git check blocks a row. Select rows, choose
**Remove worktrees** and confirm; Enter never confirms. Stave checks each
worktree again, removes it without forcing and keeps its branch, then reports
each row. Git-ignored files in it, such as dependencies and build output, are
deleted with it. Automatic cleanup never removes them.

**AI usage > Projects** splits the period's tokens and cost by project and
workspace. It compares totals with the earlier period of equal length, stacks
each day's bar by project, and **Sort by** orders the table by tokens, cost or
recent activity. Tokens count for every provider; cost appears only where the
provider reports it (Claude) and is never estimated. On the same view,
**Disk used by workspaces** measures workspace folders and worktrees left by
sub-agents one at a time, each for at most 30 seconds, re-reads them every five
minutes and measures now with **Measure again**. A project that has sub-agent
worktrees says how many under its name. **Free up space** lists workspaces and
sub-agent worktrees (labeled **Left by sub-agents**) the cleanup checks do not
block, largest first. It deletes nothing; **Review in cleanup** opens this
workspace cleanup dialog.


### Global agent turn limit

Settings → Providers → **Run at most N agent turns at once** is off by default.
Enable it and choose 1–16. Tasks and Bridge show the queue position while waiting.
User messages go before automatic starts; starts within each group stay in order.
Stop removes a queued start. After a restart, a message you sent returns to its
composer queue as **Waiting to send (restored)** for you to send or discard;
automatic starts resume while their task exists. A start that cannot resume, or
waited over a day, is dropped with a notification. Parents waiting
for delegated children release their slot and acquire it again when resuming.
Existing feature limits still apply.

## Find tools and return to unread tasks

The command palette includes Compare models, Schedules, Clean up workspaces,
Bridge, Agents, Performance, Resource Manager and Secret requests, with
short descriptions. Resource Manager also opens from Settings > General
without Developer mode.

In Resource Manager, **Task memory** lists tasks with known processes. Shared memory appears in each related row, so do not add the shared values together.

When a message waits behind a running turn, a one-line hint offers to enable
mid-turn steering. It stays off until you enable it.
Close a hint with its × button and it stays closed. Settings > General >
Feature tips turns all hints off.

A dot on a task tab or sidebar task means there is unseen completion,
failure or attention. Open the task to read it. Mark as unread keeps it for
later; Mark as read clears its read indicators. The notification count
follows the same mark. Reading does not approve requests or accept results.
Output reading and task reading share the latest result's saved read mark,
so they stay in sync after a restart.

In **Repositories**, collapse a project to see how many tasks are waiting
for an answer, approval or sign-off. Select the number to open the most
urgent request. Two requests for the same task count once here. Expand the
project to see its full set of alerts.

A filled task pin keeps the task marked after you read it. Pinning does
not change its execution or review status.

Pin individual tasks in **Task History**. Task History lists pinned tasks
first and otherwise uses recent activity. Drag a task or press Alt + Up/Down
to place it; a placed task keeps its position, while new tasks still appear
first. Reset order returns to activity order. The sidebar prioritizes running, waiting and
unread tasks and shows at most three open tasks per workspace, with the
rest behind +N more. When a folded task still holds queued messages, that line
also says how many and whether they are paused, for example "2 queued ·
paused", and the task's row shows its count once expanded. Task pins and tab
pins are separate.

If an independent review is blocked, Tars can send recovery guidance to that review while preserving its model, permissions and remaining budget. A provider usage limit saves a resume reservation. If the reset time is unknown, Stave checks usage every five minutes and resumes only when headroom is confirmed. A Run paused at the daily limit also resumes once the limit clears. Your manual pauses, takeovers and approvals still require your action.
