## Repository / Workspace / Task Shell Redesign

### Goal

Replace the legacy workspace/task shell with a three-part layout:

1. Left sidebar: `Repositories > Workspaces`
2. Center top strip: task tabs for the selected workspace
3. Right rail: vertical action strip

### Implemented Layout

- The left repository list is full-height and reaches the top edge of the app shell.
- The left sidebar uses theme-reactive gradient artwork behind translucent repository and workspace panels instead of a flat fill.
- The left sidebar artwork now supports `Space Haze`, `Wave + Aurora`, and `Gravity Paint`, with `Space Haze` as the default and a selector under `Settings > Appearance`.
- The top bar now applies only to the main work area, not the left repository list.
- The top bar shows the selected workspace path for the current workspace.
- The top bar reads in four labelled groups: where you are (workspace path and its "Open in" menu, branch, Commit graph, PR) on the left, then search, the views it opens (Bridge, Issues, Schedules, Standalone CLI), and the app's own alerts (Notifications, Update) on the right, with a rule between the right-hand groups. The sidebar toggle leads the bar while the sidebar is collapsed.
- What gives way on a narrow bar depends on the room the controls have, after the sidebar and, on Windows and Linux, after the window controls: first "Commit graph" keeps only its icon, then the file search folds into its button, then the PR chip's check count folds into its tooltip; the workspace path truncates whenever the left side still runs out of room.
- The top bar exposes a quick-open file search, and `Cmd/Ctrl+P` focuses it from anywhere outside text inputs. A wide bar shows the field with its keys at its end; on a narrow bar it folds into a search button that opens the same field over the bar, so search is reachable at every width. Escape closes that field and returns focus to the button.
- Every top bar and right rail tooltip opens below (top bar) or beside (right rail) its control after the same short pause, and shows the control's keys when it has a shortcut, following the keys chosen in Settings.
- Everything below the top bar is now a two-column region: a left workspace column and the right rail.
- The left workspace column contains the selected workspace's task tab strip plus the main chat/editor surface.
- The right rail spans the full region below the top bar, so the task tabs share row width with the rail.
- The `Repositories` strip is a flat row aligned to the task-tab height instead of a separate rounded card.
- Below `lg`, the rail remains visible in a compact form and editor or explorer/changes still occupy a dedicated right-side panel column beneath the top bar, so the task tabs and main workspace shrink to make room.

### Confirmed UX Decisions

- Task tabs belong to the selected workspace, not the left repository list.
- `Cmd/Ctrl+N` should create a new task in the selected workspace, and `Cmd/Ctrl+W` should close the selected tab without archiving its task or workspace.
- `Cmd/Ctrl+Shift+1..9` should select the first nine visible workspaces in sidebar order from top to bottom.
- Task tab close should confirm before archiving.
- Repository delete removes the repository from Stave's list only.
- Workspace rows show a responding indicator if any delegated task is actively running, including inactive workspaces.
- Workspace rows show the running-task count as plain muted numerals in the trailing slot, then swap that slot to the `⋮` row menu on row hover; the title truncates before the menu instead of running under it.
- Workspace hover tooltips should show a compact task-summary preview and the workspace shortcut, opening past the row's count and menu, with inactive uncached workspaces loading shell data only on first tooltip open.
- Default workspace icons should use a neutral gray chip, while non-default worktree icons should use deterministic name-hashed blue accents.
- Repository and workspace order should stay stable while navigating.
- Repository and workspace order can be adjusted manually by long-pressing a row and dragging it.
- Task list order should stay stable and support manual drag-and-drop reordering.
- The selected workspace should read as the primary active state, while repository rows can stay visually neutral.
- The explorer should lazy-load folder contents, keep empty folders visible, and reuse in-memory directory caches until refresh or structural changes invalidate them.
- `Open Repository` should live as a compact icon action in the expanded `Repositories` header instead of an inverse-filled CTA.
- The Stave app menu should live in the compact top-left sidebar header instead of the top bar.
- The full repository list sidebar should be collapsible.
- Drag the sidebar's edge to set its width between 220px and 340px; a double-click returns it to 290px, and the width is saved with the layout.
- Below a 1180px window the sidebar folds to its icon rail on its own. Opening it there lasts until the window crosses that width again, and never changes the saved choice for wide windows.
- Workspace rows in the repository tree and the Work queue share one 40px row (36px under compact density): one-line title, the branch only when it differs from the title, the status mark leading and the row actions on hover.
- The top-left sidebar header should match the main top bar height.
- Repository rows should show a dedicated repository icon on the far left.
- Repository accordion chevrons should stay hidden until repository-row hover and appear over the repository icon to indicate expand/collapse state.
- Repository-row hover actions should reveal only `Kick off workspace` and `New workspace` as buttons; a `⋯` menu holds `Refresh workspaces`, `Clean up workspaces` and `Repository settings`. Repository removal lives under Settings > Projects > Repository.
- Right-clicking a repository row opens every repository action, and right-clicking a workspace row opens the same actions as its `⋮` menu.
- A task tab's context menu offers `Close All` next to `Close Others` and `Close to the Right`; pinned tabs stay open.

### State Model Change

- The active workspace still uses the top-level store fields.
- Inactive workspaces now keep an in-memory runtime cache in `workspaceRuntimeCacheById`.
- Tasks are mapped back to their owning workspace through `taskWorkspaceIdById`.
- Provider stream events are replayed into either the active workspace state or the cached inactive workspace session, depending on task ownership.
- When an inactive workspace stream completes, its session snapshot is persisted.
- A reused cached session is checked against the persisted shell summary: a task the cache knows that has more persisted messages is reset to the persisted count and reloaded from SQLite, unless its cached turn is still running. Other tasks, including running turns, keep their cached state.
- Message rows are upserted additively, so the persistence layer also refuses a write that reuses another message's id or replaces a finished assistant reply with a shorter or re-opened copy (approval and question answers in that copy are still merged in), and approval or question answers never move back to a requested state. New turn messages carry the turn id in their id for the same reason.
- Persistence now keeps three workspace read shapes on purpose: full shell for editor/session restore, lite shell for hot merge and existence checks, and summary for sidebar hover/list reads.
- The full shell now externalizes large clean `file:` editor tab bodies into workspace artifacts while keeping dirty and synthetic diff tabs inline, so restore semantics stay intact without forcing every persistence write through one giant JSON blob.
- Workspace restore now prefers an active-tab-first path: the selected editor tab is hydrated immediately, while other clean file tabs can stay metadata-only until the user activates them, avoiding whole-workspace blocking during repository or workspace switches.

### Workspace Integrity Warning

> Repository root, default workspace id, workspace path, and task ownership must never drift apart.
> A `workspaceDefaultById` flag alone is not a trusted source of truth.
> Any future change in this shell must preserve path-aware default workspace resolution, task-owned cwd resolution, and boot-time self-healing of corrupted repository registry entries.

See `docs/architecture/workspace-integrity.md` before changing the shell, hydration flow, notification routing, or task-scoped git actions.

### UI Components

- `RepositoryWorkspaceSidebar`
  - renders `recentProjects` plus the current repository as a collapsible repository tree
  - hosts the Stave app menu in a compact top-left header beside the collapse control
  - can collapse into a narrow rail
  - keeps the top-left header aligned to the same height as the main top bar
  - shows a compact flat `Repositories` header with `Open Repository` in expanded mode
  - provides `Open Repository`, hover-revealed per-repository workspace creation, and direct repository-settings entry points
  - keeps repository order stable instead of re-sorting by recent selection
  - supports repository and workspace reordering by long-pressing a row, without a persistent reorder mode or visible drag handles
  - shows a wave indicator plus the count of responding tasks when any task in that workspace is responding, then swaps that trailing slot to `Archive` on hover for archivable workspaces
  - uses stronger visual emphasis for the selected workspace while keeping repository rows neutral
  - lets the sidebar background pattern show through repository/workspace containers with restrained liquid-glass translucency
  - keeps workspace hover and selected states slightly stronger than the glass baseline so interaction state stays readable without losing the subdued mood
  - shows repository folder icons on repository rows and keeps workspace identity icons visible on workspace rows, with gray for the default workspace and deterministic blue tones for named worktrees
  - assigns `Cmd/Ctrl+Shift+1..9` to the first nine visible workspaces in sidebar order and shows those shortcuts in the expanded list plus collapsed-rail tooltips
  - adds compact workspace-summary tooltips that prioritize recent task titles over raw message text, while lazily loading a lightweight workspace shell summary on first hover instead of the full shell payload
- `SettingsDialog`
  - includes a `Repositories` section with a dedicated repository menu and a single detail panel for the selected repository
  - keeps repository workspace defaults, git metadata, scripts config editing, close action, and repository removal inside that selected-repository panel instead of the main sidebar row
- `WorkspacePaneHost`
  - renders task, CLI, terminal, editor, Lens, and compare-run surfaces as movable pane tabs for the selected workspace
  - uses `PaneTabChip` for row-local task status, model/surface icons, rename, pin, middle-click, and close behavior
  - uses one shared leading slot for responding wave or model icon
  - keeps terminal, CLI, and Lens surfaces mounted while hidden so their runtime state survives pane switches
  - supports drag-and-drop reordering and pane splitting across surface types
  - lets users middle-click task and CLI session tabs to close them through the existing archive / close flows, while leaving managed tasks protected
  - exposes archive confirmation, pane actions, and workspace-level `Task History`
  - launches presets from the split new-tab button at the end of the tab strip (its main half runs the first preset, the chevron lists every preset with its slot), with the first nine presets responding to `Ctrl+1..9` in current list order and a dedicated settings section for managing that order
  - keeps notification deep-links explicit for archived tasks by routing to the owning workspace first, then requiring an explicit restore before the task reopens
- `RightRail`
  - moves the old workspace-bar utility toggles into a vertical strip on the far right
  - is one toolbar: a single stop in the Tab order, with the arrow keys moving between the panel toggles and the Lens and Terminal toggles; each toggle says whether it is pressed
  - labels the git panel as `Source Control`, with `Changes` and `History` kept as the internal tabs inside that panel
  - opens its panel at 360px (drag 320-560px, double-click resets, width saved); the panel slides in and out over a slot that takes its width in one step, so the conversation re-lays out once per open or close
  - stacks the Source Control commit message above a full-width Commit button while the panel is under 400px wide
  - exposes a dedicated Scripts panel for workspace actions, services, hook inspection, Orbit-enabled dev services, runtime path/status summary, and quick navigation back to repository settings
  - exposes a workspace information panel with an auto-updated top `Summary` accordion section that starts expanded, plus shared accordion sections, URL-first linked-resource sections for Jira, Confluence, Storybook, Slack, Figma, and GitHub, notes, todos, saved plans, and custom structured fields that local MCP workflows can register against
  - surfaces workspace-level plan history from markdown files under `.stave/context/plans`, while still showing legacy `.stave/plans` files
  - keeps the newest plan first, limits the list to the latest five saved plans, and opens the selected saved plan directly in the editor from the Information panel
  - stays visible at every breakpoint, using a narrower compact treatment below `lg`
  - keeps terminal independent while making editor and explorer/changes mutually exclusive on small widths
  - opens its right-side panels as full-height siblings under the top bar instead of placing them beneath the task-tabs row
  - prefers flat sectioned layouts, divider-separated groups, and compact rows inside right-side panels; avoid stacking card-on-card surfaces unless a summary or isolated workflow genuinely needs stronger containment
- `EditorPanel`
  - loads explorer folders on demand instead of materializing the full tree from `projectFiles`
  - caches loaded directory entries in memory for the active workspace until refresh, workspace switch, or add file/folder invalidation
  - keeps empty folders visible because directory entries now come from folder listings instead of file-only scans
  - presents source control as a tabbed `Changes` / `History` surface with a condensed flat summary header instead of stacking commit history under the working-tree list
  - renders commit history rows in a git-log-inspired timeline layout so per-commit diff drill-in can be added later without redesigning the list
  - renders open file tabs with a stronger two-line filename and directory hierarchy plus diff/conflict state chips, so the strip feels aligned with task tabs without reusing the exact same visual treatment
  - lets users middle-click editor tabs to trigger the existing close flow without adding a separate close affordance

### Store Behavior

- `switchWorkspace()` no longer interrupts live turns.
- The current active workspace is cached before switching away.
- Re-opening a workspace restores the cached runtime session first, then falls back to persisted snapshot data.
- Workspace switch, hydration, creation, import and project open read and save runtime sessions inside their final store update, not before their awaits, so a turn that finishes during the transition stays finished. Hydrating the active workspace reuses its live session, not the cache entry left from when the user last switched away.
- Hot persistence and repository-open guards now read the persisted lite shell instead of replaying full editor tab bodies when they only need task/provider merge state.
- Workspace restore uses a dedicated restore shell read instead of the full shell path, so switching repositories or workspaces does not eagerly hydrate every clean editor body before the UI becomes interactive.
- Workspace hydration automatically imports branch-backed git worktrees that exist on disk but are missing from Stave's workspace DB.
- `removeProjectFromList()` only removes the repository from Stave's recent list and clears associated cached runtime state.
- `moveProjectInList()` and `moveWorkspaceInProjectList()` allow explicit sidebar ordering without auto-reordering on selection.
- `reorderTasks()` persists manual task ordering within the active, archived, or all-task filter views.
- `restoreTask()` re-activates archived tasks from workspace task history.
- Workspace scripts now run from `.stave/scripts.json`, with config editing in `Settings > Projects > Workspace Tools`, a right-rail runtime panel for actions, services, and hooks, and hook entry points for task creation, task archiving, turn start/completion, PR creation flows, plus legacy workspace triggers for older configs.

### Files Changed

- `src/store/app.store.ts`
- `src/components/layout/AppShell.tsx`
- `src/components/layout/TopBar.tsx`
- `src/components/layout/EditorPanel.tsx`
- `src/components/session/ChatArea.tsx`
- `src/components/layout/RepositoryWorkspaceSidebar.tsx`
- `src/components/panes/WorkspacePaneHost.tsx`
- `src/components/panes/PaneTabChip.tsx`
- `src/components/layout/RightRail.tsx`
- `src/lib/tasks.ts`
- `package.json`

### Verification Focus

- Workspace switch should not drop live status for inactive workspaces.
- Task archive from tab close should preserve history.
- Repository removal should not touch filesystem data.
- Explorer / editor / terminal actions should still work from the right rail.
- Script actions and services should be runnable from the right rail, and PR/workspace lifecycle hooks should execute without blocking unrelated flows unless configured to fail the action.
- Workspace information should persist across workspace switches and app restart.
- On narrow widths, task tabs should stay visible while the compact rail remains pinned and right-side panels reduce the remaining workspace width from the top of the shell.
- Explorer refresh should invalidate cached folder entries and repopulate the currently expanded folders.

### Future Work

- If Jira or Figma integrations become directly callable from the Stave UI layer, upgrade the workspace information cards from URL-derived previews to live remote metadata fetched through those integrations.
