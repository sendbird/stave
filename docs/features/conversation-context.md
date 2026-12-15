# Conversation Context

## Summary

- The composer shows the selected provider's latest context-window usage, once that provider reports enough information.
- When the active provider accepts `/compact`, you can summarize the conversation from that meter without losing the draft you are typing.

## When To Use It

- Use it to check remaining room during a long task. Compaction cannot recover decisions the provider has already forgotten.
- Use Compact when you want to keep working in the same task but free context.
- Use the status bar for account quota. That is a different number.

## Before You Start

- Finish at least one assistant turn so the provider can report context.
- Compact needs an idle composer. Stop or finish the current turn first.

## Quick Start

1. Open a task that has already completed a turn.
2. Look under the composer for a short fill bar and used / limit tokens (for example `720k / 1M`). Narrow composers show the percent instead.
3. Open the meter to read the latest reported fill.
4. Choose `Compact context` if you want the provider to summarize the conversation.

## Interface Walkthrough

### Entry Points

- The meter sits in the composer toolbar, left of the attach and send buttons.
- It appears only after a turn reports conversation context.

### Key Controls

- While compaction runs, its conversation notice shows elapsed time when the start is known. Interrupted or restored inactive messages do not keep counting.

- The fill bar uses the shared context thresholds (`USAGE_THRESHOLDS.context` in `src/lib/usage/usage-thresholds.ts`): ok under 60%, warn under 85%, then critical. Account quota meters read their own entry in the same module (80% / 97%).
- The trigger's accessible name includes the percent, used / limit tokens and remaining tokens when reported.
- The first time the fill climbs into warn, and the first time it reaches critical, one polite announcement says so. A meter that opens a conversation already past a boundary stays quiet, and dropping back after a compact does not repeat a boundary.
- The popover shows the percent and, when the provider reported them, used and window token counts.
- `Composition` lists what fills the window. For Claude it shows the fixed parts — system prompt, tools, MCP tools, MCP instructions, custom agents, memory files, skills — and `Conversation (estimated)`, which is the used tokens minus those parts. MCP tools (loaded ones only) and memory files expand to their entries. Other providers report only a total, so the section says the provider does not report a breakdown.
- `Compact context` sends `/compact` as a utility turn and leaves the composer draft in place.

## Common Workflows

### Check Remaining Room

1. Complete a turn.
2. Open the meter.
3. Read the percent before sending a large follow-up.

### Compact And Continue

1. Wait until the turn is idle.
2. Open the meter and choose `Compact context`.
3. Keep the text already in the composer. It is not replaced.

## Files And Data

- Claude receives workspace IDs and fixed workspace guidance in its system prompt on regular Stave turns. Files, retrieved notes and replayed messages can still appear alongside your text in Claude.
- Messages sent with Codex CLI 0.177.3 or later usually show only your text and supported images when you open the conversation in another Codex client. Codex receives the workspace guidance and supporting context separately and keeps it in its local session records. Earlier messages stay as saved. Older runtimes and turns that need the full inline prompt, such as a Stave skill invocation or very large context, still show the combined text.
- The meter reads the latest assistant message usage for the selected provider, not another provider's usage from the same task.
- Codex uses the last token-usage snapshot and the reported model window. Claude uses the latest primary API message's input, cache, and output counts with that model's reported window. Multi-call billing totals are not context-window occupancy.
- It does not add a new settings key or persist a separate counter.
- Claude's composition comes from the SDK's context-usage read on a new session in the task's folder, on the model and account the measured turn used. That read starts a Claude process, connects its MCP servers and counts each category, so it runs only when the popover opens. One result (or one request in flight) per task, model, account and folder is reused for a minute; a failed read is reused too, so reopening cannot retry in a loop. It never resumes or writes to the task's own session.

## Limitations And Advanced Options

- Providers that never report a window or percent do not show the meter.
- The conversation row is an estimate: the fixed parts are measured on a new session, so a session that loaded different tools or memory since it started can make it slightly off. When the fixed parts exceed the reported fill, the row is left out rather than shown wrong.
- Compact is offered for Claude and Codex, or when the loaded slash catalog includes `/compact`.
- Compact is a provider session command. It does not revert workspace files.
- Claude receives its native `/compact` command; optional focus instructions are supported by that CLI. Codex calls the App Server compaction API, waits for a completed compaction item and successful turn completion, and rejects custom compact instructions that the API cannot accept.
- Claude must report a compact boundary too. A command that returns without one is shown as unconfirmed compaction, even when its SDK result is otherwise successful.
- An existing native session is required. If a provider is new to the task, or runtime configuration requires a fresh session, send a normal message to synchronize context first.
- A successful compact boundary invalidates older usage snapshots when no replacement is reported. The meter returns after the provider reports usage again.

### Switching Providers In One Task

Each provider has its own native session. Compact affects only the selected
provider's session; it does not summarize all providers' conversations together.
For example, after Claude → Codex → Claude, Claude resumes its session and
receives the intervening Codex conversation on the next normal message.
Running Compact first preserves that pending history. It does not mark it as
already delivered. Failed and interrupted turns also preserve the prior sync
position.

### Keeping Long Tasks Grounded

Native automatic compaction remains the provider's responsibility. Stave does
not add another automatic summarizer or repeatedly resend the entire transcript
to a healthy resumed session.

### Seeing What A Switch Sends

When the next message will go to another provider than the one that answered
last, the composer shelf shows `Switching to <provider>` before you send, with
a one-line summary. Choose `What it receives` for the details:

- whether the provider starts its own session (it has not worked on the task
  before) or resumes the one it had;
- that the task's [handoff record](task-handoff-record.md) goes first, when
  the task has one;
- how many messages it receives and how many characters that is: the whole
  loaded conversation for a new session, or what happened since it last worked
  here for a resumed one;
- what the 12,000-character budget leaves out, and how many long messages are
  shortened in the middle;
- that messages travel as their text, so their tool calls, images and
  attached files stay behind; a message without text travels as a summary of
  its parts instead (tool calls with their input and output, images and files
  by name), and the notice says how many do.

When the draft starts with a provider command such as `/compact`, the command
goes to the provider as typed, with no excerpt and no handoff record, only when
it is the whole input, and the notice says so instead. When Stave has agent
instructions to deliver to the session first, they are sent ahead of the
command. On Cursor, Kiro and OpenCode the command then travels as part of a
normal message, so the handoff record and an excerpt of the conversation can go
with it. On Codex this happens on a resumed thread whose instructions need
refreshing, for example after the app restarts. For a saved session the notice
also says that the session is chosen when you send. If a new session starts instead, the command goes to that
session, except `/compact` on Claude and Codex, which is not sent because a new
session has nothing to compact.

The notice estimates the excerpt from the loaded conversation. When the saved
session's last synchronized message is outside that window, Stave can fetch up
to 72 older messages while the 12,000-character replay budget has room. It
reads the saved message text for these older messages and skips tool output and
other message parts. A message with blank saved text contributes no text. If the read fails or the request needs the space for
the current input or attachments, replay uses the loaded conversation. When
the runtime returns to a different known session, it uses that session's
cursor within the loaded conversation. The actual excerpt and omission count
can differ from the estimate. The
session is chosen at send time. If a new session starts, for example after an
MCP configuration change, it receives an excerpt of the loaded conversation
up to the budget. It changes nothing about the message; there is no
setting to choose. It is not shown while a turn runs or when Stave Auto picks
the provider at send time.

Fresh sessions and provider switch-back use bounded history. The prompt budget
is 12,000 characters: when it overflows, Stave keeps the earliest available user
request plus recent message excerpts, retains role labels, and explicitly marks
omissions. Later corrections take precedence. This is a bounded excerpt, not a
lossless summary. The earliest available request may not be the original request
if older messages have already been paged out or transport bounds applied.

Keep the task objective, accepted constraints, verified results, and next steps
in the task's [handoff record](task-handoff-record.md). It is sent ahead of the
excerpt whenever the excerpt is sent, so a provider starting on the task, or
coming back to it, reads what the task settled before the conversation that led
there; a provider continuing its own session receives it again once after you
save a change. Older messages remain stored, but they are not all automatically loaded
into every provider session. Attached task sources and workspace information
help continuity too.

## Troubleshooting

### The Meter Is Missing

- Symptom: the composer has no fill bar.
- Cause: no stored message has reported conversation context yet.
- Fix: finish a turn, or continue with a provider that reports context.

### Compact Is Disabled

- Symptom: `Compact context` is visible but cannot be pressed.
- Cause: a turn is still running, or the task is waiting on an approval or question.
- Fix: finish or stop that interaction, then try again.


## Schedule a single idle compaction

On a completed Codex reply with a native session at 85% or higher, open the
meter and select **Compact once at 85% after 15s idle (beta)**. Leave the task
visible and focused. Typing, scrolling or clicking restarts the countdown.
Use **Cancel idle compaction** to disarm it. Switching away cancels the
reservation. It does not survive a reload.

A pending decision, draft, queued message or session change prevents dispatch.
The summary uses the provider and may consume quota. Once compaction starts,
new messages wait in the task queue. Check the queue after a stop or failure.
