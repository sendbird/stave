# Provider Sandbox And Approval Guide

Stave lets you choose how much freedom Claude or Codex gets before a turn starts.

When a command is shortened above the composer, expand the approval row and
scroll through the wrapped arguments before deciding. The details have their
own scroll area so a long command leaves the conversation in view.

![Settings dialog showing Claude runtime controls such as permission mode, sandbox, and effort](../screenshots/provider-controls-claude.png)

This example shows the Claude runtime controls inside Settings.

![Settings dialog showing Codex runtime controls such as file access, approvals, and web search](../screenshots/provider-controls-codex.png)

This example shows the Codex runtime controls for file access, approvals, and network behavior.

## What This Guide Helps You Decide

- whether the provider can edit files
- whether it should stop for approval
- whether network access should stay off
- whether the next turn should stay in planning mode

These controls are product-facing workflow settings. They are the fastest way to move between review-only work, normal edits, and more autonomous local automation.

## Where To Find The Controls

1. Open `Settings`.
2. Go to `Providers`.
3. Choose the `Claude` or `Codex` tab.
4. Pick a preset. The individual permission and sandbox fields sit under
   `Customize permissions` below it; that group opens by itself when the
   current combination matches no preset (`Custom`) or a project overrides
   one of its fields.

You can also confirm the effective state from the runtime chips near the composer.

## Thinking And Runtime In The Composer

- **Thinking** (Claude) says the mode in use, such as `Thinking · Adaptive`; in
  a side wing, where the label is short, it shows just `Adaptive`. Choose it
  to open a menu of the three modes with what each one does. The mode changes
  only when you choose one; Esc, Tab or a click elsewhere leaves it as it was.
  Thinking is one Claude setting shared by every task, the same one as
  `Settings > Providers > Claude > Thinking Mode`, and the menu says so.
- **Runtime** names the profile in use (`Safe`, `Custom` or `Elevated`) in its
  side-wing label; open it for the details behind that profile.
- The **permission preset** (`Auto`, `Guided`, `Manual`) opens its presets as
  one radio group under what the checked preset does on its own and asks
  first. Tab reaches the checked preset; the arrow keys move between presets
  and the list follows, without changing the preset. A click, Space or Enter
  applies the preset and closes the menu; Esc or a click elsewhere leaves it
  as it was.
- In the classic composer the controls stay on one row at any width. When
  they do not fit, the side question first shows only its icon, then the
  others move into the row's **⋯** menu, Stave's own tools first and the
  permission preset last; a control holding a non-default setting moves last.

## Per-project defaults

Settings normally apply to every project. A few defaults can differ for one
project:

- the default model and effort for Claude, Codex, Cursor, Kiro and OpenCode (`Models`);
- the permission posture for each provider (`Providers`): Claude's permission
  mode and sandbox switches, Codex's file access, network access and approvals,
  and the Cursor, Kiro and OpenCode approval presets.

Nothing else can be overridden per project.

1. Open `Settings > Models` or `Settings > Providers`. Only these pages show
   the scope bar; every other page always edits the values all projects share.
   Search for "project" or "scope" in the settings search to jump there.
2. At the top, change `Applying settings to` from `All projects` to the project.
3. Each control you can set for the project shows `Global value` or
   `Project value`; `Use global value` removes the project's value. Other
   controls on these pages apply to all projects and stay read-only while a
   project is selected.

New tasks and turns in that project start from its values. A model, effort or
mode you pick in the composer for a task still wins over both. Removing the
project from Stave removes its overrides.

## Second opinions

A second opinion is a read-only subagent: ask the agent for one, and it calls
`stave_delegate_task` with `access: "read-only"`, which never edits files or
asks for approval and returns the answer inline. See
[Delegated tasks](delegated-tasks.md#read-only-consults).

## Recommended Starting Points

### Review Or Planning Work

- prefer a guarded preset
- keep network off unless the task explicitly needs it
- use Codex `read-only` when you need strict no-write behavior

### Normal Day-To-Day Edits

- use the default guided or workspace-write style setup
- allow edits in the current repository
- keep approvals on if you still want a checkpoint before higher-risk actions

### Trusted Local Automation

- only use the most permissive preset when you trust both the task and the working directory
- verify the runtime chips before sending

## Autonomy And Guardrails

Every turn gets one of three postures, resolved once when the turn starts —
composer turns, agent tasks, delegated helpers, agent runs, wake-ups and tasks
started through Local MCP alike:

| Posture | When | What it means |
| --- | --- | --- |
| Ask | Your preset prompts (Claude Default, Accept Edits; Codex Untrusted, On Request) | Your settings exactly, with their prompts |
| Autonomous | Claude **Auto** or **Bypass**, Codex **Never** or an agent run's Codex auto-review, or the task runs as an agent | No routine approval prompts; only the agent's questions and, in Agent mode, the guardrails stop the turn |
| Read only | A read-only agent or a read-only delegation | Never writes, never asks |

Autonomy only removes prompts. Your sandbox, deny lists, credential lists and
network setting stay as you set them. Commits, pushing a feature branch,
opening, updating and merging pull requests, tests and installs inside the
workspace all run without asking.

Stave guardrails apply **only in Agent mode**: a task that runs as an agent,
the helpers and agents it delegates on either provider, and the tasks it starts
through Local MCP. They are **all on by default** there; turn each
one off in **Settings > Providers > Claude**. One that is on stops for you even
under Bypass. A chat turn (model mode) never runs them, whatever its
permission mode, so it behaves as it did before guardrails existed. Everyday
agent work (edits in the workspace, its sibling worktrees and the main
checkout, commits, pushing a feature branch, pull requests) never trips them:

- **G1** a write outside the task's repository. The workspace, the repository's
  main checkout, every worktree git reports for it (including
  `../.worktrees/<repo>`, where the worktree PR flow creates them), temp
  directories, `~/.cache`, `~/Library/Caches`, Claude's own `projects` and
  `plans` folders, and a handoff plan in another Stave workspace's
  `.stave/context/plans` stay allowed
- **G2** reading or writing a protected credential path or variable: your
  sandbox credential lists plus well-known locations such as `~/.ssh`, `~/.aws`,
  `~/.gnupg`, `~/.netrc`, `~/.git-credentials` and `~/.npmrc`
- **G3** an irreversible remote action: force-pushing a default or protected
  branch (`main`, `master`, `trunk`, `develop`, `production`, `release/*` or the
  repository's default), deleting remote branches or tags, deleting or
  publishing releases, deleting a repository, publishing a package, `sudo`
- **G4** the agent's own questions always reach you; this one is not a setting

A guardrail shows up as an ordinary approval with the reason. Of G1-G4 only
G4 also applies outside Agent mode. A helper never
gets more autonomy than the task that delegated it, and no agent can answer
another task's approval.

How firmly each provider holds them:

- **Claude** holds the G1–G3 that are on with a hook that runs before the
  permission mode, so they apply under Bypass. A chat turn, or an agent with
  all three off, gets no hook. Shell commands are matched literally: a path behind
  a variable or inside a script is bounded by the sandbox when you turn it on,
  not by the guardrail.
- **Codex** holds G1 with its workspace-write sandbox and G4 natively. It has no
  per-turn hook, so G2 reads and G3 are not stopped by Stave: with network on, a
  Codex turn that never asks can push or publish. Keep network off, or use
  Codex's own approvals, when that matters.
- **Cursor, Kiro and OpenCode** keep your settings; only a read-only agent changes them.

## Answering An Approval

While the conversation is shown, the current task's pending approval appears
once, as a row attached above the composer: the tool, the command, file or
pattern it would run, **Allow once** (Cmd/Ctrl+Enter), **Always allow** and **Deny**.
The disclosure at the end of the row shows the description, the full input
and **guide instead** (Tab). An unanswered request is denied automatically
after a time limit (45 minutes; a few minutes in a delegated task); the
approval card says when, beside its decisions (**Auto-denies at 16:24 if
nobody answers**), and so does the row's disclosure. Claude, Codex, Cursor,
Kiro and OpenCode all report this time. When several requests wait, the row reads
**1 of N**; step through them with the arrows, and Enter and Tab act on the
request the row shows. Select **Approval** or **Question** in the task header to open the
pending request. From Review, the header switches back to the conversation and
focuses the request in its answering surface.

### Always allow

**Always allow** follows one rule on every surface (the composer row, the
approval card in the conversation and the Bridge panel): it appears whenever
the grant is honored on later calls, and nowhere else.

- **Claude and Codex** keep it in **Settings > Providers > Trusted
  Approvals**. A tool entry answers later requests for that tool. A Bash rule
  covers the saved command and added plain arguments. Appended shell control
  syntax such as pipes, redirections, and command substitutions requires a
  separate approval. Claude does not offer it for a
  call that crossed a guardrail (G1–G3), because no rule answers those.
  Codex offers it for commands and for edits inside the workspace, not for
  input to a running terminal, a request for a write root outside the
  workspace, a request for extra permissions or an MCP tool approval. Codex's
  own session grants are not used: Stave could not show or remove them.
- No trusted entry answers a request that reaches beyond the workspace: a
  Claude call that crossed a guardrail, a Codex edit that asks for a write
  root outside the workspace (it reads **Writes outside the repository**), or
  a request for file access outside the sandbox. These always ask, even when
  an entry names the same tool. A trusted command that only needs network
  access is still answered by its entry.
- **Cursor, Kiro and OpenCode** use the agent's own `allow_always` when it
  offers one; otherwise the grant is a trusted-approvals entry as above.
- A task an external host manages, a turn the host runs, and a delegated
  task's slot answer through the host, which keeps no grant, so they offer
  only **Allow once** and **Deny**.

After **Always allow**, the answered card shows **Trusted: <entry> ·
Remove**. **Remove** takes the entry out of Trusted Approvals right there; a
Claude turn already running keeps the list it started with until it ends.

### Keys, risk and who asked

- **Cmd/Ctrl+Enter** allows a request once on every approval surface: the
  composer's approval row, an approval card holding focus, and a focused Bridge
  or notification row (where **A** and **D** also allow and deny). A plain
  **Enter** never allows a request. **Esc** never denies one.
- A sent decision blocks the controls until the provider records it. If that
  is not confirmed within about 30 seconds and the request is still waiting,
  the row or card says **Couldn't confirm delivery** and offers the decisions
  again. Once the answer is recorded, the decisions do not come back, and a
  request is never answered twice.
- A request that reports a risk shows it as a word before the status:
  **Network access**, **File access outside the sandbox** or **Writes outside
  the repository** for Codex, and
  the guardrail a Claude call crossed (**Writes outside the repository**,
  **Credential access**, **Irreversible remote action**). Cursor, Kiro and
  OpenCode report none.
- A request a subagent made says so after the tool on the card, and first in
  the composer row's details, with the subagent's name when the call that
  started it is in the same reply. The composer row keeps its width for the
  command and shows the risk word beside it.
- Requests carry no expiry from the provider, so the card shows no deadline.

## What A Preset Does On Its Own

The composer's preset menu and each provider's preset in **Settings >
Providers** list, under the selected preset, what it does on its own and
what it asks about first, one row per kind of action. The rows come from the
preset's real settings:

| Provider | Manual | Guided | Auto |
| --- | --- | --- | --- |
| Claude | Reads workspace files on its own; edits, web tools and MCP tools ask; commands run in the sandbox | Reads and edits on its own; commands ask (some file commands in the workspace run); web and MCP tools ask | Reads, edits and web tools on its own; commands and MCP tools ask if Claude's check flags them |
| Codex | Reads on its own; edits ask; commands run in the read-only sandbox and ask for anything more; web search off | Reads and cached web search on its own; edits and commands ask if Codex does not trust them | Everything on its own |
| Cursor | Every tool call asks | Cursor's own review decides | Every tool call on its own |
| Kiro, OpenCode | Every tool call asks | None | Every tool call on its own |

Codex MCP tools follow the separate App and MCP tool approval setting, so
the Codex list leaves them out. For Claude, the list ends with the guardrails
you left on: in Agent mode they always ask, whatever the preset. No other
provider has rows like these.

## Who Decided Each Approval

Stave records how every permission request was decided: by you, by a Stave
rule (your trusted tools, autonomous mode, Stave's own tools, a request
nobody answered in time) or by the provider's permission mode, and when. A
decided card in the conversation names who decided and when, and a grant you
chose (**Allow once** or **Always allow**). Calls decided without asking
anyone never show as cards; they are counted and listed in Review's
**Approvals**, so a run's automatic allows stay visible next to the ones you
gave.

Claude reports every call its permission callback answers without asking.
Codex reports only what reaches Stave (Stave's own tools and requests that
timed out); what the App Server decides itself is not in the record. Cursor,
Kiro and OpenCode do not report automatic answers yet.

## Redirect Instead Of Answering

While a running turn waits on approvals, the composer stays usable. Its
placeholder reads **Send to decline pending approvals and redirect the agent…**
and the send button reads **Decline and steer**. Typing a message and sending
it:

1. declines every approval still waiting in the task, one at a time,
   including approvals that arrive while it declines (for example from a
   parallel tool call), then
2. steers the message into the same turn, so the agent reads it right after
   the declined tool calls.

This steers even when **Mid-Turn Steering** is off in Settings: the turn is
waiting for you, so the message answers it instead of queueing behind it.

- If an approval cannot be declined, or one is still waiting after the
  declines, nothing is sent and the message stays in the composer.
- If the message changes while the approvals are being declined, it is not
  sent; send it again when it is ready.
- If you press **Stop** on the turn while the redirect is still declining or
  steering, the redirect is cancelled: nothing is sent and the message stays
  in the composer. A turn that ends on its own meanwhile still gets the
  message as the next turn.
- A request the provider can no longer answer (its turn ended, or the runtime
  no longer knows it) is closed as interrupted and skipped.
- `/aside` side questions, queued messages and messages Stave would refuse to
  send (for example with Stave Auto turned off) leave the approvals waiting.
- **Allow once**, **Deny**, **Deny & guide**, and the Cmd/Ctrl+Enter and Tab
  shortcuts on the approval row work as before. With the composer empty,
  Cmd/Ctrl+Enter and Tab in it act on the row too. A pending question keeps the composer, as before.

| Provider | The decline | Then the message |
|---|---|---|
| Claude | The permission request is denied; the turn continues | Steers into the turn |
| Codex | `decline` (not `cancel`, which would end the turn) | Steers into the turn (`turn/steer`) |
| Kiro | `reject_once` | Steers into the turn (`_session/steer`) |
| Cursor | `reject_once` | Queued for the next turn: the ACP session has no steering |
| OpenCode | `reject_once` | Queued for the next turn: the ACP session has no steering |

When a message is queued instead, the placeholder and the send button say so
(**Decline and queue next turn**). A message with attachments cannot be steered
and is queued too. If the provider refuses the steer after the approvals were
declined, for example because the turn finished meanwhile, the message is
queued or starts the next turn; it is never dropped.

## Provider Differences

### Claude

Claude focuses its safety model around permission mode and sandbox behavior.

Use Claude controls when you want to decide:

- how often Claude should ask for permission
- whether sandboxing should stay on
- whether sandbox escape should be allowed

In `Auto`, Claude's own classifier decides most calls. When it is unavailable
for your model or plan, Claude asks instead, and the turn says so once. Reads
and searches still run without asking, except reads of protected credential
files and calls your own ask rules cover. Shell commands and other actions ask.

### Codex

Codex exposes file access and approvals as separate controls.

Use Codex controls when you want to decide:

- `read-only` versus `workspace-write`
- whether approvals should stay on
- whether network access should remain off
- whether the turn should stay in planning mode

Codex agent run **Auto** uses `approval_policy = "on-request"` and
`approvals_reviewer = "auto_review"` when the selected executable supports it.
Stave forwards the reviewer as `approvalsReviewer` on thread start, resume and
turn start and trusts its decision. Everything else is Codex Auto as before:
file access at least `workspace-write` (or your full access), network as set,
and Stave's own prompt-free tools approved. A saved agent's Manual or Guided
permission does not change this; a read-only agent stays read only. Stave
enables auto-review for CLI/App Server 0.162.1 and newer, the verified
baseline. A prerelease of 0.162.1, an older or unknown version, managed
requirements that do not allow `auto_review` or `on-request`, and a thread that
reports another reviewer all run the turn with `never` instead, exactly as
Auto did before, with one notice per agent run. When Codex refuses a thread
start, resume or turn start that asks for the reviewer, Stave sends it once
more the same way and does not ask that Codex executable for auto-review again
until Stave restarts. Ordinary composer turns keep their existing behavior.

Approvals and questions that do reach you keep the same 45-minute limit in an
agent run as in any other turn, on Claude and Codex alike: an unanswered one
is declined. See [Agent Runs](./agent-runs.md).

### Cursor

Cursor exposes approval autonomy as a single Approval Preset, because its CLI
takes the setting as a process flag for the whole session rather than per tool
call.

- `Manual`: Cursor asks before every tool call.
- `Guided`: Cursor's own Auto-review classifier runs the calls it judges safe
  and asks for the rest. Cursor decides which calls those are, so Stave cannot
  list them in advance.
- `Auto`: Cursor runs every tool call and trusts MCP servers without asking.

Cursor has no separate sandbox control in Stave. Choose the read-only `ask`
session mode in Cursor settings when a turn should only answer.

### Kiro

Kiro exposes the same Approval Preset with two tiers.

- `Manual`: Kiro asks before every tool call.
- `Auto`: Kiro auto-approves every tool permission request.

There is no partial-trust tier: Kiro's CLI accepts unknown tool names for a
partial grant without reporting an error, so Stave does not offer a setting it
cannot verify.

### OpenCode

OpenCode exposes the same Approval Preset with two tiers. `opencode acp` has no
approval flag, so Stave delivers each tier per turn through OpenCode's inline
config (`OPENCODE_CONFIG_CONTENT`).

- `Manual`: the turn runs as `stave-manual-<random>`, an OpenCode agent Stave
  defines for that turn under a new random name each turn. It asks before every tool call, reads included, and cannot
  start subagents (`task` is denied, because a subagent would run under rules
  Stave does not set). The agent's rules are Stave's alone and OpenCode applies
  agent rules after your global ones, so this holds even when your global or
  project `opencode.json` allows a tool or gives the `build` agent an allow
  rule. If OpenCode does not offer the agent, the turn stops instead of running
  on `build`.
- `Auto`: the turn runs on OpenCode's own `build` agent with your rules. Stave
  answers every request OpenCode sends with allow once. Rules you set to `deny`
  still apply, because OpenCode never asks for them. OpenCode's own default
  allows most tools without asking.

A read-only agent on OpenCode runs as `stave-read-only-<random>`: `Manual` plus OpenCode's
file edit tools removed (`edit: deny`). A shell command you approve can still
write. OpenCode's `plan` mode is not used for this, because a shell command
still writes in it.

OpenCode 2.x serves MCP tools, Stave's included, only through its code-mode
`execute` tool, which runs a script and its HTTP requests without ever asking.
`Manual` and read-only agents remove `execute`, so on OpenCode 2.x **Stave
Local MCP tools are not available in `Manual` or to a read-only agent**; use
`Auto` when a turn needs them. They also remove OpenCode's other tools that
never ask (creating worktrees, moving or renaming sessions, the desktop
browser). OpenCode 1.x has none of these tools and offers MCP tools directly,
each asking first in `Manual`.

In every preset, OpenCode never receives the Stave tools that answer another
task's question: the Local MCP connection hides them and refuses calls to them,
and the `build` agent also asks before them. A shell command can still read the
Local MCP connection file in your home folder and call Stave directly, the same
as for any provider whose shell runs without asking, so keep OpenCode in
`Manual` for work you do not trust.

The agent name ends in a random suffix that changes every turn, so no global or
project OpenCode config can define the same agent ahead of time and weaken its
rules. Resuming a conversation works across turns that ran under different
agent names.

## Quick Start

1. Open `Settings → Providers`.
2. Pick the provider you are about to use.
3. Start from a preset instead of changing every field individually.
4. Confirm the effective runtime chips near the composer.
5. Send a small, harmless turn first if you are testing a new configuration.

## Common Workflows

### I only want inspection

1. Choose Codex.
2. Set file access to `read-only`.
3. Keep approvals on if you want explicit checkpoints.
4. Send the turn.

### I want normal repo edits

1. Choose the provider you prefer.
2. Start from the normal guided preset.
3. Make sure the next turn is allowed to work in the repository, but not beyond it.
4. Confirm the runtime chips before sending.

### I want a plan before any edits

Stave has no plan mode; ask for the plan in the prompt.

1. Write the request as a plan, for example
   `Write a plan for the retry change as a document; do not edit code yet.`
2. The agent writes it as a document and replies with the conclusion, the next
   actions and any decision you need to make. Read or edit the document, then
   ask for changes in the next message.
3. When the plan is right, send `Implement the plan.`

For a turn that must not edit anything, pick a read-only setup instead: Codex
`read-only` file access, or the read-only Researcher agent. See
[Workspace Documents](workspace-documents.md).

### I need more autonomy for a trusted local task

1. Choose Claude **Auto** (or **Bypass**) or Codex **Never**, or run the task as an agent.
2. Recheck sandbox, file access, and network settings; autonomy keeps them as set.
3. Only then send the turn. In Agent mode the guardrails that are on still stop for you.

## Troubleshooting

### The provider is still read-only

- Symptom: you expect edits, but the runtime display still shows read-only behavior.
- Cause: the provider is using a guarded preset or `read-only` file access.
- Fix: pick a preset that allows edits and confirm the effective runtime chips again.

### Claude refuses a command I expected it to run

- Symptom: Claude stops or asks for permission earlier than expected.
- Cause: the current permission or sandbox settings are more restrictive than the task needs.
- Fix: loosen the runtime settings only if you trust the task and the working directory.

### I am not sure what will happen before I send

- Symptom: you changed settings but are unsure which ones actually apply.
- Cause: multiple controls are active at once.
- Fix: rely on the composer-side runtime chips and send a low-risk prompt first.

## Related Docs

- [Repository Instructions](repository-instructions.md)
- [Local MCP](local-mcp-user-guide.md)
- [Install Guide](../install-guide.md)
