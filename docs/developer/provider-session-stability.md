# Provider Session Stability Guide

This document captures known hanging/leak vectors in Stave's provider runtime
layer and the patterns that prevent them. Use it as a checklist when modifying
provider runtimes, the IPC bridge, or renderer-side turn tracking.

---

## Architecture overview

```
Renderer (app.store.ts)          IPC bridge             Host service (runtime.ts)
┌──────────────────────┐   ┌───────────────┐   ┌──────────────────────────────┐
│ activeTurnIdsByTask   │──▶│ provider:*    │──▶│ activeSessions Map           │
│ providerTurnActivity  │   │ IPC channels  │   │ activeStreams Map             │
│ stall indicator       │   └───────────────┘   │                              │
│ timers                │                       │ streamClaudeWithSdk()        │
│                       │                       │ streamCodexWithAppServer()   │
└──────────────────────┘                       └──────────────────────────────┘
```

A turn is "alive" when:
1. Host side: an entry exists in `activeSessions` for the `turnId`.
2. Renderer side: `activeTurnIdsByTask[taskId]` points to the `turnId`.
3. The underlying SDK stream/async-iterable is still yielding events.

A turn is "done" when:
- A `{ type: "done" }` event is emitted by the provider runtime.
- The host clears `activeSessions` (via `finally` → `clearActiveTurnState`).
- The renderer clears `activeTurnIdsByTask` upon receiving the `done` event.

---

## Common hanging vectors

### 1. Pending approval/input resolvers survive abort

**Symptom**: Turn appears stuck after user presses Esc. No further events
arrive. UI may show "Stalled" indefinitely.

**Cause**: The SDK's `canUseTool` callback creates a `Promise` that blocks
until the user responds to an approval or user-input request. If the turn is
aborted while this promise is pending:
- `stream.close()` stops the iteration loop, but the resolver callback
  inside the SDK's `canUseTool` may never resolve or reject.
- The `for await` loop hangs because the callback hasn't returned.

**Fix (applied)**: The `finally` block in `streamClaudeWithSdk` now forcibly
resolves all entries in `pendingApprovalResolvers` (with `false`) and
`pendingUserInputResolvers` (with `{ denied: true }`). This acts as a safety
net even if the SDK's internal abort signal doesn't reach the callback.

For the Codex app-server runtime, the `finally` block sends explicit
`decline` / `cancel` responses via `client.respond()` for every pending
request before unsubscribing.

**Reference pattern**: Production-grade implementations use a
`Deferred + AbortSignal` pattern where the abort signal listener both
deletes the pending entry from the map and resolves/rejects the deferred.
This guarantees no promise hangs regardless of SDK internals.

---

### 2. Catch block treats abort as failure

**Symptom**: "Claude runtime failure" or "Codex runtime failure" error
message appears in the chat when the user simply presses Esc.

**Cause**: The catch block around the stream iteration treats all exceptions
uniformly. An `AbortError` (or SDK abort message) is indistinguishable from
a real network/process failure.

**Fix (applied)**: `claude-sdk-runtime.ts` and
`codex-app-server-runtime.ts` now check for `AbortError` (by name or message
pattern) before falling through to the generic error path. On abort, a clean
`{ type: "done", stop_reason: "user_abort" }` is emitted instead.

**Detection heuristic**:
```typescript
const isAbort =
  (error instanceof Error && error.name === "AbortError") ||
  (error instanceof Error && /aborted|cancel/i.test(error.message));
```

---

### 3. Busy-wait loop with no exit condition

**Symptom**: `streamCodexWithAppServer` never returns. CPU shows 25 ms
polling loop running indefinitely.

**Cause**: The function uses `while (!completed) { await sleep(25); }` to
wait for the subscription listener to set `completed = true`. If the "done"
JSON-RPC notification is never received (process crash, network drop), the
loop runs forever.

**Fix (applied)**:
- The runtime now waits on a completion promise that resolves from
  `turn/completed` instead of polling every 25 ms.
- `turn/interrupt` starts a short interrupt-grace fallback so user aborts do
  not hang forever if the completion notification is lost.
- **Process-death detection**: `CodexAppServerClient.onProcessExit()` fires
  when the child process exits. The turn registers a listener that emits
  an error + done event and calls `finishTurnWait()`, so the wait never
  hangs on a dead process.
- **Abort during `turn/start`**: `registerAbort` is registered _before_
  `turn/start`. The `turn/start` request races against
  `waitForTurnCompletion`, so an abort (or process death) during the
  request unblocks immediately instead of waiting for the outer timeout.
  If `turn/start` resolves after abort, the orphaned turn is interrupted
  fire-and-forget.
- Catastrophic hangs are bounded by the outer `providerTimeoutMs` watchdog in
  `runtime.ts`; the adapter itself does not add a second timer.
- The Codex app server still maintains its own internal completion-timeout
  accounting. When Stave surfaces approval or user-input prompts outside the
  app-server request loop, the adapter must pause that accounting via
  `thread/increment_elicitation` and resume it via
  `thread/decrement_elicitation`.

---

### 4. Completed Codex threads keep MCP processes resident

**Symptom**: Provider descendants and RSS grow over hours even after individual
turns finish. A shared App Server can retain multiple threads and each thread's
stdio MCP servers. The Resources popover counts the entire provider process
tree, not separate host-service instances.

**Fix**: `codex-thread-lifetime.ts` pins each active turn through setup, approvals,
streaming, and cleanup. After the last owner releases a thread, a 60-second idle
timer sends `thread/unsubscribe`. A new turn cancels that timer; if unsubscribe
is already in flight, resume waits for it. Process teardown invalidates old
release callbacks. Native worker and detached-review activity also protects
client retirement.

Unsubscribe does not archive or delete the conversation. The App Server has its
own no-subscriber inactivity grace period (30 minutes in the current official
protocol), so subprocess exit is not immediate. Separately, a client with no
active Stave turns, native turns, listeners, startup, or pending requests retires
after five idle minutes. Its next request starts a new process; the saved thread
ID is still used for `thread/resume`. Older servers that reject unsubscribe log
a cleanup warning and retain the idle-client retirement fallback.

The active-turn counter is released in one outer `finally`, including failures
before streaming starts. Secret-bound disposable clients and secondary thread
deletion retain their existing lifetimes. Claude closes its per-turn SDK query;
this shared-client retirement policy is intentionally Codex-specific.

Regression coverage: `tests/codex-thread-lifetime.test.ts` and
`tests/codex-app-server-mcp-lifecycle.test.ts`. Protocol reference:
[Codex App Server](https://developers.openai.com/codex/app-server).

---

### 5. activeTurnIdsByTask not cleared on silent provider failure

**Symptom**: Tab shows "responding" spinner but nothing is happening.
Starting a new turn on the same task appears to do nothing.

**Cause**: If the provider process crashes without emitting a `done` event,
`activeTurnIdsByTask[taskId]` remains set. The renderer still thinks a turn
is active.

**Mitigation**: All three provider runtimes guarantee a `done` event:
- Normal path: checked before return (`events[last]?.type !== "done"`).
- Error path: catch block always includes `{ type: "done" }`.
- Abort path: `{ type: "done", stop_reason: "user_abort" }`.

Additionally, `startTurnStream`'s `.finally()` calls
`clearActiveTurnState()` on the host side.

---

### 6. IPC push-mode event loss on renderer crash

**Symptom**: Host service continues processing but renderer never receives
events. Turn appears stuck from the user's perspective.

**Cause**: `onHostServiceEvent("provider.stream-event", ...)` silently
drops events when the target `WebContents` is destroyed. The host side
marks the stream as done, but the renderer never learns about it.

**Mitigation (applied)**:
- Push-mode turns are now started with a replayable host-side buffer so the
  same `streamId` can be read later via `readTurnStream`.
- If the renderer receives no push events for 15 seconds, it stops trusting
  the push bridge and switches that turn to poll mode using the buffered
  `streamId` cursor, instead of aborting the turn.
- The stall timer remains a UI-only warning signal. It no longer owns
  recovery or abort behavior.

---

### 7. MCP config change drops the native session (intentional)

**Symptom**: A Claude task starts a fresh native session after any MCP config
file changes, so the next prompt is a cold one.

**Cause**: `claude-sdk-runtime.ts` clears `sessionIdByTask` for the affected
scope when `claudeMcpConfigRefreshTracker` reports a change. A Claude resume
preserves the native session's MCP catalog, so resuming after a config change
would keep showing the model a stale tool list.

**Status**: Working as intended, not a bug to fix. The cost is that the next
turn is unprimed, which means it re-sends the first-turn-only prompt context
(`stave:workspace-guidance`, `stave:latest-turn-summary` — see
[Prompt context budget](../providers/provider-runtimes.md#prompt-context-budget)).
That is the correct behavior: a fresh session genuinely needs that context
again. Because those blocks are now gated on the runtime's real resume decision
rather than on in-memory history length, the re-priming cost is bounded to
exactly the turns that need it.
Each such turn's usage record says `nativeSession: "new"` with the history it
re-sent, so its cache creation cost can be told apart from a resumed turn's
(see [Request measurement per turn](../providers/provider-runtimes.md#request-measurement-per-turn)).

Do not "optimize" this by resuming across a config change. A model answering
from a stale tool list reports connectors as disconnected that are connected.

---

## Returning to an existing provider conversation

Renderer sends and host-started turns share the history selection rules. Only
the selected saved session's cursor can trigger storage reads. When that cursor
is outside the loaded window and the window contains less than 12,000 replay
characters, the request builder reads backwards in pages of 24 older messages,
with one overlap row to verify each join. It stops at the cursor, the replay
budget, or 72 older rows. The pages and both single-row anchor lookups read
only message identifiers, role, model, provider, and stored content. Content is
trimmed and capped at 12,000 characters per row. A blank content field supplies
no replay text. SQLite leaves tool output and other message parts on disk, and
large rows still participate in the page and cursor checks. If the cursor cannot be confirmed, a
read fails, or a page fails to join, replay falls back to the loaded window.
Transport gives the current input and attachments priority over the prefix.
A fresh runtime session also uses the loaded window.

The renderer and host carry the last successful message for up to eight
previous native sessions per task, provider and account. A runtime-selected
previous session uses its own cursor when it is in the loaded window and
otherwise receives the bounded loaded window. Its cursor does not trigger storage reads.
Returning to a known session after an error or interruption retains its
previous successful cursor, so the next normal turn can replay the unsynced
messages. Rewind replaces the task's session state and clears all prior
cursors. Session and account selection, including fresh starts after MCP
changes, still follow the runtime's existing rules.

A runtime-selected ID without a known cursor keeps the existing replay
behavior. An ID different from the saved one receives no excerpt. This can
happen with older saved state, an evicted cursor, or a session that has never
completed a normal turn. ACP loads the explicitly selected native ID or
starts a fresh session, so it shares the history selection rules without a
separate cache lookup.

The 12,000-character prompt budget still applies to the selected messages.
`omittedHistoryMessages` counts budget omissions within the request. Messages
outside the page limit or removed by transport size limits are excluded. Composer estimates use the loaded
transcript and can differ from runtime measurements even when the saved
session is resumed.

## Idle replay retention and failed host retirement

A running stream has no inactivity eviction deadline. Approval waits and long
commands can be quiet while the turn is still alive, and their buffered cursor
must remain available for push-to-poll recovery. Each stream still has a bounded
payload. Completed buffers expire after 60 seconds without reads or acknowledgments;
a timer owns expiration even if no further API calls arrive. Shutdown cancels
that timer. Regression coverage is in `tests/provider-runtime-stream-order.test.ts`.

Host transport errors use the same bounded SIGTERM-to-SIGKILL escalation as
normal shutdown. Termination captures the failed child, so a late cleanup never
targets its replacement. `tests/host-service-client.test.ts` exercises an owned
child that deliberately ignores SIGTERM and verifies its exit is reaped.

The live message row owns elapsed-time ticks. The conversation list does not
update state once per second just to refresh one elapsed label. Browser coverage
in `tests/e2e/message-clock.e2e.ts` checks that the label advances while running
and freezes at the persisted completion duration.

## Stall indication

### How it works

1. **Turn starts** → `startProviderTurnActivity` records the timestamp.
2. **Events arrive** → `applyProviderTurnActivityEvents` resets the timer.
3. **Quiet window expires** → `markProviderTurnStalled` fires. UI shows
   "Stalled" badge and warning banner after 5 minutes of silence.
4. **User choice** → The user can keep waiting or manually stop the turn.

### Exclusions

Stall detection is **suppressed** when a pending interaction
(`approval` or `user_input`) is active, because the provider is
legitimately waiting for user input.

### Constants

| Constant | Value | Location |
|---|---|---|
| `PROVIDER_TURN_STALL_THRESHOLD_MS` | 300 000 ms | `turn-status.ts` |

---

## Checklist: modifying provider runtimes

When editing `claude-sdk-runtime.ts` or
`codex-app-server-runtime.ts`:

- [ ] **finally block cleans up all Maps**: pending resolvers, trackers,
      and cached state must be cleared or resolved.
- [ ] **AbortError is distinguished from real errors** in catch blocks.
- [ ] **`done` event is always emitted** — check normal, error, and abort
      paths.
- [ ] **stream.close() is called in finally** (idempotent, wrapped in
      try-catch).
- [ ] **Symmetry**: changes to one runtime should be mirrored to the
      other(s) where the same pattern applies.
- [ ] **Cache eviction**: any new Map/cache must have either a max-size
      cap or TTL-based cleanup.
- [ ] **Busy-wait loops** must be replaced with event-driven completion or a
      clearly owned outer timeout.

---

## Reference architecture patterns

These patterns are drawn from analysis of production-grade desktop AI
agent implementations and represent industry best practices.

### Pattern A: Deferred + AbortSignal for pending interactions

```
                   ┌─────────────────┐
                   │  SDK canUseTool  │
                   │   callback       │
                   └───────┬─────────┘
                           │ creates Deferred + registers abort listener
                           ▼
              ┌────────────────────────┐
              │  pendingMap.set(id, {  │
              │    deferred,           │
              │    abortCleanup        │
              │  })                    │
              └───────────┬────────────┘
                          │
            ┌─────────────┼──────────────┐
            │             │              │
       User responds   Abort fires    Turn ends
            │             │              │
       deferred.resolve  deferred.resolve("cancel")
       map.delete(id)    map.delete(id)
```

**Key**: The abort listener both resolves the deferred AND removes the
map entry, so no promise can hang.

### Pattern B: Error classification for clean abort

```typescript
function classifyStreamError(error: unknown): "abort" | "failure" {
  if (error instanceof Error && error.name === "AbortError") return "abort";
  if (error instanceof Error && /aborted|cancel|interrupt/i.test(error.message)) return "abort";
  return "failure";
}
```

Use in catch blocks to emit clean `done` events on abort vs. error+done
on real failures.

### Pattern C: LRU cache with idle TTL

```
Cache insert → if size > MAX_ENTRIES:
  → find entry with oldest lastUsedAt
  → evict it (delete from all tracking Maps)

Optional: periodic sweep removes entries idle > TTL
```

### Pattern D: Turn correlation timeout

When starting a turn, set a timeout (e.g., 30 s). If no `stream-start`
event arrives before the timeout, reject the turn and clean up. Prevents
silent hangs when the provider process fails to start.

### Pattern E: Decoupled async queues for backpressure

For high-volume event paths (e.g., terminal output, streaming tokens),
use a bounded async queue between the event producer and consumer.
Drop non-critical events under backpressure while preserving terminal
events (done, error, approval).

---

## Debugging tips

### Identify a hanging turn

1. Check `activeTurnIdsByTask` in the store:
   ```
   useAppStore.getState().activeTurnIdsByTask
   ```
2. If a turnId is present but no events are flowing, the turn is stuck.

### Check host-side state

Via the Electron dev console (main process):
- `activeSessions` Map shows all live turns with their abort handlers.
- `activeStreams` Map shows buffered poll-mode streams.

### Force-recover a stuck turn

From the renderer console:
```typescript
useAppStore.getState().abortTaskTurn({ taskId: "<stuck-task-id>" });
```

### JSONL session forensics

Claude Code sessions are stored as JSONL in `~/.claude/projects/`:
```bash
# Find a session by ID
ls ~/.claude/projects/<project-dir>/<session-id>.jsonl

# Check the last few events
tail -5 <file>.jsonl | python3 -c "
import sys, json
for line in sys.stdin:
    obj = json.loads(line)
    msg = obj.get('message', {})
    print(msg.get('role', '?'), msg.get('stop_reason', ''), str(msg.get('content', ''))[:200])
"
```

A session ending with `stop_reason: "tool_use"` and no subsequent
`tool_result` indicates a hung subagent or lost approval response.
