# Resource Manager

Resource Manager shows process memory, Lens ownership, and controls for releasing hidden pages or cleaning up inactive workspaces. Open **Resource Manager** from the command palette or `Settings > General`. These entry points are available to everyone. The memory usage indicator in the status bar remains a diagnostic shortcut shown only in **Developer mode**.

## Read the dashboard

The summary remains visible above both views. Memory footprint and RSS include the same Electron and host-service process tree, counting overlapping PIDs once. Footprint substitutes private memory where available; RSS retains working-set measurements. **Electron CPU** covers only Electron processes, not provider or terminal descendants.

Heap gauges compare usage with the V8 heap size limit, not the currently allocated heap. The hidden Lens gauge compares hidden-page RSS with the configured budget. Gauges warn at 60% and 85%; app memory warns at 25% and 40% of device RAM, or 4 GiB and 8 GiB when capacity is unavailable. Electron CPU warns at 60% and 120%. These are application thresholds, not an operating-system pressure measurement.

Status icons and text accompany warning colors. Trends cover up to the last minute of samples collected while the dialog is open. **Workspaces and processes** shows attribution and page controls; **Diagnostics and storage** shows detailed measurements and storage actions.

**Task memory** appears when a process identifies its task. Attributed RSS counts processes exclusive to that task. Shared RSS shows the full size of each shared process in every related row, including retained tasks. Do not add the shared values together. Sampling pauses while the window is hidden and refreshes when it becomes visible again.

## Manage Lens memory

1. Expand a workspace to inspect its Lens pages and processes.
2. Choose **Always keep active** to exclude a page from automatic and manual idle release. Choose **Allow idle release** to remove this preference.
3. Choose **Release hidden pages**, review the warning, and confirm.

Visible pages, loading pages, in-flight commands, authentication popups, active downloads, audio playback, and keep-active preferences protect pages from eviction. A document granted microphone input remains protected until navigation, since silent recording must not be mistaken for inactivity. Recently reopened pages also receive a cooldown. Manual release preserves agent-owned pages. Automatic idle policies may release inactive agent pages.

Keep-active preferences are saved locally per workspace and Lens session. They survive application restarts. They do not prevent explicitly closing a tab or archiving its workspace. If preferences cannot be read, pages remain protected until the preference file can be recovered.

Releasing a page requests destruction of its renderer guest. The tab can reopen at its previous URL, but unsaved input and page state may be lost. Automatic detection of unsaved input is not provided; use **Always keep active** for pages whose state must be retained.

### Sleep before release

Choose **Sleep page** for an unprotected hidden page. Sleeping keeps the guest and its current document in memory, including input and scroll state, while requesting the browser frozen lifecycle state. **Wake page**, presenting the tab, or a Lens CDP command wakes it before the command runs. Sleep does not promise a particular RSS reduction or preserve state across crashes, page reloads, or later idle release.

The automatic sweep runs once a minute. Hidden pages become eligible for sleep after one minute; agent pages after five minutes without activity. The existing count, memory and idle release policies still apply. Unsupported lifecycle commands leave the page usable rather than substituting destructive release.

### Adaptive limits

The hidden renderer budget is one thirty-second of device RAM, bounded between 128 and 512 MiB. Unknown capacity uses 512 MiB. This is a device capacity policy, not an operating-system memory-pressure measurement.

Reopening a released page grants a two-minute cooldown. Repeated reopenings within the bounded recent history extend it to four, eight, and at most fifteen minutes. Cooldowns protect every automatic release path and expire naturally. Protected pages can temporarily exceed the budget.

## Stop workspace execution

Expand **Workspace execution**, choose **Stop execution**, review the shutdown warning, and confirm. The host validates the workspace against the repository registry and refuses to stop it while a provider turn or script invocation is running or starting.

Once admitted, the host blocks new provider turns, terminal and CLI sessions, and workspace scripts before closing that workspace's PTYs and managed services. Terminal screen snapshots, code, conversations, and tab definitions are retained. Another workspace's sessions remain running. Lens pages have separate sleep and release controls; unknown or externally detached processes are not killed by ancestry guesses.

Choose **Resume execution** to allow new work. Previous commands are not automatically rerun; use the terminal restart control or start a new task. The barrier lasts for the host runtime lifetime, including while Resource Manager is closed. A host restart clears it. It is not a durable automation-pause setting.

If a stop only partially succeeds, new execution remains blocked and the result reports the error. The UI distinguishes an incomplete stop from a completed one. Explicit resume allows work again.

## Understand observations

The overview counts each reported PID once. Its recent range retains at most 120 observations while the overview is mounted. Release results compare Electron RSS snapshots before the request and approximately 1.5 seconds afterward; unrelated activity can change these values, so they are not guaranteed memory savings.

Recent page releases and reopenings retain at most 120 events for the current app run. The list shows the latest ten. A release event records a request, not proof that the operating system reclaimed memory. Events contain workspace and session identities, not page contents or URLs.

## Clean up workspaces

The cleanup center is available to everyone, independently of Developer mode.
Open **Clean up workspaces** from the command palette, a repository menu in the
sidebar, or the Bridge header. Resource Manager retains its shortcut.

The center lists registered workspaces immediately and checks the current
project in the background. Choose **Show all projects** for the full inventory.
The list includes active workspaces, archived history, and eligible branches without a workspace. Review suggestions,
blockers and optional disk usage before selecting rows. Use modifier-click,
shift-click or **Select all ready**, then choose **Archive**, **Delete
permanently**, **Delete branches**, or **Restore**. Results include skipped
items and their reasons; one failure does not cancel the rest. Archive has Undo.

The dialog names the work in progress while it checks workspaces or scans disk
usage. Choose **Cancel checks**, **Cancel scan**, or close the dialog to stop the
read. During a batch action, **Stop after current item** or closing the dialog
lets the current item finish and leaves the remaining items unprocessed.
If you reopen before the current item finishes, the list refreshes after it
finishes. If that refresh is cancelled or fails, the last checked list and
recovery actions remain available. Run **Refresh checks** to select rows again.

Manual archive removes a managed worktree and preserves its branch, including
local-only commits, and all conversation history. It removes the workspace
from the sidebar and Bridge.
New managed archives keep the commit used to recreate the worktree. Restore
recreates a branch removed during cleanup. A conflicting path or branch leaves
the workspace archived. If you delete a retained branch outside Stave and the
archive has no saved changes, Restore opens the history read-only. Archiving a linked workspace removes only its saved link and
registry entry, preserving the external worktree and branch. Restore reapplies
the saved dependency link and initialization command; progress and failures
are shown in the center. For older workspaces without saved creation options,
it uses the observed dependency link and the current repository initialization
command. The Archived shelf reads saved records without running
repository inspections.

A workspace checked out on a commit rather than a branch (detached HEAD) can be
archived when that commit is on a local branch, a tag or a remote branch.
Archive records the commit and keeps it on a hidden Git reference
(`refs/stave/detached/…`) so garbage collection cannot remove it; Restore
checks the worktree out on that commit again, still detached, and removes the
reference. A folder found at the archived path restores only when it is a
detached checkout of the recorded commit, unless the archive kept its files. If the detached HEAD has commits that are on no branch,
tag or remote branch, archive is blocked because removing the worktree would
lose them; choose **Archive and keep files on disk**, or create a branch first.
A detached workspace has no branch to delete or pull request to check, and its
uncommitted changes cannot be saved on archive.

The sidebar's **Archive** confirmation names the effect on the folder and
includes saving uncommitted changes. Child workspaces are included only when
you select them in that confirmation.
In the cleanup center, select the workspace and turn on **Save uncommitted
changes and archive** in the confirmation. This preserves staged changes,
unstaged changes and untracked files on a hidden local Git reference.
Before manual or automatic removal, Stave saves up to 50 sensitive Git-ignored
files, such as `.env` files, credentials and keys, with a 1 MiB limit per file.
It skips `node_modules` and reports files skipped because of the limits or
because a link cannot be safely followed. Other ignored files, including
dependencies, build output and caches, are deleted with the worktree. If a
sensitive file cannot be copied, Stave keeps the checkout and reports the error.

Restore copies the saved files back before running workspace setup, so that the
setup command can read them. When the setup command rewrites or removes one of
them (`cp .env.example .env`), Stave puts your saved copy back afterwards: what
replaced it was generated a moment ago, and your file was not. If a path is
already occupied before the copies are written, holds a link or a folder
after setup, or the workspace folder itself was replaced by a link or by
another folder during setup, Stave reports the conflict and leaves the saved copies in
`workspace-archive-sensitive-files/<workspace-id-hash>` under its app data
directory. The saved copies are deleted only when every file is back. Copies are stored as plaintext with owner-only permissions on POSIX
systems. Permanent deletion removes them.

Unfinished Git operations and
tracked files hidden from Git status prevent worktree removal in both manual
flows. If removal is blocked, review the reason, show the worktree folder and
retry, or choose **Archive and keep files on disk** when available. Restoring a
retained checkout reopens the same files. Restore it before trying to remove
its worktree again. If Git removes the worktree but cannot delete some files,
the workspace is archived. Choose **Move to Trash** in the confirmation or
cleanup center before restoring.
**Saved changes** marks the archived row. Restore recreates
those files and the staged state; if the destination already contains files,
it stops and reports a conflict rather than overwriting them. Saving must succeed
before the checkout is removed. Permanent deletion also removes the saved
reference. A deleted branch can be recreated from saved changes. Restoring saved
changes skips the initialization command to preserve the restored files.
Automatic cleanup never enables this option.

Permanent deletion confirms removal of history and the clean worktree in a
separate dialog. Cancel receives initial focus, Escape closes only that dialog,
and Enter never confirms permanent deletion. Branch
deletion is a separate choice, offered for merged or pushed branches. Force
deletion of an unmerged branch requires explicit opt-in, off by default. Local
remote-tracking evidence is used without fetching.

A squash or rebase merge puts a branch's changes in the default branch under
new commit ids, so Git itself still calls the branch unmerged. Stave counts
such a branch as merged, and its commits as kept, on either of these:

- **Its changes are already in the default branch.** Merging the branch into
  the default branch, or into the default branch's upstream as last fetched,
  would change nothing. This recognizes a recent squash merge. It stops
  working once the default branch rewrites the same lines, and it never
  applies to commits that add up to no change. The merge is computed with
  Git's built-in text merge and without Git attributes, so a merge driver
  (set by an attribute or as `merge.default`) or `merge=union` that would
  resolve a conflict by keeping the default branch's side cannot make an
  unmerged change look merged. This needs Git 2.41 or newer; with an older
  Git, with a merge rule in `.git/info/attributes` or the system attributes
  file, or with a user-defined merge driver named `text`, only a merged pull
  request proves a squash merge.
- **Its pull request merged** while the local branch is on that pull request's
  head commit or behind it.

Stave reads this evidence for workspaces that have a checkout whenever it
lists them. For an archived workspace or a leftover branch it reads it when
you act on that row, because the check merges each branch once.

Stave deletes a branch only while it still points at the commit that was
proven. It first proves that commit: it is merged into the branch's upstream
(or into the project checkout's HEAD when the branch has none), which is what
`git branch -d` accepts, or it is squash-merged by the evidence above. It then
deletes the ref together with a comparison against that commit, so a branch
that another Git process moved in between is kept. A branch that a worktree
uses is not deleted: one that is checked out, or that a rebase or a bisect in
progress will return to. One that a worktree begins to use during the deletion
is put back. A branch that is only pushed, with no upstream, is not
merged and stays.

### Tidy finished workspaces

**Tidy finished workspaces** shows the finished workspaces of one project. Open
it from the project menu or the command palette, select the folders to remove,
and confirm. Stave checks the selected commits again and reports each folder it
could not remove. The branch and history are kept by default. You can also
delete eligible local branches. Restore can recreate a deleted branch from its
archived commit. A path or branch conflict leaves the workspace archived. The
agent tool `stave_tidy_workspaces` also supports a read-only dry run.

A workspace is finished only when both hold:

1. **Nothing stands in the way.** It is not the default or selected workspace,
   has no running turn, run or script, no open terminal, nothing waiting on
   you, no pending publication or unfinished Tars work, no uncommitted files,
   its ownership is intact, and no delegation still holds it.
2. **There is evidence that its own work shipped.** One of:
   - its pull request merged into the default branch while the local branch
     is on that pull request's head commit or behind it;
   - its changes are already in the default branch or its upstream (a squash
     merge, as described above);
   - the default branch contains the branch and the last commit that was made
     on it.

A branch that was created and never committed to is also contained in the
default branch, so being contained is not enough: Stave looks in the branch's
reflog for the last commit that was made on it and checks that the default
branch contains that commit. Creating a branch, fast-forwarding it, resetting
it or rebasing it is not work of its own, and a commit that a later reset
discarded is not in the default branch. A reflog that expired or was turned
off reads as no evidence. A branch that you rebased and then merged into the
default branch locally, with no pull request, is therefore left as having no
commits of its own: the commit you made is not the one that merged. Archive
it in **Clean up workspaces**.

A pull request counts only when it merged into the default branch. A stacked
pull request merged into its parent branch has not put the work in the default
branch yet, so its workspace is left until the changes arrive there. For a
branch the default branch already contains, the pull request must have merged
exactly the branch's commit: every commit of the default branch is behind some
older pull request's head, so a new branch that reuses a merged branch's name
would otherwise qualify. Without evidence the workspace is left, whatever its
age: inactivity, an open or closed pull request, and a branch that was only
pushed are not evidence.

The evidence decides whether a workspace is archived, not whether anything is
deleted. A commit that you made and then reset away, for example, is not part
of what merged; it stays in the branch's reflog, and the branch stays.

Archiving removes the workspace's checkout, including files Git ignores.
Because nobody confirms a Tidy archive, Tidy keeps a copy of every ignored file
that is not known to be generated and puts them back when you restore the
workspace. It leaves the workspace alone when one of them cannot be copied,
and when a tracked file Git hides from status was edited. Git tells Stave
which ignored paths are folders an ignore rule names and which are single
files:

- a file ignored on its own (a local note, a local config file) is copied,
  however many such files share a folder;
- a folder an ignore rule names (`notes/`, `ideas/`) is copied whole, unless
  its own name marks it as generated output;
- a folder an ignore rule names whose own name is a build, cache or test
  output name goes with the checkout: `dist`, `build`, `out`, `target`,
  `coverage`, `generated`, `cache`, `tmp`, `temp` (also with a leading dot
  for `dist`, `build`, `out`, `cache`, `tmp` and `temp`), `test-results`,
  `playwright-report`, `storybook-static`, `.next`, `.nuxt`, `.output`,
  `.turbo`, `.vite`, `.parcel-cache`, `.angular`, `.svelte-kit`, `.vercel`,
  `.wrangler`, `__pycache__`, `.pytest_cache`, `.mypy_cache`, `.ruff_cache`,
  `.tox`, `venv`, `.venv`, `.gradle`, `.dart_tool`, `DerivedData`, `Pods`,
  and any name that ends in `-dist`, `-build`, `-cache` or `_cache`
  (`.pages-dist`). The name is compared without case;
- ignored secret-like files (`.env` and similar) are copied wherever they are,
  as in every archive;
- `node_modules` is never copied, and of Stave's own `.stave/` folder only the
  documents under `.stave/context/` are.

Stave does not guess from how a folder looks. How many files a folder has and
how large they are says nothing about whose it is: an ignored `notes/` folder
with one large PDF is not a build. A folder whose name is not in the list
above is yours.

The copies are limited to 50 files of at most 1 MB each. A file over that
size, or more files than that, keeps the workspace: the notice counts it under
uncommitted changes and **Clean up workspaces** names the reason. That
includes an ignored folder of yours with a large file or with many files.
Archive it yourself there once you have moved the files. The
[cleanup rules](#automatic-cleanup) are unchanged: their archive copies the
secret-like files that fit and reports how many it skipped.

Each archive is checked again right before it runs, by the host and with the
workspace's execution stopped, exactly as an archive from the cleanup center.
If a confirmed workspace's path or commit changes, or a new turn starts,
Tidy leaves it in place and reports the reason. The remaining selected
workspaces continue. Review the per-workspace results and use **Restore** for
an archived workspace.

Pull request evidence needs the GitHub CLI (`gh`) to be installed and signed
in. Without it, Tidy still works from the two kinds of Git evidence and leaves
what only a pull request could prove. A dry run (`stave_tidy_workspaces` with
`dryRun`) changes no ref, worktree, index, project list or cleanup state; the
merge check can leave unreferenced Git objects that Git's garbage collection
removes.

**Tidy automatically** previews the candidates before you enable it for a
project. Pick no delay, 24 hours (the initial selection), or seven days from
the first eligible check at the same commit. It runs on the hourly schedule,
keeps branches and history, and leaves manually restored workspaces in place.
The other cleanup rules and the Tars archive setting keep their own schedules.
It is off by default. Turn it on with the checkable item in the project's
sidebar menu or with the project's checkbox in **Settings > Workspaces**. Stave
then tidies that project about once an hour and shortly after it starts, with
exactly the two conditions above and no inactivity rule. Each automatic archive
is recorded in **Recent cleanup** as automatic, and a workspace whose automatic
archive failed is not tried again for a day. Turning it off also stops a run
that is already under way: no further workspace is archived. When Stave cannot
read the setting, it does not tidy.

### Worktrees left by sub-agents

Claude Code sub-agents started with worktree isolation leave Git worktrees at
`<project>/.claude/worktrees/agent-<id>`, usually on a `worktree-agent-<id>`
branch. The cleanup center lists them for the current project, or for every project when you widen the scope, in a
**Left by sub-agents** section: "Worktrees left by Claude Code sub-agents. The
branch is kept." Each row shows the folder, project, branch (or **Detached
HEAD**), path, size when measured, and what blocks removal.

Only entries Git lists whose real path is exactly that folder are shown. A
worktree reached through a symbolic link (`.claude`, `.claude/worktrees` or the
worktree folder itself) and any path a Stave workspace, linked worktree or
archive uses are never listed.

Any one of these blocks removal:

- uncommitted or untracked changes (`git status --porcelain` is not empty);
- a detached HEAD with commits that are on no branch;
- a locked worktree;
- a change in the last 30 minutes (the newest change time of the folder's top
  level and its Git index);
- a sub-agent that [Activity outside Stave](external-activity.md) sees
  unfinished in that worktree, when Activity is on. With Activity off, the
  30-minute rule is the only activity check;
- the path is a Stave workspace;
- a Git command that fails.

Select unblocked rows, choose **Remove worktrees**, and confirm. Confirmation
opens with Cancel focused and Enter never confirms. The host lists the worktree
again and runs every check again immediately before removing it, then runs
`git worktree remove` without `--force` (Git itself also refuses a worktree
with changes) and `git worktree prune`. The branch and its commits are never
deleted. Git-ignored files in the worktree, such as dependencies and build
output, are deleted with it; unlike archive, no sensitive ignored files are
saved. Each row reports **Worktree removed · branch kept** or why it was
kept. Automatic cleanup never removes these worktrees, and agents can only list
them (`stave_list_workspace_cleanup`); there is no removal tool.

### Preview worktree cleanup

Ask the agent to preview worktree cleanup without taking action, or call
`stave_list_workspace_cleanup` with `{ "preview": true }`. Pass a registered
`repositoryPath` to scope the inspection and `includeArchived: true` to include
archived workspaces. The preview covers registered workspaces and discovered
sub-agent worktrees. It reads Git, activity and disk data without archiving,
removing or changing worktrees, branches, files or cleanup history.

Each row shows blockers such as uncommitted changes, a running turn or an
open terminal. Work reasons say what state holds the workspace: work or a run
that is executing, one that waits for you, one that is paused or taken over, a
pull request that is still open, or a publish that did not finish. Once the
workspace's pull request has merged the commit its branch is on, waiting,
paused and taken-over work and a failed publish no longer hold it, and Stave
records the merge on that work; work that is executing and local changes
still do. When only waiting or paused work refuses an archive, **Archive
anyway** archives it: the branch, the history and the work's record stay, and
Restore brings the workspace back. It never overrules executing work,
uncommitted or unpushed changes, an open terminal or a failed safety check.
`preview.dirty` reports changes Git sees, excluding Stave's
managed dependency link for registered workspaces. `preview.branchMerge` uses
the local default branch and, for a workspace with a checkout, the squash-merge
evidence above. Pull request status is reported separately for
registered branches that can be checked. A merged PR counts as merge evidence
only when its head commit matches the current local branch tip. A missing or
failed check may show `null` or `unknown`. A partial disk measurement is a
lower bound. Stave skips measuring the project's main checkout. Results
describe the time of inspection and can change as work continues.

### Automatic cleanup

In **Settings > Workspaces**, each rule has its own toggle and number. All
rules start disabled: archive after a merged PR, archive after inactivity,
remove an archived worktree after a delay, and keep at most a chosen number of
worktrees per repository. **Run cleanup now** evaluates the enabled rules.

The host evaluates automatic cleanup at most hourly. Dirty files, unpushed
commits, current/default workspaces and running work are protected. A workspace
created for a responsibility is eligible only after that responsibility ends
and no publication is waiting. **Recent cleanup** records automatic actions
and provides Restore for retained history. A failed automatic action is retried
at most once per day for the same workspace and action.

These rules are separate from **Tidy automatically**
([Tidy finished workspaces](#tidy-finished-workspaces)), which acts only on
evidence that the work merged and has no inactivity rule.

Tars also archives the execution workspace of work that completed because its
pull request merged, without any rule being enabled
([Archive after a merge](tars.md#archive-after-a-merge)). It uses the same
automatic archive: every blocker above still protects the workspace, nothing is
forced or deleted, the action appears in **Recent cleanup**, and Restore brings
the workspace back.

## Limits

Disk scans are informational and do not guarantee a particular amount of free
space. Cleanup does not fetch remote references. Missing evidence blocks an
action instead of guessing that work is safe to remove. Permanent deletion of
history has no Undo.
