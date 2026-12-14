# Agents

## Summary

An agent is who runs a task: its instructions, how it picks a model, the tools
it may use, whether it is read only, and where it works. Assign work to an agent
and Stave makes the task — in a new worktree or in the current workspace — and
starts it. Every later turn of that task runs as the same version of the agent.
An agent can also be a **subagent**: an agent another agent calls for one
piece of its work, inside its turn or as a delegated task.

Saving an agent starts nothing and grants nothing. Each assignment records its
own start. A task that runs as an Agent runs **autonomously**: no routine
approval prompts. Claude asks when its native Auto classifier hands an action
to you or is unavailable. In an agent run with Auto permission, Codex hands
approvals to its native auto-review when the runtime supports it, and
otherwise never asks, as before. Guardrails (all on by default, each one can be turned
off) also ask. A read-only Agent stays read only. Delegated Agents use the delegation policy resolved by the host and never
get more autonomy than the task that delegated them.

**Run overview → Run details** shows the Agent version captured for that turn,
the permission source and whether instruction delivery was confirmed. The run's
model remains the provider's reported model. Older turns without Agent evidence
stay unspecified.

## When To Use It

- You keep explaining the same role to a model: "review this commit, change
  nothing", "implement in a fresh worktree and verify".
- You want the same role on Claude, Codex, Cursor, Kiro or OpenCode without rewriting it.
- Your repository already has agent files for a coding agent and you want to
  use them from Stave.

For a sequence of stages, give the agent a [workflow](#workflow). For a
one-off prompt, use a macro.

## Quick Start

Open the **Agents** surface from the sidebar, the command palette
(`Open Agents`), or `Cmd/Ctrl+K` then `G`. It has three tabs: **Agents**,
**My standards** and **Performance**, which compares ended agent runs across
workspaces (see [Agent performance and task outputs](results.md)).

1. Open **Agents** in the sidebar and stay on the **Agents** tab.
2. Press **New agent** and say what it should do in one line, then **Draft
   agent**. Review the draft in the editor and save it. You can also start
   blank or copy an existing agent. **Agent settings** also lets you
   duplicate an agent to edit a copy.
3. Press **Assign…** in the agent's header. Kickoff opens with the agent
   preselected as the worker.
4. Describe the work as the kickoff source, then **Assign** (or leave the
   first task ready without starting).
5. Return to the agent to see what needs you and open a recent result.
   Open its task to follow progress, stages and delegated tasks in **Overview**.

### Other ways to start work with an agent

- **Issues**: a ticket's context menu, or the detail pane's ⋯ menu, has
  **Assign to agent**. Review or edit the kickoff instruction. Stave reads
  the issue detail when it creates the task and attaches the description,
  reproduction steps, and linked PRs as reference material. If detail is
  unavailable, the task receives the issue summary and any PR links available in the list.
  The ticket's own assignee does not change.
- **Composer**: type `!assign` in any task's composer, including a new one. The
  rest of the draft becomes the kickoff source. The agent works in its own task.
- **Command palette**: **Assign to an agent…** opens the composer's selector
  on **Agents** when a task is open, and Kickoff otherwise.

All of these open **Kickoff** with **Who** set. On the first screen, choose
**Me** or an agent; with an agent, **Assign** beside **Resolve source** starts
the work right away, from the source as **Skip AI** reads it. On the review screen, **Who** and
**Where** set the worker and the new worktree and its base; the agent's
workflow decides the stages.

**Assign** on either screen is the same start; the first one only skips the
review. **Where** starts on **New workspace** for every agent, including Lead.
Choose **Current workspace** to add a new task where you are, with no worktree.
This kickoff choice is independent of the agent's saved workspace preference,
which still applies to delegation. Selecting the same agent for another kickoff
creates a separate assigned task; it does not reuse or replace its existing task. The task records its agent, then its first turn is
sent like any composer turn: your sandbox, deny lists, credential lists,
network setting, trusted tools and Stave Auto apply, and the turn runs
autonomously, exactly like every later turn. Kickoff shows where it runs as
**Agent settings: provider · model · permission**.

## Interface Walkthrough

### Agents tab

- **Custom**, **From repository** and **Built-in** agents, with search. Each row
  shows an avatar: a rounded square in the agent's colour with its icon, or its
  initials when it has none. Drag the list's
  edge to make it wider or narrower (240–480px, never so wide the detail drops
  under 512px); double-click the edge to return to the default 288px. Stave
  keeps the width between sessions.
- **New agent**: describe the job in **What should it do?** and press **Draft
  agent**. The **Utility inference** model (Settings → Models → Background AI) drafts
  the name, **Use when**, instructions, permission, where it works and a
  colour; a reviewer or researcher is kept read only. The editor opens with the
  draft. **Start blank** (Auto model, Auto permission, a new worktree, usable as
  a main agent) and **Or copy an existing agent** (any built-in or repository
  agent) skip the model. A copy keeps the original's colour and icon. Nothing
  is saved until you save the editor; **Cancel**
  discards the draft. The command palette's **New agent** and the empty state
  open the same dialog.
- **Work overview** opens first. Check the model, workspace, saved permission
  and completion conditions. Approval prompts depend on the provider and run settings.
  The activity list covers up to 100 recent assignments. Toggle the **Needs you**
  count to filter for current requests. The failed filter shows failed starts.
  Reopening a draft does not retry it or clear its original record. For a workflow, expand the
  stage names to see what each AI stage must finish and when it checks in.
  **Assign…** opens Kickoff with this agent selected. Archived and worker-only
  agents cannot be assigned as the main agent.
- **Work** shows up to five assignments first, with requests before routine
  progress. Select a request to open it in context. The state filter applies
  to how assignments started. **Show all assignments** expands the list to
  the last 100 assignments. A task that moved to another agent is marked
  **Assignment ended**, so its new requests do not follow its former owner.
  For a failed start, **Reopen as draft** restores the instruction in Kickoff
  with the current agent selected. Check the repository and settings before
  assigning. Nothing starts automatically.
- **Recent results** shows up to five task outcomes for these assignments.
  It checks the 200 most recent task results in their workspaces. Select a
  result to open that turn for review. **Reviewed** requires a deliberate
  review decision. Reading an answer leaves it **Not reviewed**. A failed
  start has no result. Use **Back to Agents** in the task header to return.
- **Agent settings** opens the editor for a custom agent or the definition for a
  built-in or repository agent. **As a main agent** shows which instructions
  and tool limits each provider enforces and which it receives as instructions.
  **Duplicate**, **Archive**, **Restore** and **Delete** are here too.
  Archiving stops new assignments only. **Work overview** returns to work.

### Editing an agent

A custom agent's editor shows what most agents need and keeps the rest out of
the way:

- **Profile**: name, colour, icon and **Use when**. **Icon** opens a grid of
  icons with a search field; **Initials** in the same grid goes back to the
  agent's initials. Colour and icon are independent, so changing one keeps the
  other.
- **Instructions**: what the agent does on every task.
- **Workflow**: the stages its runs follow (see below).
- **How it runs**: the model (**Auto-routing** with an optional task class
  and an optional preferred provider, or a **Fixed** provider, pinned model
  and effort), the permission, and where it works.
- **Advanced** (collapsed): **Don't use when**, skills, allowed and denied
  tools, max turns for in-turn subagents, concurrency, what it is usable as,
  and its report sections.

A field that fails a rule shows the reason inline (for example, a read-only
agent cannot take a new worktree, and a tool cannot be both allowed and denied).
A save blocked by an **Advanced** field opens **Advanced**.

### Workflow

An agent's **Workflow** is the ordered list of stages its run follows. By
default, Implementer, Lead, Supervisor, Debugger and UI Polisher each own one
**Work** stage, followed by independent review when they change files.
Debugger reproduces the problem, finds its cause, fixes it and verifies the fix
in the same stage. UI Polisher captures the defect in Lens and reports a
before-and-after pair for the same state. The report names the route, fixture
data, workflow step, viewport, theme, density, locale, scroll or focus state,
and the intended visible differences. If the states cannot be matched, the
report identifies the gap. Researcher and Reviewer run a
single read-only stage. Shipper uses a publication workflow: Validate → Open
draft PR → Watch checks. It uses the current workspace unless the caller
specifies another. Marking the PR ready and enabling auto-merge require
separate requests. Existing workflow copies keep their configured stages.

New assignments pin up to eight eligible in-turn workers in the order of
the call list. Without a list, the catalog order applies. Removing, archiving
or editing a worker's behavior withdraws it on subsequent turns. Reassign
to pick up a new version. Earlier assignments without pins use the live catalog.

- **Lead and Supervisor** compare delegated results with each acceptance
  criterion. For example, if the desktop helper stopped after the web check
  passed, desktop stays unverified. The original owner keeps follow-up work
  when available. When a criterion reopens twice for the same reason,
  Supervisor first runs an input that could disprove the assumption shared by
  the earlier fixes, within the run's retry limits.
- **Researcher and Debugger** use Mermaid when explaining a code path or a
  lifecycle failure. Find source and test references, or the original log and
  regression check, in the answer or report under **Outputs**. For an attached
  CPU profile, Debugger maps the slow interval to available symbols and source
  locations and labels any hypotheses.
- **Implementer and Debugger** can propose a small check for a recurring
  repository mistake and show that it catches the old defect while accepting
  a valid change. For performance work, look for successful work, errors and
  timing variation under the same conditions before and after.
- **UI Polisher** can compare two prototypes when asked. Give it one task to
  try in both, such as finding a pending decision. Its report links the
  interactive previews and explains its recommendation using the same data
  and starting state.

- **Add stage**: an AI stage (blank or from a template) with an instruction
  and **Done when**, optionally done by another agent and pinned to a commit;
  or a Stave action: **Open draft PR**, **Watch checks**, **Ready for review**
  or **Run script**. Drag a stage, or use Alt+arrow keys, to reorder it.
- **Workspace checks** (AI stages): **Add check** opens a searchable list of
  the workspace's action scripts; pick one or more, and choose **All must
  pass** (the default) or **Any one passes**. Stave runs them itself on the
  final revision before the stage can finish. A check's scripts are chips in a
  field: type in it to find and add more, remove one with its **×** or
  Backspace, or clear them all (which removes the check). A saved check whose
  script is not in the current workspace keeps it as a marked chip, because a
  run there would refuse to start. See [Agent runs](agent-runs.md) for how checks are judged.
- **Check in with me** (with two or more stages): **Only when stuck**
  (default), **Before publishing** or **Every stage**. A stage's hand toggle
  makes that one stage ask, or not.
- **Review before done** (an agent that edits files and has no stages):
  **When behavior changes** (default), **Always** or **Off**. When it is on, a
  run commits its verified changes and the Reviewer checks the assignment's
  result (on the other provider when it can) when Review runs. Under **When
  behavior changes**, the Work agent assesses the actual result, its risk
  and verification in its stage report. For verified low-risk work it can
  recommend skipping Review and Fix review findings. Stave checks that the
  reported workspace revision still matches, the scope of changes is known,
  and no required checks or sign-offs remain. Missing assessments and
  uncertain work go to Review. Work can also recommend skipping automatic
  review when the entire result has already merged into the default branch.
  Stave confirms the exact clean commit and keeps review for new changes. A result without file changes may still need
  review if the user asks for it or the conclusions need independent scrutiny.
  Under **Always**, research and answers are reviewed through their conclusions,
  sources and artifacts without an empty commit. A custom workflow follows its
  configured stages.
  Work → Review → Fix review findings remains the sequence. If the independent
  review reports no findings, the workspace is unchanged and no required checks
  or sign-off remain, Stave skips the final repair stage and records why.
  Only a verified answer without file changes or changes confined to
  recognized documents and previews can finish early. Source changes,
  including comment edits, and agent instructions still go to review. Lead and Supervisor
  send integrated behavior changes to independent review. A delegated helper's run is never reviewed this
  way; the run that called it decides. The workspace check, when there is one, gates the fix stage.
- Each AI stage reports when it is done; the run card and the Task panel's
  steps show the stages only when there is more than one.
- A saved Agent's delegated task defaults to supervised completion: its frozen
  workflow runs with stage reports and bounded continuation, retaining delegated
  permissions and the selected model. Explicit one-turn consultations and
  detached work retain their existing lifecycles. In-turn subagents receive AI
  stages as instructions and remain scoped to the parent's turn.

### Deleting an agent

**Delete** removes a custom agent from your settings. Past assignments keep
their own snapshot, so an agent's history still shows its name after it is gone.
If another agent's workflow stage still names the agent, deletion is blocked and
the dialog lists where — **Archive instead**, or remove those references first.
Running or waiting tasks are shown for context but do not block: they keep the
version they started with and finish on their own.

### Avatars elsewhere

An agent's avatar also appears next to its work in the sidebar (with a status
dot — a green dot for running, an amber dot when it needs you), in the Kickoff
**Who** picker, on the Bridge task badge, and on the assignment node of a task's
**Flow** panel, and in the composer's agent control and selector. Each
built-in agent has its own icon and colour, chosen so agents whose initials
look alike (Reviewer and Researcher, for one) never share either. A repository
agent gets a stable colour derived from its id and shows its initials; a custom
agent's colour and icon are chosen in its **Profile** section, and one with no
icon shows its initials.

### Models and agents in the composer

The composer's selector (`Alt+P`) always has two sections and one search box:
**Models** (the providers and Stave Auto) and **Agents** (every active agent
that can run a task). Typing in the search also lists the agents that match.
What you pick decides how the task runs:

- **A model is Chat.** The model runs the task with the task's own permissions,
  as it always did. If an agent was running the task, picking a model ends it
  and its run. Later turns tell the model the agent was released and its role
  and limits no longer apply (Claude's system prompt, Codex's developer
  instructions, once per session in the prompt on Cursor, Kiro and OpenCode), because a
  resumed session still remembers the agent's instructions.
- **An agent is Agent mode.** The agent runs the task from the next turn and
  picks its own model: Stave Auto routes every turn, using the agent's task
  class as its starting point. An agent with a fixed model uses it as its
  default instead. The selector does not move to a model. With Stave Auto
  turned off, the agent runs on the model the task already has.
- **A pin binds the agent's turns to one model.** In Agent mode the button
  has two segments, the agent and its model: `Implementer | Auto · Balanced`.
  While Stave Auto routes the agent's turns, the segment shows no effort (Auto
  chooses it on every turn) and opens on **Stave Auto**, where the preference
  (Balanced, Cost-saver, Quality-first) changes without ending the agent. Each
  provider tab is headed **Auto — Implementer chooses** (checked). Pick a
  model there and the segment reads **Pinned · Opus 5** with its effort; the
  first row becomes **Back to Auto**, and picking a preference on the Stave
  Auto tab also lifts the pin. A pin never ends the agent. Per turn the order
  is: pin, then the agent's fixed model, then Stave Auto. An agent fixed to a
  provider without a model runs on that provider's default model; any other
  model of the provider is a pin. The pin covers the agent's own turns only:
  its in-turn subagents and the helpers it delegates to still pick their own
  provider, model and effort for their work.
- The first send in Agent mode reads **Assign**; later sends read **Send**.
- A choice applies from the next turn. Earlier turns keep the agent they ran
  as. Choosing another agent is locked while a turn runs or waits for an
  answer, and a switch to an agent with a wider permission asks first.
  Switching agents ends the run the previous agent started.
- A task that runs as an agent calls other agents itself, as subagents.

### Usable as

A custom agent's **Usable as** chooses where it can be used: **Main agent**
(Assign / Kickoff), **Subagent in a turn** (called inside a lead agent's
turn) and **Subagent as a task** (a delegated task). Duplicate the built-in
**Reviewer** and turn on **Main agent** to start work with it directly.

Every turn of a task that runs as an agent registers the agents it may call
as its in-turn subagents: its **Can call** list, or every agent usable as a
subagent in a turn when the list is open, at most eight. Claude calls them with
the Agent tool, under the lead's permissions; Codex starts them with
`spawn_agent` from the instructions Stave hands it. Either way they run one
level deep and their answers come back into the turn.

### Can call

**Can call**, under Advanced, limits which agents a task running as this agent
may delegate to. **Any agent** (the default) sets no limit. **Only these
agents** offers every active agent usable as a delegated task; checking none
means the agent delegates to no one. A delegation to an agent outside the list
is refused with the names it may call.

### My standards

The switch shows whether your rules apply to new runs. Expand **How rules apply** for instruction order, active runs and exports.

**My standards**, its own tab on the Agents surface, holds your own rules for
every agent you run — how you want code written, reviewed or reported. Turned
on, they are added after each agent's instructions when you assign work,
delegate to an agent or it runs as a subagent. A task keeps the standards it
started with; **What it received** lists them as a source. They stay in your
settings.

### Agents from the repository

Stave lists the agent files the open workspace already keeps for coding agents:

| Folder | Files |
| --- | --- |
| .claude/agents | Markdown files, including subfolders |
| .codex/agents | TOML files |
| .kiro/agents | JSON and Markdown files |
| .cursor/agents | Markdown files |
| .github, agents folder | Files ending in .agent.md |

Files are read, never written. Use the reload button next to search after
editing a file. A repository agent's details show **Read from the file**: each
field that was **Not imported** (it would run commands or skip approvals),
**Left out** (Stave has no place for it) or **Changed**.

When a file has no permission setting, a tool list without file-editing tools
makes it **Read only**; otherwise it starts as **Guided**, never **Auto**.

A file that could not be read, or whose agent has the same id as a custom or
built-in agent, is listed under **agent files were not used** with the reason.
A repository file never replaces an agent you made or a built-in one; rename
the agent in the file to use it. Duplicate a repository agent to edit a copy.

### Flow

When a task has earlier agent runs, **Run** in the Task panel lets you
search that task’s history by assignment or run ID. Runs are loaded in pages of 200.
Choose a run to read its stages, outputs and decisions without controlling it.
Choose **Current task** to return. The turn picker in **Activity** is separate.

The **Overview** tab of the right rail's Task panel shows one task's flow while
the task has no [agent run](agent-runs.md); once it has one, the agent run takes that
place. Every task has a base flow, drawn from records that already exist:

- **Request** — the first message that opened the task.
- **Plan** — the latest plan or todo list the provider reported, with how many
  items are done; **Timeline** lists each item.
- **Changes** — the files changed, with the added and removed line totals.
- **Verification** — the structured result of the project's checks (pass, warn
  or fail) with how many ran. It reads the recorded result only and never
  guesses a pass or fail from a command's output.
- **Pull request** — the workspace's pull request, its status and its checks,
  once one exists.

A **Waiting for approval** or **Waiting for your answer** step appears whenever
the task is waiting on you. A task with no messages yet says it is waiting for
the first message.

When a task is assigned to an agent, the **assignment** heads the flow, and the
task's delegated tasks follow the base steps as nodes of their own.
**Timeline** lists when a node started, was asked for changes, retried and
ended. The flow only reads the records that already exist; it changes nothing.

For a task assigned to an agent, **What it received** lists the version of the
agent the task runs (a short content hash), each instruction source that went
in, and how firmly the instructions, tool limits, model and permission are held
on that provider. Skills named in a saved agent are marked **Left out** because
the assignment stores their names without attaching the skill instructions.
You can attach a skill to a message with `$`. If the agent was edited after the task started, the flow
says so: later turns keep the version used, and assigning again uses the edit.
A change of colour or icon alone is not counted as an edit, since it does not
change what the agent does.

### Bridge

A task that runs as an agent shows the agent's name, and typing the name in
Bridge's search finds its tasks.

## Configuration

| Setting | Values | Notes |
| --- | --- | --- |
| Works in | New worktree, Current workspace | New worktree uses Kickoff's branch (Assign on the first screen takes the one Skip AI proposes); Current workspace adds a task where you are |
| Permission | Read only, or full access (saved as Manual, Guided or Auto) | Read only keeps every turn in the read-only posture and works in the current workspace; any other value runs autonomously |
| Model | Auto-routing, or a fixed provider, model and effort | With Stave Auto on, the task stays on Auto and every turn is routed, with the agent's task class as the fallback; with it off, your routing rules pick one model and effort for the task when it starts |
| Usable as | Main agent, Subagent in a turn, Subagent as a task | Built-in subagents (Scout, Sweep, …) are usable only in a turn |

## Behavior Details

- The task and its prompt are saved, and the agent recorded, before the first
  send. If the send cannot start, the prompt stays ready in the composer; if
  it cannot be confirmed, check the task before sending again. Kickoff never
  sends twice on its own.
- Assignments from earlier versions that were cut off while preparing show
  **Interrupted** with what they had made. They are never started again on
  their own.
- Cursor, Kiro and OpenCode receive the agent's instructions at the top of the first
  message — or of the next message after the task starts as, or switches to,
  an agent from Kickoff, an agent run or the composer. Claude and Codex receive
  them on their instruction channel with every turn.
- A task that runs as an Agent is autonomous. Every turn of the task — the
  first and each later one — removes routine approval prompts and changes
  nothing else: your sandbox, deny lists, credential lists and network setting
  stay as you set them. Claude's native Auto classifier can hand an action
  to you when it cannot decide or Auto is unavailable; the Agent Run waits
  for that approval. Saved **Manual** and **Guided** agents now run like
  **Auto**; only **Read only** limits a turn. This holds in agent runs too: an
  **Auto** agent's runs use the provider's classifier (Claude auto mode, Codex
  auto-review when available); every other permission runs on your own
  provider settings, and **Read only** stays read only.

  | Agent | Claude | Codex | Cursor | Kiro | OpenCode |
  | --- | --- | --- | --- | --- | --- |
  | Read only | Don't Ask, edit tools off, read-only sandbox | Read-only files, never asks, network off | Ask mode, Manual | Manual, told not to edit | Stave read-only agent: asks before every tool, edit tools and subagents off |
  | Any other | Native Auto (Bypass, Plan and Don't Ask stay as you chose); Stave answers what Claude still hands over | Never asks, or in an Auto agent's run, Codex auto-review when available; at least workspace files, or your full access | Your settings | Your settings | Your settings |

  The only interrupts left are the Agent-mode guardrails (all on by default;
  turn each off in Settings) — a write outside the task's repository, a protected credential path or variable, an irreversible
  remote action (force-pushing a default or protected branch, deleting remote
  branches, tags, releases or repositories, publishing, `sudo`) — and the
  agent's own questions. See
  [Provider Sandbox And Approval](./provider-sandbox-and-approval.md#autonomy-and-guardrails).
  Kiro has no read-only mode, so a read-only agent there asks before every tool
  and is only told not to edit; the Agents tab shows this as **Asked in
  instructions**. OpenCode runs a read-only agent as an OpenCode agent Stave
  defines under a new random name each turn (`stave-read-only-<random>`), so
  your OpenCode config cannot override its rules: file edit tools are removed,
  subagents are off and every other tool asks, so the limit is enforced; a
  shell command you approve can still write. On OpenCode 2.x the agent also
  removes the code-mode `execute` tool, which cannot ask first, so a
  read-only agent there cannot use Stave Local MCP tools.
  Read only covers the repository, not Stave's own records of the work: a
  read-only agent can still add workspace notes, todos, links and custom
  fields, write a plan file with `stave_write_plan_file`, and report or block
  its stage. Clearing or removing what you wrote, repository memory and
  schedules stay off.
- Tool limits are enforced where the provider supports them (for example, a
  Claude main agent's denied tools) and stated in the instructions elsewhere.
- Where an assigned task runs:

  | Agent model | Runs on override | Stave Auto | First turn and later turns |
  | --- | --- | --- | --- |
  | Fixed | — | either | The agent's provider, model and effort |
  | Auto-routing | A provider | either | Your model for that provider, never re-routed |
  | Auto-routing | Auto-routing | On | Auto, routed on every turn |
  | Auto-routing | Auto-routing | Off | One route from your rules for the agent's task class, kept for the task |

  When Auto routes the task, a confident classification decides the task
  class. The agent's task class fills in when the intent is unclear or
  classification is unavailable, and a safety escalation always wins.

  An Auto-routing agent may **prefer** Claude, Codex, or **The other
  provider** (the one the delegating task is not on). The preference leads
  the provider order only at a task boundary, the task's first turn or a
  delegation, and a rule that names a provider outranks it. The built-in
  Reviewer prefers the other provider, the same default the Review button
  offers; when that provider's CLI is not installed, the delegation stays on
  the delegating task's provider.

## Team limits

Every Agent run on a Claude or Codex task starts with team limits; there is
nothing to turn on. The Run panel's **Team limits** section shows them.

- **Shared turn ceiling.** The run and its supervised helpers share one guard
  against loops: when their
  turns together reach 200 without the run finishing, Stave stops it as a
  likely loop. The run's own turns and its helpers' turns count, and a turn
  that fails to start still counts. Your replies in the run's stages do not;
  replies you send to a helper Agent's task do. Neither the Agent's max turns
  nor a helper's own max turns stop a run; the Agent's max turns still apply
  when Claude runs it as a native subagent inside one turn.
- **Helpers draw as they work.** A helper reserves up to two turns when it
  starts and takes each later turn from the shared guard as it starts, so
  helpers work side by side instead of the first one holding the rest. One
  turn always stays free so the run can integrate their results; a helper that
  would need it ends, and the run reads what it finished.
- **Provider usage.** Every turn also reads each provider's account usage
  (Claude and Codex) for the accounts the run and its helpers use, from the
  last reading Stave already holds; nothing is read for it. A provider is
  **headroom** below 70% of its tightest window, **low** from 70%, **critical**
  from 85%, **exhausted** when a window is full, or **unknown** without a
  reading from the last five minutes. A model with a window of its own, such as
  Claude Fable's weekly limit, is listed as exhausted on its own. When helpers
  may run on another provider, the run is told to start no new helper work on
  an exhausted provider, to send new parallel work away from a low one, and to
  leave a critical one to your other tasks. Stave also enforces part of this:
  a new subagent waits in the [helper queue](agent-runs.md#queued-helpers-and-replies)
  on an exhausted account or model, or on a critical provider while the other
  one is below critical, unless the call says you asked for that provider.
  The run's own turns keep the existing send guard and usage-limit pauses.
- **Helper Agents.** A run can have 3 helper Agents working at once and call 8
  in total. Change both in **Settings → Providers → Delegated tasks**; a run keeps the
  numbers it started with. These count saved Agents that work to completion
  (supervised delegations). One-turn and detached helpers, and in-turn native
  subagents, do not count toward the shared guard.
- **Model and effort.** An Agent whose model is **Auto** may change model or
  effort as the work needs it. A step-up to a stronger model or more effort
  happens as soon as the work needs it; other changes are limited to two per
  run, with two turns between them, and your replies in a stage count as
  turns. A **Fixed** Agent model, or a model or effort pinned in the composer
  when the run starts, never changes on its own; a composer pin replaces a
  fixed model on the Agent's own provider, and a pin on another provider is
  refused at start. These pins bind the run's own turns, not its helpers.
- **Your choice wins.** Pin a model or effort in the composer when you reply,
  and the reply and the turns after it run on it, over the run's route, its
  proposals and its start pins, until you switch the composer back to Auto;
  then a model or effort the run fixed at start comes back, and otherwise the
  run adapts from where it is.
  The run keeps its provider, account and permissions, and refuses a pin that
  this provider or account cannot run. When you ask for a model or effort in
  words, the Agent proposes it as your request: it takes effect on the stage's
  next turn, including your next reply, without waiting for the change limit
  or cooldown, within the run's pins and eligible models. The Agent can also
  propose a justified change itself, including while its stage is blocked.
- **Providers.** The run stays on the provider and account it started on. A
  helper Agent runs on its own provider, so a Reviewer can review Claude's
  work on Codex, also when the run's model is pinned. On the run's provider a
  helper chooses among the run's eligible models; it keeps only its own pins
  (its Agent's Fixed model, or a model the run names for it). Helpers cannot
  call further helpers.

After helpers settle, the run integrates their results and reports its
acceptance criteria; a report written before they finished is not enough.
Reported billing is separate from these limits; an unknown cost stays unknown.

Runs that started on Stave 0.27.0 with the composer's former **Auto adjust**
option keep the limits they started with: 2 helpers at once, 4 in total,
helpers on the run's provider, and no in-turn native subagents. Their saved
30 shared turns no longer stop them.

Saved file paths can accompany a supervised assignment, including image
paths. Save editor changes first: the Run reads the on-disk files. Inline image
payloads and explicitly attached task or Information panel context are captured
once when the Run starts and retained through retries, continuations, and app
restarts. Later changes to an attached task do not replace that captured context.
An idle queued assignment starts supervision with its captured routing intent.
Long requests reach the run in full. If the selected provider cannot start a
run, Stave keeps the draft and tells you to switch models or choose Chat.
No live cost or quality improvement is guaranteed by these containment limits.

## Limitations

- Stave reads at most 50 agent files per repository.
- Hooks, inline MCP servers and approval-skipping modes in agent files are
  never imported.
- A worktree is a separate checkout, not a sandbox.
- Running tasks as agents is experimental.

## Related

- [Agent runs and their stages](agent-runs.md) and [Playbooks (retired)](playbooks.md)
- [Delegated tasks](delegated-tasks.md)
- [Auto-routing](auto-routing.md)
- [Bridge Action Required](bridge-needs-me.md)

Agent instructions for a prompt-channel provider stay pending when the first
turn is blocked, cancelled before execution, or fails during provider startup.
They are included in both the plain prompt and canonical conversation input,
and consumed after the primary provider responds or starts a tool or decision.
A delayed turn cannot consume instructions recorded for a newer agent.
