# Bridge

## Summary

Open **Bridge** from the sidebar or the top bar to see work across projects.
The conversation list opens immediately, with work that needs you first.
On a wide window the first conversation opens beside the list. On a narrow
window select a conversation and use **Back to list** to return.
The selected row has a filled background and a right chevron. The clock shows
how long a request has waited, independently of the branch name. The detail
view shows the full tool arguments even when they span several lines.

## Quick Start

1. Read the task title, the current request or delay, and the project and branch.
2. Choose a conversation. Check the requested tool, arguments and permission scope
   before choosing **Allow once**, **Always allow** (when available), or **Deny**.
   For a question, select or write an answer and submit it.
3. Use **Next request** or N to move on. If several requests belong to one
   conversation, use **Show request** to choose another one in its details.
4. Open **Results** to check the latest output and its evidence. **Mark reviewed**
   records your decision about that turn. Opening a task may mark it read.
   Reading, answering, reviewing, and archiving are separate decisions.

## Interface Walkthrough

| View | What it contains |
| --- | --- |
| All conversations | Open conversations and work that has no conversation yet |
| Attention | Questions, approvals, sign-offs, Tars decisions and blocks requiring intervention |
| Progress | Active turns, pauses, scheduled checks and unresolved problems |
| Results | Latest results awaiting review and pull requests |
| Problems | Failures, blocked runs and pull requests needing investigation |

A conversation appears once within a view. It can count in several views.
Unlinked pull requests and Tars work waiting for a task have their own rows.
A usage reservation with a pending check belongs in Progress. If the run has no
reservation, check the reason in Attention before resuming it.

Search by task, workspace, branch, project or request. Use the arrow keys or J/K
to move, Home/End to jump and Enter to open. The list renders a window of rows.
The current selection, search and in-progress answers survive a trip to a task
and back in the same window. Drafts belong to their original request or turn.

## Common Workflows

- For a running conversation, steer the current turn when supported or queue a
  reply. Continue an idle conversation even before it has a saved result.
  **Switch project and stay in Bridge** loads the selected task without sending
  a message. Attach to externally managed work in the task before replying.
- Resume a paused run, retry a blocked stage or review and accept a runtime
  change from the affected conversation. Open a stage to inspect a blocker. A sign-off stays bound to its stage
  and attempt. Open Tars for decisions that need the full context.
- In another project, answer only a verified blocking question or a one-time
  approval through the host. Switch project for an asynchronous question.
  If delivery is uncertain, **Reload** rechecks the exact request without
  sending the previous answer again.
- To review a different run, open the task and choose the run in its history.
  A new run does not replace the evidence recorded for an earlier turn.

## Troubleshooting

When a project cannot be read, retry the load before interpreting counts.
A stale request can no longer authorize a new operation. If a new request
arrives, select it explicitly. Open the command palette to search message
history or to clean up workspaces.

## Related Docs

- [Notifications](notifications.md)
- [Latest Turn Summary](workspace-latest-turn-summary.md)
- [Sidebar Views](sidebar-views.md)
- [Agent runs](agent-runs.md)
- [Tars](tars.md)
