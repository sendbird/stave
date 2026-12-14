# Turn Activity

## Summary

Turn Activity shows the live work behind the current agent turn: running
tools, delegated tasks, todos, and elapsed time. While anything is in flight,
a one-line summary sits on the **composer shelf** directly above the prompt
input, with the queue of messages waiting to send beneath it. The details —
every row the turn reported — open inline under that line, in a floating card
over the chat, or in the right rail's Task panel, under its **Activity** tab.

Codex tool durations use the start and finish times reported by the server when available. If Claude reports a disk space or quota problem, a warning below the answer says whether messages, settings or both may be missing. The warning stays visible when you collapse the turn history. Free up space before resuming. A successful answer can still be incomplete in Claude’s saved history.

## When To Use It

- Glance at the run line while writing the next prompt: what is running, the
  to-do progress, how long it has gone, and whether it needs you.
- Open the details inline (`Above the prompt`) for a quick look at the rows.
- Use `Floating card` when the rows should stay visible over the chat.
- Use `Task panel` when a long or data-heavy turn needs the full right rail,
  or when the turn has already ended and you still want to read what it did.
- Use the panel's **Turn** picker to read an earlier turn of the task: how it
  ended, what failed, which checks ran, and its steps, after a restart too.

## Before You Start

The conversation trace header shows a 5×5 activity mark and the current step while the turn runs. The mark stays still when reduced motion is on.
When the turn ends, it folds into one line: **Worked for** and the elapsed time,
with the number of steps on the right. The final answer is in the message body.

With interim messages enabled in Settings, finished turns keep the agent's
progress updates above the answer. Opening the history moves those updates
back between their original steps. This preference works with both manual
and automatic trace expansion and does not open tool details.

Open the header to read every step, in the order it happened. Tool icons
identify the action, such as a browser window for a page check or a folder
for workspace information. While work runs,
the latest interim message and any running subagents stay visible under the
header. A failed tool call is marked on its own row; it does not change the
header, because agents often retry a failed call. Approvals and file changes
that wait for your decision stay visible. Activity and conversation search can
open the history and take you to a matching row.
Thinking bodies render Markdown while streaming and after completion, including
bold text, lists and code. Tool argument/output blocks and command lines have
a copy icon beside their content; it changes to a check mark after copying the
original text. A failed copy reports an error and can be retried.

In the conversation trace, tool output, reasoning, and rolled-up tool groups
load their bodies when first opened and keep them after closing. Open a body
before using browser find or printing its contents.

- Start or open a task with an active turn so the shelf has something to say.
- Expand the right rail if you want to open the Task panel directly.

## Quick Start

1. Start a turn. The run line appears above the prompt input:
   `Working · Edit file · ChatInput.tsx`, the elapsed time and **Stop**.
   A plan opens in its own row when one is available.
2. Choose the chevron at the end of the line to unfold the turn's rows under
   it, and choose it again to fold them away.
3. Choose the panel button beside it to open the Task panel.
4. To change where the chevron opens the details, open **Settings → Chat** and
   pick **Open Run Details In**.

## Interface Walkthrough

### The Composer Shelf

The shelf is one surface tucked behind the top of the prompt input. Its run,
usage-limit, review and queue lines are divided by a hairline. It takes no room
when there is no run, plan, usage-limit pause, review or queued message to show.

| State | Shelf |
| --- | --- |
| Idle | An unfinished plan stays until the next request. A queue left after you stopped a turn, or restored after a restart, keeps its own row. |
| The next message switches provider | The switch line: `Switching to <provider>`, what it will receive, and `What it receives` for the details. See [Conversation Context](conversation-context.md#seeing-what-a-switch-sends). |
| A turn is running | The run line: a status mark, `Working · <current step>`, the elapsed time, **Stop**, the panel button and the details toggle. While the agent reasons, its newest thought shows in italics under the line, up to two lines, so you can stop a turn heading the wrong way without opening the details. |
| Running with queued messages | The run line, then the queue line. |
| Waiting on an approval or a question | An approval asks in the composer's approval row, which stands for the turn's wait, so the run line steps aside until it is answered (Stop stays in the composer). A question replaces the editor below the shelf. The run line turns amber and reads `Waiting for your input` without asking again. The plan keeps its open or folded state. |
| Quiet with no activity reported | After five minutes, the run line shows **Stalled**. Send a new message to interrupt and continue, or let Stave stop the turn after 20 minutes of silence. |
| Quiet while work is reported | A running tool, provider retry or background task keeps the turn open. Stave shows a warning after 20 minutes without an update and stops the turn after 60 minutes of silence. |
| Steering | `Steering · Waiting for the provider to accept your message` until the provider takes the steer. |
| Provider retry or failure | `Retrying` in amber, or `Failed` in red with the reason; a failed turn stays for a few seconds, then the shelf leaves. |
| An agent run | The agent's line replaces the turn's: see [With An Agent Run](#with-an-agent-run). |
| Stopped at a usage limit | The usage-limit line: `Claude usage limit · resets 3:40 PM · in 1h 7m`, with **Resume at reset** and **Resume now**. See [When A Usage Limit Stops Work](#when-a-usage-limit-stops-work). |
| A review runs in its own task | One line per review: `Reviewing · <model> · <elapsed>` with **View** and **Stop**, then `Review ready` with **Attach**, **View** and **Dismiss**. **View** opens the review in the [Agent panel](delegated-tasks.md#the-agent-panel) beside the conversation. It shows when the task is idle too. See [Review Tasks](review-tasks.md). |

When there is a plan, expand or collapse it independently of the execution
log. It opens with the completed, current and upcoming steps together. The
header shows progress once. Long plans follow the current step until you
scroll within the list. A question or approval keeps its actions available
while the plan stays readable.

There is exactly one status line for a run. The Task panel lists the rows
under **Activity** without repeating it; its own state line uses the same
facts.

### Where The Details Open

**Settings → Chat → Open Run Details In** decides what the details toggle at
the end of the run line does. The run line itself stays above the prompt
input whichever you pick, and its panel button always opens the Task panel.

- `Above the prompt` (default): the chevron unfolds the turn's rows under the
  run line, inside the shelf.
- `Floating card`: the toggle shows or hides a draggable card over the chat.
  Drag it by its grip; the position is retained for the next session and kept
  reachable if the window is resized. The card's close button hides it again.
- `Task panel`: there is no chevron; the panel button opens the Task panel.

**Open Run Details** (off by default) opens the details when a run starts. A
toggle during a run lasts until that run ends; the next run starts from the
setting again. Stave saves every setting with its value, so an install that
already had this switch keeps the value it had; turn it off once in Settings
to start runs folded.

### Steps In The Conversation

The steps a turn took also stay in its reply, folded under the reasoning
summary.

On a changed-file card, **Mark as accepted** and **Mark as rejected** record
your review decision. To undo edits, select **Restore files** in the completed turn’s actions.

- **Commands** are colored by part: the program in bold, flags, quoted text,
  variables, operators like `&&` and `|`, and comments. Parts that can destroy
  work — `rm -rf`, `sudo`, `git push --force`, `git reset --hard`,
  `git branch -D` — are red. A finished command shows the exit code the provider
  reported, or **Exit unknown** when no code was reported. **Copy output**
  copies its text with terminal control sequences removed, matching the display.
- **Read** shows the file path and any range the provider reported. Select the
  path to open the file at the starting line in the editor or read-only viewer.
- **Grep and Glob** show file locations when their output can be parsed. Select
  a result to open the file at its reported line. The list shows up to 50
  matches and counts the rest. Other result formats appear as text.
- **JSON output** shows an expandable tree for objects and arrays. Large
  results use a bounded preview. **Copy raw output** copies the recorded JSON
  as text, including entries outside the tree preview.
- **Images** a tool returned show as thumbnails in that step; choose one to see
  it full size. This covers Lens screenshots for every provider, and images
  from other MCP tools when the provider kept them (Codex does; Claude Code drops
  them before Stave sees them).
- **Mermaid diagrams** in a reply (a fenced `mermaid` code block) are drawn once
  the reply finishes, in the current light or dark theme. Select **Enlarge
  diagram**, then drag or use the arrow keys to move around. Press + or −
  to zoom, 0 to fit or 1 for actual size. **Show source** opens the text.
  If drawing fails, the source stays readable and the error identifies the
  line when available.
- **Appendices** marked with `<details>` start folded in long replies unless
  the author marked them open. Find opens matching sections while you search.
  Closing Find restores the section state you chose.
- **Arguments and output** of a tool call each have a **Copy** button. Long
  arguments, output or error text stop at a fixed height and scroll inside the
  step, with a fade at the cut and a line count under it (`42 lines · scroll
  for more`), so one large result does not push the conversation down. A
  subagent's prompt and report work the same way.
- **Answered questions** fold to one line under the reply, for example
  `Question · Density: Compact · Answered`, naming the options you picked by
  their labels. Select the line to open the read-only record with every option
  and your picks marked. Subagents under the reply keep their full cards, since
  they are still worth watching.

### The Queue

A message sent while a turn runs waits in the queue line under the run line:
`2 queued · <the next message>`, with **Steer** to push it into the running
response now (or **Send** when no turn is running). A queued message that will
go to another model than the composer's says `as <model>`.

When the turn finishes, the next queued message sends in its original task.
You can switch to another task, workspace, or project while it waits. Stave
also sends the next message if it recovers the completed turn and its reply
when refreshing the workspace. A stopped turn leaves its messages queued.

Choose the chevron to open the queue, in the order it sends:

- Hover or focus a row for **Steer**, **Send**, **Edit** and **Delete**. Edit
  keeps the message in its place; Enter saves and Esc cancels.
- Drag a row by its grip to change the order.
- A row bound for another model says `Sends as <model>, not <composer model>`;
  a row with files or images counts them.
- Each row says how it will be delivered while a turn runs: **Waits for the
  next turn**, adding that steering delivers it to the current response when
  it can be steered. A row open for editing is **Held while you edit it** and
  does not send until you save or cancel.
- **Clear all** empties the queue.

Messages with attachments cannot be steered, so they wait for the current
response to finish.

The queue is saved with the workspace, so it survives a restart with its
order, attachments and the provider and model each message was queued for.
After a restart it does not send on its own: the line reads
`2 queued · paused` with **Resume**. Choose **Resume** to send the messages in
order, or edit, reorder, delete or send one first. A message you queue after
the restart waits behind the restored ones.

### When A Usage Limit Stops Work

When a turn ends because the account ran out of usage, or a queued message is
refused because the account is already at its limit, the task pauses instead
of offering the next queued message to the same limit. The shelf shows the
usage-limit line above the queue:

- `Claude usage limit · resets 3:40 PM · in 1h 7m` names the provider, when
  the limit resets and how long that is. Hover it for the window that ran out
  and what Resume will do.
- **Resume at reset** resumes on its own a minute after the reset. The line
  then reads `Resumes at 3:41 PM · Claude usage limit · in 1h 8m`, with
  **Cancel**. Before it sends, Stave reads usage again; if a window is still
  out (a weekly limit after the 5-hour one), it waits for that reset instead.
- **Resume now** continues straight away. A turn the limit stopped is
  continued first: Stave starts a new turn that asks the agent to check the
  workspace and finish only the remaining work, without replaying the original
  prompt. The queue sends after it.
- The close button forgets the pause when nothing is queued.

Starting a new conversation turn in the task also ends the usage-limit pause.
Utility turns do not release it. A restored queue still needs its own
**Resume** action. When the reset time is unknown (the provider did not report
it), only **Resume now** is offered.

**Resume now** does not bypass account limits or runtime approvals. If the
continuation cannot start, the task stays paused and the reason is shown.
**Cancel** removes the reset-time reservation; it leaves the work paused.

The pause retains the provider and model that stopped the work; changing the
composer does not retarget the continuation. The account is the one selected
when the work resumes, so switching accounts after a limit moves the
continuation and the held queue to the new account. An automatic resume reads
that account's usage first; if Stave cannot read it (for example, the network
is not back yet right after the computer wakes), the work stays paused and the
reservation moves five minutes later to read again. While reads keep failing,
the wait doubles up to 30 minutes. Older pauses without a recorded account need
**Resume now**.

The pause and reset-time reservation survive a restart. Nothing runs while the
app is closed or the computer sleeps. On startup or wake, an overdue reservation
checks current usage before resuming. An automatic resume releases the queue
it held once the host admits the turn. If Stave crashes after admission and
cannot confirm delivery, it leaves the remaining queue idle for you to review.
Cancelling keeps the task paused across restarts.

### Continue Interrupted Work After Restart

In **Settings > General > Desktop Notifications**, choose **After a restart,
continue interrupted work**: **Ask** (default), **Automatically**, or **Never**.
Ask shows one notice listing interrupted ordinary tasks with **Continue all**,
**Continue** per task, and **Dismiss**. Restored queues remain held until released.
Automatically sends a short continuation asking the agent to check current state
before repeating actions: a command started before closing may have finished.
Never leaves interrupted work for you to resume manually.

The continuation also asks the agent to check whether an irreversible action
(push, deploy, delete, send messages, run migrations) already ran before
repeating it.

Only a turn that the app's closing cut short is offered. Reloading the window,
or recovering it after a crash, does not count: Stave asks its background
process which turns are still running and never starts a second turn beside a
running one, or for a task that started a newer turn since.

Automatic continuation is capped at three attempts per task in five minutes;
further interruptions fall back to Ask. Work waiting for approval or input,
work you stopped, and managed work are excluded, and each such turn is decided
once and not looked at again on later starts. Interruptions older than a day,
and turns from before this setting existed, are not offered. Managed work uses
its own recovery. Explicit reset-time reservations retain their own usage
checks; when Stave cannot confirm the task is free to resume (for example its
agent assignments cannot be read), the reservation tries again later, waiting
longer each time, and after about an hour turns **Resume at reset** off with a
note so you can resume by hand.

### Narrow Composers

The shelf reads the composer's own width, not the window's:

- 560px and wider: the full line.
- Narrower: the plan count stays beside its title. The stage track gives way
  to the stage name and position (`Debugger · Cause 2/3`). Stop and the
  details toggle stay, and Steer keeps
  its icon. When the Task panel is the only way to the details, its button
  stays.

### The Task Panel

The right rail's **Task** panel is one screen for the active task, read top to
bottom. A line under its title names the task and its workspace (the
workspace's name, or its branch), so after you switch tasks, or move to an
editor tab, the panel still says which task it describes. A long title or name
is cut short; hover the line to read all of it.

1. **State**: one line, one of six states — `Working`, `Waiting` (an agent
   run waits for a usage reset, PR checks or a set time, needs nobody and
   resumes on its own), `Waiting for you`, `Blocked`, `Finished` or `Stopped`.
   While it works, the same line adds the step the turn is running now, such
   as `Run command · bun test`, cut short when long. Agent mode shows the
   current action when available and keeps the Working label for screen readers. One function decides the
   state from the live turn, an open question or approval, the
   [agent run](agent-runs.md) and how the last turn ended, so the panel never
   shows a finished run next to a failed turn. With no live turn it follows the
   newest turn of the saved history, in the history's own order, or the
   conversation's newest reply while the history has not caught up with it; a
   reply's start time decides nothing. A turn's saved record decides how that
   turn ended, else its own reply.
2. **What you need to do**: only while something waits on you — a question,
   an approval or a stage sign-off — with the question and the action that
   answers it (**Answer**, or **Review request**), which takes you to that same
   request in the conversation.
3. **Result**: once finished, the pull request, the files changed with
   **Review changes**, and **Show answer**, which jumps to the turn's reply.
   For an agent run the count is the run's reported diff and Review opens that
   stage; otherwise it is the turn's own edits and Review opens the turn. When
   it stopped, why; when blocked, why it cannot go on; while `Waiting`, what it
   waits for and when it resumes.
4. **Still open**: the run's completion conditions that are not met or not
   verified yet. Routine Agent instructions are hidden unless reported as
   unmet or unverified. Met conditions are omitted.
5. Three tabs: **Overview**, **Outputs** and **Activity**.

**Overview** opens first. It shows the task plan and reported decisions
with their reasons. Open **Run details** for Agent stages and rules. Expand **Subagents** or **Background** to see their work. Use
**Outputs** for saved results. The **Turn** picker in **Activity** lets you
inspect earlier turns without changing the run in **Overview** or **Outputs**.
Outstanding requests remain above the tabs.

The **Performance** tab of **Agents** compares runs across workspaces.
See [Agent performance and task outputs](results.md) for the difference and examples.

### With An Agent Run

While a task runs an agent or an [agent run](agent-runs.md), its line heads the
shelf for the whole run, between turns included, and the turn it is running
never draws a second status:

- The agent's name, its [badge](agent-runs.md#run-states) (`Running`, or `Halted · Blocked` with what it waits on), and the
  current step while a turn runs.
- When that turn stalls, steers, retries or fails, the line says so in the
  turn's own words and colors in place of the run's state:
  `<Agent> · Stalled · No updates for 2m · Esc stops it…`, `Steering`,
  `Retrying` or `Failed` with the reason.
- An agent with a workflow draws its stages as the compact track, naming the
  stage and where it stands (`Cause 2/3`). The current plan has its own
  count, separate from the workflow stages.
- **Stop**, **Take control**, and **Retry** while a stage is stuck; a legacy
  run offers **Take over** and **Resume** instead.
- The panel button opens the Task panel; the details toggle unfolds the
  current turn's rows.

A stage that waits for your sign-off asks in its card above the shelf; the
line says the run needs you without repeating the question.

### Activity Rows

- A row that stands for a tool call is a button. Choosing it scrolls the
  conversation to that tool call and focuses it, so a suspicious step in the
  list leads straight to its input and output.
- Rows without a tool call behind them — todos, `Approval needed`, `Activity
  paused` — stay plain text rather than becoming buttons that
  navigate nowhere.
- A finished row shows how long its step took. When the provider reports no
  duration, the row derives one from the step's own start and end, so the
  column is filled for both providers instead of only for Claude.
- In the Task panel, each work row also shows how far into the turn it started,
  such as `+1m 30s`. The inline list is one composer width and omits that
  column.
- In the Task panel, tool, event, and agent rows wrap titles and details so a
  long path or command stays readable. The inline list keeps each field to one
  ellipsized line.

### The Agent Tree

When a turn starts agents, the Activity list shows them as a tree under
**Agent tree**, with a polite count beside the heading
(`2 running · 1 needs you · 0 failed`) that a screen reader announces when it
changes.

- Each agent's row shows its state mark and word, its label, model and
  latest progress, and how long it has run.
- A branch folds on its own: press its chevron, or the line under a folded
  branch that says what it hides (`Show 2 subagents of Explore the router`).
- Finished agents fold away behind **N done** while others still run; show
  them to put them back in their place in the tree.
- The tree takes one Tab stop. Up and Down move between rows; Right opens a
  branch, then moves into it; Left folds a branch, or moves to the parent;
  Home and End jump to the first and last row; typing a letter jumps to the
  next agent whose name starts with it. Enter or Space opens the agent's
  progress in the [Agent panel](delegated-tasks.md#the-agent-panel) (or shows
  its call in the conversation); on a row without that, it folds or opens the
  branch. A row's message, interrupt and stop buttons join the Tab order only
  while that row has focus.
- The Agents block's rows and a subagent's row in the activity list open the
  same panel. A plain tool call's row opens its recorded detail, input and
  result in a dialog.

### Provider-Specific Detail

Row titles use one vocabulary for every provider, so the same turn reads the
same way whichever agent ran it. A hook row is titled by the moment in the turn
it fired — `Session start hook`, `Before tool use hook` — rather than by the
provider's own identifier, which is spelled differently by each of them.

Tool rows work the same way. One shell command is `Run command` whether the
provider called the tool `Bash` or `bash`; a web lookup is `Web search` for both
`WebSearch` and `web_search`; an MCP call reads `ibis create page` whether the
provider namespaced it as `mcp__ibis__ibis_create_page` or
`ibis:ibis_create_page`. When the agent wrote its own description of a step,
that description is still the title — Stave cannot invent one for a provider
that sends none, and the agent's own words beat any derived label.

File edits get a row on every provider. Codex applies a whole patch as one
operation, so its row names the first file and counts the rest —
`Edit file · providers/turn-status.ts +1 more` — where Claude, which reports one
edit per file, gets one row each.

What only that provider can say still appears, in its own slot on the second
line: monospaced, dimmer, and separated from the normalized text by a thin
rule. For a hook that is the provider's raw event token when it differs from the
title, the handler kind, and the file the handler was declared in, such as
`command · codex/hooks.json`. So a row never presents a provider identifier as
if it were Stave's own description of the step, and the provider's exact
spelling is still there when a misbehaving hook has to be traced back to its
config.

Hook commands and hook output are never shown. Providers report them, and Stave
drops them before they reach the window.

### Rows That Are Left Out

- Todo bookkeeping calls get no row of their own. Every provider makes them, and
  the todos they write already have rows further down the list.
- A row is never titled from a tool's arguments. Only fields a provider defines
  as labels can name a row, so an MCP call carrying a `name` argument shows the
  tool it called rather than that argument's value.

### Hooks That Run More Than Once

One hooks file usually declares several handlers for the same event, and the
provider reports every handler run separately. Turn Activity states the moment
once and counts the handlers — `Session start hooks` with a `2 handlers`
badge — instead of listing a row per run.

- The row's status is the most urgent of its handlers, so one failure among
  several is still visible at a glance.
- When a handler fails, the row says so — `1 of 2 handlers failed`.
- The duration is the longest handler's, and in the Task panel the start offset
  is the earliest handler's, so the row spans the whole group rather than one
  member.

### Background work

Open **Task → Background** to see tasks Claude reported during the
current turn or the most recently finished turn in this app session. Each row
shows the provider, a description, the first time Stave saw it, and elapsed
time. A provider event confirms whether a task is running, completed, failed,
or stopped. If the stream ends or a task disappears without a terminal event,
its status becomes **Status unknown**.

Open **Recent output** to follow the last 8 KiB when Claude provides a readable
output file. A monitor may supply that file only on completion. A **Stop**
button is available only for a confirmed task the live Claude session can
cancel individually. The panel shows **Stopped** when Claude reports it.
Codex tool execution remains visible in **Activity**.

### The Last Turn

When a turn ends, the Task panel's **Activity** tab keeps it on screen instead
of emptying. The header
shows a `Last turn` marker and names the outcome — `Turn finished`, `Turn
stopped`, or `Turn failed` — and the rows, agent tree, timings and metrics stay
exactly as the turn left them. The next turn replaces it.

- `Turn stopped` covers a turn you stopped yourself, one reclaimed after the
  provider went silent, and a managed task you took over.
- The elapsed time is the turn's total, not a clock that keeps running.
- Rows still lead to their tool call in the conversation.
- The agent tree is read-only here. Delegated tasks that outlive the turn keep
  their full controls in the delegated task rows below it.
- The active run line and floating card clear when the turn ends. An unfinished
  plan stays above the composer until you send the next request.

### Earlier Turns

The **Turn** picker at the top of the Task panel's **Activity** tab lists the task's turns,
newest first, each named by when it started and how it ended, with the request
that started it (when that part of the conversation is loaded), the provider
and the first characters of the turn's id. Type to search: the search matches
the time, the outcome, the request, the provider, the turn id and the error a
turn failed with. The question button beside the picker opens a
[side question](side-questions.md) about the task, beside the conversation,
without interrupting the turn.

- The running turn, and the last turn while Stave still holds it, open the
  activity described above.
- Any other turn opens its record, marked `Saved record`. After a restart the
  newest turn opens as a record, so Activity is not empty.
- Choosing a turn keeps it on screen while you read, and the panel's state and
  result follow it; a new turn does not take the panel away. The run line
  above the prompt still shows the new turn.

A turn's record has three parts:

- **The header**: the outcome (`Turn finished`, `Turn failed`, `Turn stopped`
  or `Turn result unknown`), how long the turn took, when it started, the
  provider and the turn's id. The same id names the turn in the picker, so a
  failure you saw live can be found again by it.
- **Record**: what happened that the conversation does not keep. Each entry
  shows how far into the turn it happened.
  - `Error` and `Retried`: a provider error the turn did not recover from, and
    the ones it retried. A repeated failure counts on one entry
    (`Retried 3 times`).
  - Watchdog entries show why Stave kept waiting, warned, offered to continue
    from a new message, or stopped the turn. The evidence can include a tool
    and its elapsed time, a retry, background tasks, a pending decision, or
    a process exit. A pending approval or blocking question is exempt from
    the watchdog's automatic stop.
  - `No updates for 6m` records a gap between events when there was no
    corresponding watchdog entry. Time spent waiting for your answer is
    excluded.
  - `Model changed`: the runtime ran the turn on another model than the one
    requested, with the reason it gave, or an agent run routed the reply.
  - `Account changed`: the turn ran on another account than the task's previous
    turn on the same provider, or switched accounts during the turn.
  - `Checks passed` or `Checks failed`: the checks Stave ran on the workspace
    when the turn completed, with each failing check and whether it blocks.
    Checks that finish after the turn ended are added to it.
- **Steps**: rebuilt from the saved conversation: every tool call and agent the
  turn started, each approval and question with its answer, and the turn's
  last todo list. A subagent's own tool calls stay folded into its row, as in
  the conversation. Choosing a step shows it in the conversation.

A turn that ran before Stave kept turn records shows **No record**: its errors,
retries, stalls and checks were not saved, so the record cannot say whether
anything went wrong. Its steps are still rebuilt from the conversation.

### Execution Metrics

The composer and floating run details focus on current work. Open **Activity**
in the Task panel for changes, verification and usage. Empty metrics are
omitted. Conversation context uses the same task, provider and latest report
as the composer. A reported percentage takes priority over a token estimate.
The current account limit is separate and shows the remaining allowance and
reset time when available. It can be low even with an almost empty conversation.

- A tone color marks a tile that needs attention: failed verification, a
  blocked agent, or low context or account headroom.
- `Usage` fills while the turn runs rather than only at the end.
- The dot next to a tile label reports where its number came from: filled for
  `Reported`, outlined for `Derived`, faint for `Unavailable`.
- Hover a tile to read the provenance detail behind its value.

## Common Workflows

### Follow a busy turn

1. Choose the panel button on the run line.
2. Keep the right rail open while tools and delegated tasks update; the run
   line above the prompt keeps the state and **Stop**.
3. To make the chevron open the panel every time, pick `Task panel` under
   **Settings → Chat → Open Run Details In**.

### Read a turn back after it ends

1. Open the Task panel's **Activity** tab.
2. Let the turn finish. The state line says how it ended, and the list stays,
   headed `Last turn`.
3. Choose a row to open its details, then **Show in conversation** to jump to
   that step's input and output. A finished turn's steps open, and the step
   takes keyboard focus.

### Read an earlier turn after a restart

1. Open the Task panel's **Activity** tab. After a restart the newest turn
   opens as a record.
2. Choose the **Turn** picker and pick a turn, or type part of its request,
   its id or the error it failed with.
3. Read **Record** for the failure, the retries and stalls, and the checks Stave
   ran; choose a step under **Steps** to see it in the conversation.

### Pick up work a usage limit stopped

1. When the usage-limit line appears, choose **Resume at reset** and leave
   Stave open, or choose **Resume now** once you have usage again.
2. To keep the queue but not resume, leave the line as it is; nothing sends
   until you choose.

### Steer or reorder what is queued

1. Send a follow-up while a turn runs; it joins the queue line.
2. Choose **Steer** to push the next message into the running response, or
   open the queue to change the order the messages send in.
3. Drag a row by its grip, or move it from the keyboard: Tab to the row's
   grip (or any of its actions) and press `Alt+ArrowUp` or `Alt+ArrowDown`.
   The row moves one place at a time, keeps focus on its grip, and a screen
   reader hears its new position, such as "Moved to position 1 of 3".

## Files And Data

- **Open Run Details In** is stored with the app settings and defaults to
  `Above the prompt`; **Open Run Details** defaults to off.
- A manually dragged floating position is stored with the layout state.
- The details toggle's state lasts for the current run only and is not saved.
- Queued messages are saved with the workspace. Whether a restored queue was
  resumed follows the restart setting. Usage-limit pauses and **Resume at reset**
  reservations are saved and restored; Ask keeps restored queues held.
- Each turn's record is saved with the turn in the app database: at most 64
  entries and 16 KB per turn. When a turn has more, retries and stalls give way
  first, then model and account changes, then errors. Records last as long as the task: archiving a task
  keeps them, and deleting the task, or closing or removing its workspace,
  deletes them. Steps are not saved twice: they are read from the saved
  conversation when you open the record.

## Limitations And Advanced Options

- The run line is always above the prompt input; only the details move.
- `Floating` is positioned within the chat area and may be clamped after a
  window resize so its grip remains reachable.
- A busy turn keeps only its most recent plain tool calls, so the oldest of
  them leave the list while subagents and delegated tasks stay. The limit is the
  same in every placement.
- Choosing a row whose message is not loaded yet loads earlier messages until
  the step appears, up to ten pages. If the step is no longer in the
  conversation, is further back than that, or earlier messages fail to load,
  a notice says so.
- **Resume at reset** runs while Stave is open and catches up after reopening. A usage limit is
  recognized from the provider's own limit message; a short per-request
  throttle is not treated as one.
- After compaction, the context reading can be absent until a new report.
  A report from another provider does not fill the gap.
- The full activity view (timings, the agent tree, the metrics) is kept only
  for the most recent turn, only for the last several tasks you ran one in, and
  only until the app is restarted. Earlier turns open as records: their steps
  carry the durations providers reported, and their agents are rows rather
  than a tree.
- The picker lists a task's latest 200 turns. A record lists up to 300 steps;
  the rest are in the conversation.
- A turn you steered saves one reply per stretch. A record reads all of them,
  up to its latest 200 replies (and about 2 MB once shortened); when a long
  turn has more, the earliest are left out, so its last steps and todos are
  always there.
- A request shows in the picker only for turns whose reply is loaded in the
  conversation; older turns are named by time, and their record shows the
  request.
- A task that is archived, or whose workspace or repository is removed, drops its
  last turn's activity view with it. Removing the workspace or repository also
  deletes the task's turn records; archiving keeps them.

## Troubleshooting

### The details do not open under the run line

- Symptom: the run line shows, but there is no chevron.
- Cause: **Open Run Details In** is `Task panel`, or an approval or question
  card is waiting above the shelf.
- Fix: use the panel button, answer the card, or pick `Above the prompt` in
  **Settings → Chat**.

### The details open by themselves at every turn

- Cause: **Open Run Details** is on (an install that had the earlier
  "expanded" switch on keeps it).
- Fix: turn it off in **Settings → Chat**.

## Related Docs

- [Accounts And API Connections](accounts-and-gateways.md)
- [Attachments](attachments.md)
- [Delegated Tasks](delegated-tasks.md)
- [Bridge Needs Me](bridge-needs-me.md)
- [AgentRuns](agent-runs.md)
