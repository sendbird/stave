# Agent Message UX Catalog

This is the working UX contract for agent messages. It connects normalized
provider events to persisted message parts, rendered surfaces, and task-level
state so future provider or AI Elements changes can be checked against one
reference.

## Message width gallery

Run `bun run dev` and open the [message gallery](http://localhost:5173/?stavePreview=message-gallery).
It renders one synthetic message at a time through the task chat's `ChatPanel`.
Search by case name or part identifier, change the panel width, font, language,
density or theme, and expand a trace or appendix. The URL retains the selected
case and settings. The width readout reflects the space available to the panel.

The overflow reading checks the transcript and visible text containers. Wide
tables can use the gutters. Code, formulas and other scroll regions keep their
own scrollbars. The preview uses synthetic requests and does not send answers.

Add new cases in [the gallery fixtures](../../src/dev/message-gallery/fixtures.ts).
The sample map requires every `MessagePartType`. The Chromium regression in
[transcript-width.e2e.ts](../../tests/e2e/transcript-width.e2e.ts) visits every
case at narrow and wide widths, including expanded history and appendices.
Run it with `bun run test:ui-layout --grep "message gallery"`.

## Current Preview

Open the dev-only [Agent trace Preview](http://localhost:5173/?stavePreview=agent-messages)
while the Vite development server is running. The Preview uses the same
`AssistantMessageBody` path as production chat for visual QA.

The documented baseline is:

- `Streaming` enabled
- `Dark` enabled
- `18px` font size
- `cascade` phrase animation (the production default)

![Current Agent trace Preview showing the orb, trace rows, tool states, system notices, and changed-file summary](../screenshots/agent-message-preview-current.png)

This screenshot is a durable visual reference for the current rendering. Use the
live Preview for interaction and motion checks.

The Preview controls intentionally expose the variables most likely to change
the trace geometry: streaming versus completed state, light versus dark theme,
and font size.

The Preview exercises these visible cases in one trace:

- thinking matrix and streaming reasoning viewport
- Read, Grep, Bash, Edit, and Stave-owned MCP rows
- human-readable Stave tool titles and action icons, while third-party MCP
  identity remains unchanged, including servers whose names merely begin with
  `stave-`
- successful output, live input, elapsed time, and a failed tool result
- subagent progress and nested output
- Todo progress
- changed-file diff summary
- a Codex turn-start checkpoint whose expanded recovery control does not repeat
  the accordion title
- single-line system notices, rate-limit guidance, plugin installation, and a
  multi-line provider warning whose expanded body contains detail without
  repeating the row title
- the final assistant response

The source of truth for the Preview is
[`src/dev/agent-preview/index.tsx`](../../src/dev/agent-preview/index.tsx) and
[`src/dev/agent-preview/fixtures.ts`](../../src/dev/agent-preview/fixtures.ts).
The Preview is dev-only; it is a repeatable visual fixture, not a product route.

## Rendering Pipeline

```text
provider adapter
  → NormalizedProviderEvent
  → provider-event replay
  → ChatMessage.parts and task-level state
  → AssistantTrace / MessageResponse / task controls
```

The event contract lives in
[`src/lib/providers/provider.types.ts`](../../src/lib/providers/provider.types.ts).
Replay and state transitions live in
[`src/lib/session/provider-event-replay.ts`](../../src/lib/session/provider-event-replay.ts).
The persisted part contract is in
[`src/types/chat.ts`](../../src/types/chat.ts).

## Normalized Provider Event Matrix

The following table is exhaustive for `NormalizedProviderEvent`. “No transcript
row” means that the event still matters to the turn or task, but should not
become a second visible assistant message.

| Event | Persisted or derived result | UX case | Preview |
| --- | --- | --- | --- |
| `thinking` | `thinking` part, grouped as a reasoning trace entry | Show the Thinking label and matrix mark while streaming; cap and bottom-anchor the prose; show a duration summary after completion | Covered |
| `text` | `text` part, with an optional segment boundary | Keep interim commentary in the trace and render the final segment as `MessageResponse`; never merge unrelated provider segments | Covered |
| `provider_session` | Provider session cursor state | Keep the native session available for resume and provider switching; no transcript row | Metadata only |
| `provider_turn` | Native session and turn ids on the assistant message | Make point-in-time fork, rewind, and follow-up actions target the turn that produced the response; no transcript row | Metadata only |
| `goal_status` | Task-level `providerGoalByTask` state | Reflect Codex goal progress and blocked, limited, or completed control states outside the message body | Metadata only |
| `usage` | `ChatMessage.usage` | Show token, cache, cost, and TTFT details in the message footer and aggregate task summaries | Metadata only |
| `prompt_suggestions` | `ChatMessage.promptSuggestions` | Offer follow-up chips in the composer without inserting assistant text into the transcript | Metadata only |
| `history_boundary` | `providerBoundary` on the target message | Enable history fork and rewind actions at the exact native thread, turn, or message boundary; no transcript row | Metadata only |
| `permission_denial` | `system_event` with a normalized denial message | Explain which tool was denied and why in the trace without pretending it was a tool result | Not yet |
| `hook_activity` | Turn-status or activity state | Surface hook running, completed, failed, cancelled, or blocked status in activity-oriented UI; no transcript row | Metadata only |
| `tool` | `tool_use` part | Render a trace row with kind icon, human summary, state, elapsed time, input, and output; specialize Task, TodoWrite, and file changes | Covered |
| `tool_progress` | Updates the matching `tool_use` part | Update elapsed time in place and resolve stale interaction targeting; do not append a duplicate tool row | Covered indirectly |
| `tool_result` | Merges output and error state into the matching `tool_use` part | Show partial live output, bounded scrollable output, copy affordance, and an expanded error; do not create a second accordion with the same content | Covered indirectly |
| `diff` | `code_diff` part, grouped by file | Show a changed-file trace step and the completed changed-files surface with accept or reject actions | Covered |
| `approval` | `approval` part | Keep an explicit confirmation card open and actionable; approval, rejection, interruption, and denial remain distinguishable | Not yet |
| `approvals_applied` | Sent once a Codex turn started. The Agent turn's provenance (`permission.applied`) takes the approval policy and reviewer that start was accepted with, marked `approvalsConfirmed` | No transcript row; the run's contract reads the confirmed values to say whether Codex's automatic review applied or the run edits without asking, and stays unconfirmed until then | Metadata only |
| `approval_resolved` | The request's `approval` part takes the decision and its `resolution` (who decided, when); a request nobody was asked becomes an unprompted part (`prompted: false`) | No transcript row for an unprompted request: it is counted and listed in the approval record (Review, Activity). A shown request that timed out reads as denied by Stave, with the audit line on its card | Covered |
| `user_input` | `user_input` part | Keep the question card open until answered or denied; support text, choice, multi-select, numeric, boolean, and URL-notice flows. Preserve provider recommendation metadata on the marked option; never infer it from list order. | Not yet |
| `system` | `system_event` part | Use specialized UX for compacting, compacted checkpoints, truncation warnings, and generic notices; the first non-empty line becomes the row title, a single-line notice has no repeated body, and expanded generic detail starts after that title | Partially covered |
| `subagent_progress` | Appends to the matching Agent `tool_use.progressMessages` | Show progress bullets inside the subagent row; if no Agent can be matched, degrade to one system event rather than dropping the signal | Covered |
| `subagent_model` | Sets `reportedModel` on the matching Agent `tool_use` and the work-graph node's model with `modelEvidence: "reported"` | Lead the subagent identity with the model the subagent's own responses reported (Claude `parent_tool_use_id` messages); a spawn input's `model` only ever reads as requested | Covered |
| `model_resolved` | Updates message provider and model metadata | Keep the footer and status copy truthful when routing resolves to a different provider or model; no transcript row | Metadata only |
| `error` | Error system event plus turn error state | Keep recoverable errors distinguishable from terminal failures; preserve subsequent recovery and explain a terminal stop | Not yet |
| `done` | Finalizes the message and pending interaction states | Stop streaming, keep collapsible rows closed unless they need attention, add truncation or “No response returned” fallback, and auto-collapse the clean completed turn-level trace | Not yet |

## Persisted Message Parts Without A Dedicated Provider Event

These parts can enter a message through user attachments or normalized message
construction even though they are not separate `NormalizedProviderEvent` types.

| Part | UX surface | Invariant |
| --- | --- | --- |
| `file_context` | Referenced-file block | Preserve the full workspace-relative path and language metadata; do not reduce a path to a basename when it would lose identity |
| `image_context` | Image attachment block | Keep the image label and MIME type available to the renderer; avoid exposing raw data URLs in visible copy |
| `workspace_information_context` | Workspace-information reference chip | Keep the reference compact and link it back to the Information panel source |

## Interaction Invariants

- The root trace stays open during streaming and auto-collapses only after a
  clean completed turn. Collapsible rows inside it stay closed unless they
  are an approval request. Failures stay inspectable on the header; the
  reader opens the payload.
- A row is an accordion only when its body contains new information. A title
  such as `Context window at 62%` must not repeat the same sentence inside a
  nested body. For a multi-line generic system notice, the first non-empty line
  is the title and only the remaining lines belong in the expanded body;
  compact and turn-start checkpoints keep their specialized recovery surface,
  without repeating the title inside it.
- Tool results update the existing tool row by id. A result must never create a
  second row that repeats the header or input.
- User-input cards show a recommendation only when the provider marked an
  option or supplied an explicit recommendation pointer. A single-select card
  may use that marked option as its initial value; the first listed option is
  never treated as recommended by position alone.
- An option's `preview` (Claude `AskUserQuestion` only; Codex and Cursor
  questions have no such field) shows under the options while that option has
  focus or the pointer: plain text, never markdown, in a capped region that
  takes focus to scroll and is not a live region. An option without a preview
  shows no area.
- A finished assistant turn ends with one compact `Sources N` line
  (`Citation.List`) of the URLs its web searches and fetches returned, once
  each, in first-seen order. No inline citation marks: nothing reports which
  sentence came from which page.
- Stave-owned MCP tools use muted action icons and titles. Icons align with
  the title even when the command wraps to a second line. Only
  the exact managed `stave-local` / `stave-local-mcp` namespaces and known bare
  Stave tool names qualify; other MCP servers retain their existing identity
  and naming treatment even when their names begin with `stave-`.
- The Thinking label and activity mark share a baseline across `cascade`, `swap`, and
  `scramble`; label animation must not move the title upward relative to the
  icon.
- The streaming thought viewport clips the prose, not the trace header. The
  label, activity mark, and latest-step anchor remain visible while older reasoning glides
  under the fade.
- Provider text boundaries are part of the replay contract. Adjacent text is
  merged only when it belongs to the same logical segment.

## Next Fixture Additions

The current Preview is intentionally a focused trace comparison. The following
cases are catalogued here for the next gallery expansion so they do not get
lost when the renderer changes:

- approval requested, responded, interrupted, and denied
- form and URL-mode user input, including validation and denial
- compacting spinner, compacted checkpoint restore, and truncation warning
- provider permission denial, recoverable error, terminal error, and no-response
  completion
- plan response and transient plan cleanup
- file, image, and workspace-information context parts
- prompt suggestions, goal status, usage footer, and hook
  activity at their task-level surfaces

When adding a new event or changing an event payload, update this catalog,
`NormalizedProviderEvent`, its schema, replay behavior, and the corresponding
Preview fixture in the same change.

## Turn Activity Orb

The composer shelf's run line uses the 20px inline orb. The 64px orb
remains reserved for full loading and kickoff surfaces, while the message-level
Chain of Thought trigger keeps its own `solving` state. The turn shelf resolves
its state in this order so the animation reflects the most specific lifecycle:

| Turn condition | Orb state | Meaning |
| --- | --- | --- |
| Activity snapshot has not arrived | `connecting` | The provider turn is starting |
| Approval or user input is pending | `listening` | The agent is waiting for a response |
| Activity is stalled | `breathing` | The turn is alive but has stopped producing progress |
| A plan is being prepared | `shaping` | The agent is forming a plan |
| More than one work item is running | `weaving` | Multiple strands are active in parallel |
| A running subagent is present | `searching` | The agent is exploring through delegated work |
| Any other active work | `working` | The turn is processing normally |
