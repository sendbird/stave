# Bridge

## Summary

**Attention** shows conversations waiting for an answer or approval. **Progress** includes running, waiting and paused work and unresolved problems. **Results** shows unreviewed results and linked pull requests. One conversation may appear in several filters, so their counts overlap. Select a filter, search for a conversation and open it to answer a request or **Mark reviewed**. Use **Back to board** to return to Tree, Cards or Table.

On the board, the fixed `Action required` band
combines pending questions and approvals, [agent runs](agent-runs.md) that wait for
a sign-off or need a decision, [Tars](tars.md) work that waits on you, and
current failed turns in one urgency-ordered list. Completed results, quiet turns, and pull request states stay in the folded
`In review` group. Historical failures do not compete with a newer turn or with
recovery managed by an agent run.

Bridge is where waiting decisions are answered and running work is told apart.
Approvals and short questions are answered right in their rows, without opening
the task; longer forms, results and anything else open the task, which stays the
place for the full conversation. Answering in either place clears the matching
Bridge item, and the task records the answer the same way.
When the same task has more than one pending request, the board shows and counts
each question and approval separately.

While Bridge stays open, switching rows or filters keeps an unfinished answer with its question. A quick reply stays with its original turn. Closing Bridge clears these drafts.

## When To Use It

A Tars question shows its choices, reasons, recommendation and any prior
evidence in the row. **Open in Tars** opens the same decision to answer it. An unverified completion shows the choices available for that deliverable.


- Use Bridge when several repositories or workspaces are active at once.
- Use it to find the next task that needs a response without opening every
  workspace.
- Use the notification center when you want notification history rather than a
  current action queue.

## Before You Start

- Open at least one repository in Stave.
- Keep notifications enabled if you want closed or unloaded workspaces to stay
  represented after their live runtime state is no longer loaded.
- Connect GitHub PR status for workspaces where you want review blockers and
  merge readiness to appear.

## Quick Start

1. Open Bridge from the top bar, the sidebar, or the command palette
   (`Cmd/Ctrl+K` then `F`).
2. Review the fixed `Action required` band, which keeps questions and approvals
   ahead of the folded `In review` group.
3. Select an item to open its exact task or workspace.
4. Answer approval requests (`Allow once` or `Deny`), mark results as read, or
   open the linked pull request from the item actions. A collapsed row shows the
   request's summary and command before it offers `Allow once`; a risk-flagged
   or long request offers only `Deny` there and is allowed from the open card.

## Interface Walkthrough

### Entry Points

- Every entry point shows Bridge with the same grid icon and the name
  `Bridge`: the sidebar's top navigation, the top bar, the Stave menu, the
  command palette, and Bridge's own header. The robot icon is reserved for
  Agents.
- Top bar: the Bridge button counts the items in `Action required`, the
  ones an agent waits on. Its tooltip names the `In review` items separately,
  and they never raise the count.
- Workspace sidebar: switch to `Radar` to group every workspace into
  `Action required`, `In progress`, `In review`, or `Idle`. Blocking attention
  puts a workspace in `Action required`; an unreviewed result without a blocker
  belongs in `In review`. The queue's expand button opens Bridge, its full
  view, and the board orders cards and their tasks by the same lanes.
- Bridge: `Action required` is a band across the top of the view, above
  the board. It stays put while board filters change, is bounded so the board
  always keeps room, and scrolls inside itself; on wide screens its decisions
  sit side by side. Opening a row's control panel lets the band grow, still
  bounded. Below it, the board shows every open task as an agent with its
  subagents, workspace cards, or one table of tasks (the `Tree`, `Cards` and
  `Table` switch, kept between sessions), with activity filters (`Active`,
  `Running`, `Action required`, and `All`) rather than a task timeline.
  `Tree` and `Table` also filter by who owns the work (`All owners`, `Tars`,
  `Agent runs`, `You`); switching to `Cards` returns it to `All owners`.
  Each switch is one control: Tab reaches it once and the arrow keys move the
  choice. While a filter other than `Active` or a search narrows the board,
  the applied filters show as chips under the toolbar, each removable on its
  own, with `Clear all` to return to `Active` and no search.
- `Tree` is the default layout. A profile that was on `Cards` before the Tree
  layout existed moves to `Tree` once after the update; choosing `Cards` or
  `Table` again is kept from then on.
- `Tree` draws each open task as a main agent card, in the same rows, order,
  filters and search as `Table` (including `Needs answer` and `No updates`,
  and the same reading, incomplete-list and `Retry` states for workspaces you
  have not opened). A totals line above the cards counts agents, running
  ones, the ones that need you, and the cost their turns reported (left out
  when none reported one); screen readers hear it change. A card shows a
  status ring and the status in words, the task, the model, up to three tool
  icons (named for screen readers, then `+N`), and what the turn last did or
  what the task needs. A third line shows cost, running time and subagents
  when there are any, and how many files its subagents' worktrees changed in
  common once its Subagents list has read them (`2 shared files`); without
  them the card is two lines tall. Cards only
  ever take one of those two heights, so a status change never shifts the
  list unpredictably. A task in a workspace you have not opened reads
  `Unknown`, or `Needs you` while a request for it waits.
- Selecting a main card (or `Enter`/`Space` on it) opens its subagents beside
  the list, or under the card on a narrow board: its delegated tasks and its
  turn's own subagents, each with its status, time and cost when reported. A
  subagent's task line is left out when it only repeats the name. A waiting
  delegated task offers `Answer` and a failed one `Open`; both open the child
  task. Select a subagent card to open its Agent panel. The list shows messages and tool calls; the timeline shows measured intervals. On a wide board the tree stops at a reading width and the rest stays
  empty. `↑`/`↓` move between main cards, `Home`/`End` jump, `Tab` goes into
  the open tree, `Esc` there returns to its card, and `Esc` in the Agent panel returns to the card that opened it.
- `Table` lists every open task of every workspace in one place, one row per
  task: the task, who owns it (`Tars`, `Agent run` or `You`), its workspace,
  its state, what it needs from you, how long it has waited, and what its
  running turn last did. An owner Bridge has not read yet (before the run list
  or the Tars snapshot arrives) reads `Unknown`, never `You`, and a narrowed
  owner filter leaves it out. Rows follow the Radar
  lanes, and inside a lane the longest wait comes first, so the oldest approval
  and the quiet turns are on top without expanding a card. Every column
  header sorts the rows: select it once for ascending order, again for
  descending, and a third time to return to the Radar order. The sorted
  header shows its direction with an arrow and the others a dimmed double
  arrow; rows without a value (no wait, no need) stay last. Two more filters
  apply only here: `Needs answer` (approvals, questions and sign-offs) and
  `No updates` (quiet turns). A task's name opens it; with the name focused,
  `Enter` does the same. A workspace you have not opened since starting Stave
  shows its stored tasks with an unknown state, and its needs from
  notifications. While those task lists are read, the table says so; when a
  read fails, it says the list is incomplete, names the workspaces and offers
  `Retry`, and never shows them as having no tasks.
- Workspace cards show open tasks, provider and pull-request status, and todo
  progress. Dormant workspaces stay available under `All`; fabricated empty
  default rows are hidden until they have real history or activity.
- A task in a running turn says what it last did and how long ago, from the
  turn's own reported events (for example `Edit file · search.ts · 12s ago`),
  and how long the turn has run (`Running for 2m 10s`), how long a request has
  waited for you (`Waiting for 1m 5s`), or how long it has been quiet. A turn
  that reported no work shows only its duration. Nothing is estimated: there is
  no percent and no time left.
- A turn that reports nothing for five minutes is `No updates`, not a failure
  or a request for an answer. It stays in progress, with an optional item in
  `In review`. `Run failed` requires a terminal failure; diagnostics during
  recovery never establish a failed turn by themselves.
- The task header shows **Needs you**, **Problem**, **Working**, **Done · unseen**,
  or **Idle**. Select **Needs you** or **Problem** to open the exact request,
  failed turn, Agent Run stage or run detail, or Tars decision or report. This
  works from Conversation and Review. Use the task's PR status control for PR
  checks, conflicts, and requested changes.
- The notification bell and Dock badges count tasks with a live action for you.
  A stopped run without recovery is a problem until seen. A Tars result counts
  as ready for review unless a decision or an available **Accept as done** action
  is waiting.
- A workspace running an agent run shows an agent run strip on its card: the stage
  track, where the agent run stands, its stage position, how long it has worked
  (pauses and waits for you not counted) and what it has spent.
  Clicking the strip opens the lead task.

### Key Controls

- `Open next item`: opens the next item in urgency order.
- `Allow once`, `Always allow` and `Deny`: an approval is answered in its row,
  without opening the task. The row draws the same approval card as the
  conversation and the composer, with the tool and the command it would run;
  `Always allow` follows the same rule as everywhere else (it appears whenever
  the provider or your trusted approvals keep the grant), and not for a task
  an external host manages or a turn the host runs. With focus in the card,
  `Cmd/Ctrl+Enter` allows the request once; `Esc` never denies it.
- A short question (one question, one choice, two to six options) is answered
  in its row by picking an option. Longer forms, free text, numbers and links
  are answered in the task: the row says so and `Open` takes you there.
- With a row focused, `A` allows the approval once, `D` denies it, and `1`–`9`
  picks a short question's option. `Enter` still opens the row's control panel.
  After an answer, focus moves to the next row. When `Snooze`, `Dismiss` or
  `Mark read` takes a row away, focus moves to the row that took its place (the
  row before it when it was the last one), unless you already moved focus
  elsewhere.
- The `Action required` heading says its count as a sentence ("2 waiting on
  you") in a polite live region, so a screen reader hears what the number
  counts when it changes.
- An answer is sent only if the task still shows that exact request (same
  workspace, task, turn and request); otherwise the row says why. A question
  that did not pause its turn can still be answered after the turn ends, in
  the row and in its expanded panel alike. A request in
  a workspace you have not opened since starting Stave is loaded when you focus
  or open its row, and one older than the task's loaded messages is looked up
  in its older messages before the row calls it answered or expired. A request
  in another repository is answered with `Open`.
  An answer cannot be undone, and a second answer to the same request is never
  sent.
- `Open`: goes to the item's task, the same place the bell opens it (a
  delegated child's request opens its root task).
- A dot marks an item whose notification you have not read, the same in the
  bell. Opening an item with `Open`, here or in the bell, reads it; expanding
  its row to see its controls does not.
- With a row focused, `ArrowUp` and `ArrowDown` (or `K` and `J`) move between
  rows and `Enter` opens the row's control panel. The bell's list takes the same
  keys.
- A row in `Action required` whose wait began at a known time colors its age:
  quiet under an hour, the needs-answer color from an hour, and the failed
  color from a day. The age text still says how long; the color only repeats
  it. Rows with no recorded start (pull request rows) stay quiet. `Esc` steps back one level at a time: it
  closes an open panel, then leaves the focused row, then clears the search,
  and only then closes Bridge.
- An agent run sign-off names what it starts (for example `Start Verify`). It runs
  the same command, with the same check that the card is still current, as the
  sign-off card in the task.
- Work [Tars](tars.md) holds shows a compact `Tars` owner label on its Tree
  card (beside the model) and the open tree's header, its Cards task row, its
  Table `Owner` cell and its control panel. In that panel, `Pause` (in place of
  `Stop`) and `Take over` go through Tars: the responsibility follows, the
  run is never cancelled, and the Tars conversation records each one as
  "Paused · Bridge" or "Taken over · Bridge". An applied pause also stops the
  in-flight turn; a refused one leaves the run's automatic turn running. Once
  Tars has the work paused, `Stop` ends only your own turn and keeps the run.
  A run you started yourself on a task Tars lost is never shown as Tars's. Ownership is read again before either acts; a refusal shows
  its reason in the panel. Rows Tars does not hold, ended work and work you
  took over keep the direct `Stop`. Answers, approvals, steering and queued
  replies are unchanged.
- Tars work that waits on you is a row in `Action required`, read from the
  same rule as the Tars tray, so both count the same rows:
  - `Tars decision`: a control the Tars conversation proposed (for example
    resuming or cancelling the work) waits for your Confirm. The row names it
    (`Confirm resume`) and sends it through Tars with the proposal's own
    request, recorded in the conversation as Bridge's. The proposal is read
    again first; one another surface settled or a newer revision replaced is
    not sent, and a refusal shows its reason in the row. `Open in Tars` opens
    the conversation; opening the row from the bell does the same.
  - `Tars blocked`: Tars stopped the work, for example because its run ended
    without meeting its acceptance criteria. The row stays until Tars settles
    it, offering `Open in Tars` and the task's `Open`. When another
    `Action required` row already speaks for the same task (its failed run,
    a question, a Tars decision), that row stands for it, and still does
    while snoozed. A result or a quiet turn on the task never does: the
    blocked row stays beside it, also after the result is snoozed.
  Both can be snoozed like any row. Work Tars holds without a task yet opens
  in Tars.
- `Mark read`: records that you read that specific result in durable result
  history. It does not mark the task or original ticket complete. Use `Outputs`
  in the task to inspect history or select `Mark unread`.
- `Open PR`: opens the pull request for review blockers or merge-ready work.
- `Snooze`: hides one item for 1 hour, 4 hours, 1 day, or 1 week. Available on
  every item, including blocking ones. A snooze is time-bounded and never
  answers the request behind the item, so the item returns on its own when the
  deadline passes.
- `Manage all` in Bridge and the notification center offers those durations for
  all currently listed attention items, including failures and requests. It
  also marks completed and failed outcomes read in one action, or explicitly
  marks saved results reviewed. These are separate choices: reading never sets
  the explicit review mark. Neither choice approves a request or marks work
  complete. Bulk review marks can be removed individually in Review; its toast
  does not offer Undo because another surface may have reviewed the same result
  concurrently. Snoozing applies
  across Bridge, workspace indicators, and the notification center; an unread
  notification cannot reintroduce the same hidden item.
- `Clear all` on `In review`: opens a menu that says what clearing does before
  it does it, each effect with its count: `Mark 3 results read`,
  `Mark 2 notifications read (can't be undone)`, `Hide 1 pull request for a
  day`. Pick one effect alone or `Do all of these`. The toast counts only what
  saved: a result or notification already cleared when checked is skipped.
  Reads cannot be undone because a concurrent surface may own the saved state.
  `Undo` only restores snoozes and preserves a later replacement snooze.
  Anything that failed is reported separately,
  never as cleared. `Clear all` is deliberately absent from `Action required`,
  where an agent is still waiting for a real answer.
- `Restore`: brings every snoozed item back immediately. Bridge and the bell report
  the current hidden count and offer Restore, including notification-backed cold
  run episodes. Resolved items do not inflate that count. Expired runs that still
  need an instruction are loaded from storage and retained until superseded, so
  restoring them returns the request to Bridge even after restarting the app.
  Startup restores current requests without replaying completed-run notifications.
  A newer run retires the previous expiry even after its details leave the cache;
  obsolete blocker notifications are reconciled regardless of hydration order.
- `N`: opens the next known actionable item while Bridge has keyboard focus.
- Another surface, such as Tars, can open Bridge on a task row. Bridge shows the
  row, resetting only what hid it (a status filter goes back to `Active`, or
  `All` for a dormant workspace; an owner filter to `All owners`; a search
  that misses the task is cleared; a folded repository opens), scrolls to it
  and opens its control panel (in `Tree`, its agent). The current layout is
  kept. When the task is no longer open, Bridge opens as it was. When its
  workspace has not loaded yet (a workspace Tars just prepared), Bridge waits
  a few seconds for it and otherwise says it cannot show the task yet. A
  newer request replaces an older one that is still waiting.

### Items That Clear Themselves

- Reading a finished turn in the task window acknowledges its `Result ready` or
  `Run failed` item. Stave requires the task window to be focused and showing
  that exact task for a couple of seconds before it counts as read, so stepping
  through tasks or passing through one does not acknowledge anything. A result
  that arrives while you are already watching serves the same short wait before
  it clears, and a turn that is still running is never acknowledged. Only the
  task's latest finished turn is acknowledged this way. Earlier results stay
  in history, rather than raising new reminders after the latest is read.
- Opening a task also reads its notifications. `Outputs` in the task still shows
  the saved review and offers `Mark unread`.
- Answering a question or resolving an approval in the task window clears the
  item, including when an agent answers through the managed host.
- Stopping a turn, archiving a task, or restarting Stave settles the requests
  that turn can no longer accept.
- Bridge cannot independently dismiss a pending question or approval. The task's
  provider response or terminal state is authoritative for that request.

## Common Workflows

### Clear Pending Agent Requests

1. Start at the top of `Action required`.
2. Answer questions in their task and resolve approvals from the inbox or task.
3. Continue with failed runs, pull request blockers, completed results, and
   merge-ready work.

### Review A Cold Workspace

1. Open Bridge after restarting Stave or switching away from a repository.
2. Select a durable notification-backed item.
3. Stave opens the matching repository, workspace, and task before showing the
   request or result.

## Select And Control Multiple Tasks

Tree, Table and Cards share a selection. Use the row checkbox, Cmd/Ctrl-click
for individual tasks, or Shift-click for a range in the visible order. With a
row focused, X toggles it, Shift+Arrow extends the range, Cmd/Ctrl+A selects all
visible tasks, and Esc clears the selection. Filters apply to Select all;
hidden tasks leave the selection. Re-sorting keeps the same selected tasks.
Selecting a group selects its visible tasks. The selected count is announced.

The selection toolbar appears only while tasks are selected and stays on one
line. It shows the count, a clear button (Esc), Stop and Archive. Snooze opens a
menu for 1 hour, 4 hours, 1 day or 1 week. More contains Mark read, Mark reviewed,
Open for a single task, and Delete permanently. On narrow widths, primary actions
move into More. Actions without eligible items are hidden; each action's count
and confirmation use only eligible tasks. The header's standalone Stop all
button appears while work is running.

Stop applies only to running work. It stops the parent turn before its running
descendants, preventing further delegation during the stop. Finished descendants
remain untouched. Owner-managed work goes through its owner or is skipped; a
refused pause never directly cancels its children. The stop preview is read only
when Stop or Stop all is opened, and lists turns, children, runs and owned work.

Archive skips live turns, pending approvals or questions, running children,
running agent runs and protected tasks, with a reason for each skipped item.
Archive and Snooze offer Undo in the result toast and with Cmd/Ctrl+Z while that
toast is available. Mark all read in the command palette asks for confirmation
because read marks cannot be undone. A repository-scoped stop command limits
its action to one repository. Archive and Undo keep the current workspace open.

**Delete permanently** requires archiving first and a separate confirmation
that counts eligible tasks and warns that deletion cannot be undone. Cancel has
the initial focus; Enter does not confirm unless the destructive button is
explicitly focused. Live work, pending requests or protection prevents deletion.
Deletion removes task records and related execution and attention history.
Ended children keep their content and become independent Task History entries.
Deleting a child keeps its parent's history and detaches only the child link.

Task History supports selecting several visible entries, **Restore (n)** and
**Delete permanently (n)**. Restore opens the selected archived tasks or closed
tabs. A task that cannot be restored or deleted is counted as skipped, and the
remaining tasks continue.

Tree and Table offer an optional, saved **Group by status** choice. It orders
tasks as Needs you, Working, Ready for review, Idle and Ended. Ready for review
includes finished work with unread results or open pull-request states. Each
group shows its task count and can select its visible tasks. The existing
layout and grouping remain the default.

## Files And Data

- Bridge does not create a separate task ledger or execution database.
- The top bar, the sidebar Radar and Bridge read one attention projection,
  computed once for the app, so they always list the same items. Bridge says
  `All clear` only after notifications, durable results, snoozes and the Tars
  snapshot have all been read; while one is loading it says `Checking…`, and
  after a failed read it says `Not fully checked`. A Tars read that has not
  answered within 10 seconds also reads `Not fully checked` until a snapshot
  arrives.
- Each item records when its wait began from the source that saw it start:
  the request's turn, its notification, the result, or the agent run event
  that stopped the stage. Pull request items have no such start, so they show
  none.
- Live task state is preferred when available. Historical waiting/error labels
  do not make a workspace look `Running` after its provider turn has ended.
- Snoozes are stored per item, keyed by the item's identity rather than by its
  source, and expired rows are retired on read. A snooze hides an item; it never
  edits the request, result, or pull request behind it.
- `Clear all` routes each item to whichever mechanism owns it: a durable result
  is marked read, a notification-backed item (only without the durable
  result store) is read and resolved, and a pull-request item — whose state
  lives on GitHub and would be rebuilt on the next projection — is snoozed for a
  day instead. Every effect is attempted even when another fails. `Undo` lifts
  only snoozes; result reads and notification reads stay saved.
- Durable notifications keep pending interactions visible; a separate SQLite
  result history preserves review state after notification reads, expiry, and
  cleanup. Old retained outcomes migrate as unreviewed, even if their notifications
  were read. Previously deleted notifications cannot be reconstructed by this
  migration. Notifications for archived or
  legacy tasks are excluded, and a notification is settled as soon as the task
  window shows that the request is no longer waiting.
- Bridge reads the stored task list of each workspace you have not opened once
  per visit, shared by its card and the table, and reads them again the next
  time Bridge opens.
- Bridge records the last deliberate workspace activity separately from
  snapshot-write timestamps, so an untouched remembered workspace can become
  dormant without making the whole repository look recently active.
- Stave-owned managed requests can still be answered from the task,
  notification, or Bridge shortcut. Externally owned managed requests are not
  exposed as Stave actions.
- Pull request status contributes only actionable blocker and merge-ready
  states.

## Limitations And Advanced Options

- Bridge initially opens user-input requests in their task; it does not render the
  full answer form inline.
- Pull request actions open GitHub. Bridge does not merge, retry checks, or edit a
  pull request.
- Result lists are paged. Bridge selects the latest result per task before
  filtering unread results, shows up to 200 such results, and reports when
  more exist; each task exposes its paged result history. A failed read is shown
  with a retry action, and a failed review write does not acknowledge the result.
- An unloaded workspace without live state, a durable result or notification, or cached PR
  status cannot be counted as inspected.

## Troubleshooting

### A Workspace Is Not In Action Required

- Symptom: a workspace has recent work but no Bridge item.
- Cause: Bridge shows actionable states, not all recent activity.
- Fix: check its task or PR directly. It appears when a question, approval,
  failed turn, unreviewed result, PR blocker, or merge-ready state exists.

### A Completed Result Disappeared

- Symptom: a result no longer appears in Bridge.
- Cause: it is reviewed and has left the pending queue, either from
  `Mark read`, from `Clear all`, or because the task window showed that turn
  while focused for long enough to count as read.
- Fix: open the task's `Outputs` panel to inspect the saved review or reopen it.
  Clearing notifications alone never acknowledges a review.

### A Snoozed Item Has Not Come Back

- Symptom: an item is missing and the rail footer reports snoozed items.
- Cause: its snooze deadline has not passed yet.
- Fix: select `Restore` in the rail footer to bring every snoozed item back now.
  Snoozes survive a restart on the desktop app; in a browser session they are
  best-effort only.

### A Question Or Approval Belongs To A Finished Task

- Symptom: an item points at a task whose turn already ended.
- Cause: the request was never answered before the turn stopped, and its state
  had not been reconciled yet.
- Fix: open the item. Once the task window loads, Stave settles the request
  automatically from the task's terminal state.

## Related Docs

- [Notifications](notifications.md)
- [Latest Turn Summary](workspace-latest-turn-summary.md)
- [Sidebar Views](sidebar-views.md)

## Global surfaces and navigation

Bridge, Agents, Schedules, Issues, and AI usage share a page header. Closing a global surface returns one step through navigation history. Back and Forward also include global surfaces. F6 and Shift+F6 cycle window regions; Skip to content moves directly to the main area. The sidebar marks the current surface and labels its repository/Radar view switch. Counts use warning colour only when user attention is required. Without repositories, Bridge offers one Open repository action and hides its filters and board controls.

Bulk task archive skips archived or permanently deleted workspaces with a translated reason. Restore an archived workspace before changing its tasks. The cleanup center uses the same persisted running-work preview as Bridge Stop, including unfinished turns, running descendants and active runs.

## Task reading and ordering

An unseen dot on task tabs, sidebar tasks and Bridge rows means a finished or
failed result, or a request for attention, has not been seen. Opening a task
in the focused window reads it; merely expanding a Bridge row does not.
Use **Mark as unread** to return to a task later, or **Mark as read** to clear
its dot. Bridge's selection **More** menu offers **Mark as read (n)** and
**Mark as unread (n)** for the selected tasks, saved in one write. An unread
mark stays after the window regains focus; it clears when you open the task
again.

The latest output's existing read mark is the source of truth for completion
reading. Reading a task reads its latest output and attention notification history without
approving a request, resolving a blocker or explicitly marking a result as
reviewed. Marking a task unread also marks its latest output unread. The
task's completion notifications follow the same mark, so the notification
count changes with it. The separate manual mark covers tasks without an
output. These marks survive
restarts; reading an older output cannot hide a newer unread completion.

Pin tasks from Task History or the sidebar task row. Task pins are separate
from pane tab pins. In Task History, pinned tasks come first. In the sidebar,
running and waiting tasks still come first, and a pin lifts a task within its
status.

Task History defaults to activity order. Drag a task onto another task, or
focus its row and press `Alt + Up/Down`, to place it. A placed task keeps its
position when its activity changes; tasks you have not placed, including new
and newly closed ones, still enter by activity. Under a search, a moved task
lands between the visible tasks around it. **Reset order** returns every task
to activity order. Pinning or reordering another workspace's history does not
switch to that workspace; only reopening a task does.

Under each workspace, the sidebar lists open tasks only when one is running,
waiting, unread or pinned, at most three, with the rest behind **+N more**.
Messages queued on a folded task are summed on that line, such as
**+4 more tasks · 2 queued · paused**, even when no task row shows or the three
rows are full; an expanded task row shows its own count. Paused follows the
composer's rule: a usage limit, or messages restored after a restart that have
not been resumed. A workspace that is not loaded in this window shows no count,
because its queues cannot be read there.

## Scale

The table windows task rows and group headings inside its scroll area. Each
group shows one selection control: its heading row, which stays under the column
header while that group's rows are at the top. Selection and keyboard navigation
use the complete filtered order, including rows outside the viewport, and a
focused row stays in place when you scroll away from it. Moving focus scrolls
only when the next row is out of view. Group selection and select-all still
exclude filtered or collapsed items.

A long Tree is one list that scrolls with the board, group headings included;
↑/↓ (or k/j) step through every card across groups and wrap at the ends, at any
list size. A repository with many workspace cards scrolls with the board too,
and the cards in one row keep one height.
