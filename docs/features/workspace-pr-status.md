# Workspace PR Status

_Added 2026-03-30_

## Overview

Each non-default workspace maps 1:1 to a git worktree branch.
This feature fetches the GitHub PR associated with that branch, derives a single status enum, and surfaces it in three places:

1. **Sidebar** — workspace row icon reflects PR lifecycle state with semantic color
2. **Top bar** — "Create PR" button becomes a PR status hub with contextual actions
3. **Right-rail information panel** — workspace details view shows the live branch PR beside manually stored PR references
4. **Continue** — a merged or closed workspace can continue on a new branch in place, keeping its conversation, or spin up a fresh follow-up workspace with a generated continuation brief attached to the first task draft

Default workspaces (typically `main`) are excluded; they never carry a PR.

When a workspace branch tracks a differently named remote branch, Stave can
find the PR in that remote's repository after checking the local branch name.
The PR must come from that repository and its head must be related to the
workspace's commits. This also works for a merged PR whose remote branch was
deleted. The status menu shows the PR's head branch and sends actions to the
displayed PR. For these PRs, the repository's GitHub settings control branch
deletion after merge.

## Status Model

### Enum

```ts
type WorkspacePrStatus =
  | "no_pr" // branch has no associated PR
  | "draft" // PR is open in draft mode
  | "review_required" // open, awaiting first approval
  | "changes_requested" // reviewer requested changes
  | "checks_pending" // CI / status checks still running
  | "checks_failed" // required checks failed
  | "merge_conflict" // GitHub reports CONFLICTING mergeable state
  | "behind_base" // head is behind the base branch
  | "ready_to_merge" // approved + checks pass + mergeable
  | "merged" // PR was merged
  | "closed_unmerged"; // PR closed without merge
```

### Derivation Priority

Raw GitHub fields → single enum, evaluated top to bottom (first match wins):

| Priority | Condition                                                          | Status              |
| -------- | ------------------------------------------------------------------ | ------------------- |
| 1        | `mergedAt` set or `state = MERGED`                                 | `merged`            |
| 2        | `state = CLOSED`                                                   | `closed_unmerged`   |
| 3        | `isDraft = true`                                                   | `draft`             |
| 4        | `mergeable = CONFLICTING` or `mergeStateStatus = DIRTY`            | `merge_conflict`    |
| 5        | `mergeStateStatus = BEHIND`                                        | `behind_base`       |
| 6        | `reviewDecision = CHANGES_REQUESTED`                               | `changes_requested` |
| 7        | `checksRollup = FAILURE` or `mergeStateStatus = UNSTABLE`          | `checks_failed`     |
| 8        | `checksRollup = PENDING`                                           | `checks_pending`    |
| 9        | `mergeStateStatus = CLEAN / HAS_HOOKS` and `reviewDecision = REVIEW_REQUIRED` | `review_required` |
| 10       | `mergeStateStatus = CLEAN / HAS_HOOKS` (approved or no review requirement) | `ready_to_merge` |
| 11       | `mergeStateStatus = BLOCKED` and `reviewDecision = APPROVED`       | `blocked`           |
| 12       | `mergeStateStatus = BLOCKED` otherwise                             | `review_required`   |
| 13       | `mergeStateStatus = UNKNOWN` and `reviewDecision = APPROVED`       | `checks_pending`    |
| 14       | everything else (GitHub still computing mergeability)              | `review_required`   |

`mergeStateStatus` is GitHub's own merge gate: it already folds in branch
protection (required reviewers, conversation resolution, required checks that
never reported, rulesets). `ready_to_merge` is therefore only reported when
GitHub itself would accept `gh pr merge`, and an empty `reviewDecision` (the
repository requires no reviews) no longer pins the badge on "Review required".
`blocked` covers the approved-but-still-protected case; `describePrStatusHint()`
supplies the tooltip copy for it.

### Raw GitHub Fields

Fetched via `gh pr view --json`:

| Field                                        | Source                                                             |
| -------------------------------------------- | ------------------------------------------------------------------ |
| `number`, `title`, `state`, `isDraft`, `url` | PR metadata                                                        |
| `reviewDecision`                             | `APPROVED`, `CHANGES_REQUESTED`, `REVIEW_REQUIRED`, or empty       |
| `mergeable`                                  | `MERGEABLE`, `CONFLICTING`, `UNKNOWN`                              |
| `mergeStateStatus`                           | `BEHIND`, `BLOCKED`, `CLEAN`, `DIRTY`, `DRAFT`, ...                |
| `statusCheckRollup`                          | Array of CheckRun/StatusContext objects → derived to single rollup |
| `mergedAt`, `baseRefName`, `headRefName`     | Merge and branch info                                              |

The `statusCheckRollup` array is collapsed into a single `"SUCCESS" | "FAILURE" | "PENDING" | null` on the main process side before reaching the renderer.
The payload also carries an optional `checks` summary beside that rollup:
`total`, `passed`, `failed` and `pending` counts plus the names of up to ten
failing and ten still-running checks. A re-run check counts once, at its latest
result. Neutral and skipped checks count as passed because they do not block
the pull request; failed, errored, cancelled, timed-out, expired (stale),
action-required and failed-to-start checks count as failing; a check that has
not finished (queued, waiting, running, or completed without a result) counts as
still running. The counts and the rollup use the same rules as the agent run's
checks watch, so they never disagree. `checks` is absent when the pull request
reports no checks, and payloads cached before it existed stay valid.

## Visual Mapping

### Icons (Lucide)

| Status              | Icon                        | Color Token   |
| ------------------- | --------------------------- | ------------- |
| `no_pr`             | `GitPullRequestCreateArrow` | `muted`       |
| `draft`             | `GitPullRequestDraft`       | `muted`       |
| `review_required`   | `GitPullRequest`            | `primary`     |
| `changes_requested` | `GitPullRequest`            | `destructive` |
| `checks_pending`    | `GitPullRequest`            | `warning`     |
| `checks_failed`     | `GitPullRequest`            | `destructive` |
| `merge_conflict`    | `GitCompareArrows`          | `destructive` |
| `behind_base`       | `GitBranch`                 | `warning`     |
| `blocked`           | `GitPullRequest`            | `warning`     |
| `ready_to_merge`    | `GitMerge`                  | `success`     |
| `merged`            | `GitMerge`                  | `success`     |
| `closed_unmerged`   | `GitPullRequestClosed`      | `muted`       |

### Color Tokens

All five semantic tokens are defined in `globals.css` and mapped in Tailwind:

| Token         | Usage                      | Tailwind Class          |
| ------------- | -------------------------- | ----------------------- |
| `muted`       | Inactive / terminal states | `text-muted-foreground` |
| `primary`     | Neutral-active states      | `text-primary`          |
| `warning`     | Attention needed           | `text-warning`          |
| `destructive` | Blocked / failing          | `text-destructive`      |
| `success`     | Ready / merged             | `text-success`          |

## Architecture

### Data Flow

```
gh pr view --json ...
       │
       ▼
┌─────────────────┐     IPC: scm:get-pr-status
│  Electron Main   │ ◄──────────────────────────── Renderer
│  (scm.ts)        │                                  │
│  • run gh CLI    │                                  │
│  • parse JSON    │     { ok, pr: GitHubPrPayload }  │
│  • derive checks │ ────────────────────────────►    │
│    rollup        │                                  ▼
└─────────────────┘                          ┌───────────────┐
                                             │  app.store.ts  │
                                             │  workspacePr   │
                                             │  InfoById      │
                                             └──────┬────────┘
                                                    │
                                         ┌──────────┴──────────┐
                                         │                     │
                                    Sidebar icon         TopBar PR Hub
                                  (PrStatusIcon)      (DropdownMenu +
                                                       creation dialog)
```

### File Map

| Layer              | File                                                  | Role                                                                                                          |
| ------------------ | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Types & derivation | `src/lib/pr-status.ts`                                | `WorkspacePrStatus`, `GitHubPrPayload`, `derivePrStatus()`, visual config, action config                      |
| IPC handlers       | `electron/main/ipc/scm.ts`                            | `scm:get-pr-status`, `scm:get-pr-status-for-url`, `scm:set-pr-ready`, `scm:merge-pr`, `scm:update-pr-branch`, `scm:create-pr` |
| Preload bridge     | `electron/preload.ts`                                 | `getPrStatus`, `getPrStatusForUrl`, `setPrReady`, `mergePr`, `updatePrBranch`, `createPR`                                  |
| Window API types   | `src/types/window-api.d.ts`                           | Type definitions for the PR status and creation methods                                                                   |
| Store              | `src/store/app.store.ts`                              | `workspacePrInfoById`, `fetchWorkspacePrStatus`, `fetchAllWorkspacePrStatuses`, `continueWorkspaceFromSummary` |
| Icon component     | `src/components/layout/PrStatusIcon.tsx`              | Reusable icon renderer: status → Lucide icon + color                                                          |
| Sidebar            | `src/components/layout/RepositoryWorkspaceSidebar.tsx`   | Renders `PrStatusIcon` for non-default workspaces                                                             |
| TopBar hub         | `src/components/layout/TopBarOpenPR.tsx`              | PR status badge, dropdown actions, creation dialog, and continue entry for completed workspaces               |
| Continue dialog    | `src/components/layout/ContinueWorkspaceDialog.tsx`   | New workspace handoff dialog for completed PR workspaces                                                      |
| Information panel  | `src/components/layout/WorkspaceInformationPanel.tsx` | Shows the current branch PR plus related manual PR URLs resolved through GitHub metadata when available       |
| Continue helper    | `src/lib/workspace-continue.ts`                       | Builds the continuation markdown brief and `.stave/context/...` file path                                     |

### IPC Handlers

| Handler                     | CLI Command                                    | Purpose                                            |
| --------------------------- | ---------------------------------------------- | -------------------------------------------------- |
| `scm:get-pr-status`         | `gh pr list --head <branch> --state open --json ...`, falling back to `gh pr view --json ...` | Prefer the open PR for the local branch. If there is no current PR, check its differently named upstream in the tracked repository |
| `scm:get-pr-status-for-url` | `gh pr view <url> --json ...`                  | Fetch metadata for a manually linked GitHub PR URL |
| `scm:set-pr-ready`          | `gh pr ready`                                  | Convert draft → ready for review                   |
| `scm:merge-pr`              | `gh pr merge --<method> [--match-head-commit <oid>]`, then `gh pr view` and remote branch cleanup | Merge with a repository-allowed strategy pinned to the head commit shown in the UI. The result is read back from GitHub, so a non-zero `gh` exit after the merge (local cleanup fails in linked worktrees) still reports `merged: true`; remote branch deletion is best-effort. For a PR addressed by URL, Stave checks that it uses the current branch in origin and that the remote head still matches the merged commit |
| `scm:update-pr-branch`      | `gh pr update-branch`, then `git fetch origin && git merge --ff-only origin/<head>` when the worktree is clean | Update the PR branch on GitHub (this is what clears `BEHIND`), then fast-forward the local worktree; a dirty worktree is left untouched with a warning |
| `scm:create-pr`              | `gh pr create` (+ optional `gh pr merge --auto [--<method>]`) | Create a ready PR and optionally queue auto-merge. A "pull request already exists" refusal returns `existingPrUrl` so the UI can refresh and open the existing PR |
| `scm:pr-manage`             | One of the `gh` commands in [Managing a pull request](#managing-a-pull-request), chosen by the request's `action` | Read, edit, request reviewers, convert to draft, switch auto-merge, close or reopen the pull request named by URL |

All handlers check `gh auth status` before executing.
When the displayed PR has a different head branch name, the status menu sends
its URL with readiness, update, and merge requests.

## Polling Strategy

| Context                   | Interval   | Trigger                      |
| ------------------------- | ---------- | ---------------------------- |
| Active workspace (TopBar) | 60 seconds | `useEffect` interval         |
| All workspaces (Sidebar)  | 5 minutes  | `useEffect` interval         |
| Manual                    | On demand  | Dropdown "Refresh" item      |
| After action              | Immediate  | Post-create/merge/mark-ready/update-branch, on success and failure |

When a refresh fails (gh missing, unauthenticated, network), the last known PR
is kept and `WorkspacePrInfo.lastError` records the reason; the top bar tooltip
says the status may be stale instead of flipping to "Create PR".

**Merge PR** opens a confirmation dialog first. It resolves the configured merge
method against the repository's allowed methods, shows the head commit the
merge is pinned to, and reports GitHub's outcome rather than `gh`'s exit code.

PR info is **transient state** — not persisted in `RecentProjectState` or SQLite.
Each session fetches fresh from GitHub on mount.

## TopBar Hub Behavior

The top bar button changes based on status:

| Status    | Button Appearance                                  | Click Behavior                                                                             |
| --------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `no_pr`   | `[GitPullRequest] Create PR` (primary badge)       | Opens PR creation dialog _(disabled while any task in the active workspace is responding)_ |
| Any other | `[StatusIcon] Status Label` (status-colored badge) | Opens dropdown menu                                                                        |

While the pull request is open and reports checks, the status chip also shows
how many passed, such as **3/5 checks**, and its tooltip names the failing and
still-running checks (the first three of each, then "and N more"). On a very
narrow top bar the count folds away and only the tooltip carries it.

### Dropdown Actions by Status

| Status              | Primary Action | Secondary Actions                      | Manage Actions                                                             |
| ------------------- | -------------- | -------------------------------------- | -------------------------------------------------------------------------- |
| `draft`             | Mark Ready     | Open on GitHub, Refresh                | Edit details…, Turn on/off auto-merge, Close pull request…                 |
| `review_required`   | —              | Open on GitHub, Refresh                | Edit details…, Convert to draft, Turn on/off auto-merge, Close pull request… |
| `changes_requested` | —              | Update Branch, Open on GitHub, Refresh | Edit details…, Convert to draft, Turn on/off auto-merge, Close pull request… |
| `checks_pending`    | —              | Open on GitHub, Refresh                | Edit details…, Convert to draft, Turn on/off auto-merge, Close pull request… |
| `checks_failed`     | —              | Open on GitHub, Refresh                | Edit details…, Convert to draft, Turn on/off auto-merge, Close pull request… |
| `merge_conflict`    | —              | Open on GitHub, Refresh                | Edit details…, Convert to draft, Turn on/off auto-merge, Close pull request… |
| `behind_base`       | Update Branch  | Open on GitHub, Refresh                | Edit details…, Convert to draft, Turn on/off auto-merge, Close pull request… |
| `blocked`           | —              | Open on GitHub, Refresh                | Edit details…, Convert to draft, Turn on/off auto-merge, Close pull request… |
| `ready_to_merge`    | Merge PR       | Open on GitHub, Refresh                | Edit details…, Convert to draft, Turn on/off auto-merge, Close pull request… |
| `merged`            | —              | View on GitHub                         | Archive workspace…                                                         |
| `closed_unmerged`   | —              | View on GitHub                         | Reopen pull request                                                        |

The manage actions follow the secondary actions in the menu. The auto-merge
item reads **Turn off auto-merge** when GitHub has auto-merge queued for the
pull request and **Turn on auto-merge** otherwise. See
[Managing a pull request](#managing-a-pull-request).

### Continue Flow For Completed Workspaces

When the active workspace PR is in a terminal state (`merged` or `closed_unmerged`), the top bar shows a secondary **Continue** button beside the PR status badge. The dialog asks where the follow-up goes:

- **Here, on a new branch** (the default) keeps this workspace, its tasks and its conversation.
- **In a new workspace** creates a separate worktree with a continuation brief.

#### Here, on a new branch

1. Prompt for the new branch name, defaulting to `<source-branch>--continue--<utcstamp>`.
2. Refresh the base's remote and run `git switch -c <branch> <base>` in this worktree, with `origin/<defaultBranch>` as the base unless you pick another (falling back to the local branch with a warning if the remote cannot be refreshed). Uncommitted changes come along when they do not conflict with the base; when they do, git refuses and nothing changes.
3. Add the old branch's pull request to the workspace's linked pull requests, with its merged or closed status, so it stays one click away in the Information panel.
4. Point the workspace at the new branch and refresh its PR status, so **Create PR** opens a new pull request from it.

The old branch and its commits stay in the repository. Default workspaces cannot continue in place; they stay on their own branch. Branch names are limited to letters, numbers, `.`, `_`, `-` and `/`.

#### In a new workspace

1. Prompt for the new workspace branch name, defaulting to `<source-branch>--continue--<utcstamp>`
2. Refresh `origin` and create a fresh worktree from `origin/<defaultBranch>` (falling back to the local default branch with a warning if the remote cannot be refreshed)
3. Generate a markdown continuation brief from:
   - source branch and PR metadata
   - current workspace notes and open todos
   - recent commit subjects
   - branch diff summary and changed file list
4. Write the brief to `.stave/context/continued-from-<branch>.md`
5. Create a new task in the fresh workspace and attach that markdown file to the prompt draft

This is intentionally a **summary brief** flow, not a full task-history clone. It keeps the new workspace clean while carrying the previous implementation context forward in an explicit, reviewable artifact.

The dialog keeps the base branch simple by default. It shows the current remote base as a badge and reveals a searchable remote branch picker only after the user clicks **Change**.

### PR Creation Dialog (ship-aligned)

- The dialog opens in a loading splash state until the suggested PR title and description are ready. Stave no longer shows a provisional fallback draft first and then replaces it in place.
- Draft generation uses the active task provider in an isolated read-only turn. Git commits and diffs are the source of truth for completed work; workspace task context, attached continuation briefs, notes, and todos provide intent only.
- The drafting evidence includes committed changes, tracked working-tree changes, and bounded diffs for untracked files. Long diffs are compacted per file so one large file does not hide the rest of the change set.
- The dialog includes a **Target Branch** picker so users can choose which base branch the PR should merge into before running `gh pr create`.
- Suggested PR titles are normalized against the branch's latest conventional commit subject so the type and scope stay aligned with the workspace PR flow guidance.
- The generated title and body remain editable until submission. The default PR description prompt is editable under **Settings → Prompts & Skills → Prompts → Pull Request Description**.
- If the user switches to another workspace while the dialog is open, Stave closes the dialog and discards the in-flight draft request so a previous workspace response cannot bleed into the newly active workspace.
- Before submission, Stave checks GitHub CLI authentication and refuses to continue with unresolved merge conflicts. The dialog requires an explicit file selection for automatic commits and rechecks the workspace file list before proceeding. The automatic commit includes only the selected files, using the working-tree contents of each file. Unchecked staged changes stay staged. If a pre-commit hook fails, Stave can try automatic lint fixes on the selected files. If their contents change, the draft opens for inspection and a new confirmation with the same selection. If the contents stay the same, Stave can retry the commit within the existing confirmation. Optional AI review and configured `pr.beforeOpen` checks run before the commit.
- The dialog's **Draft** switch decides whether the PR is created as a draft (`gh pr create --draft`) or ready. It starts from **Settings → Prompts & Skills → Prompts → PR Completion → Open as draft by default** (off: ready), which a repository can override in its repository settings (`createPrDraftDefault`, a project settings override). A draft is never queued for auto-merge: while Draft is on, the auto-merge switch is off and locked, and turning Draft off restores the earlier auto-merge choice.
- Confirming creation closes the form and shows review, verification, commit, push and publish progress in a toast. A failed check or a review that needs your decision reopens the draft if you are still on the same screen. If you have moved, return to the original workspace and select **Details** in the toast. Open the PR from the completion toast.
- Confirmed edits, closures, merges and changes to child PR bases continue in the background. Review failures or partial results before retrying.

- For a ready PR, **Settings → Prompts & Skills → Prompts → PR Completion → Queue Auto-Merge** controls whether Stave also queues the repository default or an explicitly selected merge method (`merge`, `squash`, or `rebase`) with `gh pr merge --auto`.
- The generated description follows the repository's pull request template: a file named pull_request_template.md in `.github/`, the repository root or `docs/` (matched in any letter case, searched in that order), else the first Markdown file by name in a `PULL_REQUEST_TEMPLATE/` folder in one of those places. A template over 64 KiB is ignored. Implemented in `electron/host-service/pull-request-template.ts`.
- Stave checks the selected files and source commit before publishing. If either changes during review or verification, review the updated source and confirm again. Stave pushes the confirmed commit to the source branch and verifies it at an origin push destination. The pull request opens against the repository selected by GitHub CLI. For a fork, the fork supplies the head branch.
- If GitHub creates the PR but Stave cannot confirm auto-merge, a persistent warning toast shows the reason and the PR URL. Select **Open** in that toast to continue on GitHub.
- Every PR the flow creates gets a **pull request watch** on the task it was created from (see [Check-back schedules](wake-ups.md#pull-request-watch)): when its checks fail or its branch conflicts with the base, Stave wakes that task — after any running turn — with the failing checks and links or the conflict, asking it to fix and push. Review comments are opt-in per task from Schedules. **Settings → Prompts & Skills → Prompts → PR Completion → Watch pull requests Stave creates** turns it off. A task that already has a check-back schedule keeps it, and a toast says the PR was not watched. Implemented in `src/components/layout/pull-request/auto-pull-request-watch.ts`.
- When uncommitted files are auto-committed during PR creation, progress, success, and failure messages are shown inline inside the dialog instead of as transient toast notifications.
- While commit, push, or PR creation is running, the dialog no longer accepts dismiss attempts that would clear the prepared title and description mid-flight.

## Agent-opened PRs

One switch decides whether Stave watches pull requests on its own:
**Settings → Prompts → PR Completion → Watch pull requests**, on by default.
It covers PRs opened with Create PR and PRs an agent opens during a task turn.
**Repository settings → Watch pull requests in this repository** overrides it
for one repository; **Use the global setting** removes the override. The host
reads the same pair: the renderer syncs the global switch, and the repository
override comes from the registry (`isPullRequestWatchEnabled`).

A task turn is considered only when its tool calls ran a PR-creating command
(`gh pr create`, `hub pull-request`, a `POST` to `/pulls` through `gh api`, or
a create-pull-request tool) or the agent reported a PR link. Other turns cause
no GitHub read at all. The host records these facts while the turn streams,
because completed turns drop their tool events.

The PR is adopted only when all of these hold:

- the workspace branch is not the repository's default branch;
- the PR's head is in this repository (`isCrossRepository` is false and the head
  owner is the repository owner) and its author is the signed-in `gh` user;
- it was created during that turn (from its start to shortly after it ended);
- exactly one task in the workspace has such a turn. When two tasks both ran a
  PR-creating command in that window, neither gets the watch and both tasks show
  a notice explaining why, with a link to Schedules.

Discovery reads the repository's shared PR list (`pull-request-repo-cache.ts`):
no check rollup, at most four attempts with backoff within five minutes, and
timer-based waiting while the task has a running turn, approval or question.
The task's existing check-back schedule is preserved, managed work and PRs
already owned by another automatic watcher do not get a second watcher, and a
stopped watch is never re-created by a later turn. The default policy watches
failed checks and merge conflicts; review feedback remains opt-in.

The task notice names the watched PR (**Watching PR #17 …**) or says no PR has
been found yet. Only a watch Stave added on its own (Create PR or discovery)
offers **Stop watching**; a watch the user scheduled shows **Open in Schedules**
instead, so its schedule is never deleted from the task. Once registered, the
existing supervisor stops on merge or close. The cleanup center independently
lists merged work under **PR merged**; watching does not archive or delete it.

## Fixing with an agent

On an open PR with failed checks, conflicts, or unresolved current review threads, choose **Fix with agent**. Select a task first. The action requires a writable checkout. It attaches up to three failed checks and the current unresolved threads from the context index, then appends a fix request to your composer. Review the draft and send it when ready. If a turn is running, send after it finishes. The notification identifies unavailable logs.

## Watching from the PR menu

Use **Watch PR** to start or stop a watch for the selected task. The menu shows the task, watched events, and wakes used against the cap. New watches react to failed checks and conflicts. Enable **Also react to review comments** to include current unresolved comments from repository owners, members and collaborators. An existing schedule on the task takes precedence.

## Stacked PRs

A PR targeting another PR's branch belongs to that stack, but only when that
parent PR:

- is open, or merged after the child PR was created;
- has its head branch in this repository;
- does not come from a long-lived branch: not the default branch, not a branch
  that older open PRs already target, and not a name in **Settings → Prompts →
  PR Completion → Long-lived branches** (default `main, master, develop,
  staging, release/*`).

So a merged `develop` → `main` release PR never makes the PRs targeting
`develop` look like its children.

The top-bar PR area and Bridge show the position, such as **2 of 3 in stack**
(shown once in the top bar, next to the PR status), with parent and child
links. All workspaces of a repository share short-lived PR lists, so ten Bridge
cards cost a handful of `gh` calls. Bridge reads stacks only for cards on screen,
at most two at a time, and both surfaces re-read only when the PR's number,
state or base changed. A re-read keeps the current stack on screen.

In the creation dialog, **Create stacked PR** targets the current parent PR's
branch. After a parent merges, **Retarget children…** opens a dialog that lists
each change: the PR, its base from → to, and its author. Only your own
same-repository PRs are changed; PRs by other people or from forks are listed
under **Not changed** and never touched. Nothing happens until you confirm, and
the host revalidates each child before changing it, skipping any whose base
changed since. Each child is processed on its own and reports **updated**,
**conflict** (the base changed but the branch update needs you) or **skipped**
with a reason. The dialog stays open with these results, outside the PR menu,
and offers **Retry … remaining** for children that can still be retried.
Updates merge the base without rewriting history and never force-push.

## Managing a pull request

After a pull request exists you can change it without leaving Stave. The
actions are in the PR status menu in the top bar, and in the **More actions**
menu in the header of a pull request opened from **Reviews**.

| Action | When it is offered | What happens |
| --- | --- | --- |
| **Edit details…** | The pull request is open | Opens a dialog with the title, the description and the requested reviewers |
| **Convert to draft** | Open and not already a draft | Switches the pull request back to draft |
| **Turn on auto-merge** / **Turn off auto-merge** | Open | Queues or cancels GitHub auto-merge |
| **Close pull request…** | Open | Asks for confirmation, then closes the pull request without merging |
| **Reopen pull request** | Closed without merging | Reopens it |
| **Archive workspace…** | Merged, in the top bar menu | Opens **Clean up workspaces** on this workspace |

Each time the menu opens, Stave reads the pull request from GitHub. The
auto-merge label comes from that read, not from a cached status. While it is
loading the item reads **Checking auto-merge…**. If the read fails, the menu
shows the reason and leaves the auto-merge item out; the other actions stay.

Stave does not check in advance whether your account may change the pull
request. When GitHub refuses an action, Stave shows GitHub's message.

### Editing the title, description and reviewers

- The dialog opens with the current title, description and review requests.
- To request a review, pick someone from the list under the search box. The
  list starts with the people GitHub suggests for this pull request. Typing
  searches the people who can be assigned in the repository by name or login.
- You can also type a login such as `@octocat`, or a team as `@org/team`, and
  press Enter. This works even when the suggestions cannot be loaded.
- **Save** sends only what you changed: the title, the description, and the
  review requests you added or removed.
- If the save fails, Stave reopens the dialog with your text and the reason when you stay on that screen. If you moved, return to the PR and choose **Details** in the warning toast.
- Stave reads the pull request again right before saving. If someone changed
  the title or description on GitHub after you opened the dialog, nothing is
  sent yet: your text stays, the dialog says what changed, and the button
  becomes **Save and overwrite**. A field you did not touch takes the new
  value from GitHub and is not sent.

### Auto-merge

Turning auto-merge on uses the merge method from your Create PR settings when
the repository allows it, otherwise the first method the repository allows. It
is pinned to the head commit the menu read, so a commit pushed after that is
not queued unseen. If the repository does not allow auto-merge, Stave says so
and changes nothing.

### Closing and reopening

The confirmation states what closing does: GitHub closes the pull request
without merging, the branch is kept, and Stave stops watching the pull request.
Stave never deletes the branch when it closes a pull request. **Reopen pull
request** brings it back while the branch still exists.

### After a merge

- **Archive workspace…** opens **Clean up workspaces** scrolled to this
  workspace, with its row highlighted. The row is also selected when it can be
  acted on, so **Archive** is one click away. A row that cannot be acted on
  yet, for example with changed files, is highlighted with its reason and is
  not selected. Nothing is archived until you confirm it there.
- When the active workspace's pull request changes from open to merged while
  Stave is running, a notice offers **Archive workspace…** once. It appears at
  most once per workspace in an app session, and never for a pull request that
  was already merged when Stave first read it. The notice also appears when the
  automatic cleanup rule for merged workspaces is on, because that rule waits
  at least a day before archiving.

### Commands

Every action names the pull request by its URL and runs after
`gh auth status` succeeds. A failure returns a reason (GitHub CLI missing, not
signed in, timed out, or the first line `gh` printed), and the PR status is
read again after every write, successful or not.

| Action | Command |
| --- | --- |
| Read | `gh pr view <url> --json number,title,body,state,isDraft,author,autoMergeRequest,reviewRequests,latestReviews,headRefOid,baseRefName` |
| Edit | `gh pr edit <url> --title <title> --body <body>`, with only the changed fields |
| Reviewers | `gh pr edit <url> --add-reviewer <logins> --remove-reviewer <logins>` |
| Reviewer suggestions | `gh api graphql` reading `suggestedReviewers` of the pull request and `assignableUsers` of its repository |
| Convert to draft | `gh pr ready <url> --undo` |
| Auto-merge on | `gh pr merge <url> --auto --<method> --match-head-commit <oid>` |
| Auto-merge off | `gh pr merge <url> --disable-auto` |
| Close / reopen | `gh pr close <url>` / `gh pr reopen <url>` |

None of these commands deletes a branch.

| Layer | File |
| --- | --- |
| Request contract | `src/lib/github-pr-manage.ts` |
| Host runtime | `electron/host-service/github-pr-manage-runtime.ts` |
| Menu, dialogs and state | `src/components/layout/pull-request/PullRequestManageMenuItems.tsx`, `src/components/layout/pull-request/PullRequestEditDialog.tsx`, `src/components/layout/pull-request/use-pull-request-manage.ts` |
| Which items show, save plan, one-time notice | `src/components/layout/pull-request/pull-request-manage-items.ts` |

## Store Shape

```ts
// Transient, not persisted across sessions
workspacePrInfoById: Record<string, WorkspacePrInfo>;

interface WorkspacePrInfo {
  pr: GitHubPrPayload | null; // null = no PR
  derived: WorkspacePrStatus;
  lastFetched: number; // epoch-ms
}
```

## Error Handling

| Scenario                         | Behavior                                                                                 |
| -------------------------------- | ---------------------------------------------------------------------------------------- |
| `gh` CLI not installed           | `getPrStatus` returns `ok: false`; sidebar shows fallback identity mark                 |
| `gh auth status` fails           | Status reads fail gracefully; PR creation stays open and reports the authentication fix |
| Create PR finds merge conflicts  | No files are committed or pushed; resolve conflicts and retry                            |
| Auto-merge cannot be enabled     | The ready PR URL is retained and the exact GitHub blocker is shown                       |
| Network offline                  | `gh` times out; cached state preserved until next successful fetch                       |
| PR deleted (404)                 | `gh pr view` returns "no pull requests found"; status becomes `no_pr`                    |
| Branch has no remote             | `gh pr view` fails; graceful fallback to `no_pr`                                         |

## Future Work (Phase 2+)

- **PR creation → auto-refresh**: After `scm:create-pr` succeeds, immediately fetch status _(done in Phase 1)_
- **Merge queue**: Add `queued_for_merge` status for repos using GitHub merge queues
- **Webhook-based updates**: Replace polling with GitHub webhook push for real-time status
- **Cross-repository PR view**: Aggregate PR status across all recent repositories in sidebar

## Open a workspace from a PR

From **New workspace**, select **Open From Pull Request** and enter a GitHub PR URL or a number such as `#123`. Stave uses the current project's GitHub origin and the signed-in GitHub CLI. Leave the workspace branch name blank to use the PR head's name, or choose another name if Git reports a collision. After you confirm checkout, track progress in the toast and choose **Open** when it finishes. Stave links the PR in Information and uses that exact PR in the status control.

A PR checkout runs in the **Create worktree** step. If checkout fails, open the step's logs and select **Retry** after resolving the problem to continue in the same workspace.

A same-repository workspace tracks the remote head branch. A fork workspace tracks GitHub's PR head ref and disables pushing. PR workspaces skip automatic dependency preparation and setup. Review the checkout before running setup commands.
