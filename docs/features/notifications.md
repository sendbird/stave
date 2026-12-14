# Notifications

Stave has an in-app notification center that tracks task activity across every repository and workspace you have open, so you can step away from a task and still know when it needs you again.

![Notification bell with a short question and a pending approval](../screenshots/guide/en/notifications.png)

The notification center lives in the top bar behind the bell icon.

## What Notifications Tell You

- A task turn finished.
- A task is waiting for your approval.
- A task needs extra input before it can continue.
- An [agent run](agent-runs.md) waits for your sign-off before a stage, is blocked or
  stuck, or finished. Clicking one opens its lead task.

Notifications stay in the app even if you close and reopen Stave, and even if the originating task has been archived.
Reopening Stave keeps interrupted requests in history and clears them from the
unread count once they can no longer be answered. Requests that still accept an
answer remain available. Restoring an existing notification is silent.

Stave keeps the 50 most recent notifications and deletes older ones automatically. Approval and input requests that are still waiting for you are never deleted by this limit, no matter how old they are. Neither is the notification for an agent run that is still stopped for you, so restarting or updating Stave never raises the same stop again as a new "Needs you". A stop that began before this launch comes back quietly and already read, including a run that expired during an earlier session. A stop that begins while Stave starts up, such as a run that expired or lost its workspace while Stave was closed, still makes a sound and a banner, and so does a stop whose start Stave can no longer find in the run's recent history.

## Pause Routine Completions

From the workspace row menu, choose **Pause completion alerts for 1 hour**.
The bell keeps completed turns and agent runs. Pop-ups and sounds for those
successes pause on this device. Questions, approvals, blockers and failures
still notify you. Reopen the menu to check the end time or resume early.

When you are already looking at the completed answer at the bottom of the
active conversation, Stave skips that turn's in-app toast. Scrolling back,
covering the answer, or switching to a different task keeps the toast.

## Open The Center

- Click the bell icon in the top bar.
- A badge shows how many unread items you have.
- The bell holds the same inbox as [Bridge](bridge-needs-me.md), drawn with
  the same rows: every request, failure, result and pull request item Bridge
  lists, plus notifications that no longer have an item behind them. An item
  reads and is read the same in both places.
- `All` lists the whole inbox, `Unread` the items you have not opened, and
  `Errors` the failures: failed and blocked runs, stuck stages, and pull
  requests with failing checks, requested changes or conflicts. `History` keeps
  every notification you have read, and `Clear history` removes them. An agent
  run that is still stopped for you and an open Tars request stay until they
  are settled, since Stave would raise them again when it next starts. When
  History holds only those, `Clear history` is unavailable, and the message
  after clearing says how many stayed.
- Opening an item reads it, in the bell or in Bridge. `Mark read` reads it
  without opening, and `Mark all read` reads everything.
- With a row focused, `ArrowUp` and `ArrowDown` move between rows and `Enter`
  opens one.

## Answer From The Bell

- For a pending approval, choose **Allow once** or **Deny**. With the row
  focused, press **A** or **D**. Persistent permissions are available in the task.
  The row shows the whole request first: its one-line summary and command.
  A request flagged as risky, or whose summary or command does not fit on one
  line (160 and 120 characters), offers **Deny** and **Open task** instead of
  **Allow once**, the same rule as macOS notification actions.
- For a short question with up to four fixed choices, click a choice to send
  it. Use **Open task** for longer questions, multiple questions or selections,
  typed answers, and questions that accept a later reply.
- After delivery, the row confirms the response briefly and moves to History.
  When a request has already ended or its workspace is unloaded, its notification
  moves to History without sending an answer. If delivery fails, **Open task**
  stays available so you can inspect the request.
- **Settings > General > Desktop Notifications > Answer from notifications**
  controls these shortcuts.

## Jump Back To A Task

- Click a notification.
- Stave switches to the right repository, workspace, and task.
- If the task was archived, Stave asks you to restore it before reopening.

## In-App Toasts

- Notices that need a glance — a finished turn, an approval request, a
  workspace result, a failed save — appear as toasts at the top-center of
  the window. Branch status notices appear separately at the bottom-right.
- Each stack shows up to three toasts at once; older ones fold behind the newest.
- The bottom-right stack sits above the composer and the status bar instead of covering them, and
  moves up as the composer grows.

## System Notifications

With `Settings > General > Desktop Notifications > Native Notifications` on,
Stave also notifies you through the operating system, but only while its window
is not focused. While you are in Stave, the bell, the in-app toast and the sound
already say it, whichever workspace the notification belongs to.

### Answer From System Notifications

On macOS, **Answer from notifications** is on by default under Desktop
Notifications. Approval requests offer **Allow once** and **Deny**, never a
persistent allowance. The banner cuts off long text, so **Allow once** appears
only when the whole request fits: a request flagged as risky, or whose tool and
command or description run past 80 characters, offers **Open to review** and
**Deny** instead, and you allow it in Stave after reading it.

A question with one short fixed set offers up to three option buttons. Other
questions offer **Reply** only where the in-app card offers a text field: a
fixed set that does not take a custom answer, and an MCP request that only asks
you to accept, open the app instead. A number or whole-number question accepts
only a valid number; anything else is not sent. Each answer goes through the
same ownership and pending-request checks as the in-app card. Managed requests
keep their existing restrictions.

An expired or answered request shows **Already answered**; repeated delivery
changes nothing. When Stave cannot confirm the request or deliver the answer,
for example while it is saving or restarting, it shows **Could not answer —
open Stave**, and the buttons stay usable so you can try again. An answer from a
notification clears **Needs you** on the task, as an answer in the app does.
Turning the setting off also disables actions on notifications already shown.

Answer questions with multiple fields or multiple selections inside the app.
Questions delivered as asynchronous messages also stay in the app: their answer
must be sent as a follow-up task message, rather than delivered to a waiting
provider request. Notifications preserve that guard and do not offer a shortcut
that would record an answer without sending it.

Windows and Linux system notifications show the title and body and open Stave
when clicked. **Answer from notifications** controls the in-app bell on these platforms. Delivery
and visible controls also depend on OS notification permissions and settings.

## Notification Sound

One short sound plays when a task turn finishes and when the AI is waiting on you (a question or an approval request). This is useful when you have a long-running task in the background and want a quick audio cue.

1. Open `Settings > General`.
2. Find `Notification Sound`.
3. Enable it, choose a preset or your own audio, and set the volume. For your own audio, drop an MP3, WAV, OGG, M4A or WebM file (up to 500 KB) on the row, or select **Choose file**. A file of another type or a larger one stays listed with the reason it was refused until you dismiss it.
4. Click `Preview` to hear it.

## Run Sign-off Reminders

An agent run that waits for your sign-off notifies once. To be reminded again:

1. Open `Settings > General`.
2. Find `Run Sign-off Reminders` under `Desktop Notifications`.
3. Choose how long a sign-off may wait (`After 15 minutes` to `After 2 hours`,
   or `Never`).

Every sign-off that has waited that long is reminded in one batched
notification, not one per agent run.

## Tips

- Use the notification center instead of keeping every task view open side by side.
- Mark approvals `Deny` from the center if you want to stop a long agent without losing the current task.
- If you switch devices or restart Stave, notification history comes back with you.

## Troubleshooting

### I Never See New Notifications

- Symptom: the bell stays at zero even though a task just finished.
- Cause: the turn never fully completed, so the workspace is still responding.
- Fix: look at the task; if the indicator is still animating, the turn is not yet considered finished.

### Clicking A Notification Does Nothing

- Symptom: selecting an entry does not navigate anywhere.
- Cause: the task was archived.
- Fix: Stave asks you to restore the task before reopening it. Accept the restore prompt.

### The Sound Does Not Play

- Symptom: turns finish, or the AI asks for input, but no sound plays.
- Cause: the sound is disabled or the volume is set to zero.
- Fix: open `Settings > General > Notification Sound`, enable it, raise the volume, and click `Preview`.

## Related Docs

- [Bridge Action Required](bridge-needs-me.md)
- [Runtime Safety Controls](provider-sandbox-and-approval.md)
- [Latest Turn Summary](workspace-latest-turn-summary.md)
- [Command Palette](command-palette.md)
- [AgentRuns](agent-runs.md)
