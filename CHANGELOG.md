## [0.38.0](https://github.com/sendbird/stave/compare/v0.37.4...v0.38.0) (2026-12-16)

**Before upgrading to 0.38.0**, if you used Tars schedules in 0.35.2 or earlier and skipped the intervening releases, open Tars in each affected profile with [0.37.4](https://github.com/sendbird/stave/releases/tag/v0.37.4) first. Confirm that the conversation loads before updating. Version 0.38.0 no longer converts old schedule actions. A conversation that still contains them may fail to open.

### Changes

- Coordinate independent Tars tasks in parallel. Dependent work waits for completion and, when files are required, a verified merge.
- Find requests, active work and results in the Work tray. Open the timeline for recent activity and review changes alongside your notes.
- Recover queued messages, handoffs and follow-ups after a restart with checks against the task and run receiving them.
- Pin workspaces in the repository sidebar and reach them first from the collapsed rail.
- Keep chat trace details legible while the active action label shimmers.
- Retire the old Tars schedule conversion and cleanup of unused search indexes and task checkpoints. Skipped cleanup can leave unused data on disk.

References: [#1186](https://github.com/sendbird/stave/pull/1186), [#1187](https://github.com/sendbird/stave/pull/1187), [#1188](https://github.com/sendbird/stave/pull/1188)

## [0.37.4](https://github.com/sendbird/stave/compare/v0.37.3...v0.37.4) (2026-12-15)

### Changes

- Keep your reading position when you drag the scrollbar immediately after collapsing a chat section.
- Read compact stage summaries in the Task panel while keeping your preferred message size in the conversation.
- Open the PR from the result heading, expand long summaries beside stage titles, and find disclosure arrows on the right throughout the panel.

References: [#1182](https://github.com/sendbird/stave/pull/1182), [#1184](https://github.com/sendbird/stave/pull/1184)

## [0.37.3](https://github.com/sendbird/stave/compare/v0.37.2...v0.37.3) (2026-12-15)

### Changes

- Keep the latest message visible when switching tasks. Preserve reading positions close to the bottom, and resume following new output when a long scrollbar drag returns to the bottom.
- Fold completed chat activity while keeping active work and pending requests visible. Keep all plan steps in a collapsible panel, open published outputs in order, inspect charts and diagrams, and copy or export table selections with signed values intact.
- Read task reports, prompts and wrapped messages more easily. Keep background command logs in place, align top-bar controls, and use Bridge to work through questions, approvals and blockers across workspaces.
- Preview workspace cleanup, choose which workspaces to archive, and restore managed worktrees at the archived commit. Local MCP callers can search tasks across projects, list agents and recent runs, and restore eligible archives.
- Keep delayed attachments in the originating draft, restore conversations with less work, and open pending questions or approvals directly. Codex users can opt into one idle context compaction and queue follow-ups while it runs.
- Keep workspace guidance separate from user messages on supported Claude and Codex turns. Show Claude save warnings without turning successful replies into failures, and use Codex's reported tool timings when available.
- Skip automatic reviews when merged-work evidence is verified, keep unresolved subagent progress visible, and use the bilingual guides to configure a shared skill folder.

References: [#1166](https://github.com/sendbird/stave/pull/1166), [#1167](https://github.com/sendbird/stave/pull/1167), [#1168](https://github.com/sendbird/stave/pull/1168), [#1169](https://github.com/sendbird/stave/pull/1169), [#1170](https://github.com/sendbird/stave/pull/1170), [#1171](https://github.com/sendbird/stave/pull/1171), [#1172](https://github.com/sendbird/stave/pull/1172), [#1173](https://github.com/sendbird/stave/pull/1173), [#1174](https://github.com/sendbird/stave/pull/1174), [#1175](https://github.com/sendbird/stave/pull/1175), [#1176](https://github.com/sendbird/stave/pull/1176), [#1177](https://github.com/sendbird/stave/pull/1177), [#1178](https://github.com/sendbird/stave/pull/1178), [#1179](https://github.com/sendbird/stave/pull/1179), [#1180](https://github.com/sendbird/stave/pull/1180)

## [0.37.2](https://github.com/sendbird/stave/compare/v0.37.1...v0.37.2) (2026-12-14)

### Changes

- Open the plan above the composer while activity is folded. Active steps are easier to spot, long commands have shorter previews, and you can filter the history to failed calls.
- Bridge highlights the selected conversation and gives requests more room. Approval commands wrap in full, and side answers, quoted replies and tool details are easier to read.
- Keep drafts, selections, undo history and reading position separate across tasks. Collect quotes, mark turns to revisit and narrow search results by repository or date.
- Jump to waiting tasks in collapsed projects. Pause routine completion alerts for an hour while questions, approvals and failures still reach you.
- Reset selected sections of the Information panel and undo the reset from the notification. Plan files move to an archive. Resets made through Local MCP require manual restoration.
- Move between changed rows and unresolved comments, recheck stale feedback before sending, compare run evidence and mark regions of Scratch images.
- Find recent schedule failures, retry blocked continuations and check how many turns a restore will remove. If a remote rollback succeeds, retry only the local update.
- Switching repositories no longer blocks workspace selection. A failed kickoff keeps its draft or retry action in the intended task.
- Delegated stops target the right turn, including older active tasks. Handoffs retain recent checks and retries, and task activity distinguishes result delivery from unread status.
- Update Electron, the build toolchain and runtime dependencies, including security fixes.

References: [#1141](https://github.com/sendbird/stave/pull/1141), [#1153](https://github.com/sendbird/stave/pull/1153), [#1154](https://github.com/sendbird/stave/pull/1154), [#1155](https://github.com/sendbird/stave/pull/1155), [#1156](https://github.com/sendbird/stave/pull/1156), [#1157](https://github.com/sendbird/stave/pull/1157), [#1158](https://github.com/sendbird/stave/pull/1158), [#1159](https://github.com/sendbird/stave/pull/1159), [#1160](https://github.com/sendbird/stave/pull/1160), [#1161](https://github.com/sendbird/stave/pull/1161), [#1162](https://github.com/sendbird/stave/pull/1162), [#1163](https://github.com/sendbird/stave/pull/1163), [#1164](https://github.com/sendbird/stave/pull/1164)

## [0.37.1](https://github.com/sendbird/stave/compare/v0.37.0...v0.37.1) (2026-12-13)

### Changes

- Bridge opens on a conversation list with requests first. Answer questions, handle approvals, review results and resume paused tasks from the same view.
- Open an agent's work overview to see assignment details, filter requests that need you and reopen a failed start as a draft. Recent results stay with the assignment that produced them.
- The default agent workflow requires independent review for source changes. Shipper follows the saved workspace preference and stops after opening a draft pull request and checking CI.
- Delegated work keeps its approval limits across restarts. Tasks retain the versions of callable workers and pass their full instructions to the provider.
- Tars keeps queue changes and undo actions within the active profile and rechecks merged pull requests before archiving workspaces.
- Task activity icons move during active steps and stop for approvals and questions. Expand the activity record to read interim messages after the final reply.
- Scratch keeps your selection when new files arrive. Image previews align zoom and close controls, and adjacent toolbar actions share a height in both display densities.

[Changes in #1151](https://github.com/sendbird/stave/pull/1151)

## [0.37.0](https://github.com/sendbird/stave/compare/v0.36.11...v0.37.0) (2026-12-13)

### Changes

- Use Radar to group workspaces by status and Bridge to answer requests, follow progress and review results across repositories. Unsent answers stay with their questions while you switch rows.
- Follow conversations and agent runs in the same Overview, Outputs and Activity tabs. Consecutive approvals show who decided each request and when, with individual controls for pending requests.
- Keep separate conversations and assignments in Tars profiles. Your saved Tars name carries over to the default profile. Answer agent requests in Tars and distinguish automatic checks from drafts you send yourself.
- Browse images across loaded messages and save the original attachments available in Task and Tars. Image titles stay clear of macOS window controls. Scratch keeps pending attachments tied to the original task and Runner brings service and command controls together.
- Agent runs recover from silent turns and recheck usage limits even when the reset time is unknown. Delegated work can wait in a queue, and the host verifies delivery before it counts a reply as sent.
- Review a published pull request in Tars and request a merge. Stave rechecks the published revision before merging and can archive the execution workspace after the merge.
- Preview what archiving a workspace will affect. Stave checks live blockers and checkout ownership again before proceeding. File operations preserve literal paths containing special characters.

[Changes in #1149](https://github.com/sendbird/stave/pull/1149)

## [0.36.11](https://github.com/sendbird/stave/compare/v0.36.10...v0.36.11) (2026-12-12)

### Changes

- GPT-6.3 Astra is the frontier Codex model in the model picker, Alt+4 and Auto's Expert and Extreme tiers; settings that chose GPT-6.2 Astra move to GPT-6.3 Astra once and keep their effort.
- While GPT-6.3 Astra rolls out, a Codex runtime that does not list it or refuses it for the account runs the turn on GPT-6.2 Astra with a visible model-change notice instead of failing; API connections that pin GPT-6.3 Astra keep using it.
- Rolling a Codex conversation back to an earlier turn works again on current Codex App Server versions.
- Tars answers in natural, intent-first replies, falls back once to the provider's default model when the chosen one is unavailable, and explains why a failed message stopped and what to do next.
- Tars can run confirmed requests with the user's configured conversation tools, and recovers pull requests from a missing base, a deleted remote branch or a lost create response; verified work opens ready for review.
- Repeated fix reviews carry the original assignment once and only the findings still open.
- The agent run mark on task tabs is centered with the title and the marks beside it.

### References

- [PR #1143](https://github.com/sendbird/stave/pull/1143)
- [PR #1144](https://github.com/sendbird/stave/pull/1144)
- [PR #1145](https://github.com/sendbird/stave/pull/1145)
- [PR #1146](https://github.com/sendbird/stave/pull/1146)
- [PR #1147](https://github.com/sendbird/stave/pull/1147)
## [0.36.10](https://github.com/sendbird/stave/compare/v0.36.9...v0.36.10) (2026-12-10)

### Changes

- Lens offers responsive viewport controls, clearer visual feedback, and safer agent actions with user takeover, sensitive-content masking, download approval and scoped dialog handling.
- MCP servers can be shared across provider sessions; MCP Apps and commented HTML renders stay connected to their task context.
- The composer labels common work links and other URLs while preserving their original text when sent, with more predictable keyboard editing and selection.
- Task workflows handle queued-message recovery, approval delivery, saved Tars follow-ups and workspace setup failures more clearly.
- Local MCP clients can list workspace tasks and stop only turns they started, with ownership and approval checks.

### References

- [PR #1137](https://github.com/sendbird/stave/pull/1137)
- [PR #1138](https://github.com/sendbird/stave/pull/1138)
- [PR #1139](https://github.com/sendbird/stave/pull/1139)
- [PR #1140](https://github.com/sendbird/stave/pull/1140)
## [0.36.9](https://github.com/sendbird/stave/compare/v0.36.8...v0.36.9) (2026-12-08)

### Changes

- Stave asks agents to summarize the original request, delivered changes, verification, and open items in the final reply, including when review passes and the repair stage is skipped.
- Re-review and later repair turns receive the previous repair summary.

### References

- [PR #1135](https://github.com/sendbird/stave/pull/1135)

## [0.36.8](https://github.com/sendbird/stave/compare/v0.36.7...v0.36.8) (2026-12-08)

### Changes

- Answered questions fold below the reply into a one-line summary; opening it shows the full read-only answer record.
- Notifications keep an agent run's current stop until it is resolved. Earlier-session stops return quietly after restart, new stops are announced, and clearing history preserves active stops.
- Workspace setup and pull request operations can continue in the background with progress and recoverable errors, so users can switch workspaces while they run. New workspace branches receive a unique suffix, and PR creation preserves the reviewed files and commit through the push.
- Work agents can finish verified low-risk changes without an independent review; missing, stale or requested reviews still require review.

### References

- [PR #1130](https://github.com/sendbird/stave/pull/1130)
- [PR #1131](https://github.com/sendbird/stave/pull/1131)
- [PR #1132](https://github.com/sendbird/stave/pull/1132)
- [PR #1133](https://github.com/sendbird/stave/pull/1133)
## [0.36.7](https://github.com/sendbird/stave/compare/v0.36.6...v0.36.7) (2026-12-04)

### Changes

- **Tidy finished workspaces** and **Tidy automatically** no longer remove an ignored folder of your own without a copy. In 0.36.6 an ignored folder with more than 20 files, or with one file over 1 MB, was taken for build output: an ignored `notes/` folder with a small note and a large PDF was removed with the checkout, and restoring the workspace could not bring the files back. An ignored folder now goes with the checkout only when its own name is a build, cache or test output name, such as `dist`, `build`, `out`, `target`, `coverage`, `.cache`, `test-results`, a framework or Python cache folder, or a name ending in `-dist`, `-build`, `-cache` or `_cache`; the resource manager page lists them all. Every other ignored file is kept, whatever its size and however many there are.
- A finished workspace whose kept files do not fit the copy limits (50 files, 1 MB each) is left with its files instead of archived, and the notice reports it. Archive it in **Clean up workspaces**, which asks first. A folder named like build output that holds your own files is still treated as output.
- Restoring an archived workspace puts saved files back only in the very folder the restore wrote in. When the workspace's setup command moved that folder away and made a new one at the same path, nothing is written into the new folder.

### Bug Fixes

* **workspace:** keep ignored folders a tidy archive cannot tell are generated ([#1128](https://github.com/sendbird/stave/issues/1128)) ([b32d35d](https://github.com/sendbird/stave/commit/b32d35d6e0606067428c21e227f78e67810e9460))

## [0.36.6](https://github.com/sendbird/stave/compare/v0.36.5...v0.36.6) (2026-12-03)

### Changes

- **Tidy finished workspaces** archives every finished workspace of one project in a single step, without a confirmation: in the project menu of the sidebar, the sidebar header menu and the command palette, and as `stave_tidy_workspaces` for agents. A workspace is finished only when nothing stands in the way (no running work, nothing waiting for you, no uncommitted files, not the default or selected workspace) and its work is confirmed as merged: its pull request merged into the default branch, the same changes are already in the default branch, or the default branch contains the last commit made on the branch. It deletes no branch, so an archived workspace keeps its history and can be restored. One notice reports what was archived and what was left, by reason.
- **Tidy automatically** is a per-project switch in the project menu and **Settings > Workspaces**, off by default. It runs the same rules about once an hour and shortly after start, records each archive in **Recent cleanup** as automatic, and waits a day after a failure.
- Workspace cleanup counts a squash-merged, rebase-merged or cherry-picked branch as merged. It no longer refuses to archive such a workspace for unpushed commits or to delete its branch as unmerged: a branch counts as merged when its changes are already in the default branch, and a branch whose pull request merged can be deleted without forcing while the local branch is on that pull request's head commit or behind it. Commits already in the local default branch no longer raise unpushed commits for the branch that also holds them.
- Deleting a branch without forcing first proves the commit and then deletes the branch only if it is still on that commit. A branch a worktree uses is left: one that is checked out, or that a rebase or a bisect in progress will return to. Branch names are read exactly as Git prints them, so a name that ends in a space character is still recognized.
- Restoring an archived workspace puts a saved ignored file such as `.env` back when the workspace's setup command rewrote it, and deletes the saved copies only when every file is back. Before, a setup command such as `cp .env.example .env` replaced the file and the copy was deleted. A Tidy archive also keeps a copy of ignored files that look like your own, such as a local note or a small ignored folder, and leaves the workspace alone when one of them cannot be copied.
- A delegated subagent's workspace is no longer kept for a commit its parent cherry-picked, or for a branch already squashed into the parent or the default branch.

### Features

* **workspace:** tidy finished workspaces in one action ([#1126](https://github.com/sendbird/stave/issues/1126)) ([87b08c7](https://github.com/sendbird/stave/commit/87b08c7519473989b391c82faef29227a930c3e4))

### Bug Fixes

* **workspace:** count squash-merged branches as merged in cleanup ([#1125](https://github.com/sendbird/stave/issues/1125)) ([9f1324e](https://github.com/sendbird/stave/commit/9f1324eaed29a48d3b38c35b26f2de3ca9c81405))

## [0.36.5](https://github.com/sendbird/stave/compare/v0.36.4...v0.36.5) (2026-12-03)

### Changes

- The model selector no longer shows sign-in prompts for Cursor, Kiro or OpenCode, whose CLIs keep their own sign-in; it names only Claude Code and Codex account problems. The composer still warns about the current task's own provider. The sidebar's Repositories / Work queue toggle is icon-only, with each view named in a tooltip and as its accessible name.
- A resumed provider session receives the messages it missed, once. For the saved session, the gap between its last delivered message and a reopened task's loaded window is read from storage, bounded by the 12,000-character replay budget and at most 72 older messages; a failed read falls back to the loaded window. Returning to an earlier native session (for example an earlier Codex thread after a model change) replays from that session's recorded position when its message is in the loaded window, and sends the loaded window when the position is outside it. An earlier session with no recorded position gets no replay; Stave records positions for the current session and up to eight previous ones per task, provider and account.
- Agent runs carry recorded outcomes forward: a fix stage receives the review's decisions and evidence, a retried stage is told why the previous attempt stopped, and Results counts a run completed after a review's change request. Repository memory keeps at most 50 live candidates and records turn facts against the turn's own repository. Usage records note whether a turn resumed or started its session.
- Delegated MCP work uses the selected Claude account, rechecks that account's access to the requested server, and keeps model limits when routed across accounts.
- Workspaces on a detached HEAD can be archived and restored. Archive pins the commit so it is not garbage-collected, and blocks when the commit is unreachable unless the files are kept on disk.
- Select triggers draw a single chevron instead of two overlapping ones.

### Features

* **agent-runs:** carry recorded outcomes forward and measure provider switches ([#1118](https://github.com/sendbird/stave/issues/1118)) ([ba4a552](https://github.com/sendbird/stave/commit/ba4a552fb6b60697f407da96e6ebddb97cf648ad))

### Bug Fixes

* **delegation:** preserve model limits and recheck MCP access ([#1117](https://github.com/sendbird/stave/issues/1117)) ([722659f](https://github.com/sendbird/stave/commit/722659f9052b3ae9a4143249796a65776287da20))
* **providers:** send resumed sessions the conversation they missed ([#1119](https://github.com/sendbird/stave/issues/1119)) ([d281dd4](https://github.com/sendbird/stave/commit/d281dd4309cbca02ad86ecc85b3141ddedd5ac33))
* **ui:** draw one chevron in the select trigger ([#1116](https://github.com/sendbird/stave/issues/1116)) ([cb4d102](https://github.com/sendbird/stave/commit/cb4d10292ff12b818c4e7270ef04449b12279494))
* **ui:** drop CLI sign-in nags from the model picker and make the sidebar view toggle icon-only ([#1121](https://github.com/sendbird/stave/issues/1121)) ([8fb8d73](https://github.com/sendbird/stave/commit/8fb8d737d7fb008a6c1490dbd09d9b2879fac3c2))
* **workspace:** archive detached-HEAD workspaces ([#1120](https://github.com/sendbird/stave/issues/1120)) ([05c683e](https://github.com/sendbird/stave/commit/05c683e6328f1fc5c9995f759d68a9ce318d1a8f))

## [0.36.4](https://github.com/sendbird/stave/compare/v0.36.3...v0.36.4) (2026-12-01)

### Changes

- Workspace cleanup shows its active checks and disk scans, can be cancelled, and keeps results current after archive or Trash. Kickoff reports deferred sends when preparation overlaps a workspace change, refuses branch creation during preparation, and surfaces setup errors.
- Project, workspace and task rows share context menus; project hover actions are reduced, and closing multiple task tabs confirms affected CLI sessions together.
- The Git graph branch filter scrolls within the available screen height, and collapsed project actions no longer widen the sidebar's scroll area.
- Updated workspace, agent progress, Activity, pull request, file viewer and rich content surfaces to use consistent design system controls and states.
- Agents answer in the user's language, without fixing one, on turns Stave starts: agent run stage turns, wake-ups, scheduled runs, tracker kickoffs and delegated helpers. The Tars pull request check summary and the compare judge follow the language of the user's request, and the response style setting now also applies to these host-started turns.

### Features

* **workspace:** make cleanup cancellable and streamline sidebar row actions ([#1112](https://github.com/sendbird/stave/issues/1112)) ([1d8f476](https://github.com/sendbird/stave/commit/1d8f476da0df5e74555b79c401993732dbdbe1b7))

### Bug Fixes

* **agent-runs:** keep replies in the user's language on turns stave starts ([#1115](https://github.com/sendbird/stave/issues/1115)) ([7342e31](https://github.com/sendbird/stave/commit/7342e31c1e74acd29e83fde702c09c75996ea795))
* **git-graph:** scroll the branch filter menu when it overflows ([#1110](https://github.com/sendbird/stave/issues/1110)) ([67f34ba](https://github.com/sendbird/stave/commit/67f34baa7dd19e64447f571b32053b5aed5759a8))
* **sidebar:** stop hidden project row actions from scrolling the sidebar ([#1111](https://github.com/sendbird/stave/issues/1111)) ([d985ac6](https://github.com/sendbird/stave/commit/d985ac618b556e66a0956b9076d23af296fde7f7))
* **ui:** align v0.36 surfaces with the design system ([#1113](https://github.com/sendbird/stave/issues/1113)) ([283ee46](https://github.com/sendbird/stave/commit/283ee46bcdb232332cceddff7abd67740bda67b9))
## [0.36.3](https://github.com/sendbird/stave/compare/v0.36.2...v0.36.3) (2026-11-26)

### Changes

- An Agent panel on the right rail shows one agent's progress as a step list or a timeline with recorded times. Activity, conversations, reviews, Fleet, Tars and Compare open it the same way; it previews the agent's Scratch outputs and its background commands and logs, and Activity cards open it read-only for Claude Code and Codex sessions started outside Stave.
- After a pull request is open, its menu in the top bar and in Reviews edits the title, body and reviewers, converts it to draft, turns auto-merge on or off, closes and reopens it. "Fix with agent" attaches the failing checks and unresolved review threads to the task and drafts a fix request that you send. The menu also shows and switches the PR watch, which reacts to review comments only from repository owners, members and collaborators. Create PR gains a Draft switch with a per-repository default and finds templates in `.github/`, the root or `docs/`.
- Delegated child workspaces nest under their parent and are archived automatically only once the delegation is final and its answers were delivered. The create dialog shows the four preparation steps with times, logs and retry and can continue in the background. The cleanup center previews eligibility and disk use, and opens on a workspace whose PR just merged.
- Agent runs show which workspace checks apply and which revision was independently reviewed, require evidence for blocker reports, and keep the full run outcome in chat. A first review that cannot be confirmed includes the original work in the next one. Composer rewrites gain a depth setting, and issue kickoffs attach current tracker details.
- A delegated child's question can be answered or declined from its card again. Claude Agent inputs survive Auto mode, long turns stay within the provider's request part limit, and pull requests on differently named tracked branches are found.
- Scratch lists HTML, images, Markdown and saved artifacts first, with type filters and full previews. Workspace and reasoning loaders use a compact matrix, and full-bleed pages share one 16px inline inset.

### Features

* **activity:** open external session progress from activity cards ([#1103](https://github.com/sendbird/stave/issues/1103)) ([b5cd699](https://github.com/sendbird/stave/commit/b5cd69905ae983938214c0d592985c0379424aa1))
* **agents:** improve prompt workflows and verify review outcomes ([#1105](https://github.com/sendbird/stave/issues/1105)) ([f042de4](https://github.com/sendbird/stave/commit/f042de41b7c875f36940633345020a7d9ebae770))
* **agents:** show outputs and background commands in progress ([#1106](https://github.com/sendbird/stave/issues/1106)) ([75c028b](https://github.com/sendbird/stave/commit/75c028b50c0624c40ce57b9b64518776d1edaa42))
* **agents:** unify progress summaries and add a timeline ([#1104](https://github.com/sendbird/stave/issues/1104)) ([1183c21](https://github.com/sendbird/stave/commit/1183c214ab374dfa97fa164cfc75629a1dbc3c6d))
* prioritize scratch results with bounded listings ([#1095](https://github.com/sendbird/stave/issues/1095)) ([05df1ff](https://github.com/sendbird/stave/commit/05df1ffbac84076e8b6e603c53b1161c00fd3f14))
* **pr:** manage pull requests and fix their failures with an agent ([#1108](https://github.com/sendbird/stave/issues/1108)) ([49fa544](https://github.com/sendbird/stave/commit/49fa54423b7b6e1b1b107269986b4bf2ac13a311))
* **session:** show agent progress in a side panel ([#1098](https://github.com/sendbird/stave/issues/1098)) ([44a6ad7](https://github.com/sendbird/stave/commit/44a6ad7498e8fdc1e1643e1c418978c2d9bacfcf))
* **ui:** refresh the workspace and reasoning loaders ([#1094](https://github.com/sendbird/stave/issues/1094)) ([f82ecdb](https://github.com/sendbird/stave/commit/f82ecdbfdd05096597315caf2b8d53e400133c26))
* **workspace:** nest delegated workspaces, show preparation steps and open draft prs ([#1107](https://github.com/sendbird/stave/issues/1107)) ([c8ff730](https://github.com/sendbird/stave/commit/c8ff730bf5fa784ed0589f29d902367d7af53688))

### Bug Fixes

* **agents:** show the full run outcome in chat ([#1101](https://github.com/sendbird/stave/issues/1101)) ([a134720](https://github.com/sendbird/stave/commit/a1347207de42ba1662eda1aa5e491fbced7ac339))
* preserve claude subagent inputs in auto mode ([#1097](https://github.com/sendbird/stave/issues/1097)) ([5839e67](https://github.com/sendbird/stave/commit/5839e675777f8d672e2fcee26d0f726f80da2f00))
* **providers:** keep long agent turns within the request part limit ([#1096](https://github.com/sendbird/stave/issues/1096)) ([4cab638](https://github.com/sendbird/stave/commit/4cab638b840d440dee71bf46ccdac3622447593e))
* require and surface agent stage blocker evidence ([#1100](https://github.com/sendbird/stave/issues/1100)) ([d0bd0da](https://github.com/sendbird/stave/commit/d0bd0dae623004d0c350cf9b37cf645ce818da22))
* restore stage verification instructions ([#1102](https://github.com/sendbird/stave/issues/1102)) ([b3d2fb4](https://github.com/sendbird/stave/commit/b3d2fb499e12b2469d4d78dc37ce23d220d753b3))
* **scm:** show pull requests on tracked branches ([#1099](https://github.com/sendbird/stave/issues/1099)) ([0f9a1aa](https://github.com/sendbird/stave/commit/0f9a1aa524aaeee13b83de988e418b74941d9859))

## [0.36.2](https://github.com/sendbird/stave/compare/v0.36.1...v0.36.2) (2026-11-24)

### Changes

- Chat answers render richer content: plain-text Markdown tables sort by column and filter above ten rows, `$…$`/`$$…$$` math renders with KaTeX, JSON folds into a tree and terminal output keeps its ANSI colors. Agents can also call `stave_show_view` to draw tables, charts, stat tiles, timelines and heatmaps from inline data in the theme; nothing in a view is fetched or executed.
- A Scratch panel on the right rail lists what an agent saves in `.stave/scratch` while it works (screenshots, logs, JSON), live and newest first. Lens screenshots are copied there, sub-agents get their own folders, large logs show their last 256 KB, files can be attached to the next message, run reports keep their own copies of cited files, and the main checkout drops scratch files older than 30 days.
- Activity (off by default, Settings > General) shows Claude Code and Codex sessions started outside Stave and the sub-agents they run, read-only and in memory only. Codex sub-agents are nested under their parent and internal review sessions are hidden.
- Usage has a Projects tab with tokens and reported cost per project and workspace, daily bars, disk used by workspaces measured with a time limit, and a Free up space list. Worktrees left by Claude Code sub-agents can be removed from the cleanup dialog without `--force`, keeping their branches.
- Finished traces fold into one line with the step count, and a failed retry no longer turns the header red. Long pastes always become one chip that can be attached as a file on demand. Notification rows offer Allow once only when they show the whole request.
- The Task panel scrolls over a live turn and splits details into tabs, delegated questions and workspace preparation settle correctly, and the turn action row stays on one line without a snapshot.

### Features

* **activity:** show claude code and codex sessions running outside stave ([#1084](https://github.com/sendbird/stave/issues/1084)) ([fb230eb](https://github.com/sendbird/stave/commit/fb230eb86e050e3da3ac685240aceaf6c2dfc499))
* **chat:** render structured views from stave_show_view ([#1088](https://github.com/sendbird/stave/issues/1088)) ([9e4221e](https://github.com/sendbird/stave/commit/9e4221eae277289f5357a16d2e4e19afd4241aff))
* **chat:** sort tables and render math, json and terminal output ([#1086](https://github.com/sendbird/stave/issues/1086)) ([a275bd0](https://github.com/sendbird/stave/commit/a275bd0d7fab238777bd67ed1c54effffde6ce56))
* **cleanup:** remove worktrees left by claude code sub-agents ([#1091](https://github.com/sendbird/stave/issues/1091)) ([ef2ca27](https://github.com/sendbird/stave/commit/ef2ca278f4aa069a9d36c925afce3f2e68ce6343))
* **composer:** attach pasted text chips on demand ([#1079](https://github.com/sendbird/stave/issues/1079)) ([78c4513](https://github.com/sendbird/stave/commit/78c45139086d1711aae7b3ae94c8214357ed6d62))
* **session:** fold finished traces into one line and restore the cot header ([#1077](https://github.com/sendbird/stave/issues/1077)) ([8db1470](https://github.com/sendbird/stave/commit/8db147007a36784b6a79b295674b6c69e22a600a))
* **usage:** show tokens, cost and disk by project ([#1087](https://github.com/sendbird/stave/issues/1087)) ([dd12356](https://github.com/sendbird/stave/commit/dd12356d9268f38c06d8dcddb15867829023d7df))
* **workspace:** collect agent scratch output in a live panel ([#1085](https://github.com/sendbird/stave/issues/1085)) ([6799b8c](https://github.com/sendbird/stave/commit/6799b8c3afdb9647a03d300db092dcad28c887e5))
* **workspace:** live scratch updates, log tails, sub-agent folders and durable report copies ([#1092](https://github.com/sendbird/stave/issues/1092)) ([14af1e0](https://github.com/sendbird/stave/commit/14af1e0cc54ddb924222c5ad516ced6ab197b417))

### Bug Fixes

* **activity:** nest codex sub-agents under their parent session ([#1090](https://github.com/sendbird/stave/issues/1090)) ([408e9bf](https://github.com/sendbird/stave/commit/408e9bf9a07fcb12badafe224a17f940032b143b))
* **notifications:** offer allow once only when a row shows the whole request ([#1078](https://github.com/sendbird/stave/issues/1078)) ([bfc9cb0](https://github.com/sendbird/stave/commit/bfc9cb0277586c68a0d491fa80acc9bd84cd7177))
* **persistence:** keep the sqlite store within its line budget ([#1089](https://github.com/sendbird/stave/issues/1089)) ([6c489e8](https://github.com/sendbird/stave/commit/6c489e828d7b7b10607cb81ab77033b516fe3fe5))
* **session:** keep the turn action row on one line with a no-snapshot caption ([#1082](https://github.com/sendbird/stave/issues/1082)) ([a3bca10](https://github.com/sendbird/stave/commit/a3bca10ca03c4b177ca9485e7f710e3bb498ed5c))
* **task-panel:** scroll the panel over a live turn and split details into tabs ([#1080](https://github.com/sendbird/stave/issues/1080)) ([97dda75](https://github.com/sendbird/stave/commit/97dda758003f09e1073edf3a35ee47767afe7fe5))
* **ui:** settle delegated questions and workspace preparation ([#1081](https://github.com/sendbird/stave/issues/1081)) ([b2f294d](https://github.com/sendbird/stave/commit/b2f294dc0f824be102c41881d1850af41008bc7a))

## [0.36.1](https://github.com/sendbird/stave/compare/v0.36.0...v0.36.1) (2026-11-23)

### Features

* **composer:** pastes of at least five lines or 800 characters appear as one numbered chip while the full text stays in the draft and is sent unchanged; pastes over 2,000 characters or 40 lines become file attachments when a workspace is available ([#1075](https://github.com/sendbird/stave/pull/1075)) ([cdb53db](https://github.com/sendbird/stave/commit/cdb53dba895a47bc6ea0fb1d7b9eb2b4cf9b5a2c))

## [0.36.0](https://github.com/sendbird/stave/compare/v0.35.5...v0.36.0) (2026-11-23)

### Changes

- Restarting Stave no longer replays dozens of Needs You notifications. Requests that can no longer be answered are settled, the task header shows one attention state (Needs you, Problem, Working, Done · unseen, Idle) that jumps to the exact request, and the conversation-top attention banner is gone. Short approvals and single-choice questions can be answered from the bell.
- Lens no longer asks for CDP approval on loopback and active Orbit hosts, Allow once lasts 15 minutes after last use, hidden-tab screenshots no longer hang, and fixed-width viewport checks are available from the toolbar and MCP.
- Workspaces can be opened from a pull request URL or number, show checkout and setup progress under their final id with retry, list listening ports that open in Lens, and keep sensitive ignored files such as `.env` across archive and restore. Creating a workspace no longer silently reuses an existing branch.
- The transcript folds finished trace steps, shows agent background tasks, explains Read ranges, search matches and JSON in tool details, and turns large pasted text into an attachment. Read-only PDF and large log viewers open from chat links.
- Stalled turns are judged by provider activity, usage-limit pauses survive restarts, Codex decisions are reported only after delivery, terminal output resumes after a stalled acknowledgement, and edits typed during save, format or refresh are kept.
- Create PR commits only the files selected in the dialog, and PR review threads can be replied to and CI runs inspected from Stave.
- Upgrade note: the cleanup of the removed Martin sync integration (its leftover `martin_sync_outbox` table and saved `martinSync` settings) is gone. Profiles that skip 0.34.x and 0.35.x keep those unused leftovers; nothing reads them.

### Features

* **agents:** scope model and effort pins to the lead's own turns ([#1037](https://github.com/sendbird/stave/issues/1037)) ([2fcbc18](https://github.com/sendbird/stave/commit/2fcbc181713c683a5200e38b83616ac00c3bd662))
* **attention:** add task attention derivation module ([#1052](https://github.com/sendbird/stave/issues/1052)) ([8d79016](https://github.com/sendbird/stave/commit/8d79016599e6cee771268c9cb6be57f5b101a2a9))
* **attention:** show task state in the header and drop the attention banner ([#1069](https://github.com/sendbird/stave/issues/1069)) ([2191ede](https://github.com/sendbird/stave/commit/2191ede6258412f08ea58add8d91e66e074f59bd))
* **composer:** turn large pasted text into an attachment ([#1057](https://github.com/sendbird/stave/issues/1057)) ([b42b575](https://github.com/sendbird/stave/commit/b42b575f8c5fa404f52d09bf5a8775c7fd2730a8))
* **editor:** add read-only pdf and large log viewers ([#1064](https://github.com/sendbird/stave/issues/1064)) ([6473a91](https://github.com/sendbird/stave/commit/6473a912bdaf7be24da3c3210d4e666b11021102))
* **lens:** add fixed-width viewport checks ([#1059](https://github.com/sendbird/stave/issues/1059)) ([2b57776](https://github.com/sendbird/stave/commit/2b577764d70900fcb5673820c6fb39220137f0c0))
* **lens:** skip cdp approval for loopback and orbit hosts ([#1045](https://github.com/sendbird/stave/issues/1045)) ([5bccfe7](https://github.com/sendbird/stave/commit/5bccfe7e797cd7312df7a9dfdeff95c203ffc647))
* **notifications:** answer short requests from the bell ([#1073](https://github.com/sendbird/stave/issues/1073)) ([cdd9ecd](https://github.com/sendbird/stave/commit/cdd9ecda8071aff9420cc4fbfae653ff917ee0aa))
* **scm:** reply to pr threads and inspect ci runs ([#1063](https://github.com/sendbird/stave/issues/1063)) ([c8df3d7](https://github.com/sendbird/stave/commit/c8df3d7e829d99363ab2198ceebc244cd5cfd0cb))
* **session:** explain read ranges, search matches and json in tool details ([#1070](https://github.com/sendbird/stave/issues/1070)) ([89d97a4](https://github.com/sendbird/stave/commit/89d97a4da6e5a683dc3d92cca03ad11a3d1c568b))
* **session:** fold finished agent trace steps ([#1058](https://github.com/sendbird/stave/issues/1058)) ([4a27a83](https://github.com/sendbird/stave/commit/4a27a83ba77c389a53cdc928f62cae9e9d027ab9))
* **session:** show agent background tasks ([#1060](https://github.com/sendbird/stave/issues/1060)) ([6713aa7](https://github.com/sendbird/stave/commit/6713aa712b40f45d1908bcefe17947335a5bb6b7))
* **workspace:** keep sensitive ignored files on archive and trash leftover folders ([#1046](https://github.com/sendbird/stave/issues/1046)) ([5025b78](https://github.com/sendbird/stave/commit/5025b78e7663468b6295ed45feec41614eeea53b))
* **workspace:** list listening ports and open them in lens ([#1056](https://github.com/sendbird/stave/issues/1056)) ([b02dc9f](https://github.com/sendbird/stave/commit/b02dc9f89739492027fea3c7bfa1dc2e44de12c5))
* **workspace:** open a workspace from a pull request ([#1071](https://github.com/sendbird/stave/issues/1071)) ([29f937a](https://github.com/sendbird/stave/commit/29f937a4d72e80390f3ea5225be14369bf3fcc29))
* **workspace:** show creation and setup progress under the workspace id ([#1072](https://github.com/sendbird/stave/issues/1072)) ([8306a8e](https://github.com/sendbird/stave/commit/8306a8eba9839ada635fbb25d2634fe5617f7dfe))

### Bug Fixes

* **editor:** keep edits typed during save, format and refresh ([#1054](https://github.com/sendbird/stave/issues/1054)) ([afafa1b](https://github.com/sendbird/stave/commit/afafa1b6670f9e7a95ff16353c97a9a7f1d1f8ea))
* improve daily usage limits layout ([#1039](https://github.com/sendbird/stave/issues/1039)) ([fad2821](https://github.com/sendbird/stave/commit/fad282182b54bbd54e7807e3b05a9f2bfb18b70b))
* **layout:** keep clarification dock in place ([#1042](https://github.com/sendbird/stave/issues/1042)) ([193fd91](https://github.com/sendbird/stave/commit/193fd91abbf5b5744fefdef2566fad09d547c0f0))
* **lens:** stop hidden-tab screenshots from hanging ([#1050](https://github.com/sendbird/stave/issues/1050)) ([9498650](https://github.com/sendbird/stave/commit/949865074896ff7f9bdefc860ee89e6c54003e89))
* **notifications:** keep closed delegated requests closed when saves overlap ([#1041](https://github.com/sendbird/stave/issues/1041)) ([46b73c8](https://github.com/sendbird/stave/commit/46b73c830285d373b182e39e52e263d409da801a))
* **notifications:** stop restart notification storms and settle dead requests ([#1044](https://github.com/sendbird/stave/issues/1044)) ([15f0ae6](https://github.com/sendbird/stave/commit/15f0ae68b19b62e215c39d9bf118b0e75ae792bd))
* **providers:** report codex decisions only after delivery ([#1048](https://github.com/sendbird/stave/issues/1048)) ([d5c6ab5](https://github.com/sendbird/stave/commit/d5c6ab5818dc97c29682c188acf4ff4b71fc6bc7))
* **scm:** commit only the files selected in create pr ([#1047](https://github.com/sendbird/stave/issues/1047)) ([481e751](https://github.com/sendbird/stave/commit/481e75161597f9c6ae028c4795bc193d33c2631b))
* **search:** cancel superseded workspace content searches ([#1055](https://github.com/sendbird/stave/issues/1055)) ([a23d035](https://github.com/sendbird/stave/commit/a23d03585edf5f8e7f73e60e0d7d243e95baa79b))
* **session:** clarify review marks, sidebar status and command exit codes ([#1049](https://github.com/sendbird/stave/issues/1049)) ([948ec35](https://github.com/sendbird/stave/commit/948ec35b1d78c7a0d73039c42a57464e2e08e1eb))
* **session:** judge stalled turns by provider activity ([#1062](https://github.com/sendbird/stave/issues/1062)) ([19ff4d4](https://github.com/sendbird/stave/commit/19ff4d4d321b1354997a99d468df01df0ba25db8))
* **session:** keep a delegated child's workspace cached while its card is shown ([#1043](https://github.com/sendbird/stave/issues/1043)) ([fdbb80b](https://github.com/sendbird/stave/commit/fdbb80b44f533556d9f2a304d75e1847ca964c77))
* **session:** keep usage-limit pauses across restarts ([#1061](https://github.com/sendbird/stave/issues/1061)) ([04eee65](https://github.com/sendbird/stave/commit/04eee6580de126f57e5c77708952ca9da11693be))
* **session:** let a settled delegated request be closed from the composer ([#1040](https://github.com/sendbird/stave/issues/1040)) ([a21748a](https://github.com/sendbird/stave/commit/a21748afc5789f6dfa80494b0861b9cd74df5b35))
* **terminal:** resume stalled output and wait for pty exit on close ([#1053](https://github.com/sendbird/stave/issues/1053)) ([13577a0](https://github.com/sendbird/stave/commit/13577a05b46e95fc9b9a1b8774e3c07712eb4ea5))
* **workspace:** delete ignored files when archiving and report leftover folders ([#1038](https://github.com/sendbird/stave/issues/1038)) ([1c5201e](https://github.com/sendbird/stave/commit/1c5201ee92f760a1ac005bd1c05735e764c477f2))
* **workspace:** stop silently reusing an existing branch on create ([#1051](https://github.com/sendbird/stave/issues/1051)) ([3d06d45](https://github.com/sendbird/stave/commit/3d06d451126ab328b715b23f1497affda40f0598))

## [0.35.5](https://github.com/sendbird/stave/compare/v0.35.4...v0.35.5) (2026-11-21)

### Changes

- Auto and Agent Runs keep the model and effort for the active turn aligned across replies, automatic continuations, and steers. Tars work cards show the selection recorded for each stage.
- Tars keeps the original request, decisions, and verified result reachable from its task. Users can inspect failed pull request checks and request a fix, retry publication for the confirmed branch and base, and see a verified result even when publication fails.
- Claude tasks can delegate an MCP step to another signed-in Claude account. An optional Codex setting can use that account's MCP servers, and account settings show their readiness.
- Usage limits follow the model they apply to, so a Fable window does not block other Claude models. Auto skips exhausted models when another capable option remains and applies Codex routing rules to delegated work.

### References

- [PR #1032](https://github.com/sendbird/stave/pull/1032), [PR #1033](https://github.com/sendbird/stave/pull/1033), [PR #1034](https://github.com/sendbird/stave/pull/1034), [PR #1035](https://github.com/sendbird/stave/pull/1035)

## [0.35.4](https://github.com/sendbird/stave/compare/v0.35.3...v0.35.4) (2026-11-20)

### Changes

- Tars identifies user-started runs it is observing. If a run ends before reaching its goal, the card lets you open the task or cancel the work.
- Reviews you attach to a message are prioritized over older pending reviews. Stave records delivery after the provider accepts the turn.
- Queued follow-ups continue in the original task after a background turn finishes, even if you switch projects.
- Reopening a standalone terminal after its CLI exits starts a fresh conversation. Stave can still resume sessions it stopped for a restart or account switch.
- When a worktree cannot be removed during archiving, you can retry, open the folder, or archive the workspace and keep its checkout for restore.
- Project alerts and sidebar actions stay clear of each other on narrow rows.
- The coordinator trial compares both approaches per user request and documents an installed-app smoke check.

### References

- [PR #1025](https://github.com/sendbird/stave/pull/1025), [PR #1026](https://github.com/sendbird/stave/pull/1026), [PR #1027](https://github.com/sendbird/stave/pull/1027), [PR #1028](https://github.com/sendbird/stave/pull/1028), [PR #1029](https://github.com/sendbird/stave/pull/1029)

## [0.35.3](https://github.com/sendbird/stave/compare/v0.35.2...v0.35.3) (2026-11-19)

### Changes

- The Task panel puts current state, required action and results on one screen. Tars cards show a summary and one main action, with stages and secondary controls in details.
- Stave keeps macOS awake while unattended work can make progress, including ordinary Task turns. Runs use time and provider usage as their work budget, with repeat limits for automatic follow-ups that make no progress.
- Built-in editing workflows default to one work owner and an independent review. Agent launch failures are surfaced instead of silently starting a plain turn.
- Tars verifies a pull request's base and head commit before adopting it. It keeps observing a Task after you continue it yourself, while authority remains tied to the Run Tars started.
- Completed subagent answers reach their parent without truncation or duplicate delivery. Live and replayed subagent progress appears only on the matching card.
- General schedules support Codex native auto-review. Screenshots opened from replies fit the viewport, long subagent titles leave room for the state tag, and the workspace branch updates after an external checkout.
- Tars schedules and unused saved-Agent learning suggestions, export and version-history screens were removed. General schedules and saved-Agent import remain available. A coordinator trial kit adds documentation and measurement tools for comparing the two approaches.

### References

- [PR #1008](https://github.com/sendbird/stave/pull/1008), [PR #1009](https://github.com/sendbird/stave/pull/1009), [PR #1010](https://github.com/sendbird/stave/pull/1010), [PR #1011](https://github.com/sendbird/stave/pull/1011), [PR #1012](https://github.com/sendbird/stave/pull/1012), [PR #1013](https://github.com/sendbird/stave/pull/1013), [PR #1014](https://github.com/sendbird/stave/pull/1014), [PR #1015](https://github.com/sendbird/stave/pull/1015), [PR #1016](https://github.com/sendbird/stave/pull/1016), [PR #1017](https://github.com/sendbird/stave/pull/1017), [PR #1018](https://github.com/sendbird/stave/pull/1018), [PR #1019](https://github.com/sendbird/stave/pull/1019), [PR #1020](https://github.com/sendbird/stave/pull/1020), [PR #1021](https://github.com/sendbird/stave/pull/1021), [PR #1022](https://github.com/sendbird/stave/pull/1022), [PR #1023](https://github.com/sendbird/stave/pull/1023)

## [0.35.2](https://github.com/sendbird/stave/compare/v0.35.1...v0.35.2) (2026-11-18)

This patch release includes the 23 merged changes since 0.35.1.

### Changes

- Tars work that names an editing agent (Implementer, Debugger or UI Polisher) is now done by that agent in one context, with an independent review as its only hand-off. Work that changes files ends at a draft pull request unless you name another endpoint; merging stays yours, and Careful still confirms first.
- Tars no longer dead-ends after review findings: a fix returns once to review, delegated Debugger runs continue past their reproduce stage, stalled helpers wake their parent, and a pull request goal Stave could not verify still opens its draft, marked **Not verified by Stave**. An interrupted work reset can no longer be dismissed half-applied.
- Tars lets you pick existing work with `@` for follow-ups, previews image attachments before and after sending without duplicating pasted images, generates suggested requests with your saved model, keeps always-allowed records where they were saved, separates status lines in replies, and shows new execution workspaces in the sidebar and Fleet without navigating.
- Workspace cleanup archives squash-merged and current workspaces, keeps archived worktrees from reappearing after registry saves, and shows archived workspaces from a sidebar footer entry. Agents can list cleanup blockers and archive finished workspaces through Local MCP (`stave_list_workspace_cleanup`, `stave_archive_workspace`); archives stay restorable and nothing is deleted permanently.
- Codex uses GPT-6.2 Sol and GPT-6.2 Astra as the default and picker models. A one-time settings migration moves saved GPT-6.1 Sol and GPT-6 Astra selections to their 6.2 successors, and a thread falls back once to the previous model when 6.2 is unavailable.
- Host request responses are no longer rejected when many events are queued, and the queue logs what filled it. Sandboxed MCP app output survives cookie access, agent assignments stay synced when a surface unmounts, and Orbit runs show their localhost URL under the Orbit host badge.
- `scripts/measure-tars-outcomes.ts` reports how Tars work ended, how long it took to reach a pull request and how many hand-offs it needed.

### References

- [PR #984](https://github.com/sendbird/stave/pull/984), [PR #985](https://github.com/sendbird/stave/pull/985), [PR #986](https://github.com/sendbird/stave/pull/986), [PR #987](https://github.com/sendbird/stave/pull/987), [PR #988](https://github.com/sendbird/stave/pull/988), [PR #989](https://github.com/sendbird/stave/pull/989), [PR #990](https://github.com/sendbird/stave/pull/990), [PR #991](https://github.com/sendbird/stave/pull/991), [PR #992](https://github.com/sendbird/stave/pull/992), [PR #993](https://github.com/sendbird/stave/pull/993), [PR #994](https://github.com/sendbird/stave/pull/994), [PR #995](https://github.com/sendbird/stave/pull/995), [PR #996](https://github.com/sendbird/stave/pull/996), [PR #997](https://github.com/sendbird/stave/pull/997), [PR #998](https://github.com/sendbird/stave/pull/998), [PR #999](https://github.com/sendbird/stave/pull/999), [PR #1000](https://github.com/sendbird/stave/pull/1000), [PR #1001](https://github.com/sendbird/stave/pull/1001), [PR #1002](https://github.com/sendbird/stave/pull/1002), [PR #1003](https://github.com/sendbird/stave/pull/1003), [PR #1004](https://github.com/sendbird/stave/pull/1004), [PR #1005](https://github.com/sendbird/stave/pull/1005), [PR #1006](https://github.com/sendbird/stave/pull/1006)

## [0.35.1](https://github.com/sendbird/stave/compare/v0.35.0...v0.35.1) (2026-11-17)

This patch release includes the seven merged changes since 0.35.0.

### Changes

- Fleet can control selected tasks in bulk, while the cleanup center and Tars preview guarded workspace cleanup with per-item results and Restore. Archived conversations stay searchable and read-only; workspaces can save uncommitted changes before archiving and restore them later.
- Find work faster with full-history conversation search, unread markers, pinned and manually ordered task history, and discoverable feature tips. Fleet and the sidebar render nearby rows to keep large work lists responsive.
- Resume interrupted work with restart continuation settings, actionable notifications, usage-limit retry backoff, and an optional global concurrent-turn limit that preserves queued messages across restarts. Primary Agent runs retain authorized browser access through continuations and host restarts.
- Review and recover changes with best-effort file snapshots for every user turn across providers, selective restore with Undo, and fork answers returned to the original composer. Agent-opened pull requests are watched automatically when eligible, and stack retargeting requires confirmation and reports each result; opt-in prompt evaluations can run against real models with a call cap.
- Welcome back summaries appear where you left the conversation, link to turns and pending decisions, and fold into a reopenable divider. Clarification drafts, focus and text selection survive turn-event updates, and assistant screenshots appear as numbered thumbnails that open at original size.
- MCP App views receive structured results where available, expose copyable text results, and fall back to text when view data is missing or cannot be captured. Inline HTML pages use readable default text, report small text and opaque backgrounds in previews, and keep full-screen source panels scrollable.
- English and Korean feature and user-guide sources cover the updated workflows. Remote control and webhook-triggered schedules are excluded from this release.

### References

- [PR #964](https://github.com/sendbird/stave/pull/964), [PR #965](https://github.com/sendbird/stave/pull/965), [PR #970](https://github.com/sendbird/stave/pull/970), [PR #975](https://github.com/sendbird/stave/pull/975), [PR #979](https://github.com/sendbird/stave/pull/979), [PR #981](https://github.com/sendbird/stave/pull/981), [PR #982](https://github.com/sendbird/stave/pull/982)

## [0.35.0](https://github.com/sendbird/stave/compare/v0.34.0...v0.35.0) (2026-11-13)

This minor release includes the four merged changes since 0.34.0.

### Changes

- Tars completion reports lead with the finished outcome and primary openable outputs; evidence, limitations, unverified results, and interruption reasons remain available in details.
- Tars completion criteria are grouped separately from supporting evidence, with confirmed-count summaries, source badges, and readable wrapping in narrow panels.
- Tars carries delegated work through a single risk-proportional execution flow, records reversible controls with Undo, retries provider startup failures, and recovers saved controls after interruptions.
- Tars can inspect current work, create a draft pull request from the exact verified commit, follow CI and review feedback in bounded rounds, and keep merge and other confirmed actions under user control.
- Tars adds an activity view, fact-based notifications, visible queue wait reasons, workspace and issue/document entry points, daily usage limits, and dependency reuse for new worktrees.
- English and Korean feature and user-guide sources, plus focused and rendered regressions, were updated for the new Tars workflows.
- Question option previews reserve a stable area, so hovering between options with and without previews keeps the card and choices in place; keyboard browsing and preview accessibility remain available.

### References

- [PR #955](https://github.com/sendbird/stave/pull/955), [PR #956](https://github.com/sendbird/stave/pull/956), [PR #961](https://github.com/sendbird/stave/pull/961), [PR #963](https://github.com/sendbird/stave/pull/963)

## [0.34.0](https://github.com/sendbird/stave/compare/v0.33.1...v0.34.0) (2026-11-11)

This minor release includes the four merged changes since 0.33.1.

### Changes

- Tars keeps waiting questions and publication confirmations above the composer, preserves edits while navigating them, and shows ended work with its completion evidence and result links. Return summaries, knowledge and usage views help you resume work in context.
- Tars work and outputs can be grouped by project from the tray title bar. Safe recorded controls and queue moves have guarded Undo; conversation and ended-work clearing, retention and their separate Undo keep active work available.
- Tars proposes timed and recurring work through confirmation cards; new schedules stay paused unless you explicitly enable them. General, Models and Work settings organize accounts, models, autonomy, rules and limits, and empty standing-instruction drafts start with editable defaults.
- Chat and Tars share a responsive conversation width and text scale. Model pickers align full names, wrapping notices and token prices; result cards interrupt timeline connectors; icon controls have action hints and the running-status strip opens and closes with reduced-motion support.
- Subagent rows distinguish the requested or configured model from the model its response reported. Claude in-turn subagents and Claude/Codex delegated tasks preserve reported model evidence through replay; effort remains the requested or configured setting.
- Crane pairing and job responses accept additive fields while still validating known fields, avoiding an invalid-response failure after the server has already paired the connector.
- The retired Martin sync integration is removed from Settings, workspace cards, runtime, IPC and MCP. Crane's supported task and pairing paths remain available.

### Upgrade Notes

- Opening the database drops the retired sync outbox table and indexes; settings rehydration removes its saved toggles. These two cleanup migrations remain registered until 0.36.0.
- If an earlier Crane pairing failed after the server exchanged its code, generate a fresh pairing code and pair again after updating.

### References

- [PR #938](https://github.com/sendbird/stave/pull/938), [PR #949](https://github.com/sendbird/stave/pull/949), [PR #950](https://github.com/sendbird/stave/pull/950), [PR #952](https://github.com/sendbird/stave/pull/952)

## [0.33.1](https://github.com/sendbird/stave/compare/v0.33.0...v0.33.1) (2026-11-10)

This patch release includes the eight merged changes since 0.33.0.

### Changes

- The Tars conversation drops the name line over replies, shows a short time only on hover or focus, shows attached files as chips, cancels with an icon, shows Thinking where the reply will appear, and turns failures into notices with Edit and resend. Its text follows the chat font size setting (#927).
- Tars records (delegation receipts, direct controls, queue moves, words for a busy run, publish outcomes, notices) read as status rows with an icon in one grouped block; question cards become a radio list with reasons and an Answer button; more code languages are highlighted (#929).
- Tars tray cards show decisions waiting on you at full width with the branch as small header metadata, and side views give each section clear spacing (#928).
- Independent agent runs no longer wait on each other's starts, controls and replies; only a short session update inside the same workspace is ordered (#925).
- Global surfaces no longer repeat their title in the top bar (#931). Closed task tabs stay closed when a workspace opens (#930), and a running turn's reply stays above pinned cards (#932).
- Claude Fable 5.2 replaces Fable 5.1 as the frontier Claude model (#926).
- The Tars dev preview gains a gallery of every conversation case (`?stavePreview=tars&gallery=true`), and CI splits the layout suite into two shards.

### References

- [PR #925](https://github.com/sendbird/stave/pull/925), [PR #926](https://github.com/sendbird/stave/pull/926), [PR #927](https://github.com/sendbird/stave/pull/927), [PR #928](https://github.com/sendbird/stave/pull/928), [PR #929](https://github.com/sendbird/stave/pull/929), [PR #930](https://github.com/sendbird/stave/pull/930), [PR #931](https://github.com/sendbird/stave/pull/931), [PR #932](https://github.com/sendbird/stave/pull/932)

## [0.33.0](https://github.com/sendbird/stave/compare/v0.32.1...v0.33.0) (2026-11-10)

This minor release includes the twelve merged changes since 0.32.1. Most of them answer feedback from using Tars day to day.

### Changes

- Tars runs independent work at the same time; a concurrency limit applies only when you set one in Settings. A queued card shows the observed reason it waits, and **Start now** (or asking in words) starts queued work at once (#915, #916).
- Files and screenshots attached to a Tars message reach the work it delegates: the assigned agent receives them in its first turn, on Claude and Codex. Tars keeps attachment bytes out of the conversation snapshot (#914, #922).
- Words you send to a work whose turn is running are queued and delivered once that turn ends, in order and exactly once, across restarts and takeover. Tars can also answer a work's pending question or approval and act on its run from words (#919, #922).
- Tars sees your original requests in the order you sent them, including older work, and shows each work's original message and delegated instruction before it runs (#917, #922).
- Running work shows its current stage, tool step, recent progress and how fresh the observation is, without opening the task. Waiting, running, queued and blocked states stay distinct, and a follow-up no longer says a stage asks you when Stave's own check stopped it (#918, #922).
- The Tars composer keeps drafts across views and restarts and reports a draft it could not save when you quit. User and Tars messages read as separate sides, secondary text is 13px, the working-changes toggle is an icon, side views open at the tray's width under titled bars, settings copy is shorter, and approval requests cut to fit are marked with a way to open the full request (#914, #920, #923).
- Subagents show as run monitors side by side (#913). Stage reports that reword a required criterion are refused (#912), and only a delegation's own turns are refused from starting nested subagents (#921).

### Upgrade Notes

- The AUI rename spacing-baseline migration is removed in 0.33.0. No temporary migrations remain registered.

### References

- [PR #912](https://github.com/sendbird/stave/pull/912), [PR #913](https://github.com/sendbird/stave/pull/913), [PR #914](https://github.com/sendbird/stave/pull/914), [PR #915](https://github.com/sendbird/stave/pull/915), [PR #916](https://github.com/sendbird/stave/pull/916), [PR #917](https://github.com/sendbird/stave/pull/917), [PR #918](https://github.com/sendbird/stave/pull/918), [PR #919](https://github.com/sendbird/stave/pull/919), [PR #920](https://github.com/sendbird/stave/pull/920), [PR #921](https://github.com/sendbird/stave/pull/921), [PR #922](https://github.com/sendbird/stave/pull/922), [PR #923](https://github.com/sendbird/stave/pull/923)

## [0.32.1](https://github.com/sendbird/stave/compare/v0.32.0...v0.32.1) (2026-11-09)

This patch release includes the two merged changes since 0.32.0 (PRs #909 and #910).

### Changes

- Composer attachments now accept files from outside the workspace through the picker, paste and drag-and-drop flows. Workspace files keep their relative paths; external files are copied into ignored `.stave/attachments/` folders.
- Binary files and files too large for inline preview are attached by path instead of failing, while folders, oversized files and unreadable files are reported to the user.
- The English and Korean user-guide sources now identify the Stave 0.32.0 edition and accurately describe its review scope.

### References

- [PR #909](https://github.com/sendbird/stave/pull/909), [PR #910](https://github.com/sendbird/stave/pull/910)
## [0.32.0](https://github.com/sendbird/stave/compare/v0.31.0...v0.32.0) (2026-11-09)

This minor release includes all eleven merged changes since 0.31.0.

### ⚠ BREAKING CHANGES

- **aui:** the vendored design system is renamed from ADS to Atelier UI: `src/components/ads` moves to `src/components/aui` and `--ads-*` tokens become `--aui-*` (#903). Code that imports the old paths or tokens must use the new names.

### Changes

- Tars, a persistent personal representative, accepts responsibilities in conversation and delegates each one to a run in a repository workspace. Tars keeps owning the work across restarts and shows it in its tray and in Fleet with the same attention rows. You can pause, resume, take over and hand back the work by click. Tars can start from the uncommitted changes in your workspace and reorder its queue. It publishes a draft pull request only after you confirm a publish card. When the work waits on you, including a blocked helper, Tars asks you once (#906, #907).
- Running subagents show as compact live monitors in the calling message, and returned answers as expandable result cards with execution details (#901).
- Inline HTML previews accept up to 5,120,000 characters, and workspace `.html`/`.htm` files preview up to 10 MiB (#902).
- Intra-line diff highlights keep changed text readable when the app's theme setting and the rendered theme disagree (#904).
- Conversation find floats in the transcript's upper-right corner without shifting messages. Collapsed traces again show a completion summary and the tool-call count (#899, #900).
- General notifications return to the top center and wrap long text inside the toast. Closed task tabs no longer reopen from delayed pane focus (#897, #898).
- `zod` 4.6.6 and `playwright-core` 1.65.0 address dependency vulnerability findings (#905).

### Upgrade Notes

- The Fleet default-layout migration is removed in 0.32.0. A profile that skipped the releases carrying it and still has the old saved `cards` layout keeps Cards; choose Tree in Fleet View's Board layout to switch.
- The AUI rename spacing-baseline migration remains until 0.33.0.

### References

- [PR #897](https://github.com/sendbird/stave/pull/897), [PR #898](https://github.com/sendbird/stave/pull/898), [PR #899](https://github.com/sendbird/stave/pull/899), [PR #900](https://github.com/sendbird/stave/pull/900), [PR #901](https://github.com/sendbird/stave/pull/901), [PR #902](https://github.com/sendbird/stave/pull/902), [PR #903](https://github.com/sendbird/stave/pull/903), [PR #904](https://github.com/sendbird/stave/pull/904), [PR #905](https://github.com/sendbird/stave/pull/905), [PR #906](https://github.com/sendbird/stave/pull/906), [PR #907](https://github.com/sendbird/stave/pull/907)

## [0.31.0](https://github.com/sendbird/stave/compare/v0.30.0...v0.31.0) (2026-11-04)

This minor release includes all eight merged changes since 0.30.0.

### Changes

- Find loaded conversation text and retained terminal output, move between matches, and use Back/Forward across global views. F6 region navigation and a skip link improve keyboard access.
- Editor save conflicts preserve the original revision and offer Compare, Keep mine, or Reload from disk. Chat and Review diffs follow the diff display setting and collapse unchanged lines.
- Thinking bodies render Markdown, live trace headers show current work, and compact tool copy controls confirm success. Replies render Markdown while streaming, reuse completed blocks, and highlight code when its block finishes. Plain code fences use the surrounding text color, and the composer follows the reader's text size.
- Conversations mark provider, model, or effort changes between replies and group consecutive user messages with one delivery note.
- Context compaction shows elapsed time while active. Wide composers show used / limit tokens; narrow composers retain percentages with full accessible counts.
- Global headers, empty states, search and Settings controls share consistent reading and navigation behavior. The default workspace label and branch stay on one sidebar line; both user-guide sources are updated.
- Electron advances to 44.10.1 with the certificate-blocking security fix. Layout tests resolve their harness imports without depending on retained browser resource timings.

### Upgrade Notes

- The scheduled retired connector-host migration is removed in 0.31.0. Upgrades that skip the releases carrying it no longer rewrite saved connector settings or vault pairings for the retired host. If a pairing still uses that host, disconnect and pair again with the current Atelier URL in Settings.
- The Fleet default-layout migration remains until 0.32.0.
- Conversation search covers loaded message text, excluding tools and thinking; load older messages before searching them. Terminal search covers its retained buffer.

### References

- [PR #888](https://github.com/sendbird/stave/pull/888), [PR #889](https://github.com/sendbird/stave/pull/889), [PR #890](https://github.com/sendbird/stave/pull/890), [PR #891](https://github.com/sendbird/stave/pull/891), [PR #892](https://github.com/sendbird/stave/pull/892), [PR #893](https://github.com/sendbird/stave/pull/893), [PR #894](https://github.com/sendbird/stave/pull/894), [PR #895](https://github.com/sendbird/stave/pull/895)

## [0.30.0](https://github.com/sendbird/stave/compare/v0.29.2...v0.30.0) (2026-11-03)

This minor release includes all seven merged changes since 0.29.2.

### Changes

- Fleet opens as an agent tree with task and subagent status, cost, elapsed time and keyboard navigation. Cards and Table remain available; saved Cards layouts move to Tree once.
- Agent surfaces share approval, status, plan and selection controls. Model and macro pickers offer visible search, approval requests show their deadlines and requesting subagent, and active run time excludes pauses and user waits. Trusted rules do not auto-approve guardrail or outside-workspace access requests.
- Conversations show subagent results, failures and questions next to their owning message, link to child tasks, reduce duplicate completed-history text, and hide copy and timestamp controls on Stave-authored stage progress.
- Long traces reuse unchanged rows, defer tool and reasoning bodies until first open, reuse parsed timeline spans on clock ticks, and avoid recalculating unchanged Fleet facts. Opened bodies preserve their state when closed again.
- The landing page shows an animated task walkthrough with light/dark, narrow-screen and reduced-motion states.
- The English and Korean user guide sources include current workflows and linked screenshots.
- Development and build hosts use Node.js 26.13.0 LTS, pinned through the shared Node version file. The Electron runtime is unchanged.

### Upgrade Notes

- The scheduled Background AI and Jira single-switch migrations are removed in 0.30.0. Upgrades that skip 0.28.x and 0.29.x no longer combine the retired switches: pre-PR review uses its Background AI lane switch, inline completion uses its editor switch, and Jira uses Settings > Integrations. If an old secondary switch alone kept one of these off, verify its current switch before use; it may be enabled after a direct upgrade from 0.27.3 or earlier.
- Unopened tool, reasoning and rolled-up group bodies are absent from browser find and printing until first opened.
- The retired connector-host migration remains until 0.31.0; the Fleet default migration remains until 0.32.0.

### Known Limits

- This release does not establish a fix for memory growth in long-running desktop sessions or virtualize fully expanded traces. Packaged upgrades, live provider execution and screen readers require separate validation.

### References

- [PR #880](https://github.com/sendbird/stave/pull/880), [PR #881](https://github.com/sendbird/stave/pull/881), [PR #882](https://github.com/sendbird/stave/pull/882), [PR #883](https://github.com/sendbird/stave/pull/883), [PR #884](https://github.com/sendbird/stave/pull/884), [PR #885](https://github.com/sendbird/stave/pull/885), [PR #886](https://github.com/sendbird/stave/pull/886)

## [0.29.2](https://github.com/sendbird/stave/compare/v0.29.1...v0.29.2) (2026-11-02)

This patch release ships the one change merged since 0.29.1 (PR #878): sidebar fixes for the active workspace, its hover preview, and where a running task's progress shows.

### Changes

- Sidebar: the active workspace and its open tasks read as one selection, in the repository tree and the Work queue. A light wash sits under the row and its tasks, with the workspace row a step deeper on top, so the tasks belong to the selection and still sit below its title.
- Sidebar: a running task's progress moves from the workspace row to the task's own row. In Expanded rows, the step and to-do count sit under the task title, and the run time has its own slot under the status mark (`1m`, `24s`) so it no longer truncates first. Each running task shows its own step, and the workspace row keeps its title alone. Compact rows stay one line.
- Sidebar: task rows under a workspace step in 12px instead of 20px, so titles and progress keep more width.
- Sidebar: a workspace row's hover preview opens past the row's count and `⋮` menu instead of covering them.

### Upgrade Notes

- No data migration or settings reset is required. No temporary migration expires in 0.29.2; the next removals are scheduled for 0.30.0 and 0.31.0.

### Known Limits

- Release validation does not exercise packaged upgrades, live provider runs or screen readers.

### References

- [PR #878](https://github.com/sendbird/stave/pull/878)

## [0.29.1](https://github.com/sendbird/stave/compare/v0.29.0...v0.29.1) (2026-11-02)

This patch release includes all seven merged changes since 0.29.0 (PRs #870–#876). The requested patch version is retained although three PRs add UI features.

### Changes

- Tasks: put the current plan and stages first in Progress, with Decisions before team activity. Show the current plan step above the composer and expand the plan and activity through one toggle, without listing steps twice.
- Task presets: show the model and effective Effort in Settings, launch menus, tooltips and keyboard shortcuts, and refresh these descriptions when model metadata changes.
- Usage: give the quota reset date its own prominent row, with the countdown and elapsed-window text as secondary context.
- Workspaces: new workspaces and Continue here branches no longer track `origin/main`. Run reports require a same-name upstream before calling a branch pushed, and cleanup detects commits not present on any remote even without an upstream.
- Agent runs: preserve the assignment after an initial start fails, show linked first-stage continuations as stage cards, and wait for workspace run hydration before sending a stage reply while preserving drafts.
- Routing: keep quality-first primary implementation and review at the Standard model tier or above across adaptive selection, budget pressure, replay and host-admitted replies; explicit model pins remain authoritative.
- Sidebar: hide redundant branches on named workspaces, align tooltip shortcuts to the content edge, show a quiet running-task count, and reserve room for the row menu so it does not cover the title.

### Upgrade Notes

- Existing workspace branches keep their saved upstream. If a workspace still tracks `origin/main`, run `git branch --unset-upstream` there or push its own branch with `git push -u origin <branch>`.
- No data migration or settings reset is required. No temporary migration expires in 0.29.1; the next removals are scheduled for 0.30.0 and 0.31.0.
- An automatic route can fail if the admitted catalog and pinned effort cannot satisfy its minimum model tier; explicit model pins still bypass Auto.

### Known Limits

- Release validation does not exercise packaged upgrades, live provider steering or screen readers.

### References

- [PR #870](https://github.com/sendbird/stave/pull/870), [PR #871](https://github.com/sendbird/stave/pull/871), [PR #872](https://github.com/sendbird/stave/pull/872), [PR #873](https://github.com/sendbird/stave/pull/873), [PR #874](https://github.com/sendbird/stave/pull/874), [PR #875](https://github.com/sendbird/stave/pull/875), [PR #876](https://github.com/sendbird/stave/pull/876)

## [0.29.0](https://github.com/sendbird/stave/compare/v0.28.4...v0.29.0) (2026-11-01)

This minor release includes all seven merged changes since 0.28.4 (PRs #862–#868).

### Changes

- Agents: add Supervisor, an Auto main agent that plans, delegates and verifies work with a shared 60-turn team budget. Run context includes cached account usage for both providers, with unknown and model-specific limits kept separate.
- Delegation: refuse a model's new helper or retry on an exhausted account or model window, and on a critical account when the other provider has room. Unknown usage does not refuse work; an explicit user request can override the check.
- Editor: open HTML files in a sandboxed preview with a source toggle, remember each tab's mode, and support saving while the preview has focus. Tab activation restores the selected tab's own view.
- Settings: group sections into searchable pages and tabs, show optional providers when set up, preserve saved choices and deep links, and fold expert controls into Advanced.
- UI: tighten layout and density, align transcript and composer edges, stabilize tool-group expansion, and use shared motion tokens for touched controls.
- Agent runs: show later stages as expandable stage cards. Under When behavior changes, verified unchanged work can finish without Review and Fix; Always and sign-off requirements still require review.
- Runtime: restore Lens zoom shortcuts and pinch zoom, keep Auto replies on the active run's admitted provider, and resolve supervision models from matching-provider history.

### Upgrade Notes

- Remove the expired `agent-run-adaptive-draft-key` migration. A turn still queued from 0.27.0 with `agentRunAdaptive` is no longer converted and fails the strict queued-turn schema. Upgrade through 0.28.x and save queued work before moving an old profile directly to 0.29.0.
- Existing workflows without `skipIfWorkUnchanged` retain their saved review sequence. Existing malformed run policies are not rewritten; restart an affected run if necessary.
- The remaining temporary migrations expire in 0.30.0 and 0.31.0.

### Known Limits

- Release validation does not exercise packaged upgrades, live Supervisor/provider accounts, optional CLI availability or hardware pinch gestures.

### References

- [PR #862](https://github.com/sendbird/stave/pull/862), [PR #863](https://github.com/sendbird/stave/pull/863), [PR #864](https://github.com/sendbird/stave/pull/864), [PR #865](https://github.com/sendbird/stave/pull/865), [PR #866](https://github.com/sendbird/stave/pull/866), [PR #867](https://github.com/sendbird/stave/pull/867), [PR #868](https://github.com/sendbird/stave/pull/868)

## [0.28.4](https://github.com/sendbird/stave/compare/v0.28.3...v0.28.4) (2026-10-31)

This patch release includes all six merged changes since 0.28.3 (PRs #855–#860). It moves the Atelier connectors to Atelier's new hosts, lets Claude plugin MCP servers read tokens from the shell profile, records provider safety reviews, groups usage accounts by provider, and fixes icon and row alignment. The requested patch version is retained although two changes add features.

### Changes

- Atelier: the Crane and Atelier connectors talk to `https://api.atelier.sdix.io`, while links and settings keep the UI host `https://atelier.sdix.io`. A saved connector setting or pairing on the retired `atelier.delight-tools.ai` host is read as the new host without re-pairing.
- MCP: a variable that an enabled Claude plugin's MCP server references (for example `Authorization: Bearer ${ATELIER_MCP_TOKEN}`) is read from the login shell and passed to Claude, so plugin servers that authenticate with a token from `~/.zshrc` connect inside Stave. Settings > MCP refresh re-reads shell variables without restarting Stave, and a Codex App Server started with an old value restarts. Server-less runs (read-only prompts, inline completion, probes, usage capture, session workers, login) receive no MCP variables.
- MCP: env references in Claude MCP `url`, `command` and `args` and the `${VAR:-default}` form are recognised. Plugin MCP files are read only when the plugin is enabled for the workspace, and a file whose canonical path leaves the plugin is skipped.
- Providers: Codex native safety-review decisions are recorded with turn-scoped identities and existing approval tool names, without raw command or rationale content. Claude effective permission-mode changes and context category and provenance metadata are kept, and unanswered-question annotations are negotiated per Claude session.
- Approvals: translated decision labels and timestamps refresh when the display language changes.
- Usage: each provider's subscription accounts stay together, with a labelled API connections section in English and Korean.
- UI: icon and text alignment is fixed in return summaries, agent-run criteria, attached-review labels, issue rows and command-palette rows, and a layout contract with a spacing ratchet and a Chromium layout check guards against regressions. Task activity, agent, source-control and PR review rows use control corners, delegated agent rows drop the nested rail, and the agent-tree hover no longer sticks after a touch tap.

### Upgrade Notes

- Saved Atelier connector settings and pairings on `atelier.delight-tools.ai` are converted when read by the temporary migration `atelier-retired-host`, which is removed in 0.31.0.
- No registered temporary migration expires in 0.28.4; `agent-run-adaptive-draft-key` must be removed before 0.29.0. No data migration or settings reset is required.
- Stave now forwards to Claude any shell variable that an enabled plugin's MCP config names, matching what Claude Code receives in a terminal. Disabled plugins and plugins installed for other projects are not read.

### Known Limits

- Release validation does not include Electron e2e, a packaged upgrade from 0.28.3, or live provider, Atelier connector or plugin MCP sessions.
- Codex plugins, marketplace-inline `mcpServers` without a plugin manifest, `.mcpb`/`.dxt` bundles and plugins enabled only by `defaultEnabled` are not scanned for MCP variables.

### References

- [PR #855](https://github.com/sendbird/stave/pull/855), [PR #856](https://github.com/sendbird/stave/pull/856), [PR #857](https://github.com/sendbird/stave/pull/857), [PR #858](https://github.com/sendbird/stave/pull/858), [PR #859](https://github.com/sendbird/stave/pull/859), [PR #860](https://github.com/sendbird/stave/pull/860)

## [0.28.3](https://github.com/sendbird/stave/compare/v0.28.2...v0.28.3) (2026-10-28)

This patch release includes all four merged changes since 0.28.2 (PRs #850–#853). It refines browser access, side questions, selection colors and progress indicators. The requested patch version is retained; the browser default change is described below.

### Changes

- Automatic browser access tries workspace pages in Lens first and can retry a blocked read once in Chrome. Settings adds a separate opt-in for connecting Chrome at turn start for listed hosts, with English and Korean copy.
- Side question stays beside Attach and Send in every composer layout, including while a turn runs, and cannot be hidden or moved to overflow. Its conversation panel opens above the composer's right edge. Review keeps the keyboard shortcut and command palette entry instead of a duplicate scope-bar button.
- Selected settings descriptions inherit their surface foreground, and neutral icon plates retain their own text color across themes.
- The run line and activity header distinguish thinking, tools, parallel work and subagents. Pending approvals and questions show still glyphs; lists and cards use a turning ring that settles under reduced motion. Subagent progress retains tool names so blocking helper waits keep their waiting label and mark.
- The main app surface meets the topbar with a square top-left corner on large screens.

### Upgrade Notes

- In Automatic mode, connecting Chrome in advance for listed hosts is now off by default, including for existing profiles without the new setting. Enable it in Settings > Mentions to restore early host activation. Saved host lists, Always mode and explicit @web access are preserved; unattended and secondary analysis remain blocked.
- No registered temporary migration expires in 0.28.3; `agent-run-adaptive-draft-key` must be removed before 0.29.0. No data migration or settings reset is required.

### Known Limits

- Release validation does not include Electron e2e, a packaged upgrade from 0.28.2, or live provider/browser-extension sessions.

### References

- [PR #850](https://github.com/sendbird/stave/pull/850), [PR #851](https://github.com/sendbird/stave/pull/851), [PR #852](https://github.com/sendbird/stave/pull/852), [PR #853](https://github.com/sendbird/stave/pull/853)

## [0.28.2](https://github.com/sendbird/stave/compare/v0.28.1...v0.28.2) (2026-10-28)

This patch release includes all 21 merged changes since 0.28.1 (PRs #828–#834 and #836–#849). It improves task recovery, approvals, attention and progress, adds GPT-6.1 Terra, and refines the composer, usage and Lens surfaces. The existing patch version is retained on request; the automatic model-selection update is described below.

### Features

- GPT-6.1 Terra replaces GPT-5.6 Terra on the balanced Codex rung, in the picker and Auto routing. If the installed runtime or account cannot use it, thread startup retries once with GPT-5.6 Terra.
- Sending a message while a running turn waits for approvals declines the pending approvals, then steers the message into that turn or queues it for the next turn when steering is unavailable. A failed decline or a draft edited during the wait preserves the draft. Blocking questions keep their existing response flow.
- The composer adds configurable effort shortcuts, clearer question options and a scroll button that names waiting approvals, questions or responses. Command palette search suggests theme, appearance and repository task options, and the open task announces status changes to screen readers.
- Running work uses a shared indicator with the latest step, to-do count and elapsed time. Stalled work has a still warning mark; blocking helper waits have their own state. Fleet and notifications offer bulk outcome reads, explicit review, snooze and restoration; task attention links to the current request, turn, stage or recovery action.
- Renderer startup or render failures show a recovery screen with reload and redacted error details. A failed lazy chunk gets at most one automatic reload per window session, preventing reload loops.
- AI usage opens on Quota, shows time until reset and the limit reached first, and estimates pace only for supported Claude windows with recent readings. Transcript text defaults to 16px for new profiles, the composer rests at two lines, and question controls, selection states, hit areas and typography are more consistent.
- Lens gains Full view and a responsive toolbar. The pane header has a Conversation | Review switch, with Side question in the composer and Review scope bar. Settings > Mentions groups prompt mentions and offers opt-in Always browser access for interactive Claude and Codex turns; unattended and secondary runs remain blocked.

### Fixes

- Workspace transitions keep turn completions that arrive during an awaited operation. Shared persistence writes take the write lock before reading, and a host turn does not start unless its prompt is saved, keeping the prompt above its reply.
- Reopened archived tasks and restored task panes load their saved conversation, including when resident message counts are stale. Adding a thirteenth repository no longer silently removes the oldest repository.
- Code blocks follow light, dark and custom themes, with syntax contrast adjusted to at least 4.5:1 on built-in code surfaces. Theme changes repaint cached highlighting without highlighting again.
- Fleet ignores streaming diagnostics and superseded outcomes, preserves unanswered waiting states and unresolved expiries across restart, and keeps acknowledged failures available without repeating urgent alerts. Review and snooze Undo preserve concurrent changes.
- The Welcome back card repeats and truncates less. Vite is updated to 8.3.3 for [GHSA-587h-7wmj-h5pm](https://github.com/advisories/GHSA-587h-7wmj-h5pm) (SECURE-5315), an editor command injection affecting Windows development servers.

### Upgrade Notes

- Settings model migration v7 moves a saved GPT-5.6 Terra composer default, shortcut or task preset to GPT-6.1 Terra while preserving effort; default preset labels follow the model. Stored Auto allow lists also move to the successor. Explicit pins in Agents, macros, automations and run policies remain unchanged.
- Existing saved text sizes remain unchanged, including the previous 18px default. Browser Always mode defaults off; an existing browser fallback opt-out still reads as Only with @web. No setting reset is required.
- No registered temporary migration expires in 0.28.2; `agent-run-adaptive-draft-key` must be removed before 0.29.0.

### Known Limits

- Release validation does not include the Electron e2e suite, a packaged upgrade from 0.28.1, or live provider/browser-extension sessions. Existing transcripts already saved out of order are not repaired.

### References

- [PR #828](https://github.com/sendbird/stave/pull/828), [PR #829](https://github.com/sendbird/stave/pull/829), [PR #830](https://github.com/sendbird/stave/pull/830), [PR #831](https://github.com/sendbird/stave/pull/831), [PR #832](https://github.com/sendbird/stave/pull/832), [PR #833](https://github.com/sendbird/stave/pull/833), [PR #834](https://github.com/sendbird/stave/pull/834), [PR #836](https://github.com/sendbird/stave/pull/836), [PR #837](https://github.com/sendbird/stave/pull/837), [PR #838](https://github.com/sendbird/stave/pull/838), [PR #839](https://github.com/sendbird/stave/pull/839), [PR #840](https://github.com/sendbird/stave/pull/840), [PR #841](https://github.com/sendbird/stave/pull/841), [PR #842](https://github.com/sendbird/stave/pull/842), [PR #843](https://github.com/sendbird/stave/pull/843), [PR #844](https://github.com/sendbird/stave/pull/844), [PR #845](https://github.com/sendbird/stave/pull/845), [PR #846](https://github.com/sendbird/stave/pull/846), [PR #847](https://github.com/sendbird/stave/pull/847), [PR #848](https://github.com/sendbird/stave/pull/848), [PR #849](https://github.com/sendbird/stave/pull/849)

## [0.28.1](https://github.com/sendbird/stave/compare/v0.28.0...v0.28.1) (2026-10-25)

This patch release refines surfaces that shipped in 0.28.0: side questions keep a thread, Review's code view is highlighted and usable at any pane width, the agent run notice becomes one composer line, the Welcome back card leads with one action, and helpers draw shared team turns as they work. It also raises small text to 12px and 4.5:1 contrast and fixes two agent run defects. Its five `feat:` changes refine existing surfaces with no new data format or setting that needs migration, so it ships as a patch.

### Features

- Side questions keep a thread of up to 20 per task in memory; a follow-up sends the three newest answered questions as context. Answers read at the panel's 14px body size and can be copied, retried in place or cleared, and the empty state offers starter questions.
- Review's code view is syntax highlighted, collapses unchanged runs to three lines of context, pins the file header, and scrolls instead of clipping at or below the 980px stacked breakpoint. The shared diff viewer trims the common head and tail before comparing, so a one-line edit to a 10,000-line file takes about 2 ms instead of 804 ms.
- The notice before a send that starts an agent run is one composer shelf line (agent, permission, check-in, turn cap) with Details on demand; "Edits without asking" is shown in the warning color.
- The Welcome back card leads with one status line, using the shared state mark, and one action named for what it does (Show request, Review outputs, See what failed and others). Empty fact rows are left out and long text wraps to two lines.
- A supervised helper holds only its first two team turns and draws later turns from the shared budget as it starts them, so several helpers can work at once within the default 30 turns. A person's reply in the main run no longer spends a shared turn, and the Team turns warning follows spent turns.

### Fixes

- Small informational text moves from 11px to the 12px caption step and to at least 4.5:1 contrast without changing row, card or chip heights.
- Starting an agent run no longer switches the right rail to the Task panel; the composer shelf's panel button opens it.
- A user turn on the lead task that ended failed with no output (for example a reply refused at admission) no longer makes the run continue its stage, resume an expired wait or count as a user reply.
- A helper's turns, replies included, never exceed its own max turns; a helper at its cap ends with `turn-cap-reached` so its parent reads a finished child.

### Upgrade Notes

- No data migration, setting reset or dependency change. No registered temporary migration expires in this release; `agent-run-adaptive-draft-key` must be removed before 0.29.0.

### Known Limits

- The Electron e2e suite and a packaged desktop upgrade from 0.28.0 were not run for this release. Live multi-helper agent runs were not exercised in a rebuilt app.

### References

- [PR #819](https://github.com/sendbird/stave/pull/819), [PR #820](https://github.com/sendbird/stave/pull/820), [PR #821](https://github.com/sendbird/stave/pull/821), [PR #822](https://github.com/sendbird/stave/pull/822), [PR #823](https://github.com/sendbird/stave/pull/823), [PR #824](https://github.com/sendbird/stave/pull/824), [PR #825](https://github.com/sendbird/stave/pull/825), [PR #826](https://github.com/sendbird/stave/pull/826)
## [0.28.0](https://github.com/sendbird/stave/compare/v0.27.4...v0.28.0) (2026-10-24)

This minor release makes Review the one place to check an agent's work, lets Fleet answer approvals and short questions in place, carries a task across restarts, provider switches and time away, and draws agent states, tones and provider marks one way. It also keeps stale renderer state from overwriting transcripts, ends Claude turns held open only by background shells, runs background text turns without tools, and removes six temporary migrations that expired in 0.28.0.

### Features

- Review is a task-level switch in each pane header (`Option+Cmd+R` / `Alt+Ctrl+R`) with Turn, Stage, Branch and Uncommitted scopes. Stage checks pick their action scripts with "All must pass / Any one passes", Lens "Confirmed fixed" and "Needs re-check" records are kept with the page and image, and Ask for changes, Send comments and Sign off return the task to its conversation. While the task runs or waits, a line over Review offers Show conversation, Stop or Respond in conversation.
- Side questions open from the pane header, the command palette or `Cmd/Ctrl+K` `Q`, run as one-off read-only queries to the task's provider, and stay open over Review. A finished turn's changed-files card offers Review on that turn.
- Fleet answers approvals and short questions in the row (A allows once, D denies, 1–9 picks an option), shares one attention snapshot and inbox with notifications, uses one approval card everywhere, and never shows "All clear" after a failed read.
- A task carries across restarts, provider switches and time away: Activity's Turn picker rebuilds earlier turns from saved messages plus a capped per-turn digest, a Handoff tab keeps an editable per-task handoff record that a provider switch passes on, the command palette searches tasks across all repositories, and a schedule can target an existing workspace.
- Agent Runs show whether a waiting run is still alive (minutes waited, the host's last check, PR read failures with the next retry, delegated work that finished without a resume), state only the approvals Codex confirmed for the run's current turn, and say how many of a stage's Stave checks passed.
- Agent states use six theme-derived state colors and one `StateMark` across Fleet, the inbox, run badges, stages and the sidebar; one tone vocabulary and one provider registry (`ProviderMark`) replace per-surface definitions. Compact density and high contrast reach the design system, the top bar and right rail are grouped and keyboard navigable, the Task panel names the task it shows, and stuck subagents are listed first.
- The Information panel's Documents list reaches every document, with search beyond the ten most recent. Diff review comments can be sent per file or with `Cmd/Ctrl+Alt+Enter` and stay marked as sent, and Show in conversation pages older messages in to reach an activity step.

### Fixes

- Stale renderer state no longer overwrites transcripts: the message upsert refuses a write that reuses another message's id or shortens a finished reply, approval and question states only move forward, and switching workspaces reloads a task whose cached session is behind the persisted one.
- Claude turns end 5 seconds after the last `result` when the CLI holds the stream open only for background shells or monitors, instead of waiting for the shell to exit.
- Background text turns (turn summary, agent drafts, instruction suggestions) and Claude inline completion run with no tools on both providers through the new `toolsDisabled` runtime option.
- Optional provider runtimes stay hidden until account capacity is confirmed, and authentication state is kept when access cannot be verified.
- Review comments written during a send are kept and not sent twice, viewing a task acknowledges only its latest result, a queued message being edited is held from dispatch, and unsaved Information notes survive panel and workspace switches. Failed reads of plans, notifications, schedule runs, branches and documents show the failure with Retry instead of an empty state.
- Icon buttons and shell landmarks are named, toggles report `aria-pressed`, Schedules wording is consistent in English and Korean, link parsers tolerate malformed percent escapes, and the active pane surface is synced when its tab is missing.

### Refactors and Chores

- About 1,500 lines of expired migration code and tests are removed; the built renderer always loads from `stave-app://renderer`, with no `file://` fallback.
- ADS `AsyncBoundary`, `Banner`, `LoadingSurface` and `Toolbar` are installed from the ADS source bundle, shared time, token and cost formatters live in `src/i18n/format.ts`, and transcript page merging moves out of `app.store.ts` into `src/store/task-message-merge.ts`.

### Upgrade Notes

- Temporary migrations `auto-routing-profile-v6`, `renderer-origin-storage`, `plan-mode-removal`, `auxiliary-inference-shared-default`, `auto-routing-v1-settings-keys` and `results-surface-to-agents-tab` reached `removeInVersion` 0.28.0 and are removed. A profile that upgrades straight to 0.28.0 without opening a release that carried them (last opened with 0.26.4 or earlier for `auto-routing-profile-v6`, 0.25.2 or earlier for the others) no longer has that data converted: its renderer localStorage is not copied from `file://` (settings, drafts and UI preferences start empty), automations still saved in plan mode fail to parse and the automation list starts empty, a draft still in plan mode falls back to defaults, Claude settings or a recorded delegation policy still in plan mode are no longer rewritten (such a delegation policy fails to load), a non-default Utility AI or pre-PR review provider runs on the shared default, a host routing copy with v1 Stave Auto keys fails to parse until the renderer syncs settings, a custom routing table copied from the version 5 starter keeps explicit tiers and efforts on its level rules, and Agent performance left open reopens on the workspace.
- SQLite gains the expand-only `turns.digest_json` column and `task_handoff_records` table. `agent-run-adaptive-draft-key` (remove in 0.29.0), `aux-lane-single-switch` and `jira-single-switch` (remove in 0.30.0) remain registered.

### Known Limits

- A packaged desktop upgrade from 0.27.4 and the Electron e2e suite (including the trimmed `renderer-origin.electron.e2e.ts`) were not run for this release. Live provider turns, Fleet in-row answers and cross-restart turn history were not exercised in a rebuilt app.

### References

- [PR #796](https://github.com/sendbird/stave/pull/796), [PR #797](https://github.com/sendbird/stave/pull/797), [PR #798](https://github.com/sendbird/stave/pull/798), [PR #799](https://github.com/sendbird/stave/pull/799), [PR #800](https://github.com/sendbird/stave/pull/800), [PR #801](https://github.com/sendbird/stave/pull/801), [PR #802](https://github.com/sendbird/stave/pull/802), [PR #803](https://github.com/sendbird/stave/pull/803), [PR #804](https://github.com/sendbird/stave/pull/804), [PR #805](https://github.com/sendbird/stave/pull/805), [PR #806](https://github.com/sendbird/stave/pull/806), [PR #807](https://github.com/sendbird/stave/pull/807), [PR #808](https://github.com/sendbird/stave/pull/808), [PR #809](https://github.com/sendbird/stave/pull/809), [PR #810](https://github.com/sendbird/stave/pull/810), [PR #811](https://github.com/sendbird/stave/pull/811), [PR #812](https://github.com/sendbird/stave/pull/812), [PR #813](https://github.com/sendbird/stave/pull/813), [PR #814](https://github.com/sendbird/stave/pull/814), [PR #815](https://github.com/sendbird/stave/pull/815), [PR #816](https://github.com/sendbird/stave/pull/816), [PR #817](https://github.com/sendbird/stave/pull/817)
## [0.27.4](https://github.com/sendbird/stave/compare/v0.27.3...v0.27.4) (2026-10-18)

This patch release stops long-running sessions from accumulating memory, hardens Agent Run review and verification, keeps usage-limit auto-resume armed through failed reads, shows question replies as the user's own answer, fixes design-system and accessibility defects, and patches runtime dependency advisories. It contains no `feat:` commits, so it stays a patch; note the agent-facing Local MCP tool consolidation under Upgrade Notes.

### Fixes

- Long sessions stay bounded: language servers time out and clean up replaced sessions, ESLint workers stop when idle (at most three), per-run, highlight, Lens log, workspace file and transcript caches are capped or released, hidden Monaco editors unmount while keeping their models, and per-task, per-workspace, Lens, compare-history, steer-route and provider-stream state is released when its owner goes away. PTY output no longer queues behind an unbounded promise chain.
- Persisted settings writes are skipped when nothing changed and debounced, with synchronous flushes on unload and quit; a failed write at quit is reported and kept pending.
- Agent Runs skip the final repair turn only when independent review passes with all required checks and sign-offs, stop admitting work immediately after pause, takeover, cancellation or shutdown, bind verification to admitted script definitions, and recheck inherited evidence before remote writes and after commit hooks.
- Usage-limit auto-resume stays armed when the account's usage cannot be read (for example after waking without network) and retries after 5, 10, 20 and then at most 30 minutes.
- Answers to an AI question show only the user's answer in the chat bubble; the original question and answer are kept in a collapsed, accessible row across queued turns, steering, failed-send recovery, history and Agent Run replies.
- Design-system and accessibility fixes: keyboard-reachable image previews, a shared context chip, layer tokens for stacking, theme-token file icons, a searchable theme list and schedule model picker, an untruncated provider name in the schedule editor, and catalog strings that no longer show `&apos;` literally. The Information panel shows the Jira section when the Jira connector is on, and Jira issues load at startup without opening Settings first.
- `stave_remove_workspace_resource` accepts `crane` resources. i18n toast callbacks and the service link badge follow language changes, and Codex no longer buffers unread agent message text.
- Runtime dependency advisories are resolved through pinned overrides (dompurify, katex, colord, express and MCP SDK transitive packages, hono). `bun audit` drops from 112 to 53 findings; the remainder are build and dev tools only.

### Refactors and Chores

- Unused code is removed, including the legacy agent trace style, terminal session leftovers in the main process and 75 unused renderer exports. The secret vault and Lens credential vault share one OS keychain core with unchanged paths and APIs, and the composer prompt input is split into smaller modules without DOM changes.
- oxlint is adopted (`bun run lint`) and runs with `check:design-system` in `test:ci` and PR checks; unused dependencies (`next-themes`, `@electron-toolkit/preload`, `@electron-toolkit/utils`, `react-diff-viewer-continued`, `eslint-plugin-react-hooks`) are removed.

### Upgrade Notes

- Agent-facing Local MCP tools `stave_add_workspace_jira_issue`, `_crane_issue`, `_confluence_page`, `_storybook_resource`, `_slack_thread`, `_figma_resource` and `_amplify_link` are removed. Use `stave_add_workspace_resource` with `kind`; its result is now wrapped in `result` with `resource` and `kind`. Saved workflow instructions that name the old tools are not rewritten.
- Pre-PR review now uses only its Background AI lane switch, inline completion uses only `editorAiCompletions`, and Jira uses only `jiraConnector.enabled`. Temporary migrations `aux-lane-single-switch` and `jira-single-switch` (remove in 0.30.0) carry the previous combined settings forward. No registered temporary migration expires in this release.

### Known Limits

- Memory changes were not measured with heap snapshots, and Monaco remount, multi-window persistence and host crash recovery were not exercised in a running app. Live provider turns, laptop sleep/wake and a packaged desktop upgrade were not exercised.

### References

- [PR #782](https://github.com/sendbird/stave/pull/782), [PR #783](https://github.com/sendbird/stave/pull/783), [PR #784](https://github.com/sendbird/stave/pull/784), [PR #785](https://github.com/sendbird/stave/pull/785), [PR #786](https://github.com/sendbird/stave/pull/786), [PR #787](https://github.com/sendbird/stave/pull/787), [PR #789](https://github.com/sendbird/stave/pull/789), [PR #790](https://github.com/sendbird/stave/pull/790), [PR #791](https://github.com/sendbird/stave/pull/791), [PR #792](https://github.com/sendbird/stave/pull/792), [PR #793](https://github.com/sendbird/stave/pull/793), [PR #794](https://github.com/sendbird/stave/pull/794)
## [0.27.3](https://github.com/sendbird/stave/compare/v0.27.2...v0.27.3) (2026-10-16)

This patch release improves model and account selection, makes routing decisions easier to understand, gives Agent Runs clearer controls, and keeps conclusions in task replies.

### Features and Fixes

- The composer keeps each runtime's sign-in models beside its API connections. Choosing a connection model selects that account; choosing a runtime model returns to the sign-in account remembered for the current session (System default after a restart). Agents and queued messages resolve models on the selected account.
- The status bar shows the balance and total spend for a selected Vercel AI Gateway connection. If the balance cannot be read, Stave reports that state instead of showing a guessed amount; the API key stays in the main process.
- Route details show recorded decision models, timing, gateway failure reasons and costs. Agent Run progress also shows its route and resource decisions, while delegated task rows show the model that ran.
- Agent Run transcripts separate the user's message from Stave's compiled prompt. The prompt can be expanded, read as Markdown and copied; instruction-only follow-ups no longer create an empty user bubble.
- Task replies keep their conclusions and recommended actions in chat. Plan documents are used for analysis only when the user asks for a document they can revise.
- Agent Runs honor explicit model and effort choices, and capability step-ups can take effect without the discretionary-change cooldown. Provider, account, start pins and the eligible model catalog continue to constrain routing.

### Upgrade Notes

- No data migration, setting reset or dependency change. No registered temporary migration expires in this release.

### Known Limits

- The gateway balance was not checked in the app with a live key, and a packaged desktop upgrade was not exercised. Agent Run prompt and route changes were not verified in a live rebuilt app.

### References

- [PR #775](https://github.com/sendbird/stave/pull/775), [PR #776](https://github.com/sendbird/stave/pull/776), [PR #777](https://github.com/sendbird/stave/pull/777), [PR #778](https://github.com/sendbird/stave/pull/778), [PR #779](https://github.com/sendbird/stave/pull/779), [PR #780](https://github.com/sendbird/stave/pull/780)
## [0.27.2](https://github.com/sendbird/stave/compare/v0.27.1...v0.27.2) (2026-10-16)

This patch release polishes the interface: clearer Agent run limits, auto-routing settings, conversation times and question cards, plus layout fixes for panes and inline pages. It ships four `feat:` changes that are UI refinements with no new provider, data format or setting that needs migration, so it stays a patch.

### Features and Fixes

- Agent Runs show the shared team turn budget as a compact meter with used, reserved and available turns; helper limits, model policy and accounting details open on demand. English and Korean labels are included.
- Auto-routing settings are easier to follow: the API connection and decision model pickers search inside their dropdowns, the active model and fallback order are visible, controls follow the routing flow, budget thresholds are disabled while the guard is off, and rule resets confirm their full scope. The same picker is used for Agent decision-model overrides.
- Conversations are grouped by date, the persistent time in the task header is gone, and precise message times appear on hover or focus and can be pinned by click or touch.
- The Ask User Question card puts the question first, lists choices as a compact numbered list, walks through multi-question requests one at a time, adds keyboard selection and navigation shortcuts, and marks a choice as recommended only when it is explicitly marked.
- Inline HTML and MCP App pages get a caption, a framed canvas and a default body inset. Expanded views stay below the title bar and above pane dividers, and the window cannot be dragged across the overlay. The inline-render tool description now tells agents not to add their own outer card, border or title.
- The divider between a Lens panel and neighboring workspace panes is visible again, in light and dark themes.

### Upgrade Notes

- No data migration, setting reset or dependency change. No registered temporary migration expires in this release.
- Inline HTML pages that already add their own outer padding may show extra space, because rendered pages now get a default 16-24px body inset; set body padding to `0` to remove it.

### Known Limits

- The expanded inline-render layout was not smoke-tested in a packaged window with native controls, and the two PR-level Electron runs for the Lens dividers and the question card did not reach their assertions in preparation environments (see the release PR for details). A packaged desktop upgrade was not exercised.

### References

- [PR #768](https://github.com/sendbird/stave/pull/768), [PR #769](https://github.com/sendbird/stave/pull/769), [PR #770](https://github.com/sendbird/stave/pull/770), [PR #771](https://github.com/sendbird/stave/pull/771), [PR #772](https://github.com/sendbird/stave/pull/772), [PR #773](https://github.com/sendbird/stave/pull/773)

## [0.27.1](https://github.com/sendbird/stave/compare/v0.27.0...v0.27.1) (2026-10-15)

This patch release improves Agent run reliability and review, adds account setup and agent customization, and fixes provider networking and large-response handling.

### Features and Fixes

- Agent runs use shared turn and helper limits, retry transient provider failures, explain delegated work more clearly, and can review code changes before finishing.
- Settings adds an Accounts area with provider setup guidance, API connection checks, and shortcuts to resolve sign-in or account issues.
- Agents can use searchable icons and built-in appearances; assignment lists and run plans show clearer progress.
- Claude sessions no longer inherit plan-tool flags from the launching shell. Codex and ACP can handle larger responses, and main-process HTTPS requests can use OS certificate authorities.
- Task history and conversations show saved local dates and times for tasks and messages.
- Agent Runs now explain verified workspace checks more clearly and preserve unmet review criteria for the next stage; the Route activity line is aligned with neighboring activity rows.

### Known Limits

- Live account switching, provider failure recovery, the new review workflow, and a packaged desktop upgrade were not exercised end to end during this release preparation. PR-level tests include real Codex Agent runs, focused Electron coverage, and rendered UI checks.

### References

- [PR #754](https://github.com/sendbird/stave/pull/754), [PR #755](https://github.com/sendbird/stave/pull/755), [PR #756](https://github.com/sendbird/stave/pull/756), [PR #757](https://github.com/sendbird/stave/pull/757), [PR #758](https://github.com/sendbird/stave/pull/758), [PR #759](https://github.com/sendbird/stave/pull/759), [PR #760](https://github.com/sendbird/stave/pull/760), [PR #761](https://github.com/sendbird/stave/pull/761), [PR #762](https://github.com/sendbird/stave/pull/762), [PR #763](https://github.com/sendbird/stave/pull/763), [PR #764](https://github.com/sendbird/stave/pull/764), [PR #765](https://github.com/sendbird/stave/pull/765), [PR #766](https://github.com/sendbird/stave/pull/766)

## [0.27.0](https://github.com/sendbird/stave/compare/v0.26.5...v0.27.0) (2026-10-15)

This minor release adds OpenCode as a fifth provider, lets Agent Runs keep going through usage limits, turn caps and waits, requires a host-verified check before a write run completes, and adds Vercel AI Gateway routing with cache-aware model changes.

### Features and Fixes

- OpenCode runs as a fifth provider through `opencode acp`, beside Cursor and Kiro, in task turns and a Standalone CLI tab. OpenCode keeps ownership of authentication; approval presets are enforced inside OpenCode, and models such as Vercel AI Gateway's GLM, DeepSeek and Gemini can run as first-class turns.
- Agent Runs keep going where it is safe: an Auto agent's run uses the provider's own classifier (Claude auto mode, Codex auto-review), a usage limit pauses the run and resumes at the reset, an opt-in account pool can move it to another subscription account, and `stave_wait_for_event` waits for PR checks, reviews, time or delegated completion without spending turns. One status projection drives every run badge.
- A run that reaches its turn cap halts as **Halted · Limit reached** and **Extend (+10 turns)** continues the same run and session; the cap comes from the agent's `tools.maxTurns` (default 30, ceiling 100). A delegated child run still ends at its cap.
- A write-capable agent's run cannot claim "done" on its own word: when the workspace has an action script, the Work stage carries a required **Workspace checks pass** criterion that the host satisfies by running the script against the final revision (`stave_run_workspace_script`).
- Vercel AI Gateway is an opt-in Routing decision model for Auto and Agent routing (Settings → Auto), with fallback to the native order and then local rules, connection pins and allowlists applied to execution, and safe decision diagnostics. Auto keeps the current model while the provider prompt cache is warm and defers a step up or a budget-driven step down to the next boundary; failover, pins and safety escalation still switch immediately.
- Turns show the account they ran on: an inline label when a provider has more than one account, and a tooltip with the model, account and sign-in details.
- Model selectors and usage meters list a provider only after authentication is confirmed; a changed account is verified before its quota is read.
- Steering a running task keeps later reasoning after the steered message across restore, and late tool results stay with their calls. Task titles survive workspace switches and run updates, and Agent Run tasks receive names. Pane dividers stay visible beside Lens panels. The focus-only **Ask for changes** action is removed from completed results.

### Upgrade Notes

- Remove eight expired temporary migrations: project-memory export, agent-run prompt provenance, agent-run tables, notification kinds, settings keys and wake-up pause reasons (renames after 0.24.1), the Auto routing profile v5 rewrite, and the usage-statistics legacy provider mapping. Upgrades that skip the releases that carried them no longer convert this older data; launch 0.26.5 first if it has not already run, then upgrade to 0.27.0.
- Codex Auto agents use `on-request` with `auto_review` on codex-cli 0.162.1 or later.

### Known Limits

- Live OpenCode, Vercel AI Gateway, installed-app sign-in and account-pool flows, and the packaged desktop app were not exercised during release preparation beyond the checks each PR reports. Live Electron runs covered Codex and Claude Code for Agent Run completion, limits and host checks.
- A sealed message evicted from the 400-row memory window keeps a stale pending prompt on disk.

### References

- [PR #738](https://github.com/sendbird/stave/pull/738), [PR #739](https://github.com/sendbird/stave/pull/739), [PR #740](https://github.com/sendbird/stave/pull/740), [PR #741](https://github.com/sendbird/stave/pull/741), [PR #742](https://github.com/sendbird/stave/pull/742), [PR #743](https://github.com/sendbird/stave/pull/743), [PR #744](https://github.com/sendbird/stave/pull/744), [PR #745](https://github.com/sendbird/stave/pull/745), [PR #746](https://github.com/sendbird/stave/pull/746), [PR #747](https://github.com/sendbird/stave/pull/747), [PR #749](https://github.com/sendbird/stave/pull/749), [PR #750](https://github.com/sendbird/stave/pull/750), [PR #751](https://github.com/sendbird/stave/pull/751)

## [0.26.5](https://github.com/sendbird/stave/compare/v0.26.4...v0.26.5) (2026-10-12)

This patch release adds customizable routing levels, document attribution, quoting and attachment, and a native Chrome retry for blocked Lens reads, and fixes quota state, run context and Compare baselines.

### Features and Fixes

- Routing levels are customizable per Auto profile: choose each level's model tier and the effort each preference (Cost-saver, Balanced, Quality-first) runs in Settings → Auto → Routing levels, with a **Custom** marker and **Reset level**. The Extreme level now defaults to a medium-high effort range, so Quality-first runs at high instead of xhigh. Expert and Complex are unchanged.
- Workspace documents record edits correctly for turns the host runs (Local MCP, agent runs, automations, wake-ups, Crane), so they are no longer reported back as your own edits. **Quote Selection in Chat** sends selected editor lines to the composer, reviews can **Load from a document**, and `@` attaches documents, including the newest revision kept from deleted workspaces, as pinned context.
- Automatic browser fallback is on by default (saved opt-outs are kept): a blocked Lens read gets one `@web` follow-up through the provider's signed-in Chrome session. Native browser permissions stay provider-owned.
- Icon-only buttons across the app show styled tooltips instead of relying on the native `title`.
- A zero Codex credit budget no longer shows 100% consumed or blocks included allowance. Partial quota updates keep untouched windows, and older reads cannot overwrite newer pushes. Agent classification and readiness checks keep the account they started with.
- Supervised Runs keep inline images and attached task or Information panel context through retries, continuations and restart. Outputs default to all saved outputs and describe inbox state as read/unread. Compare candidates and the judge share one starting commit resolved once from the selected branch.

### Upgrade Notes

- Auto routing profiles move to version 6. The temporary migration `auto-routing-profile-v6` rewrites only unchanged starter level rules in custom tables and is scheduled for removal in 0.28.0.

### Known Limits

- Live external Chrome connectivity, actual provider billing, an installed-app account switch and paid live provider sessions were not exercised for these changes. The editor Quote Selection action and the review document picker were not checked in the desktop app.

### References

- [PR #731](https://github.com/sendbird/stave/pull/731), [PR #732](https://github.com/sendbird/stave/pull/732), [PR #733](https://github.com/sendbird/stave/pull/733), [PR #734](https://github.com/sendbird/stave/pull/734), [PR #735](https://github.com/sendbird/stave/pull/735), [PR #736](https://github.com/sendbird/stave/pull/736)

## [0.26.4](https://github.com/sendbird/stave/compare/v0.26.3...v0.26.4) (2026-10-11)

This patch release shares System default's custom MCP servers with managed Claude accounts that use its setup.

### Bug Fixes

- Managed Claude accounts receive System default's user and local MCP servers in task sessions and CLI tabs without installing them again while setup sharing is enabled.
- MCP sharing leaves account sign-in and history isolated, preserves server overrides at each scope and strict MCP mode, and excludes stale Stave server registrations.
- Changes to the shared MCP configuration refresh stale sessions, and environment variables referenced by those servers are discovered from the shared file.

### Known Limits

- Live remote MCP tool execution and CLI tab launches have not been smoke-tested in the packaged desktop app. OAuth MCP servers may still need account-specific authentication.

### References

- [PR #729](https://github.com/sendbird/stave/pull/729)

## [0.26.3](https://github.com/sendbird/stave/compare/v0.26.2...v0.26.3) (2026-10-11)

This patch release fixes answering Codex async questions and starting an Agent run when kickoff creates a new workspace.

### Bug Fixes

- Answering a Codex async question card no longer fails with "Pending user input not found". The answer is steered into the running turn (falling back to the queue or the next turn) as readable quoted text, and the card closes so a retry cannot answer twice. For a managed task, take over the task before answering. Synchronous `request_user_input` answers are keyed by the App Server question id.
- Kickoff with an Agent into a new workspace starts its run instead of failing with "The lead task was not found.": the workspace registry is saved before the run starts.
- Assign now sits beside Resolve source in the kickoff footer when an Agent is selected.

### Known Limits

- Async questions in managed tasks still need a takeover before they can be answered. Neither fix was exercised end to end in the packaged desktop app.

### References

- [PR #726](https://github.com/sendbird/stave/pull/726), [PR #727](https://github.com/sendbird/stave/pull/727)

## [0.26.2](https://github.com/sendbird/stave/compare/v0.26.1...v0.26.2) (2026-10-11)

This patch release lets provider strengths tell interface work from the logic behind it, and refreshes the strength presets against re-checked public evaluations.

### Features and Fixes

- Settings → Auto → **Provider strengths** splits implementation into **UI & frontend**, **Logic & backend** and **Other implementation**, so interface work and the logic behind it can start on different providers. The table stays off by default.
- The route classifier answers an optional domain next to the intent. When it does not answer, only UI is guessed from keywords such as `UI`, `CSS`, `layout` or `화면`; logic is never guessed, and unclear implementation uses **Other implementation**.
- Rules can name a domain. Settings shows it in the rule's conditions, the usage wizard keeps domain rules separate from task-class rules, and the routing tooltip shows the domain, for example `implement · ui`.
- The **Public evaluations** preset sends UI work to Claude and logic work to Codex, both marked low confidence, and now keeps docs on the task's provider after a current writing comparison contradicted the older documentation study. Design Arena and a practitioner report join the cited sources.

### Known Limits

- How accurately the live classifier answers the domain on real prompts was not measured. A delegated agent declares no domain, so its implementation work follows **Other implementation**.
- The Strengths card was checked by render tests only; the packaged desktop application was not exercised during release preparation.

### References

- [PR #724](https://github.com/sendbird/stave/pull/724)

## [0.26.1](https://github.com/sendbird/stave/compare/v0.26.0...v0.26.1) (2026-10-11)

This patch release makes account selection apply consistently to Agent runs and delegated work, and brings automatic model adjustment into the composer controls.

### Features and Fixes

- **Auto adjust** replaces the separate checkbox above the composer. The button lives in the right-side panel, with a toolbar fallback in compact and classic layouts. Its popover explains the next-run scope and limits; an active Run shows its actual policy and locks the toggle until it ends.
- Agent runs retain the accounts selected when they start, and agent-started subagents inherit the calling turn's accounts. Reviews, follow-ups and retries started by the user use the current selection instead of silently falling back to System default.
- Resuming work after a usage limit uses the account selected at resume time, including the queue held by that pause. Messages queued behind a still-running turn keep their queue-time accounts.
- Managed Claude and Codex accounts can link eligible settings to System default so subsequent changes stay shared. New sharing defaults to linking; existing shared copies remain copies until switched. Credential-sensitive Claude settings use a filtered copy, and sensitive Codex configuration remains unshared.
- Settings → Auto adds optional provider strengths by task class, and Auto-routing agents can prefer a provider. The strength table is off by default. Explicit and Fixed providers take precedence, and provider changes normally apply only at task boundaries.
- Provider-only rules can follow the difficulty level's model rung. Fixed agents delegated across providers retain their model, and each provider's usage window is evaluated independently.

### Known Limits

- Agent runs on API connections are refused with an explanation until host-started turns can resolve their keys. Runs created before account capture was added retain their previous System default behavior.
- Wake-ups and automations still start without captured account selections. Live provider sessions and the packaged desktop application were not exercised during release preparation.

### References

- [PR #719](https://github.com/sendbird/stave/pull/719), [PR #720](https://github.com/sendbird/stave/pull/720), [PR #721](https://github.com/sendbird/stave/pull/721), [PR #722](https://github.com/sendbird/stave/pull/722)

## [0.26.0](https://github.com/sendbird/stave/compare/v0.25.2...v0.26.0) (2026-10-09)

This minor release brings project-scoped defaults, resumable workspace cleanup and interactive conversation results, alongside more reliable supervised Agent runs.

### Features and Fixes

- Settings give each control one owner across Models, Providers and Background AI. Projects can override default models, effort and permission posture; explicit task choices still take precedence. Agent attention and performance surfaces share consistent ordering.
- Workspaces can be settled, snoozed and restored with Undo without deleting their worktree or conversations. A merged workspace can continue on a new branch in place. A shared shortcut registry adds closed-tab reopening, navigation history and queue Undo.
- Conversations show the latest reasoning, highlighted shell commands, Mermaid diagrams and tool-image thumbnails. Agents can preview and publish sandboxed HTML pages, request confirmed queued messages and share page context. MCP App views support interactive tools under Codex and display under Claude.
- Masked secret-request cards save directly to the vault and bind an environment variable for subsequent turns. PR watches can wake a task on CI failures or conflicts, with review comments available by opt-in.
- Saved-Agent delegations continue under supervised completion. Opt-in Balanced resources bound parent/helper attempts and validate model/effort adjustments while preserving account, permission and model pins.
- Structured asynchronous questions survive turn completion, replies reach the active stage, and recovery, cancellation and stale-execution fencing are more reliable.
- Answered questions keep their original choices in conversation history: the completed card is read-only, marks the submitted answers (including multi-select and free text) and moves focus to the answered status.
- Lens screenshots no longer leave pages shifted or clipped after overlapping captures, workspace switches or timeouts; element, area and full-page captures are cropped from viewport pixels and viewport recovery runs when returning to a tab or reloading.

### Upgrade Notes

- Retired utility-provider and Auto-routing settings migrate to the shared Background AI defaults and routing profiles. The former Results surface restores to Agents → Performance. These migrations remain supported until 0.28.0.
- The expired `playbook-agents-auto-route` migration and its retained legacy workflow settings are removed. Upgrades that skipped the supported migration releases no longer convert untouched permission-only agents created by 0.23.0 from fixed Claude routing to Stave Auto. Those agents retain their saved routing; choose Auto explicitly if needed.
- Automatic settling may move merged or inactive workspaces into the Settled shelf on first launch; the batch has an Undo action and does not delete workspace data.

### Known Limits

- Claude MCP App views are display-only; Cursor and Kiro retain ordinary tool results. Live external MCP App servers and packaged-app provider flows were not validated for this release preparation.
- Page context persists until cleared and is attached to renderer-started turns. Background utility model defaults remain global. Secret-request cards appear in the task composer without a notification.

### References

- [PR #702](https://github.com/sendbird/stave/pull/702), [PR #708](https://github.com/sendbird/stave/pull/708), [PR #715](https://github.com/sendbird/stave/pull/715), [PR #717](https://github.com/sendbird/stave/pull/717), [PR #718](https://github.com/sendbird/stave/pull/718)

## [0.25.2](https://github.com/sendbird/stave/compare/v0.25.1...v0.25.2) (2026-10-08)

This patch release replaces plan mode with workspace documents, adopts Claude Haiku 5.5 with an automatic fallback to Haiku 4.5, and fixes how the PR status shows running CI. Plan mode removal is a breaking change; see Upgrade Notes.

### ⚠ BREAKING CHANGES

- Plan mode and its settings are removed. Workspace documents replace them (see Features and Upgrade Notes).

### Features

- Workspace documents replace plan mode. Agents write plans, reports and specs as Markdown under `.stave/context/plans/` and edit the same file when you ask for changes. Stave saves a revision of each changed document at turn end and before every send (up to 50 per document, removed with the workspace).
- A turn's last reply lists the documents it wrote, with **Open** and a read-only **Changes** diff against the previous revision. The Information panel's Plans section becomes **Documents**, most recently updated first, with revision numbers and compare. If you edit a document between turns, the next prompt of the task that wrote it carries your diff so the agent keeps the edit.
- Claude Haiku 5.5 replaces Haiku 4.5 as the light Claude model and is treated like GPT-6 Luna: it is in Auto's Default allow list and runs Auto's Simple level on Claude (previously Sonnet 5.5). It also backs Background AI, utility inference, inline completion, PR descriptions and the kickoff fallback. It accepts every effort level (default `medium`), stays on adaptive thinking, and is priced at $0.10 / $0.50 per million tokens. It needs Claude Code 2.1.293 or newer.

### Bug Fixes

- The PR status no longer reads "Checks failed" while CI is still running in repositories without required status checks. A failed check shows as failed, a running check shows as pending, and `UNSTABLE` without running checks still shows as failed.
- Inline completion runs at `low` effort, so its disabled-thinking request stays valid on Haiku 5.5.
- Claude calls on Haiku 5.5 fall back to Haiku 4.5 when Haiku 5.5 is unavailable, including on a Claude Code CLI older than 2.1.293, the same way Opus 5.5 falls back to Opus 4.8. The default now applies to every Claude call without a configured fallback: composer turns, Background AI lanes, utility prompts, PR descriptions and inline completion. In a composer turn, the transcript shows the model change.

### Upgrade Notes

- Plan mode settings are rewritten on upgrade. A saved `plan` Claude permission mode falls back to the mode used before plan mode (else `default`). A draft override in plan mode is dropped, so the task follows settings. Cursor `plan` falls back to `agent`. An automation saved in plan mode runs as `dontAsk`, and a delegation policy saved in plan mode is read as `default`. Stored `plan_ready` events are skipped on replay. The temporary migration `plan-mode-removal` is due for removal in 0.28.0.
- Stored Claude Haiku 4.5 selections (default model, presets, shortcuts, Background AI lanes, Auto allow lists and the kickoff fallback) move onto Haiku 5.5. On Claude Code older than 2.1.293 those calls run on Haiku 4.5 through the fallback; the model selector shows the version requirement.

### References

- [PR #696](https://github.com/sendbird/stave/pull/696), [PR #697](https://github.com/sendbird/stave/pull/697), [PR #698](https://github.com/sendbird/stave/pull/698), [PR #700](https://github.com/sendbird/stave/pull/700)

## [0.25.1](https://github.com/sendbird/stave/compare/v0.25.0...v0.25.1) (2026-10-07)

This is a patch release that includes one small feature (the navigation shortcuts below) alongside fixes and performance work.

### Features

- Fleet, Agents, Agent performance and AI usage stay reachable from the Stave menu even when their sidebar shortcuts are hidden, and AI usage is searchable in the command palette by usage, quota, tokens, account and model. The usage statistics button now sits in a full-width footer row below the account section and keeps the provider and account scope.

### Bug Fixes

- Agent turns no longer fail mid-run with "Provider stream failed: Minified React error #185". Provider events that arrive in a burst now apply in one update, and an error thrown while the interface applies an event no longer ends a healthy turn. Claude and Codex share this path. Tool, approval, usage and lifecycle events now appear one macrotask later than before; text cadence and completion are unchanged.
- Assigned agent runs start reliably. A Lead no longer fails with "The lead task was not found" or starts Kickoff as an ordinary turn: the task is saved and its metadata refreshed before the run starts, and a failed start keeps its prompt available for retry.
- Kickoff defaults to a new workspace with an explicit current-workspace choice, both agent pickers search by name, identifier and description, and the task-detail and full-prompt toggles show chevrons and expanded states.
- The editor and diff view load the bundled Monaco instead of fetching a different version from a public CDN at runtime. They work offline, and no remote code runs in the renderer. Monaco assets add about 23.7 MB (4.5 MB gzip) to the renderer output, loaded lazily.

### Performance Improvements

- Desktop startup is faster: the built renderer is served from a code-cached `stave-app://renderer` origin instead of `file://` (DOMContentLoaded about 235 ms to 170 ms from the third launch, measured by the PR author), and the notification inbox no longer waits for provider CLI checks.
- Code-block highlighting runs in a worker, removing the main-thread long task on the first block; the main thread takes over if the worker cannot start.

### Upgrade Notes

- The first launch of an upgraded profile briefly opens hidden pages (about 200 ms) to copy local settings, drafts and UI preferences to the new renderer origin. If the copy fails, the app keeps loading from `file://` and retries on the next launch. After migrating, downgrading to an older release reads the older `file://` copy of that data.
- The temporary migration `renderer-origin-storage` is registered and is due for removal in 0.28.0; profiles that skip releases until then start with empty local settings.

### References

- [PR #690](https://github.com/sendbird/stave/pull/690), [PR #691](https://github.com/sendbird/stave/pull/691), [PR #692](https://github.com/sendbird/stave/pull/692), [PR #693](https://github.com/sendbird/stave/pull/693), [PR #694](https://github.com/sendbird/stave/pull/694)

## [0.25.0](https://github.com/sendbird/stave/compare/v0.24.3...v0.25.0) (2026-10-05)

### Features

- English (default) and Korean throughout the app, including native menus, accessible labels and locale-aware dates and numbers. Switch from Settings or the home menu; the choice is saved while drafts, active sessions and provider output are preserved.
- Configurable review rubrics with built-in presets, installed skills or custom prompts, a rubric preview, and searchable skill selection in both Settings and the review dialog. Reviews keep their read-only access.
- Distinct Agent performance and task Outputs screens: compare delegated runs across workspaces, or inspect one task's saved answers and changes with check and draft-follow-up actions inside expanded answers.
- Choose which Fleet View, Agents, Agent performance and AI Usage shortcuts appear in the expanded or collapsed sidebar; choices persist across restarts.

### Bug Fixes

- Agent performance includes completion after change requests and median completion time, reports sample size and cost coverage, and keeps unreported costs unknown instead of treating them as zero.
- AI Usage history stays scrollable, groups the newest 20 turns per page by date in the selected timezone, and expands each turn's timing, tokens and reported cost; labels and narrow panels remain readable.
- Publish the linked Review Prompt Rubrics document on Pages and build the Pages site for every PR. Repository instructions require the Pages build before publication or marking a PR ready to merge.

### Upgrade Notes

- Remove the expired conversion of Claude gateway account profiles stored up to 0.22.2 into API connections. Upgrades that skip the conversion releases no longer convert this old data: launch 0.24.3 first if it has not already been converted, then upgrade to 0.25.0. Existing converted connections retain their ids, key references, models and directories.

### References

- [PR #682](https://github.com/sendbird/stave/pull/682), [PR #683](https://github.com/sendbird/stave/pull/683), [PR #684](https://github.com/sendbird/stave/pull/684), [PR #685](https://github.com/sendbird/stave/pull/685), [PR #686](https://github.com/sendbird/stave/pull/686), [PR #687](https://github.com/sendbird/stave/pull/687), [PR #688](https://github.com/sendbird/stave/pull/688)

## [0.24.3](https://github.com/sendbird/stave/compare/v0.24.2...v0.24.3) (2026-10-05)

### Features

- The composer Review button runs the review as a separate read-only task on the provider and model you pick, while your current task keeps going. A "Latest reply" target gives a second opinion on the task's last answer or plan, and Settings → Prompts → Review Tasks configures the default reviewer, models, focus, skill and follow-up prompt.
- Reviews return a verdict and ranked findings. Pick only the findings worth fixing and attach them to your next message, then use Check fixes to re-check earlier findings as resolved, unresolved or outdated. Unreadable findings are shown as unreadable, never as a clean approval.
- Account-scoped AI usage statistics in the sidebar and status-bar usage popovers: tokens and provider-reported cost by account, model, date and hour, with Tokens & cost, Quota and History tabs, model drilldown, per-account quota windows and reset countdowns. Existing local task-turn history is imported once; records without account evidence stay unattributed.
- Agent runs require a provider-native plan and show the current step, plan and subagent progress on the composer shelf, Progress, Fleet and Agent Activity, including between turns.
- The Task panel's Subagents tab can open a delegated task's activity, and an attached task chip opens that task.
- Before sending, the composer explains when an attachment makes an agent run take the single-turn path. A streaming task reply attached as context is marked as a partial reply.

### Bug Fixes

- Pasting several images keeps each one, in paste order, even when file names match; sending waits for pending reads. Queued workspace images are passed as native path references, and image labels are no longer treated as local paths.
- Reviews detect a changed or unavailable workspace revision, keep dismissed rows, and keep omitted or conflicting findings available for another check.
- Paused work keeps its recorded provider, model and account after selection changes, and usage readings keep their native observation time and account attribution.

### Notes

- This patch release includes new features, as requested; no breaking changes.
- Temporary migration support for the one-time usage history import (`usage-statistics-legacy-provider`) is scheduled for removal in 0.27.0.

### References

- [PR #672](https://github.com/sendbird/stave/pull/672), [PR #673](https://github.com/sendbird/stave/pull/673), [PR #674](https://github.com/sendbird/stave/pull/674), [PR #675](https://github.com/sendbird/stave/pull/675), [PR #676](https://github.com/sendbird/stave/pull/676), [PR #677](https://github.com/sendbird/stave/pull/677), [PR #679](https://github.com/sendbird/stave/pull/679)

## [0.24.2](https://github.com/sendbird/stave/compare/v0.24.1...v0.24.2) (2026-10-04)

### ⚠ BREAKING CHANGES

- External MCP clients must switch to the Agent Run tool and grant key: `stave_get_agent_run` and `STAVE_AGENT_RUN_GRANT_KEY`.
- Projects, proposal, and automatic-start flows are removed; existing project memory is exported once to the app user-data directory.

### Features

- Usage-limited work can resume manually or at the reported reset; restored queues wait for explicit resume and preserve their order and captured runtime choices.
- Attach up to five Stave tasks through search or sidebar drag, with the latest reply or bounded recent conversation added when the message is dispatched.
- Task activity, run panels, Fleet, and Agent history now show Agent Run plans, workflow stages, reports, and results, with stage retry and skip actions.
- Saved Mission and Workflow data migrates automatically; temporary migration support is scheduled for removal in 0.27.0.

### Bug Fixes

- Usage-limit recovery avoids duplicate dispatch after resume or cancellation and distinguishes account exhaustion from transient throttling.
- Auto routing provides five levels, falls back to another available provider when the current provider has no allowed model for the selected level, recognizes `$skill` requests, and preserves custom settings during starter-profile upgrades.

### References

- [PR #668](https://github.com/sendbird/stave/pull/668), [PR #669](https://github.com/sendbird/stave/pull/669), [PR #670](https://github.com/sendbird/stave/pull/670)
## [0.24.1](https://github.com/sendbird/stave/compare/v0.24.0...v0.24.1) (2026-10-03)

### Bug Fixes

* Codex browser tools appear when a conversation moves from a regular turn to `@web` (and go away when it moves back). Stave releases the idle native thread and resumes the same conversation from disk, so its ID and history stay intact; a thread with an active turn is never reloaded this way.
* A Codex browser turn requires both the Chrome and computer-use plugins to be installed and enabled by you, and sets both turn overrides explicitly, so a previous non-browser turn can no longer leave the browser transport disabled.
* The task activity loader and its finished-turn marks sit centered in their slot above the composer.

### References

* [#665](https://github.com/sendbird/stave/pull/665), [#666](https://github.com/sendbird/stave/pull/666)

## [0.24.0](https://github.com/sendbird/stave/compare/v0.23.0...v0.24.0) (2026-10-03)

### Features

* Stave guardrails run only in Agent mode: a task that runs as an agent, the helpers and agents it delegates on either provider, and tasks it starts through Local MCP. They are on by default there, and **Settings > Providers > Claude** turns each one off (writes outside the repository, credentials, irreversible remote actions). Chat turns in any permission mode, Bypass included, never run them, as before guardrails existed.
* The write-outside guardrail treats the whole repository as inside: the main checkout, every git worktree (a new one counts at once), `../.worktrees/<repo>`, temp and cache folders, Claude's `projects` and `plans` folders, and a handoff plan in another Stave workspace. `sed -i` scripts are no longer read as paths.
* Every bar around the composer shows the same compact 38px band and keeps the input's focus ring off its text. The line under the input reads repository / workspace, then the branch: a workspace name you gave shows between them, and the branch truncates first.
* While an agent run or mission heads the composer shelf, its line still shows a stalled turn (with the Esc hint), a steer in flight, a provider retry and a failure.
* The usage strip shows tokens instead of spend, with prices in its popover. The Agents list is resizable, and the Commit graph button matches the top bar.

### Bug Fixes

* Opening Schedules no longer fails with "persistence.listWakeUps is not a function".
* Picking an agent such as Plan and verify records it correctly, an agent on Stave Auto can change its Auto profile, and Auto no longer shows an effort. Agents 0.23.0 saved fixed to Claude's default move to Stave Auto once, unless you edited them; pinning another model on a provider-only agent now reads "Pinned".
* Codex turns record their whole usage rather than only the last request, so token and spend totals count every request. A Codex task set to a native model keeps working on an API connection that pins the same model.
* Task panel tab marks, including the Activity spinner, sit inline beside their labels, and usage, account limit and headroom show with the other metrics.
* Text typed while an agent run is starting survives a refused start, past turns opened from Results are read-only, spend refreshes when the window regains focus, and the sidebar search hint mentions repository names.

### Removed Migrations

* Upgrades from 0.21.x or earlier that skip 0.22.0 and 0.23.0 no longer convert: saved playbooks into custom agents, right-rail layouts naming the retired Activity, Results, Mission, Flow or Team panels, the `project_memories` repository-memory tables, and Crane team memory saved with an Advisor.

### References

* [#654](https://github.com/sendbird/stave/pull/654), [#655](https://github.com/sendbird/stave/pull/655), [#656](https://github.com/sendbird/stave/pull/656), [#657](https://github.com/sendbird/stave/pull/657), [#658](https://github.com/sendbird/stave/pull/658), [#659](https://github.com/sendbird/stave/pull/659), [#660](https://github.com/sendbird/stave/pull/660), [#661](https://github.com/sendbird/stave/pull/661), [#662](https://github.com/sendbird/stave/pull/662), [#663](https://github.com/sendbird/stave/pull/663)

## [0.23.0](https://github.com/sendbird/stave/compare/v0.22.2...v0.23.0) (2026-10-02)

### Features

* While a turn or an agent run is active, one collapsed line stays above the prompt under every placement setting: the current step, to-do progress, elapsed time, Stop, a Task panel button and a details toggle. Queued messages sit on a line under it and expand into a list with Steer, Edit, Delete and drag reorder. The placement setting now only picks where details open, and details start collapsed on new installs.
* Agent and mission progress draws as a dithered track with stage ticks and a head chip naming the current stage; colour follows the run's state (working, waiting, blocked, done).
* An API connection, such as a company Vercel AI Gateway key, is entered once and shared by Claude Code and Codex. It appears as an account under each runtime and in the status bar switch; models come from the gateway's catalog with context and price, and non-Claude models in Claude Code are marked experimental. Existing Claude gateway accounts become connections automatically.
* Adding an account is one name and "Add and sign in". Each account shows who it is signed in as, and new accounts use your skills and instructions from System default (sign-in, history and Codex `config.toml` are never shared). The accounts and connection cards explain what switching changes, with a new guide.
* The status bar spells out each usage window as a ring with time left, `5h · resets 1h 7m`, and today's and this month's API value of turns run in Stave. Switching accounts re-reads only that provider.
* Results in the Task panel render the final answer and subagent answers with the conversation's renderer, show changed files as diff rows, and open the whole turn read-only with "Show the turn".
* The Task panel's tabs sit in its header (82px of chrome down to 46px), the top bar groups its buttons at one size, the status bar is 24px with a fixed shrink order, and sidebar rows fill only the active row.

### Bug Fixes

* A prompt sent to an agent shows at once, including a new task's first prompt, and lands where the real row will be; a stuck run shows its reason and actions once.
* Agent avatars meet 4.5:1 contrast in every built-in theme. Schedules wait for every list before saying there are none, Results keep their figures while reloading, agent details hide empty sections, and retired Advisor and Worker routing rules are read-only.
* The public docs site builds again.

### References

* [#642](https://github.com/sendbird/stave/pull/642), [#643](https://github.com/sendbird/stave/pull/643), [#644](https://github.com/sendbird/stave/pull/644), [#645](https://github.com/sendbird/stave/pull/645), [#646](https://github.com/sendbird/stave/pull/646), [#647](https://github.com/sendbird/stave/pull/647), [#648](https://github.com/sendbird/stave/pull/648), [#649](https://github.com/sendbird/stave/pull/649), [#650](https://github.com/sendbird/stave/pull/650), [#651](https://github.com/sendbird/stave/pull/651), [#652](https://github.com/sendbird/stave/pull/652)

## [0.22.2](https://github.com/sendbird/stave/compare/v0.22.1...v0.22.2) (2026-10-02)

### Bug Fixes

* After you send, the prompt and the Auto route line sit in the transcript's column instead of touching the panel edges, and a new task's first prompt replaces the start screen while Auto chooses a model. The waiting line uses the recorded route line's slots (`Auto → Choosing a model · 4s · Skip`), so the chosen model appears where the wait was.
* The account for new turns moves from a row above every composer to the status bar usage meter. The meter names the account only when it is not System default, lists accounts only when a provider has more than one, and can switch a gateway account back.
* Opening the Standalone CLI no longer creates PTYs up to the system TTY limit, and Restart starts a fresh CLI. The tab bar lists only installed CLIs, and Claude Code and Codex tabs get a per-tab account selector that confirms before it ends the session.

### References

* [#639](https://github.com/sendbird/stave/pull/639)
* [#640](https://github.com/sendbird/stave/pull/640)

## [0.22.1](https://github.com/sendbird/stave/compare/v0.22.0...v0.22.1) (2026-10-02)

### Features

* Results shows each section as a compact observability card: a titled header with a short monospace subtitle and sample size, headline numbers in "value / reference" form, and legend rows with right-aligned values. Color marks data only, and the agents table stacks at narrow widths instead of scrolling sideways.

### References

* [#637](https://github.com/sendbird/stave/pull/637)

## [0.22.0](https://github.com/sendbird/stave/compare/v0.21.2...v0.22.0) (2026-10-01)

### Features

* Choose a model or an agent in one composer selector with Models and Agents groups and one search box. In Agent mode the right segment can pin the lead's model, "Back to Auto" clears the pin, and picking a model releases the agent. The first send under a new assignment reads Assign.
* Run agent tasks until their assignment is done. A prompt in Agent mode starts a run that checks in only when stuck, keeps the default turn cap, and is routed per turn with the same precedence as the composer: pin, then the agent's fixed model, then Stave Auto with the agent's task class. A later prompt steers the run, Stop cancels it, and picking a model ends it and keeps the transcript.
* Show an agent run by agent, state and result: the assignment as the first bubble, a `Working` or `Needs you` status line with Stop and Take control, and a Result card with Done when lines, the checks Stave itself saw succeed, changes, PR, Ask for changes and Open PR. Failed or stuck runs get a reason card with Retry and Take control.
* Run agent and Auto turns without routine prompts. One turn policy resolves ask, autonomous or read-only from who is acting, the user's settings and the workspace, and applies to composer, agent, helper, mission, wake-up and `stave_run_task` turns. Claude uses native Auto and Codex uses `never` approval with at least workspace-write. A guardrail still asks before writes outside the workspace, credential paths, force-push or history rewrite on protected branches, remote deletes, publishing, `gh repo delete`, `gh api -X DELETE` and `sudo`.
* Give agents an optional workflow of ordered stages and a check-in level (Only when stuck, Before publishing, Every stage). An agent run takes its stages from the task's agent, and the stage track shows only with more than one stage. Debugger, UI Polisher and Shipper ship with workflows.
* Rebuild the built-in agents as Implementer, Lead, Debugger, UI Polisher, Reviewer, Researcher and Shipper, each on Auto with a task class and a shared reply style. Planner still resolves to Lead. Avatars are rounded squares with tints checked for contrast in light, dark and high contrast. New agent offers Duplicate and edit of a built-in, and drafts one from a sentence.
* Unify advisor, worker and delegation as subagents under one Subagents tab. A read-only `stave_delegate_task` waits up to 180 seconds and returns the answer inline, and settled answers reach the caller's next turn as "Subagent results". In-turn subagents come from the lead agent's `canCall` list, a writing subagent gets its own worktree by default, and a per-turn grant stops subagents from starting subagents or acting outside the caller.
* Answer a delegated child's approval or question from any task above it, in a request slot over the composer or from the notification, which now opens the root parent task.
* Show Automations and check-backs as one Schedules surface with one create/edit sheet (What, Where, When) and a "Check back…" entry in the task tab menu. Tool names and storage are unchanged.
* Review agent run outcomes on one Results page over 7, 30 or 90 days: ready, rework, failed and stopped counts, median time to ready, cost per ready result, corrections per run, why runs did not finish, and a per-agent table. It replaces Mission Insights and opens from the Fleet header and the command palette. Status marks share one state vocabulary across Fleet, agents, stages and run labels.
* Merge the five task panels into one Task panel with tabs. A reopened rail returns to its last tab, tab marks reflect pending interactions, running agents and unreviewed results, and Progress shows the mission while the task has one.
* Link repository tasks in a project with acyclic dependencies, then record criteria, evidence and a separate user review before accepting the combined result. Acceptance is tied to current task and workspace state, so stale reviews are refused.
* Add provider account switching and Claude Gateway connections. Register managed or existing native profiles, sign in through a terminal, and pick the account for new turns from Tooling or the composer. Runtime environments, caches, queues and restored sessions are kept per account. Gateway endpoints use encrypted-vault secrets, label API billing and offer an inference-free model-list check.
* Show Auto routing inline. The prompt appears in the transcript at once, a status line offers Start now after 500 ms and Stop cancels the send, and each routed reply starts with a route line (`Auto → GPT-5.6 Sol · High · Implement · 2.4s`) whose Why expands the rule and signals.
* Show status-bar usage only for engines whose CLI is detected, with a clock icon for the time left in each quota window.
* Make Assign the Kickoff action when Who is an agent, and show the Projects entry only when a project already exists.

### Bug Fixes

* Start agent work from Kickoff with the user's runtime settings and optional Auto routing, and keep saved instructions after a failed start.
* Seal each assigned turn with the saved agent version, permissions and instruction delivery, and fail invalid agent configuration before the provider runs. Cursor and Kiro receive instructions in the actual session after resume or fallback.
* Inherit the user's permissions in delegation, keep them across retries and follow-ups, and serialize managed preparation and takeover. Read-only consults run in parallel without prompts, and Claude read-only sandboxes deny writes to the workspace instead of the filesystem root, which had made every Bash result end with "operation not permitted".
* Refuse a second managed child writing to the same workspace, naming the child that holds it. The reservation lasts until the turn really completes.
* Stop prompting Auto users for read-only tools in Stave-started turns. Missions started with manual permission and wake-up turns follow the user's synced provider settings, and the choice is labelled "Your settings".
* Keep a durable terminal receipt for each completed provider turn so delegated output does not turn into a no-response failure after cleanup or restart.
* Require truthful, current verification evidence for missions: a successful tool response no longer invents an exit code, stale or historical evidence stays unverified, and required stage criteria must be satisfied before completion.
* Keep task supervision usable after a Mission finishes and inside managed tasks, and keep the selected parent task during child creation and workspace restore.
* Stop the activity dialog looping on an empty message list, and stop a routed model change pausing a run as runtime drift.
* Reject `stave_run_task` options that widen permissions, save automations created through MCP paused, and stop serving `stave_respond_approval` so an agent cannot grant approvals.

### Removed

* Advisor and Worker, on both providers, with the managed writer lease, the delegate form and its drafts, and collaboration history and export. Old settings, drafts and run records are ignored or stripped on read.
* The Playbooks tab, playbook editor and drafting, mission start sheet and pre-start checks, hand-off control, Save as playbook, and the new-project dialog. Existing projects still run their playbook missions.
* The experimental Run tasks as agents setting. Agents are always listed in the selector.
* Mission Insights, replaced by Results.

### Temporary migrations

* `playbooks-to-agent-workflows` turns each saved playbook into a custom agent `playbook-<id>` once.
* `right-rail-task-panel` maps a saved layout naming a retired panel to the matching Task panel tab.
* `retired-advisor-crane-memory` drops the `advisor` key from Crane team memory.
* All three are removed in 0.24.0.
* Removed the nine migrations that expired at 0.22.0 (`automation-app-state-keys`, `wake-up-tables`, `delegated-task-ledger-kinds`, `tracker-issue-tables`, `issue-tracker-settings`, `connector-repository-mappings`, `repository-persisted-state`, `right-rail-mission-panel`, `rename-vocabulary-codemod`). Upgrading straight from a release before 0.19.0 no longer converts that older data.

### References

* [#610](https://github.com/sendbird/stave/pull/610), [#611](https://github.com/sendbird/stave/pull/611), [#612](https://github.com/sendbird/stave/pull/612), [#613](https://github.com/sendbird/stave/pull/613), [#614](https://github.com/sendbird/stave/pull/614), [#615](https://github.com/sendbird/stave/pull/615), [#616](https://github.com/sendbird/stave/pull/616), [#617](https://github.com/sendbird/stave/pull/617), [#618](https://github.com/sendbird/stave/pull/618), [#619](https://github.com/sendbird/stave/pull/619), [#620](https://github.com/sendbird/stave/pull/620), [#621](https://github.com/sendbird/stave/pull/621), [#622](https://github.com/sendbird/stave/pull/622), [#623](https://github.com/sendbird/stave/pull/623), [#624](https://github.com/sendbird/stave/pull/624), [#625](https://github.com/sendbird/stave/pull/625), [#626](https://github.com/sendbird/stave/pull/626), [#627](https://github.com/sendbird/stave/pull/627), [#628](https://github.com/sendbird/stave/pull/628), [#629](https://github.com/sendbird/stave/pull/629), [#630](https://github.com/sendbird/stave/pull/630), [#631](https://github.com/sendbird/stave/pull/631), [#632](https://github.com/sendbird/stave/pull/632), [#633](https://github.com/sendbird/stave/pull/633), [#634](https://github.com/sendbird/stave/pull/634), [#635](https://github.com/sendbird/stave/pull/635)

## [0.21.2](https://github.com/sendbird/stave/compare/v0.21.1...v0.21.2) (2026-09-30)

### Features

* Make GPT-6.1 Sol the default Codex model, with the same high default effort and pricing band as GPT-6 Sol. When the installed runtime reports GPT-6.1 Sol as unavailable, retry the thread once on GPT-6 Sol and record the substitution. A one-time migration moves a selected GPT-6 Sol in settings, shortcuts, and task presets to GPT-6.1 Sol and leaves the stored effort unchanged. GPT-6 Sol stays available for history and explicit selections.
* Create a custom agent from a one-line description, start blank, or copy an existing agent. Drafting uses one read-only utility request and is skipped by Start blank. Each agent has a profile with an initials avatar. The editor shows Profile, Instructions, and How it runs, and folds Don't use when, skills, tools, limits, and who it may call under Advanced. Delete is blocked while a playbook stage or a project still names the agent.
* Keep the last 10 behavior-changing saves in an agent's History, and restore one as the current agent. When you correct a custom agent in its task, Stave can suggest an instruction change to apply, edit, or dismiss. Learning is on for new custom agents and can be turned off per agent.
* Add an experimental setting, Settings → Chat → Agents → Run tasks as agents. The model picker then lists agents, and picking one runs the task as that agent from the next turn. A switch that lets the task do more asks first. A task running as an agent has no Worker.

### References

* [#605](https://github.com/sendbird/stave/pull/605), [#607](https://github.com/sendbird/stave/pull/607)

## [0.21.1](https://github.com/sendbird/stave/compare/v0.21.0...v0.21.1) (2026-09-29)

### Features

* Show a flow for every task: Request, Plan from reported todos, Changes, Verification from structured results, and Pull request status and checks, plus a step when the task is waiting on you. Assignment, mission stages, and delegated tasks still overlay that flow. An empty task says it is waiting for its first message.
* Move Agents and Playbooks out of Automations into their own sidebar Agents surface, next to Fleet and Projects. The surface has Agents, Playbooks, and My standards. Automations keeps Automations and Runs. The sidebar lists up to five agents that have work running or waiting on you.
* Let Kickoff choose who does the work. Picking an agent starts the task as that agent, and the host keeps applying that agent's instructions and permission on later turns. Issues, the composer, agent detail, and the command palette open Kickoff. The Assign sheet is gone.

### Bug Fixes

* Use one provider tab strip in Settings so Providers, Worker mode, and Selector Models show the same provider mark, label, and spacing.
* Upgrade Electron from 41.1.1 to 44.4.5 so collecting a WebContents-like object no longer crashes inside garbage collection. Refresh the compatible dependencies, including better-sqlite3 13 and Claude Agent SDK 0.3.284. Rename the path-scoped memory tables to repository memories before the projects feature creates its own project memories table.
* Publish the Agents and Auto-routing docs so the pages site build succeeds.

### References

* [#598](https://github.com/sendbird/stave/pull/598), [#599](https://github.com/sendbird/stave/pull/599), [#600](https://github.com/sendbird/stave/pull/600), [#601](https://github.com/sendbird/stave/pull/601), [#602](https://github.com/sendbird/stave/pull/602), [#603](https://github.com/sendbird/stave/pull/603)

## [0.21.0](https://github.com/sendbird/stave/compare/v0.20.1...v0.21.0) (2026-09-29)

### Features

* Add Agents: saved workers with instructions, a model choice, tool limits, a permission, and a place to work. Assigning creates the task, starts it with those instructions, and keeps later turns on that version. Saving an agent starts nothing. A read-only agent stays read-only on every turn. Assign from Issues or the new-task composer, pick a custom agent as a worker, and choose which agents a project's missions run as. Repository agent files are listed read-only; hooks, inline MCP servers, and approval-skipping modes are left out. The Flow panel shows the assignment, mission stages, delegated tasks, and a per-node timeline.
* Adopt Claude Sonnet 5.5, including the 1M variant, as the balanced Claude model and worker default. Send adaptive thinking and omit fast mode, which this model does not offer. Sonnet 5.5 requires Claude Code 2.1.284 or newer. Raise Stave-owned effort defaults to high for Sonnet 5.5 and GPT-6 Sol, and to xhigh for GPT-5.6 Terra and Luna. A one-time migration moves a selected Sonnet 5 to Sonnet 5.5 and retunes effort only when it is still the previous default.

### Bug Fixes

* Offer Cursor model effort again when the connected Agent advertises it under a per-model config id, including `reasoning_effort`, or when the session is on Auto and the option is omitted. A turn still applies an effort value only when the selected model's live session config advertises it.
* Read the Cursor Agent access token from its macOS Keychain entry so a signed-in account shows usage, and keep the existing Agent file and IDE credential fallbacks.
* When a Cursor model's usage pool is missing from the snapshot, fall back to the monthly window only. An exhausted other pool no longer blocks models that do not consume it. Auto still sees every pool.
* Pin in-app Claude, Codex, Cursor, and Kiro sessions to the Local MCP endpoint of the Stave instance that launched them. Each instance publishes its own manifest, ignores a manifest whose owner has exited, and reclaims the shared manifest after that owner exits. Resolve the stdio proxy from the main bundle so Cursor and Kiro keep their Stave tools.
* Clear a fleet failure alert once a turn continues past an error or finishes without a failure stop. Raise the retained Cursor and Kiro turn output limit from 512 KiB to 2 MiB.
* Return `repositoryPath` and `repositoryName` from persisted result reviews so Mark reviewed and Fleet Clear all succeed. Open Task Results on Needs review, and remove the redundant Open Team row from the Mission panel.

### References

* [#578](https://github.com/sendbird/stave/pull/578), [#588](https://github.com/sendbird/stave/pull/588), [#589](https://github.com/sendbird/stave/pull/589), [#590](https://github.com/sendbird/stave/pull/590), [#591](https://github.com/sendbird/stave/pull/591), [#592](https://github.com/sendbird/stave/pull/592), [#593](https://github.com/sendbird/stave/pull/593), [#594](https://github.com/sendbird/stave/pull/594), [#595](https://github.com/sendbird/stave/pull/595), [#596](https://github.com/sendbird/stave/pull/596)

## [0.20.1](https://github.com/sendbird/stave/compare/v0.20.0...v0.20.1) (2026-09-27)

### Features

* Give the team its own right-rail panel again. The Mission panel keeps the mission and wake-up that supervise the task, and ends with a pointer to Team. View team in the task pane opens the same panel, and a saved layout that still names the old collaboration panel opens Team.
* Label the task title on the Mission, Team, and Results panels so each panel reads as belonging to that task.
* Show mission run details as a Run card: the provider mark, the model by name, permissions, turns against the budget, spend or tokens, and how long the mission has been running. Mission panel sections use the same headings, rules, and status colors, and stages Stave performs itself carry a Stave chip.
* Run a playbook that names no permission mode, including templates, as Auto. The mission still stops at the sign-offs its check-ins choose, and at pull request or script steps the start did not allow. Guided and Manual stay available.

### Bug Fixes

* Keep the Automations → Run history filter chips and automation select at 32px, matching the view tabs, so that toolbar no longer grows past the other views.

### References

* [#586](https://github.com/sendbird/stave/pull/586)

## [0.20.0](https://github.com/sendbird/stave/compare/v0.19.7...v0.20.0) (2026-09-27)

### Features

* Add Playbooks: saved ways of working made of stages. An AI stage has an instruction and a done-when condition. A Stave action opens a draft pull request, watches checks, marks the pull request ready for review, or runs a workspace script. Edit playbooks in Automations → Playbooks, including templates and Draft with AI.
* Add Missions that run a playbook on a task under host supervision. Agents report each stage through local MCP tools with a per-turn grant. A mission stops only at the sign-offs you chose, keeps evidence Stave verified itself, survives a restart, and behaves the same for Claude and Codex.
* Add Projects for a goal that spans many missions. A coordinator task plans the missions, proposes them for approval, and wakes when missions change, when an issue is assigned, on pull request feedback, or on a schedule. Projects keep memory and a library, and the coordinator conversation docks beside the project.
* Let a playbook propose missions for an assigned issue, a pull request that needs work, or a schedule. Proposals wait in Issues → Proposed. Pull request and scheduled missions can start on their own when that is safe.
* Rename routines to automations, task heartbeats to wake-ups, child tasks to delegated tasks, tracker tasks to issues, and registered projects to repositories. Registered temporary migrations keep saved settings across the rename.

### Breaking Changes

* Local MCP tool names changed. Update provider permission allowlists and saved prompts that still use the old names.
* `stave_list_projects` is now `stave_list_repositories`, `stave_register_project` is now `stave_register_repository`, and `stave_list_project_memories` is now `stave_list_repository_memories`. The `projectPath` argument is now `repositoryPath`.
* `stave_list_tracker_tasks` is now `stave_list_tracker_issues`.
* `stave_list_child_tasks`, `stave_stop_child_task`, and `stave_follow_up_child_task` are now `stave_list_delegated_tasks`, `stave_stop_delegated_task`, and `stave_follow_up_delegated_task`. `stave_delegate_task` keeps its name.
* Task heartbeat tools are now wake-up tools: `stave_list_task_heartbeats`, `stave_get_task_heartbeat`, `stave_create_task_heartbeat`, `stave_update_task_heartbeat`, `stave_set_task_heartbeat_paused`, and `stave_remove_task_heartbeat` become the matching `stave_*_wake_up*` tools. The id argument is still `id`.
* Routine tools are now automation tools, including `stave_list_routines` → `stave_list_automations` and the matching create, update, remove, enable, run-now, and information-reference tools.

### References

* [#584](https://github.com/sendbird/stave/pull/584)

## [0.19.7](https://github.com/sendbird/stave/compare/v0.19.6...v0.19.7) (2026-09-26)

### Features

* Distinguish Codex models listed by the current runtime from static entries whose support is unconfirmed, while keeping unconfirmed models selectable.
* Keep the requested model, actual model, and change reason on provider events and messages, and show them inside the model-details disclosure.

### Bug Fixes

* Register the Stave Local MCP entry for Claude Code in the user-scope `.claude.json` file the CLI actually reads, honoring `CLAUDE_CONFIG_DIR`, and remove the unread entry earlier releases wrote to `settings.json`. Terminal and Standalone CLI Claude sessions can now connect to `stave-local-mcp`, and the Settings status matches what `claude mcp list` reports.
* Record requested and actual models when Claude or Codex runs a different model, including Claude responses that omit a fallback event.
* Show that Opus 5.5 requires Claude Code 2.1.280 or newer in the model selector and Tooling settings, and append installation-specific update guidance to Codex compatibility errors.
* Keep Claude picker labels on the base model name so the 1M context option stays on its side toggle.
* Wait for native completion before reusing interrupted Codex threads, quarantine unresolved cancellations, and release abandoned local RPC waits without stopping unrelated turns.
* Keep Settings command-list keys unique across repeated categories, and keep the pull request creation dialog actions reachable in short viewports.

### References

* [#579](https://github.com/sendbird/stave/pull/579), [#580](https://github.com/sendbird/stave/pull/580), [#581](https://github.com/sendbird/stave/pull/581), [#582](https://github.com/sendbird/stave/pull/582)

## [0.19.6](https://github.com/sendbird/stave/compare/v0.19.5...v0.19.6) (2026-09-23)

### Features

* Make GPT-6 Sol and Claude Opus 5.5 the default models, and use GPT-6 Luna for light routing and background inference. Update recommended shortcuts, task presets, effort options, and model prices.
* Migrate untouched model defaults once while preserving historical conversations and custom macros and presets pinned to previous models.

### Bug Fixes

* Use adaptive thinking for Opus 5.5 even when a saved setting requests disabled or budget-based thinking.
* Simplify task, fleet, settings, compare, and Git metric surfaces by removing decorative bars and icon backgrounds; reserve color for meaningful states and warnings.
* Keep changing numeric readouts aligned with tabular figures, and make empty-state icons neutral by default.

### References

* [#574](https://github.com/sendbird/stave/pull/574), [#575](https://github.com/sendbird/stave/pull/575), [#576](https://github.com/sendbird/stave/pull/576)

## [0.19.5](https://github.com/sendbird/stave/compare/v0.19.4...v0.19.5) (2026-09-22)

### Features

* Show live turn events for delegated agents and workers, including Codex and ACP tool progress, move the delegation entry to the top of Collaboration, and render Markdown task results with the summary first.
* Add Ayu Dark, Selenized Light, Selenized Dark, Modus Operandi Tinted, and Modus Vivendi Tinted.

### Bug Fixes

* Keep a fixed model summary on Turn Activity, drop the duplicated model, effort, and Fast block, collapse historical logs, and stop auto-follow when the user scrolls up.
* Treat a Cursor Agent HTTP/2 drop as a resumable runtime failure, strip the raw `RetriableError` line from the transcript, and offer Resume instead of recording the drop as a finished answer.
* Fail Auto over to a provider that still has account headroom, judged per model, and show the Auto settings Advanced disclosure title and chevron.
* Match the draft PR trigger to the top-bar surface, point selection fills at each palette's selection color, stretch a short model list to the bottom of the popover, straighten Information section rules, and keep Information chips on one 20px line.
* Save the reviewed kickoff prompt and runtime selection before the first turn, and keep the created task when that send is blocked.
* Show task activity metrics as a figure, a colored diff, and remaining headroom.

### Breaking Changes

* A saved Nightfox selection no longer resolves. The app drops that custom theme layer and shows the base light or dark theme until another theme is chosen.

### References

* [#564](https://github.com/sendbird/stave/pull/564), [#565](https://github.com/sendbird/stave/pull/565), [#566](https://github.com/sendbird/stave/pull/566), [#567](https://github.com/sendbird/stave/pull/567), [#568](https://github.com/sendbird/stave/pull/568), [#569](https://github.com/sendbird/stave/pull/569), [#570](https://github.com/sendbird/stave/pull/570), [#571](https://github.com/sendbird/stave/pull/571), [#572](https://github.com/sendbird/stave/pull/572)
## [0.19.4](https://github.com/sendbird/stave/compare/v0.19.3...v0.19.4) (2026-09-19)

### Features

* Classify Auto intent with the Utility model before choosing an execution model, migrate existing profiles to model-first routing while keeping custom rules, and allow an explicit opt-out on the new profile version.
* Open a read-only detail dialog from a subagent, worker, or child-task row with the assignment, live or saved activity, result, and model/effort labelled as requested, configured, or runtime-reported.
* Recover a crashed Lens session on retry, preserve login-popup opener links and POST data, add DevTools for the current page, and enrich inspect with React component metadata plus faster pointer tracking.
* Select numbered Lens page pins in the feedback editor, drop unchecked comments before send, keep intent/priority in secondary options, and pause or resume agent access from trusted renderer controls so resume cannot revive older command leases.
* Compare sent Lens feedback with a fresh visible target capture — page identity, viewport, unique selection, and movement — before showing evidence, and keep bounded memory-only session captures in expanded browser tool details.

### Bug Fixes

* Render completed agent rows below the "N done" toggle in the Task Activity work graph.
* Expose `stave_consult_advisor` when a Codex native thread is reused, instead of only showing the Advisor notice.
* Discard pending Lens annotation images when their comment is removed or the owning view changes.

### References

* [#557](https://github.com/sendbird/stave/pull/557), [#558](https://github.com/sendbird/stave/pull/558), [#559](https://github.com/sendbird/stave/pull/559), [#560](https://github.com/sendbird/stave/pull/560), [#561](https://github.com/sendbird/stave/pull/561), [#563](https://github.com/sendbird/stave/pull/563)
## [0.19.3](https://github.com/sendbird/stave/compare/v0.19.2...v0.19.3) (2026-09-17)

### Features

* Compare MCP-relevant config by content hash instead of file mtime and size, so unrelated settings or identical manifests no longer discard task sessions.
* Resume Codex threads across instruction edits with a one-time refresh block instead of a cold start, keep Auto on the previous model for same-provider step-downs, and collapse unchanged current-task-awareness to a one-line pointer.
* Show the likely prompt-cache miss cause and re-cached token count on message usage badges, and publish a short local MCP instructions string.

### Bug Fixes

* Let the prompt-suggestions setting only turn suggestions off, and stop auxiliary lanes, turn summaries, and kickoff suggestions from requesting provider fast modes.
* Default inline completion to off for new background-AI policies. Stored policies stay as they are.

### References

* [#555](https://github.com/sendbird/stave/pull/555)
## [0.19.2](https://github.com/sendbird/stave/compare/v0.19.1...v0.19.2) (2026-09-17)

### Features

* Default project memory collection to off, require an explicit per-project opt-in, and show a "Try project memory" invitation in Information > Memory.
* Cap retained notification history at 50 entries and auto-delete older ones, while exempting unresolved approval and input requests.
* Use a matrix loader on in-progress workspace rows, collapse the Turn Activity current-run header to one line with the model on the right, and swap a finished turn's paused loader for a static result glyph.
* Add Resource Manager memory and Electron CPU trends, process counts, uptime, and labeled pressure gauges.
* Write Slack's published public OAuth client ID for Cursor Slack hosted MCP, and require a caller Slack app client ID for Kiro while refusing Cursor's ID on install or share.

### Bug Fixes

* Keep the model and effort header pinned while its model grid scrolls.
* Cap expanded run evidence, move export beside filters, and separate collaboration/delegation controls on task panels.
* Report the real GitHub merge outcome, derive Open PR status from `mergeStateStatus` first, remap a disallowed merge method, and run server-side branch updates.
* Scope account-limit blocking to the selected model's usage pool so one exhausted quota no longer blocks unrelated models.
* Close Resource Manager with Esc without leaving a residual focus ring on a mouse-opened trigger.
* Refuse a task turn when the workspace folder is missing or not absolute, so providers cannot fall back to the host process directory.

### Breaking Changes

* Existing users must re-enable project memory collection per project after upgrading. Stored memories, recall preferences, and collection templates are preserved; only new collection is gated.

### References

* [#545](https://github.com/sendbird/stave/pull/545), [#546](https://github.com/sendbird/stave/pull/546), [#547](https://github.com/sendbird/stave/pull/547), [#548](https://github.com/sendbird/stave/pull/548), [#549](https://github.com/sendbird/stave/pull/549), [#550](https://github.com/sendbird/stave/pull/550), [#551](https://github.com/sendbird/stave/pull/551), [#552](https://github.com/sendbird/stave/pull/552), [#553](https://github.com/sendbird/stave/pull/553)
## [0.19.1](https://github.com/sendbird/stave/compare/v0.19.0...v0.19.1) (2026-09-16)

### Bug Fixes

* Stack Turn Activity outcome tiles one per row when the rail is narrower than 24rem, and keep the 2x2 grid above that width.
* Hide idle project and recent-project workspaces from Resource Manager, and show execution stop/resume only for the current workspace or one that already has a stop state.
* Snap palette changes when switching theme presets instead of easing inherited colors for 120ms.
* Keep the workspace-row loader on the theme primary spinner, and color each running child-task pulse with that task's provider brand.

### References

* [#540](https://github.com/sendbird/stave/pull/540), [#541](https://github.com/sendbird/stave/pull/541), [#542](https://github.com/sendbird/stave/pull/542), [#543](https://github.com/sendbird/stave/pull/543)
## [0.19.0](https://github.com/sendbird/stave/compare/v0.18.5...v0.19.0) (2026-09-16)

### Features

* Add a Stave Auto rail tab with Balanced-first profile rows, persist Auto queue items as router decisions, and keep Auto-selected sends on the router instead of the task's current provider default.
* Attribute provider, PTY, and descendant process memory to workspace and task owners in Resource Manager, with dedicated versus shared RSS and unnamed shared processes listed separately.
* Seed a Run in Stave workspace label from the issue title, keep host-owned turns streaming across persist reloads, and persist effort / Fast / 1M chips on the assistant footer.
* Ship refreshed built-in palettes (Catppuccin, Everforest, Kanagawa, Nord, Rosé Pine, Flexoki, Gruvbox Material, Nightfox, Oxocarbon, Vesper, Poimandres, Alucard, Edge Light, Cyberdream Light) and add Light High Contrast as the pair for Dark High Contrast.

### Bug Fixes

* Restore readable contrast after the ADS token mapping by lifting muted, semantic, selection, and diff tokens so secondary copy stays at 4.5:1, and keep warning and success fills distinguishable on light cards.
* Pin Turn Activity Changes, Verification, Usage, and Headroom tiles to the panel floor, and reflow them to one row of four below 24rem.
* Give Cursor and Kiro loaders their own brand colors instead of sharing the Codex accent.
* Keep Fast and Claude 1M last-used per provider and model so instant macros and model switches do not copy the currently displayed Fast onto the next selection.

### Breaking Changes

* Night Owl, Tokyo Night, Solarized Light, and Light Modern are no longer built-in themes.

### References

* [#532](https://github.com/sendbird/stave/pull/532), [#533](https://github.com/sendbird/stave/pull/533), [#534](https://github.com/sendbird/stave/pull/534), [#535](https://github.com/sendbird/stave/pull/535), [#536](https://github.com/sendbird/stave/pull/536), [#537](https://github.com/sendbird/stave/pull/537), [#538](https://github.com/sendbird/stave/pull/538)
## [0.18.5](https://github.com/sendbird/stave/compare/v0.18.4...v0.18.5) (2026-09-15)

### Features

* Add Cursor and Kiro standalone CLI tabs with session resume, alongside Claude and Codex.
* Add Resource Manager so operators can inspect Lens memory, sleep or wake hidden pages, stop and resume workspace execution, and clean up inactive worktrees without leaving the current workspace.
* Add Auto model routing with starter profiles, a Settings editor, and a live route on the composer pill, turn summary, RouteFlow, and RouteTrace, and fold advisor, worker, and child-task activity into shared exchange rows.
* Route Auto Advisor selection from the current prompt's task class, complexity, sensitivity, skill, and attached files, and accept bounded structured consult evidence.
* Refresh the installed design-system copy with explicit `--ads-*` tokens, per-origin StyleX cascade layers, the `xstyle` host style channel, and theming targets.
* Collapse run history into compact accordion rows, show dispatched effort next to the run model, and state that shared instructions apply to every task.

### Bug Fixes

* Reveal Information panel row actions on hover without requiring a click to focus them.
* Open a pane tab for tasks created through `stave_run_task` instead of leaving them only in Task History.
* Align provider, model, and permission selects on the delegate form and add an effort control with a one-line send summary.

### Breaking Changes

* StyleX compositions must reach ADS components through `xstyle`, not `className`. Overlay style objects no longer export a `surface` key — compose `recipes/overlay-surface` instead. `badgeStyles.root` / `.outlineBase` moved to `recipes/status-chip`.

### References

* [#519](https://github.com/sendbird/stave/pull/519), [#524](https://github.com/sendbird/stave/pull/524), [#525](https://github.com/sendbird/stave/pull/525), [#526](https://github.com/sendbird/stave/pull/526), [#527](https://github.com/sendbird/stave/pull/527), [#528](https://github.com/sendbird/stave/pull/528), [#529](https://github.com/sendbird/stave/pull/529), [#530](https://github.com/sendbird/stave/pull/530)
## [0.18.4](https://github.com/sendbird/stave/compare/v0.18.3...v0.18.4) (2026-09-10)

### Bug Fixes

* Align browser access across Claude and Codex by adding Stave-managed browser usage guidance to Claude sessions, unifying the browser policy and runtime configuration, and removing the persistent browser-connection state, its UI card, saved state, and connected-browser references from workspace information and task context.
* Gate account-usage reads on real turn activity so the status bar stops issuing a steady authenticated request per provider: poll cadence is adaptive (2–30 minutes), hidden windows issue no reads, and a provider is read only on first fetch, meter open, window reset, recent turn activity, or an hourly drift floor.
* Fill the usage cache from Claude `rate_limit_event` and Codex `account/rateLimits/updated` without a dedicated request, identify usage HTTP as `stave/<version>`, stop spawning `claude -p /usage` from the timer, and idle-close Kiro ACP usage sessions after 90 seconds with back-off on failed reads.
* Preserve the composer-selected model on instant macro execution by passing the macro model and runtime settings as a turn-only override, leaving the composer selection and runtime state unchanged.

### References

* [#520](https://github.com/sendbird/stave/pull/520), [#521](https://github.com/sendbird/stave/pull/521), [#522](https://github.com/sendbird/stave/pull/522)
## [0.18.3](https://github.com/sendbird/stave/compare/v0.18.2...v0.18.3) (2026-09-09)

### Bug Fixes

* Label Claude extra usage credits separately from 5-hour and weekly rate-limit windows, mention exhausted extra credits or overflow coverage when those flags are present, and prefer `overageResetsAt` including the calendar date when the reset is not today.
* Unsubscribe idle Codex threads, retire idle App Server clients, escalate a failed host child from SIGTERM to SIGKILL, retain quiet active-turn streams for replay, and move elapsed-time updates onto the live message row.

### References

* [#516](https://github.com/sendbird/stave/pull/516), [#517](https://github.com/sendbird/stave/pull/517)
## [0.18.2](https://github.com/sendbird/stave/compare/v0.18.1...v0.18.2) (2026-09-08)

### Bug Fixes

* Keep Cursor and Kiro ACP turns alive when an agent emits a stdout line up to 32 MiB, drop a larger line without closing the process, and treat Cursor Agent PING timeouts as recoverable stream failures.
* Bind Worker and Advisor MCP tools to the active turn's grant so they appear only on Stave-managed connections, carry grants through Claude, Codex, and ACP transports, and revoke them on Stop or completion.
* Preserve login-shell discovery for GUI-launched provider and tooling requests, allow slow shells up to 10 seconds, and keep auth status unknown when probes fail for non-auth reasons.
* Preserve composer-selected effort through submit and queued prompts, skip usage queries when cached usage is below 97%, and immediately block a cached exhausted account.

### Breaking Changes

* `stave_run_worker` and `stave_consult_advisor` are available only through Stave-managed turn connections. Their input schemas no longer require execution keys, and unscoped CLI connections cannot invoke these collaboration tools.

### References

* [#511](https://github.com/sendbird/stave/pull/511), [#512](https://github.com/sendbird/stave/pull/512), [#513](https://github.com/sendbird/stave/pull/513), [#514](https://github.com/sendbird/stave/pull/514)
## [0.18.1](https://github.com/sendbird/stave/compare/v0.18.0...v0.18.1) (2026-09-08)

### Features

* Stop provider turns at account usage limits with a default-on setting for Claude, Codex, Cursor, and Kiro, per-provider blocking, and workspace-row usage markers.
* Recover failed outgoing messages by preserving pre-provider send failures with Retry and Dismiss actions while keeping the composer draft intact.
* Curate project memory with candidate/relevant/core separation, bounded per-request injection, and project-scoped collection, recall, reset, and editing controls.
* Expose independent Cursor effort and Fast controls across the composer, Settings, presets, macros, shortcuts, and Worker turns.
* Auto-clear completed Fleet attention after focused dwell, add bulk clear for the "Worth a look" group, and add durable per-item snooze with restore.
* Add a `reason` thinking loader cadence, split it from the thinking-row animation, and align interim assistant text to the tool/thinking glyph column.
* Paint opened file diffs with a host DiffViewer highlighter, leaving collapsed rows unhighlighted.

### Bug Fixes

* Restore ADS adoption across the product surface — transcript grammar, dropdown chrome, rail density, control geometry, command palette, popovers, motion layer, and theme-aware git/diff ink.
* Correct ADS geometry and trace composition, and use ADS elevation roles for PromptInput shadows to stop double-painted surfaces.
* Paint git chrome (Create PR, Ready to merge, Merged, source-control status) with dedicated Git service identity tokens across light, dark, and built-in themes.
* Cut Electron stream-buffer memory peaks and reclaim stale storage with scheduled Lens partition/cache and orphaned sqlite cleanup plus footprint-based resource reporting.
* Make context compaction provider-safe by requiring provider-specific compact boundaries and preserving cross-provider turns and failed-turn cursors.
* Attach the Stave Local MCP endpoint to managed Codex primary turns and the full Local MCP catalog to in-app ACP primary turns, while keeping bearer tokens out of shared clients and preserving read-only isolation.
* Preserve deliberately tuned Codex/Astra reasoning effort across model switches with range clamping and migration safety.
* Unify composer control placement and sizing, split model capability toggles, reseat the overflow tray, and consolidate option panels.
* Consolidate workspace direction into a single shared instructions field in the Information accordion with draft and legacy-content recovery.
* Restore the Automations destination and command-palette entry, collapse routine turn events, failed rows, and MCP capture/snapshot payloads unless opened while keeping only approval gates expanded, and label omitted file diffs as skipped.
* Render the turn model row as metadata and give the shared-instructions action more space above the empty-task chip row.
* Declare ADS webfont packages so webfont CSS resolves after a clean install, and clear Lens device-metric overrides after full-page capture.
* Refine onboarding, browse actions, toast action alignment, and remove the unused workspace task indent-guide.

### References

* [#483](https://github.com/sendbird/stave/pull/483), [#484](https://github.com/sendbird/stave/pull/484), [#485](https://github.com/sendbird/stave/pull/485), [#486](https://github.com/sendbird/stave/pull/486), [#487](https://github.com/sendbird/stave/pull/487), [#488](https://github.com/sendbird/stave/pull/488), [#489](https://github.com/sendbird/stave/pull/489), [#490](https://github.com/sendbird/stave/pull/490), [#491](https://github.com/sendbird/stave/pull/491), [#492](https://github.com/sendbird/stave/pull/492), [#493](https://github.com/sendbird/stave/pull/493), [#494](https://github.com/sendbird/stave/pull/494), [#495](https://github.com/sendbird/stave/pull/495), [#496](https://github.com/sendbird/stave/pull/496), [#497](https://github.com/sendbird/stave/pull/497), [#498](https://github.com/sendbird/stave/pull/498), [#499](https://github.com/sendbird/stave/pull/499), [#500](https://github.com/sendbird/stave/pull/500), [#501](https://github.com/sendbird/stave/pull/501), [#502](https://github.com/sendbird/stave/pull/502), [#503](https://github.com/sendbird/stave/pull/503), [#504](https://github.com/sendbird/stave/pull/504), [#505](https://github.com/sendbird/stave/pull/505), [#506](https://github.com/sendbird/stave/pull/506), [#507](https://github.com/sendbird/stave/pull/507), [#508](https://github.com/sendbird/stave/pull/508), [#510](https://github.com/sendbird/stave/pull/510)
## [0.18.0](https://github.com/sendbird/stave/compare/v0.17.3...v0.18.0) (2026-09-05)

### Features

* Add GPT-6 Astra as the top Codex model, align model-specific reasoning defaults, and migrate untouched legacy model, effort, shortcut, and task-preset settings.
* Add List and Board Tasks layouts with a resizable split peek, persisted view preferences, provider progress trees, and state-aware loaders.
* Add opt-in instant execution for saved macros while preserving drafts when dispatch is blocked.
* Extend Advisor effort-based deadlines and host-service/MCP backstops for longer high-effort consultations.

### Bug Fixes

* Prevent prompt enhancement from inventing mention tokens, refine composer geometry, and align managed-task notices with turn activity.
* Apply configured provider timeouts to managed tasks with explicit override precedence.

### References

* [#472](https://github.com/sendbird/stave/pull/472), [#473](https://github.com/sendbird/stave/pull/473), [#474](https://github.com/sendbird/stave/pull/474), [#475](https://github.com/sendbird/stave/pull/475), [#476](https://github.com/sendbird/stave/pull/476), [#477](https://github.com/sendbird/stave/pull/477), [#478](https://github.com/sendbird/stave/pull/478), [#479](https://github.com/sendbird/stave/pull/479), [#481](https://github.com/sendbird/stave/pull/481)

## [0.17.3](https://github.com/sendbird/stave/compare/v0.17.2...v0.17.3) (2026-09-04)

### Features

* Make Tasks paginate Jira and Crane independently, prefer Jira, expose per-source controls and status, recover from oversized Crane pages, and improve list and detail readability.
* Add a conversation context meter and a responsive four-bar composer frame with framed or classic layout modes, compact controls, and theme-aware shelves.

### Bug Fixes

* Align the expanded sidebar collapse chrome with the top bar so their height and bottom hairline form one continuous window edge.

### Performance Improvements

* Reduce active-turn renderer pressure with lower-cadence loaders, batched streaming prose updates, and bounded CPU, GPU, and heap trends in the Resources panel.
* Speed up unit-test validation by sharing one Bun process for safe suites while isolating only process-global-state leaks.

### References

* [#466](https://github.com/sendbird/stave/pull/466), [#467](https://github.com/sendbird/stave/pull/467), [#468](https://github.com/sendbird/stave/pull/468), [#469](https://github.com/sendbird/stave/pull/469), [#470](https://github.com/sendbird/stave/pull/470)

## [0.17.2](https://github.com/sendbird/stave/compare/v0.17.1...v0.17.2) (2026-09-04)

### Features

* Add a shared meaning-led `Loader` with activity cadences, tones, and reduced-motion support for response, inspection, synchronization, persistence, and tool states.
* Add Workspace Tools process registration from the right rail, live running-process counts, simplified Settings forms, and safe handling for unsaved configuration-scope changes.
* Attribute resource usage across Electron roles, renderer memory, the host service, PTYs, provider descendants, and Lens guests, and focus an existing window when a second app instance starts.

### Bug Fixes

* Explain unavailable or disabled tracker sources in Tasks and validate saved Jira queries during connection tests.
* Respect Crane's task-list capability so a disabled or unavailable list is not misreported as missing or empty.
* Stop injecting generated repository maps into the first provider turn and remove their unused generation path.

### References

* [#459](https://github.com/sendbird/stave/pull/459), [#460](https://github.com/sendbird/stave/pull/460), [#461](https://github.com/sendbird/stave/pull/461), [#462](https://github.com/sendbird/stave/pull/462), [#463](https://github.com/sendbird/stave/pull/463), [#464](https://github.com/sendbird/stave/pull/464)

## [0.17.1](https://github.com/sendbird/stave/compare/v0.17.0...v0.17.1) (2026-09-03)

### Features

* Persist project-scoped facts in SQLite with recall, remember/list/forget tools, Information panel editing, and injection into later provider turns.

### Bug Fixes

* Overlay the Enhancing/Applying chip on the composer draft so the first line does not reflow.
* Preserve provider recommendation metadata on user-input questions instead of treating the first option as recommended.
* Include Claude Haiku in picker catalogs, show the resolved Background AI model, and omit unsupported effort for Haiku.
* Pin each Lens panel to the workspace it was mounted for so switching workspaces no longer paints the wrong guest.
* Accept Crane task rows the server actually emits, including null assignee names, relative avatars, empty projects, long labels, and semantic color tokens.
* Report a Crane deployment without the task API as unavailable rather than a retryable not-found error.

### References

* [#451](https://github.com/sendbird/stave/pull/451), [#452](https://github.com/sendbird/stave/pull/452), [#453](https://github.com/sendbird/stave/pull/453), [#454](https://github.com/sendbird/stave/pull/454), [#455](https://github.com/sendbird/stave/pull/455), [#456](https://github.com/sendbird/stave/pull/456), [#457](https://github.com/sendbird/stave/pull/457)

## [0.17.0](https://github.com/sendbird/stave/compare/v0.16.7...v0.17.0) (2026-09-03)

### Features

* Ground prompt enhancement in the task's recent turns, Information panel context, repository guidance, and remembered writing preferences, with local controls for style learning and rewrite memory.
* Add a Tasks surface for assigned Crane and Jira Cloud tickets, including filtering, grouping, kickoff worktrees, editable instructions, local Stave runs, and opt-in Crane progress reporting.
* Share compatible MCP connectors across Claude, Codex, Cursor, and Kiro while preserving native provider configuration, OAuth ownership, safe redaction, and partial-apply reporting.

### Bug Fixes

* Show the Martin project card only when Martin is active or relevant to the workspace, and remove empty card chrome when no project card is available.
* Stabilize Lens guest layout, workspace parking, pointer passthrough, and panel-drag behavior across workspace switches and host resizes.
* Preserve original-detail image attachments for Codex while leaving the shared attachment contract and other provider behavior unchanged.

### Performance Improvements

* Bound host turn history and workspace session memory, persist only changed fields and messages, and replace blocking persistence writes with a bounded asynchronous quit flush.

### References

* [#443](https://github.com/sendbird/stave/pull/443), [#444](https://github.com/sendbird/stave/pull/444), [#445](https://github.com/sendbird/stave/pull/445), [#446](https://github.com/sendbird/stave/pull/446), [#447](https://github.com/sendbird/stave/pull/447), [#448](https://github.com/sendbird/stave/pull/448), [#449](https://github.com/sendbird/stave/pull/449)

## [0.16.7](https://github.com/sendbird/stave/compare/v0.16.6...v0.16.7) (2026-09-02)

### Features

* Share MCP configuration drafts across Claude and Codex, and project compatible MCP servers and skills into Cursor and Kiro sessions with provider-specific validation and protected-server filtering.
* Add per-lane Background AI controls, local MCP browser-tool settings, normalized Claude/Codex token and cache usage, and persisted per-turn cost visibility.

### Performance Improvements

* Reduce repeated prompt and background-model work with first-turn-aware context injection, stable workspace-information deduplication, bounded auxiliary inference, and provider-aligned routing.

### Chores

* Remove the obsolete codebase-exploration skill from generated guidance and the skill catalog; architecture documentation and repository context remain the discovery path.

### References

* [#440](https://github.com/sendbird/stave/pull/440), [#441](https://github.com/sendbird/stave/pull/441)

## [0.16.6](https://github.com/sendbird/stave/compare/v0.16.5...v0.16.6) (2026-09-02)

### Features

* Add saved prompt macros with optional per-item model and effort pins, insertable from the composer with `!` or the toolbar Macros control, with full CRUD in Settings → Macros.

### Bug Fixes

* Fix inaccurate delegated-agent activity display under high fan-out by making the work graph authoritative for agent rows and counts, preventing pruned subagent rows from reappearing and eliminating duplicate rows.

### References

* [#436](https://github.com/sendbird/stave/pull/436), [#438](https://github.com/sendbird/stave/pull/438)

## [0.16.5](https://github.com/sendbird/stave/compare/v0.16.4...v0.16.5) (2026-09-02)

### Bug Fixes

* Restore vertical scrolling for long Kiro runtime model catalogs.
* Adopt Claude Fable 5.1 across the model catalog, automatic routing, Advisor, runtime behavior, and provider documentation while retaining the legacy model label for existing records.
* Keep the composer control tray below the dialog layer so Review, Advisor, and Compare dialogs remain visible after opening.
* Improve prompt enhancement with more complete instruction-preserving rewrites, common wrapper cleanup, and authenticated utility-runner fallback from Codex Luna through Claude Haiku, Cursor, and Kiro.

### References

* [#431](https://github.com/sendbird/stave/pull/431), [#432](https://github.com/sendbird/stave/pull/432), [#433](https://github.com/sendbird/stave/pull/433), [#434](https://github.com/sendbird/stave/pull/434)

## [0.16.4](https://github.com/sendbird/stave/compare/v0.16.3...v0.16.4) (2026-09-01)

### Bug Fixes

* Keep multiline prompt drafts growing after a trailing `Shift+Enter`, restore wheel scrolling, protect the editor from shortcut echo insertions, and make prompt enhancement visibly locked with a reduced-motion-safe diff reveal.
* Keep the model picker to about five visible rows, preserve Cursor's advertised model order, and parse Kiro's snake_case runtime catalog.
* Keep queued follow-ups draining after steers, serialize automatic dispatch per task, retry failed dispatch once, and show each queued turn's pinned provider/model and sent-from-queue status.
* Send native ACP image blocks when the selected runtime supports them, with bounded local reads and text or path fallbacks for unsupported and oversized images.
* Allow Kiro mid-turn steering through its `_session/steer` extension and fail closed when the runtime does not support it.
* Show Cursor and Kiro account usage in the global status bar, including plan or credit buckets and reset details when available.
* Refresh runtime-backed model catalogs on demand and retain Kiro entries that report only a model name.

### References

* [#424](https://github.com/sendbird/stave/pull/424), [#425](https://github.com/sendbird/stave/pull/425), [#426](https://github.com/sendbird/stave/pull/426), [#428](https://github.com/sendbird/stave/pull/428), [#429](https://github.com/sendbird/stave/pull/429), [#430](https://github.com/sendbird/stave/pull/430)

## [0.16.3](https://github.com/sendbird/stave/compare/v0.16.2...v0.16.3) (2026-09-01)

### Bug Fixes

* Keep Hangul IME composition and English caret order intact while typing in the composer: the prompt-enhancement typewriter no longer routes the live editor value through React state, and it pins the tail of a long enhanced prompt in view while it reveals.
* Stop a follow-up Cursor or Kiro prompt from attaching the previous turn's transcript. ACP v1 `session/load` must replay history before answering, and Stave already holds that transcript, so the replay window is now discarded — while provider-namespaced notifications outside it, such as Kiro MCP startup reports during `session/new`, keep flowing.
* Report Cursor and Kiro usage honestly: a provider that reports context and cost but no token counts no longer prints a fabricated zero-token pair, and the Headroom tile states how much context is left instead of how much was used.
* Limit the model picker to about five visible rows and keep the Codex picker to the current GPT-5.6 catalog, so a runtime advertising older or experimental ids cannot lengthen the list.
* Let model shortcuts target Cursor and Kiro, and give the Cursor model row a fluid name column so long model names stop being clipped.
* Default Cursor and Kiro approvals to Auto on fresh settings and show Auto as the leftmost approval preset for every provider. Existing persisted settings are unchanged.

### References

* [#416](https://github.com/sendbird/stave/pull/416), [#417](https://github.com/sendbird/stave/pull/417), [#418](https://github.com/sendbird/stave/pull/418), [#419](https://github.com/sendbird/stave/pull/419), [#420](https://github.com/sendbird/stave/pull/420), [#421](https://github.com/sendbird/stave/pull/421), [#422](https://github.com/sendbird/stave/pull/422)

## [0.16.2](https://github.com/sendbird/stave/compare/v0.16.1...v0.16.2) (2026-09-01)

### Features

* Add Manual, Guided, and Auto approval presets for the Cursor and Kiro runtimes, and show only current models in the selector while Settings controls the rest per provider.
* Normalize Task Activity rows into provider-agnostic titles with a separate slot for provider-specific detail, fold repeated hook runs into one row, and give Codex file edits the activity rows they never produced.
* Return an accessibility outline carrying a document-scoped `ref` for every actionable element from `stave_lens_snapshot`, accept `target: ref | selector` on every Lens action tool, and add `stave_lens_reload` and `stave_lens_set_appearance`.
* Let a Cursor or Kiro approval be answered once for good: the card offers `Always allow` when — and only when — the runtime advertised the option, and Cursor persists that choice as a rule in its own allowlist so the prompt stops coming back.
* Fall back to Cursor and Kiro for utility inference through a shared read-only ACP runner, only after Claude Haiku and Codex Luna are unavailable.
* Lock the composer while a prompt enhancement runs and reveal the result progressively with explicit `Enhancing` and `Applying` states and reduced-motion support.

### Bug Fixes

* Track the Lens placeholder through a ref callback and re-measure until the rectangle settles, so panel resizes and same-size pane moves stop leaving the guest painted over its old position.
* Report a close reason on `lens:session-closed`, observe guest death in main, cap hidden guests at three with least-recently-presented eviction, and keep Lens pages muted until a tab shows them.
* Route every `lens:*` invoke handler through a sender-authorization wrapper, closing gaps on `lens:evaluate`, session close and clear, and the saved-account channels.
* Host the Lens loading badge and load-error strip in a sibling chrome plane so Dockview's render overlay can no longer bury them behind an opaque guest page.
* Borrow host-window focus for the duration of an agent-driven Lens click or keystroke and release it by id, so an action on a parked page no longer steals the caret from another workspace's composer.
* Check file size before reading and bound the turn-diff walk with realpath containment, cutting a normal repository scan from 3,358 ms and 414 MB to 111 ms and 68 MB, and stop provider-reported paths escaping the workspace root.
* Render Cursor and Kiro tool calls the way Claude and Codex already render: a canonical tool name titles the row and the command or path becomes a single chip, instead of the whole shell command being the title and then repeating itself as a chip.
* Register the resolver for a permission, question, or plan review before emitting its event. Emission is synchronous all the way to the listener, so anything that decided inside that call reached the responder before the entry existed, got `unknown-request` for a request genuinely in flight, and hung the turn until the decision timer fired.
* Send Kiro `session/prompt` under both `prompt` and `content` and select permission options by protocol kind, so Kiro turns no longer hang until the decision timer fires.
* Surface Kiro context usage and metered spend, state that Cursor reports no usage over ACP instead of rendering a false zero-token turn, and show every Claude usage window inline on the status bar including the weekly limit.
* Strip reserved runtime environment variable names from bound secrets and keep task-awareness guidance provider-neutral.

### References

* [#404](https://github.com/sendbird/stave/pull/404), [#405](https://github.com/sendbird/stave/pull/405), [#406](https://github.com/sendbird/stave/pull/406), [#407](https://github.com/sendbird/stave/pull/407), [#408](https://github.com/sendbird/stave/pull/408), [#409](https://github.com/sendbird/stave/pull/409), [#410](https://github.com/sendbird/stave/pull/410), [#411](https://github.com/sendbird/stave/pull/411), [#412](https://github.com/sendbird/stave/pull/412), [#413](https://github.com/sendbird/stave/pull/413), [#414](https://github.com/sendbird/stave/pull/414)

## [0.16.1](https://github.com/sendbird/stave/compare/v0.16.0...v0.16.1) (2026-08-31)

### Bug Fixes

* **lens:** Keep local Lens previews painted above the opaque app shell by hosting the guest root inside the app surface stacking context.
* **lens:** Retain the body-level guest root fallback so isolated renderer harnesses still mount Lens content.

### Tests

* Add host-window hit-test and pixel regression coverage that asserts Lens content is actually visible.

### References

* [#402](https://github.com/sendbird/stave/pull/402) — fix(lens): keep preview above app surface

## [0.16.0](https://github.com/sendbird/stave/compare/v0.15.3...v0.16.0) (2026-08-31)

### Features

* Add interactive Cursor Agent and Kiro CLI runtimes with bounded ACP transport, approvals, cancellation, session resume, runtime model catalogs, provider-specific controls, and delegated usage details.
* Add pull request review inboxes with Files, Conversation, and Checks views plus guarded approve, request-changes, and comment actions.
* Host Lens browser pages as renderer guests with ownership validation, focus handling, and session recovery, plus optional browser fallback for sign-in-blocked pages.
* Add a standalone CLI terminal overlay and policy controls for plugins installed through the Claude CLI.
* Improve the composer with prompt enhancement, native image inputs, and steering for queued text follow-ups.

### Bug Fixes

* Keep long-running Advisor consults visible and distinguish hook activity rows that share the same handler label.
* Isolate workspace plans, preserve kickoff fast mode, create tabs in their source pane group, and reveal button-group chrome only during interaction.

### References

* [#386](https://github.com/sendbird/stave/pull/386), [#387](https://github.com/sendbird/stave/pull/387), [#388](https://github.com/sendbird/stave/pull/388), [#389](https://github.com/sendbird/stave/pull/389), [#390](https://github.com/sendbird/stave/pull/390), [#391](https://github.com/sendbird/stave/pull/391), [#392](https://github.com/sendbird/stave/pull/392), [#393](https://github.com/sendbird/stave/pull/393), [#394](https://github.com/sendbird/stave/pull/394), [#395](https://github.com/sendbird/stave/pull/395), [#396](https://github.com/sendbird/stave/pull/396), [#397](https://github.com/sendbird/stave/pull/397), [#398](https://github.com/sendbird/stave/pull/398), [#399](https://github.com/sendbird/stave/pull/399), [#400](https://github.com/sendbird/stave/pull/400)

## [0.15.3](https://github.com/sendbird/stave/compare/v0.15.2...v0.15.3) (2026-08-21)

### Features

* Keep Advisor configuration editable while it is off, preserve model and effort choices per provider, and carry the resolved defaults through Crane dispatch approvals.
* Archive multiple Advisor consults in a bounded session log with question, advice, lifecycle, cost, post-consult activity, and user-recorded verdicts.

### Bug Fixes

* Resolve the repository's default GitHub merge method and always pass an explicit strategy to manual, auto-merge, and clean-status fallback paths.

### References

* [#382](https://github.com/sendbird/stave/pull/382), [#383](https://github.com/sendbird/stave/pull/383), [#384](https://github.com/sendbird/stave/pull/384)

## [0.15.2](https://github.com/sendbird/stave/compare/v0.15.1...v0.15.2) (2026-08-18)

### Features

* Make Turn Activity a live operational surface and retain the latest completed turn for review.

### Bug Fixes

* Restore Claude and Codex Advisor consults while hardening Codex isolation and host-service protocol framing.
* Render HTML-style `<br>` line breaks in Markdown preview without enabling arbitrary raw HTML.
* Restore full-height Lens split borders and resize gutters across native browser surfaces.

### References

* [#377](https://github.com/sendbird/stave/pull/377), [#378](https://github.com/sendbird/stave/pull/378), [#379](https://github.com/sendbird/stave/pull/379), [#380](https://github.com/sendbird/stave/pull/380)

## [0.15.1](https://github.com/sendbird/stave/compare/v0.15.0...v0.15.1) (2026-08-13)

### Bug Fixes

* Separate Crane issue references from Jira issue references, keeping linked Jira work in naming and Crane links in their own Information panel section.

### References

* [#374](https://github.com/sendbird/stave/pull/374)

## [0.15.0](https://github.com/sendbird/stave/compare/v0.14.5...v0.15.0) (2026-08-12)

### Features

* Add opt-in on-demand Advisor consults with a turn-scoped read-only grant, provider/model/effort selection, a configurable per-turn budget, lifecycle activity, cancellation, timeout, and usage tracking.
* Expose delegation controls in Settings and carry optional model and effort through child-task runtime, receipt, and retry contracts.

### Bug Fixes

* Refresh source-control status and history when active workspace turns end, including completed, interrupted, and replaced turns, while keeping overlapping refreshes ordered.
* Surface Local MCP readiness and actionable Advisor reachability states, make zero-consult turns explicit, and keep Advisor provider-event contracts aligned across Claude and Codex.

### References

* [#371](https://github.com/sendbird/stave/pull/371), [#372](https://github.com/sendbird/stave/pull/372)

## [0.14.5](https://github.com/sendbird/stave/compare/v0.14.4...v0.14.5) (2026-08-12)

### Features

* Let explicit interactive `@web` turns use the active provider's native browser integration, with connection status in Settings and Information while plan, unattended, and secondary turns remain fail-closed.
* Add restart-safe, cross-provider child-task delegation with parent-side steering, scheduled and completion heartbeats, and ghost-session protection.
* Show nested agent work in Turn Activity with docked, draggable floating, and right-rail placement modes.
* Add opt-in Martin workspace sync with context snapshots and a durable outbox for pull request, task, resource, and turn-summary events when server support is enabled.
* Attach selected pull request review threads and failed-CI excerpts as bounded external context, with individual removal and a clear-all action.
* Add a persisted sidebar Work queue with Action required, In progress, In review, and Idle lanes, plus clearer labels and a three-column Fleet board cap.

### Bug Fixes

* Improve provider and MCP startup reliability, apply managed-task permissions, reduce repeated prompt context, and fix checkpoint, model-shortcut, Lens-divider, branch-menu, sidebar-spacing, and public-doc link regressions.

### References

* [#345](https://github.com/sendbird/stave/pull/345), [#346](https://github.com/sendbird/stave/pull/346), [#347](https://github.com/sendbird/stave/pull/347), [#348](https://github.com/sendbird/stave/pull/348), [#349](https://github.com/sendbird/stave/pull/349), [#350](https://github.com/sendbird/stave/pull/350), [#351](https://github.com/sendbird/stave/pull/351), [#352](https://github.com/sendbird/stave/pull/352), [#353](https://github.com/sendbird/stave/pull/353), [#355](https://github.com/sendbird/stave/pull/355), [#356](https://github.com/sendbird/stave/pull/356), [#357](https://github.com/sendbird/stave/pull/357), [#358](https://github.com/sendbird/stave/pull/358), [#359](https://github.com/sendbird/stave/pull/359), [#360](https://github.com/sendbird/stave/pull/360), [#361](https://github.com/sendbird/stave/pull/361), [#362](https://github.com/sendbird/stave/pull/362), [#363](https://github.com/sendbird/stave/pull/363), [#364](https://github.com/sendbird/stave/pull/364), [#365](https://github.com/sendbird/stave/pull/365), [#366](https://github.com/sendbird/stave/pull/366), [#367](https://github.com/sendbird/stave/pull/367), [#368](https://github.com/sendbird/stave/pull/368), [#369](https://github.com/sendbird/stave/pull/369)

## [0.14.4](https://github.com/sendbird/stave/compare/v0.14.3...v0.14.4) (2026-08-06)

### Features

* Allow the active Lens page to play audio, capture microphone input, and select an audio output device, while continuing to reject camera, popup, unrelated, and stale-view permission requests.
* Add the macOS microphone usage description and audio-input entitlements so packaged builds can prompt for and use the microphone.
* Document the Lens media-permission behavior and cover it with focused policy and packaging tests.

### References

* [#341](https://github.com/sendbird/stave/pull/341)

## [0.14.3](https://github.com/sendbird/stave/compare/v0.14.2...v0.14.3) (2026-08-05)

### Features

* Add line-anchored inline diff comments with hover actions, persistent task-scoped threads, and support for added-file review surfaces.
* Let users hide low-urgency rows from the active workspaces list, persist those dismissals, and restore them from Settings.
* Surface project-level attention alerts for blocked or unreviewed workspace activity in the sidebar.
* Make Worker mode observable and recoverable with receipts for actual native delegation, resolved model and effort metadata, Codex child-thread activity, and one-time continuation for incomplete foreground workers.

### Bug Fixes

* Keep the conversation turn rail from intercepting text selection, links, and scrolling except on its visible tick controls, while revealing its backdrop only on hover or preview.
* Restrict Stave tool branding to managed namespaces and known bare tools so similarly named third-party tools retain their own identity.
* Bound Lens console and network event floods, summarize dropped traffic, and stop full CDP diagnostics when capture budgets are exceeded.
* Extend Advisor deadlines according to resolved effort and preserve Claude runtime diagnostics until a final SDK result is available.
* Restore provider turn liveness and stall recovery when renderer scheduling, interaction state, or persisted managed turns diverge from runtime activity.
* Deduplicate Claude MCP connector probes, wait for connector readiness before primary turns, and roll up connector status across providers.

### References

* [#330](https://github.com/sendbird/stave/pull/330), [#331](https://github.com/sendbird/stave/pull/331), [#332](https://github.com/sendbird/stave/pull/332), [#333](https://github.com/sendbird/stave/pull/333), [#334](https://github.com/sendbird/stave/pull/334), [#335](https://github.com/sendbird/stave/pull/335), [#336](https://github.com/sendbird/stave/pull/336), [#337](https://github.com/sendbird/stave/pull/337), [#338](https://github.com/sendbird/stave/pull/338), [#339](https://github.com/sendbird/stave/pull/339)

## [0.14.2](https://github.com/sendbird/stave/compare/v0.14.1...v0.14.2) (2026-08-05)

### Bug Fixes

* Restore startup for packaged desktop builds by avoiding a duplicate `require` declaration in the ESM main-process bundle.

### References

* [#328](https://github.com/sendbird/stave/pull/328)

## [0.14.1](https://github.com/sendbird/stave/compare/v0.14.0...v0.14.1) (2026-08-05)

### Features

* Add a persisted Chat setting to show or hide the conversation Turn Rail while preserving the existing visible default.
* Upgrade turn activity presentation with the `thinking-orbs` 0.2.0 lifecycle states for clearer connection, planning, agent, and work progress.

### Bug Fixes

* Snapshot the provider and model for each queued turn so changing the composer selection cannot retarget prompts already waiting to run.
* Harden Lens teardown across renderer reloads and session disposal by reconciling stale overlays, draining CDP work, bounding diagnostics and screenshots, and maintaining SQLite storage safely.
* Restore Claude usage reporting with account-aware keychain lookup, system CA support, a non-interactive CLI fallback, and parsers for current usage and reset formats.

### References

* [#320](https://github.com/sendbird/stave/pull/320), [#321](https://github.com/sendbird/stave/pull/321), [#322](https://github.com/sendbird/stave/pull/322), [#323](https://github.com/sendbird/stave/pull/323), [#324](https://github.com/sendbird/stave/pull/324), [#325](https://github.com/sendbird/stave/pull/325), [#326](https://github.com/sendbird/stave/pull/326)
## [0.14.0](https://github.com/sendbird/stave/compare/v0.13.7...v0.14.0) (2026-08-04)

### Features

* Add configurable Worker mode with composer controls, Settings, keyboard shortcuts, per-task persistence, and provider-specific profiles for Claude and Codex.
* Route Worker intents through strict IPC/runtime contracts and provider-native execution, with semantic re-resolution against the active primary model and installed runtime.

### Bug Fixes

* Improve Claude usage tracking for current limits responses, absolute and relative reset times, usage percentages, and stale OAuth credentials repaired through the CLI fallback.
* Prevent duplicate system trace headings by rendering only the remaining lines in expanded generic system-event details while preserving the specialized compaction surface.

### References

* [#316](https://github.com/sendbird/stave/pull/316), [#317](https://github.com/sendbird/stave/pull/317), [#318](https://github.com/sendbird/stave/pull/318)
## [0.13.7](https://github.com/sendbird/stave/compare/v0.13.6...v0.13.7) (2026-08-03)

### Features

* Refine assistant trace and tool presentation with calmer state-aware rendering, Stave-specific MCP identity, readable link chips, and an explicit provider-event UX catalog; suppress duplicate one-line system trace content.
* Add independently configurable attention sounds for AI questions and approvals, separate from task-completion sounds.
* Surface host-owned Advisor exchanges and primary tool activity live alongside renderer-started turns.

### Bug Fixes

* Keep snapshot diff tabs read-only and independent from working-tree polling, while adding revision-based conflict protection to live diff tabs.
* Resolve configured MCP credential environment variables from the login shell for Claude and Codex without exposing values to the renderer, model, transcript, or logs.
* Harden provider turns by dropping legacy persisted parts before strict IPC validation and restoring Claude automatic task-title inference.

### Refactors / Chores

* Add frontend CODEOWNERS and publish Advisor Interaction Map and Agent Message UX documentation and reference assets, including Pages deployment improvements.

### References

* [#304](https://github.com/sendbird/stave/pull/304), [#306](https://github.com/sendbird/stave/pull/306), [#307](https://github.com/sendbird/stave/pull/307), [#308](https://github.com/sendbird/stave/pull/308), [#309](https://github.com/sendbird/stave/pull/309), [#310](https://github.com/sendbird/stave/pull/310), [#311](https://github.com/sendbird/stave/pull/311), [#312](https://github.com/sendbird/stave/pull/312), [#313](https://github.com/sendbird/stave/pull/313), [#314](https://github.com/sendbird/stave/pull/314)

## [0.13.6](https://github.com/sendbird/stave/compare/v0.13.5...v0.13.6) (2026-08-03)

### Features

* Improve agent trace surfaces with reusable reasoning, thinking, tool-result, preview, and reduced-motion presentation patterns.

### Bug Fixes

* Keep long Ask User Question requests scrollable so their response actions remain reachable.
* Bound persistence, host-service, Lens diagnostics, and commit graph resource usage to reduce stuck loading, stale processes, and excessive memory pressure.
* Show closed-but-not-archived tasks in Task History with the correct Open or Restore behavior and preserve open-task state in workspace summaries.

### References

* [#300](https://github.com/sendbird/stave/pull/300), [#301](https://github.com/sendbird/stave/pull/301), [#302](https://github.com/sendbird/stave/pull/302), [#303](https://github.com/sendbird/stave/pull/303)

## [0.13.5](https://github.com/sendbird/stave/compare/v0.13.4...v0.13.5) (2026-08-03)

### Features

* Expand Fleet and composer workflows with workspace cards, a persistent attention rail, provider-neutral task controls, Advisor exchanges, and configurable composer controls.
* Add provider-native conversation history actions and capability-aware Claude/Codex runtime parity, including fork, rollback, rename, and safe fallbacks.
* Rebuild Commit graph as a persistent editor surface with filtering, search, paging, commit details, and readable branch and tag labels.
* Add reviewed MCP server management for Claude and Codex, including configuration CRUD, OAuth recovery, and per-server connection diagnostics.

### Bug Fixes

* Harden Lens tab teardown and diagnostics against stale traffic, WebContents lifecycle failures, and unbounded console/CDP overload; also preserve open task-pane messages and keep local change review dialogs scrollable.
* Make task-bound secrets available to Codex MCP servers through scoped primary-turn processes while keeping shared and secondary read-only processes secret-free.

### Refactors / Chores

* Add a production dependency license-compliance gate and refresh agent/provider guardrails, path checks, and runtime baseline documentation.

### References

* [#284](https://github.com/sendbird/stave/pull/284), [#285](https://github.com/sendbird/stave/pull/285), [#286](https://github.com/sendbird/stave/pull/286), [#287](https://github.com/sendbird/stave/pull/287), [#288](https://github.com/sendbird/stave/pull/288), [#289](https://github.com/sendbird/stave/pull/289), [#290](https://github.com/sendbird/stave/pull/290), [#291](https://github.com/sendbird/stave/pull/291), [#292](https://github.com/sendbird/stave/pull/292), [#293](https://github.com/sendbird/stave/pull/293), [#294](https://github.com/sendbird/stave/pull/294), [#295](https://github.com/sendbird/stave/pull/295), [#296](https://github.com/sendbird/stave/pull/296), [#297](https://github.com/sendbird/stave/pull/297), [#298](https://github.com/sendbird/stave/pull/298)
## [0.13.4](https://github.com/sendbird/stave/compare/v0.13.3...v0.13.4) (2026-07-31)

### Features

* Move the Git Graph entry point out of the Source Control panel into a dedicated right-rail button and command palette command.
* Rework git graph lane layout and edge rendering to vscode-git-graph-style geometry, confining bends to a single row near fork/merge points instead of long shallow curves spanning the whole edge.

### Bug Fixes

* Make task-bound secrets reach Codex MCP servers that authenticate through `bearer_token_env_var`, by running secret-bound primary turns in a disposable App Server process carrying the bound environment.
* Keep shared and secondary read-only Codex App Server processes secret-free and dispose the scoped process once the turn ends.
* Clarify the Settings and composer guidance for binding secrets to a task.

### References

* [#282](https://github.com/sendbird/stave/pull/282), [#284](https://github.com/sendbird/stave/pull/284)
## [0.13.3](https://github.com/sendbird/stave/compare/v0.13.2...v0.13.3) (2026-07-31)

### Features

* Bind vault secrets to tasks by environment-variable name and inject them only into agent shell processes, preserving overrides across Claude and Codex launches and thread resumes while keeping plaintext out of runtime options, prompts, transcripts, diagnostics, and logs.
* Add a `Fetch & checkout origin/main` action that fetches the remote default branch, guards dirty trees, detaches HEAD safely, and renders detached checkouts clearly across workspace surfaces.

### Bug Fixes

* Redesign the pending Ask User Question experience with accessible radio and checkbox controls, custom answers, explicit Continue and Decline actions, responsive spacing, and compact settled-state summaries.
* Scope unattended automation approvals to each run, isolating provider, Stave Local MCP, and Lens access and revoking the run's authorization when it ends.
* Keep active turns alive when the selected model changes during a conversation.
* Prevent Lens resize sash borders from overlapping adjacent surfaces.

### References

* [#275](https://github.com/sendbird/stave/pull/275), [#276](https://github.com/sendbird/stave/pull/276), [#278](https://github.com/sendbird/stave/pull/278), [#279](https://github.com/sendbird/stave/pull/279), [#280](https://github.com/sendbird/stave/pull/280), [#281](https://github.com/sendbird/stave/pull/281)
## [0.13.2](https://github.com/sendbird/stave/compare/v0.13.1...v0.13.2) (2026-07-29)

### Bug Fixes

* Stop the Stave host-service from leaking orphaned /dev/ptmx master file descriptors by releasing the pty master on teardown: the usage rate-limit CLI fallback now disposes its onData/onExit subscriptions and calls destroy() across every exit path, and the terminal runtime closes the session (running pty.destroy()) when a flow-paused child exits.

### References

* [#273](https://github.com/sendbird/stave/pull/273)
## [0.13.1](https://github.com/sendbird/stave/compare/v0.13.0...v0.13.1) (2026-07-29)

### Features

* Show the latest automation run's status, trigger, timing, result or error summary, and task or run-detail actions, hiding task navigation when no task was created.

### Bug Fixes

* Refresh stale workspace state before resolving notification deep links so tasks created in another Stave window open in the correct workspace.
* Route general web research through runtime web search and reserve Stave Lens for current-project UI validation or explicitly requested live page inspection, while keeping the unrelated bundled browser plugin disabled.
* Align unattended Automation provider behavior by auto-approving only Stave Local MCP tools, persisting the global provider timeout, and keeping isolated Codex Advisor threads gated.

### References

* [#267](https://github.com/sendbird/stave/pull/267), [#268](https://github.com/sendbird/stave/pull/268), [#269](https://github.com/sendbird/stave/pull/269), [#270](https://github.com/sendbird/stave/pull/270)
## [0.13.0](https://github.com/sendbird/stave/compare/v0.12.3...v0.13.0) (2026-07-28)

### Bug Fixes

* Automatically abort Claude and Codex turns that remain silent past the stall grace window, including backgrounded workspaces, and auto-decline unanswered Codex approvals and user-input requests.
* Keep completed Turn Activity rows in their keyed chronological positions and return the shelf to its natural height, removing completion-group flicker and blank reserved space.

### Refactors / Chores

* Split non-core App Store responsibilities and shared contracts into focused modules while preserving the existing orchestration and lowering the app-store max-lines ratchet.

### References

* [#260](https://github.com/sendbird/stave/pull/260), [#264](https://github.com/sendbird/stave/pull/264), [#265](https://github.com/sendbird/stave/pull/265)
## [0.12.3](https://github.com/sendbird/stave/compare/v0.12.2...v0.12.3) (2026-07-28)

### Features

* Replace the stacked Routines panel with a full-window Automation Center for managing automations and inspecting run history, including cadence presets, multi-day schedules, provider-aware permission modes, and model effort controls.
* Add an OS-encrypted global Secrets manager with explicit reveal and copy actions, plus per-row host editing for Lens saved accounts.

### Bug Fixes

* Preserve provider-native MCP servers by merging Claude and Codex global, project, and workspace configuration layers, refreshing sessions when resolved configuration changes while keeping Stave's authenticated server authoritative on collisions.
* Route managed-task approvals and user-input responses through the host runtime, add authoritative Stop and Take Over handling, and ignore late provider events after interruption.

### Refactors / Chores

* Refresh the README and landing page with the current Lens, Compare Runs, Local Change Review, Crane, and Fleet feature set, along with an updated hero screenshot.

### References

* [#256](https://github.com/sendbird/stave/pull/256), [#257](https://github.com/sendbird/stave/pull/257), [#258](https://github.com/sendbird/stave/pull/258), [#259](https://github.com/sendbird/stave/pull/259), [#261](https://github.com/sendbird/stave/pull/261), [#262](https://github.com/sendbird/stave/pull/262)

## [0.12.2](https://github.com/sendbird/stave/compare/v0.12.1...v0.12.2) (2026-07-27)

### Features

* Let Compare Runs and Local Change Review choose a model-specific reasoning effort, carry it into candidate, judge, and review turns, and show the selected effort in results.
* Expand Local Change Review guidance with UI and accessibility plus error-handling focus areas and descriptions for each review focus.

### Bug Fixes

* Stabilize the Turn Activity shelf while streamed content, completed work, and interaction cards update, preserving row order, height, and state-aware headlines.
* Use the nearest project's `.nvmrc` for integrated terminals, workspace scripts, Claude and Codex sessions, and browser development commands, including the resolved Node path and NVM variables.
* Let users dismiss notification-backed approval items in Fleet View so stale approvals no longer remain actionable after a session completes or is archived.

### Refactors / Chores

* Add shared model-effort and project Node environment helpers with focused regression coverage across Compare, Review, Turn Activity, provider launch, shell execution, and Fleet approval paths.
* Stabilize project-NVM validation by keeping the terminal runtime within the existing max-lines ratchet, making provider timeouts explicit in tests, and isolating executable discovery from login-shell state.

### References

* [#250](https://github.com/sendbird/stave/pull/250), [#251](https://github.com/sendbird/stave/pull/251), [#252](https://github.com/sendbird/stave/pull/252), [#253](https://github.com/sendbird/stave/pull/253), [#255](https://github.com/sendbird/stave/pull/255)
## [0.12.1](https://github.com/sendbird/stave/compare/v0.12.0...v0.12.1) (2026-07-27)

### Features

* Make Task Activity expanded and easier to scan by default, with richer tool, agent, progress, and severity details plus a Chat setting to opt out.
* Present classified Lens agent activity beside the active task without unexpectedly stealing navigation focus.

### Bug Fixes

* Render terminal cells at native and bold font weights so CJK text is legible and Latin bold output is visible.
* Persist outgoing workspace changes, keep empty task panes empty after restart, and explicitly delete archived workspace branches with verified failure feedback.
* Synchronize Crane host task turns with the renderer and carry approved model, reasoning effort, autonomy, and fast-mode settings into dispatches.
* Keep host-owned questions and approvals visible and answerable, clear orphaned Fleet attention counts, and let completed-task toasts open their originating task.
* Render Markdown frontmatter as structured editor preview content instead of treating it as ordinary document text.

### Refactors / Chores

* Normalize the Node 22 pin in `.nvmrc` to the workspace-standard `v22` notation.

### References

* [#237](https://github.com/sendbird/stave/pull/237), [#238](https://github.com/sendbird/stave/pull/238), [#239](https://github.com/sendbird/stave/pull/239), [#240](https://github.com/sendbird/stave/pull/240), [#241](https://github.com/sendbird/stave/pull/241), [#242](https://github.com/sendbird/stave/pull/242), [#243](https://github.com/sendbird/stave/pull/243), [#244](https://github.com/sendbird/stave/pull/244), [#245](https://github.com/sendbird/stave/pull/245), [#246](https://github.com/sendbird/stave/pull/246), [#247](https://github.com/sendbird/stave/pull/247), [#248](https://github.com/sendbird/stave/pull/248)
## [0.12.0](https://github.com/sendbird/stave/compare/v0.11.10...v0.12.0) (2026-07-27)

### Features

* Add Lens, Advisor, read-only Compare Judge runs, Fleet Needs me, and Crane workflows with local approval and bounded execution.
* Promote Claude Opus 5 and its 1M variant to the current Opus defaults, with Opus 4.8 fallback and persisted preset migration.
* Add anchored start times and weekdays for daily and weekly routines while preserving legacy routine history records.
* Migrate shared UI primitives to Base UI and refresh app-shell, compare-run, task-activity, and related surfaces.

### Bug Fixes

* Stabilize Lens hidden and visible sessions and bound mid-turn steering acknowledgement waits.
* Preserve task-specific chat scroll anchors and stick-to-bottom behavior across session and workspace switches.
* Prevent archived tasks from being resurrected by stale host-service workspace snapshots.
* Keep Local MCP endpoints and host-service requests recoverable with manifest refresh, retry, deadlines, and bounded shutdown cleanup.
* Make Crane dispatch and Fleet approval/result lifecycles task-authoritative and recoverable, including legacy managed-task takeover support.
* Correct Crane connector setup links and improve workspace icons, Create PR layout, Plans spacing, and Turn Activity layering.

### Refactors / Chores

* Split max-lines ratchet hotspots into cohesive modules and lower their baselines without changing public entry points or behavior.

### References

* [#220](https://github.com/sendbird/stave/pull/220), [#222](https://github.com/sendbird/stave/pull/222), [#223](https://github.com/sendbird/stave/pull/223), [#224](https://github.com/sendbird/stave/pull/224), [#225](https://github.com/sendbird/stave/pull/225), [#226](https://github.com/sendbird/stave/pull/226), [#227](https://github.com/sendbird/stave/pull/227), [#228](https://github.com/sendbird/stave/pull/228), [#229](https://github.com/sendbird/stave/pull/229), [#230](https://github.com/sendbird/stave/pull/230), [#231](https://github.com/sendbird/stave/pull/231), [#232](https://github.com/sendbird/stave/pull/232), [#233](https://github.com/sendbird/stave/pull/233), [#234](https://github.com/sendbird/stave/pull/234), [#235](https://github.com/sendbird/stave/pull/235)
## [0.11.10](https://github.com/sendbird/stave/compare/v0.11.9...v0.11.10) (2026-07-24)

### Features

* Support multiple hosts per Lens saved account with transparent vault migration and shared-host auto-fill handling.
* Show the effective model, effort, and fast-mode metadata for each assistant turn in the model chip.

### Bug Fixes

* Preserve UTF-8 input in PTY-spawned shells when Stave is launched without a locale environment.
* Restore the latest chat message and selected task surface after pane, workspace, or layout activation.
* Prevent Lens CDP calls from waiting on an approval prompt while approved-host settings are synchronizing.
* Restore model shortcut handling across the prompt input and chat input surfaces.
* Keep generated Create PR summaries grounded in the actual branch diff, commits, and tracked or untracked files.
* Improve macOS text legibility and add Geist and Inter font presets in Settings.

### References

* [#210](https://github.com/sendbird/stave/pull/210), [#211](https://github.com/sendbird/stave/pull/211), [#212](https://github.com/sendbird/stave/pull/212), [#213](https://github.com/sendbird/stave/pull/213), [#214](https://github.com/sendbird/stave/pull/214), [#215](https://github.com/sendbird/stave/pull/215), [#216](https://github.com/sendbird/stave/pull/216), [#217](https://github.com/sendbird/stave/pull/217), [#218](https://github.com/sendbird/stave/pull/218)
## [0.11.9](https://github.com/sendbird/stave/compare/v0.11.8...v0.11.9) (2026-07-24)

### Features

* Manage OS-encrypted Lens saved accounts through Local MCP CRUD tools while returning account metadata without passwords.
* Add Plan a feature, Fix an issue, and Review the code starting points that populate and focus the empty-task composer.

### Bug Fixes

* Redact nested passwords, tokens, and other sensitive values from Local MCP request logs while keeping credential mutations approval-gated.
* Keep the Kickoff dialog open while source resolution or workspace creation is busy, preserving the explicit resolution-cancel action.
* Refine Claude and Codex effort heatmap contrast with surface-based provider ramps and larger, brighter Thinking Orbs.

### References

* [#205](https://github.com/sendbird/stave/pull/205), [#206](https://github.com/sendbird/stave/pull/206), [#207](https://github.com/sendbird/stave/pull/207), [#208](https://github.com/sendbird/stave/pull/208)

## [0.11.8](https://github.com/sendbird/stave/compare/v0.11.7...v0.11.8) (2026-07-24)

### Features

* Open Task History directly from each workspace's kebab menu, including workspaces with no open tabs.
* Load archived tasks from live workspace state or persistence, and switch projects and workspaces before restoring a task from another workspace.
* Refresh provider effort heatmaps with branded Claude and Codex color ramps, animated Thinking Orbs, and a distinct Stave Auto cell.

### Bug Fixes

* Remove the legacy heatmap particle layers and respect reduced-motion preferences for effort indicators and preview transitions.

### References

* [#202](https://github.com/sendbird/stave/pull/202), [#203](https://github.com/sendbird/stave/pull/203)

## [0.11.7](https://github.com/sendbird/stave/compare/v0.11.6...v0.11.7) (2026-07-24)

### Features

* Add local Stave MCP tools to list, create, update, remove, enable, and run routines, plus manage Information attachments; managed routine configuration tools are auto-allowed for Claude while manual runs remain approval-gated.

### Bug Fixes

* Align Claude and Codex model-effort heatmaps with clearer provider color anchors, effort gradients, tooltips, keyboard navigation, responsive layout, and Auto selection behavior.

### Refactors / Chores

* Remove unused settings and dead thinking-phrase animation variants, while discarding removed legacy keys during rehydration and preserving the active Codex fast-mode migration.

### References

* [#198](https://github.com/sendbird/stave/pull/198), [#199](https://github.com/sendbird/stave/pull/199), [#200](https://github.com/sendbird/stave/pull/200)
## [0.11.6](https://github.com/sendbird/stave/compare/v0.11.5...v0.11.6) (2026-07-24)

### Bug Fixes

* Polish the combined model and effort heatmap selector with provider-specific controls, clearer previews, selected/highest-effort states, and narrow-viewport support.
* Preserve focus when opening the selector, improve keyboard and pointer feedback, and respect reduced-motion preferences.
* Enable grayscale font smoothing in the renderer for cleaner UI text on macOS and other supported platforms.

### References

* [#195](https://github.com/sendbird/stave/pull/195), [#196](https://github.com/sendbird/stave/pull/196)
## [0.11.5](https://github.com/sendbird/stave/compare/v0.11.4...v0.11.5) (2026-07-23)

### Features

* Replace separate model and effort controls with a combined Claude and Codex heatmap selector, including keyboard navigation, context-window, and fast-mode controls.
* Add a discoverable Compare Runs action to the composer and persist recent compare-run history across app restarts.
* Keep the active model picker focused on current-generation Claude and Codex models while retaining legacy names for history and migration compatibility.

### Bug Fixes

* Keep Claude AskUserQuestion prompts visible when option descriptions are omitted or options arrive as strings or `value` objects, and continue finding pending questions after later messages land.

### References

* [#191](https://github.com/sendbird/stave/pull/191), [#192](https://github.com/sendbird/stave/pull/192), [#193](https://github.com/sendbird/stave/pull/193)
## [0.11.4](https://github.com/sendbird/stave/compare/v0.11.3...v0.11.4) (2026-07-23)

### Features

* Render Figma, Jira, and Confluence links as compact service badges in chat messages and the prompt input, preserving useful service labels and raw URLs.
* Add scheduled repository routines with configurable provider settings, resource creation and attachment, manual execution, pause/resume controls, and one missed occurrence after app restart.
* Persist provider session cursors and send safe history deltas when switching back to a resumable native Claude or Codex session, falling back to full history when needed.

### Bug Fixes

* Prevent duplicate GitHub pull requests in the workspace Information panel by canonicalizing linked and current-branch identities and rejecting duplicate manual links.
* Bound Codex App Server JSON-RPC and MCP payloads, resynchronize after oversized lines, and reject affected pending responses instead of leaving sessions waiting indefinitely.
* Keep Lens CDP approvals app-wide, queued until the renderer is ready, normalized across host formats, and available when the related Lens tab is hidden or closed.

### Refactors / Chores

* Add regression coverage and documentation for service-link tokenization, scheduled routines, Lens CDP approvals, Codex transport bounds, and provider session cursor compatibility.

### References

* [#183](https://github.com/sendbird/stave/pull/183), [#184](https://github.com/sendbird/stave/pull/184), [#185](https://github.com/sendbird/stave/pull/185), [#186](https://github.com/sendbird/stave/pull/186), [#187](https://github.com/sendbird/stave/pull/187), [#188](https://github.com/sendbird/stave/pull/188), [#189](https://github.com/sendbird/stave/pull/189)

## [0.11.3](https://github.com/sendbird/stave/compare/v0.11.2...v0.11.3) (2026-07-23)

### Bug Fixes

* Restore Dockview tab context menus above pane content in custom themes by defining the missing overlay z-index token.
* Preserve the existing semantic context-menu colors while restoring the custom theme's overlay fallback.
* Wait for the Archive context-menu item to be visible in the last-active-task E2E flow before activating it.

### References

* [#181](https://github.com/sendbird/stave/pull/181)

## [0.11.2](https://github.com/sendbird/stave/compare/v0.11.1...v0.11.2) (2026-07-22)

### Bug Fixes

* Load the latest persisted task messages when activating an unloaded task pane, so restored or compacted panes show current conversation content instead of only the older-message backfill button.
* Retry latest task-message hydration when reselecting an active task with no resident messages, keeping pane activation reliable after persistence restores.
* Add persistence regression coverage for task-pane message hydration.

### References

* [#179](https://github.com/sendbird/stave/pull/179)

## [0.11.1](https://github.com/sendbird/stave/compare/v0.11.0...v0.11.1) (2026-07-22)

### Bug Fixes

* Preserve the active task chat surface when switching workspaces with terminal tabs open, preventing blank panes caused by transient Dockview focus changes.
* Fall back to an available non-terminal pane when persisted active-surface state points at a missing panel, and align pane tabs and context menus with Stave semantic theme tokens.
* Return normal command failures from the browser dev bridge when process spawning fails so clients can degrade gracefully.

### References

* [#177](https://github.com/sendbird/stave/pull/177)
## [0.11.0](https://github.com/sendbird/stave/compare/v0.10.7...v0.11.0) (2026-07-22)

### Features

* Add universal pane tabs for tasks, editors, terminals, CLI sessions, compare runs, and Lens sessions, with splits, persistence, and session-scoped state.
* Add OS-encrypted Lens saved accounts with multiple accounts per hostname, automatic field filling, and explicit MCP fill controls.
* Review local working-tree or branch changes before push with selectable provider/model overrides while preserving the active composer draft.

### Bug Fixes

* Keep background workspace turns' activity and stall tracking alive so queued follow-ups can continue after a workspace switch.
* Restore pasted Finder file attachments on Electron 32+ and prevent stale model-selector reopen events after composer remounts.
* Improve kickoff loading and first-task provider/model/effort setup, and skip automatic Information panel resource filling for default workspaces.

### References

* [#168](https://github.com/sendbird/stave/pull/168), [#169](https://github.com/sendbird/stave/pull/169), [#170](https://github.com/sendbird/stave/pull/170), [#171](https://github.com/sendbird/stave/pull/171), [#172](https://github.com/sendbird/stave/pull/172), [#173](https://github.com/sendbird/stave/pull/173), [#174](https://github.com/sendbird/stave/pull/174), [#175](https://github.com/sendbird/stave/pull/175)
## [0.10.7](https://github.com/sendbird/stave/compare/v0.10.6...v0.10.7) (2026-07-21)

### Features

* Add a source-aware workspace kickoff flow that classifies briefs, resolves proposals with provider fallback, creates branches, seeds first tasks, and carries linked resources into workspace context.
* Add configurable Information panel sections and per-project kickoff settings for branch naming, source, model, and prompt controls.

### Bug Fixes

* Remember Claude and Codex runtime preferences per selected model, including mode, effort, and fast-mode controls.
* Keep Claude subagent results inside the active Stave turn by forcing built-in Agent calls into the foreground.
* Let Codex `/compact` use native App Server compaction while preserving manual boundary events and summarized thread history.
* Prefer Stave Lens for Codex browser inspection by disabling the bundled browser plugin and adding explicit Lens guidance.
* Auto-detect and idempotently upsert Jira, GitHub PR, Confluence, Figma, Slack, Storybook, and Amplify resources from prompts.
* Display Claude Fable weekly limits in the status bar, and wrap long links and inline code tokens in chat messages.
* Remove the redundant task title bar while keeping Managed Task takeover in the task tab overflow menu.

### References

* [#158](https://github.com/sendbird/stave/pull/158), [#159](https://github.com/sendbird/stave/pull/159), [#160](https://github.com/sendbird/stave/pull/160), [#161](https://github.com/sendbird/stave/pull/161), [#162](https://github.com/sendbird/stave/pull/162), [#163](https://github.com/sendbird/stave/pull/163), [#165](https://github.com/sendbird/stave/pull/165), [#166](https://github.com/sendbird/stave/pull/166), [#167](https://github.com/sendbird/stave/pull/167)
## [0.10.6](https://github.com/sendbird/stave/compare/v0.10.5...v0.10.6) (2026-07-16)

### Features

* Add manual “Send now” dispatch for queued chat turns while idle or after a stalled turn, preserving composer drafts and preventing duplicate sends.
* Improve Fleet View triage with clickable task rows, filters, collapsible sections, keyboard navigation, and loaded-workspace attention status.
* Harden terminal and provider session reliability with bounded output flow control, PTY acknowledgements, bounded transcripts, restart snapshots, OSC 133 status, persistence hydration, and Codex checkpoint provenance.

### Bug Fixes

* Prevent concurrent in-app update helpers and archived worktree revival by coordinating installation locks, managed symlink cleanup, and archive tombstone reconciliation.
* Make Create PR safer with change-aware file selection, batch staging, repository merge-method settings, cached GitHub authentication, and retained PR URLs when auto-merge setup fails.
* Make skill autocomplete rank exact slugs first, including immediate Enter/Tab selection, and document that behavior.
* Make CI deterministic with isolated Bun test execution and reliability checks that prevent process-global mock leakage and catch structural regressions.

### References

* [#149](https://github.com/sendbird/stave/pull/149), [#150](https://github.com/sendbird/stave/pull/150), [#151](https://github.com/sendbird/stave/pull/151), [#152](https://github.com/sendbird/stave/pull/152), [#153](https://github.com/sendbird/stave/pull/153), [#154](https://github.com/sendbird/stave/pull/154), [#155](https://github.com/sendbird/stave/pull/155), [#156](https://github.com/sendbird/stave/pull/156)
## [0.10.5](https://github.com/sendbird/stave/compare/v0.10.4...v0.10.5) (2026-07-13)

### Bug Fixes

* Keep queued follow-up turns attached to their task-owned workspace when the user switches workspaces during asynchronous auto-routing.
* Restore direct Create PR with explicit staged-file selection, preflight review, workspace-safe async guards, configurable descriptions, and repository-aware auto-merge methods.
* Use a compact, left-aligned embedded layout for Notes markdown previews in the Information panel.
* Highlight selected Settings options with the existing primary action color for clearer radio-style controls.

### References

* [#144](https://github.com/sendbird/stave/pull/144), [#145](https://github.com/sendbird/stave/pull/145), [#146](https://github.com/sendbird/stave/pull/146), [#147](https://github.com/sendbird/stave/pull/147)
## [0.10.4](https://github.com/sendbird/stave/compare/v0.10.3...v0.10.4) (2026-07-13)

### Features

* Link an existing git worktree from the New Workspace dialog by entering or browsing to its path, including worktrees owned by another clone.
* Persist linked workspaces without duplicating them during discovery, and archive them safely by removing only Stave's symlink while preserving the external worktree and branch.
* Add the original Stave Score light theme and Stave Nocturne dark theme with complete core and extended token coverage.

### References

* [#141](https://github.com/sendbird/stave/pull/141), [#142](https://github.com/sendbird/stave/pull/142)
## [0.10.3](https://github.com/sendbird/stave/compare/v0.10.2...v0.10.3) (2026-07-13)

### Features

* Add persisted per-slot effort overrides to Alt+1..0 model shortcuts, scope choices to each provider and Codex model capability, and show configured effort in the keyboard shortcut reference.

### Bug Fixes

* Route Create PR through the active workspace's shared `ship` skill, removing renderer-owned draft orchestration and making the ready-PR plus auto-merge workflow workspace-safe.

### References

* [#138](https://github.com/sendbird/stave/pull/138), [#139](https://github.com/sendbird/stave/pull/139)
## [0.10.2](https://github.com/sendbird/stave/compare/v0.10.1...v0.10.2) (2026-07-10)

### Bug Fixes

* Refresh Claude and Codex MCP sessions only when their configuration changes, while deferring Codex restarts until active turns finish.
* Add read-only MCP server discovery in Settings → MCP without exposing secrets or command details to the renderer.
* Prevent the prompt composer from inserting an extra line break after a message is sent.

### References

* [#135](https://github.com/sendbird/stave/pull/135), [#136](https://github.com/sendbird/stave/pull/136)
## [0.10.1](https://github.com/sendbird/stave/compare/v0.10.0...v0.10.1) (2026-07-10)

### Bug Fixes

* Scope every Codex reasoning-effort picker (preset editor, chat-input cycle, settings default, providers-section help) to what the currently selected model actually supports, clamping to the nearest valid effort on model switch instead of always offering the full scale.
* Default Codex effort now prefers the model's own recommended default, falling back to `medium` only when unknown.
* Add the missing `max`/`ultra` reasoning-effort entries to the providers-section reasoning help list.
* Merge the Codex App Server's live `model/list` catalog with the static GPT-5.6 catalog so newer models stay selectable even against an older installed Codex binary.
* Fix the preset-edit popover in the preset bar closing itself immediately due to Radix's default focus-return stealing focus from the freshly opened editor.

### References

* [#133](https://github.com/sendbird/stave/pull/133)

## [0.10.0](https://github.com/sendbird/stave/compare/v0.9.1...v0.10.0) (2026-07-10)

### Features

* Adopt the GPT-5.6 model family for Codex: add `gpt-5.6-sol`/`gpt-5.6-terra`/`gpt-5.6-luna`, make `gpt-5.6-terra` the new Codex default (shortcuts, task presets, recommended selector), and extend `codexReasoningEffort` with `max`/`ultra` tiers; retire `gpt-5.4`/`gpt-5.4-mini`/`gpt-5.3-codex-spark` from the picker and switch the turn-summary light model default to `gpt-5.6-luna`.

### Bug Fixes

* Fix Claude usage reset time showing "unknown" when the OAuth endpoint returns `resets_at` as an ISO-8601 or numeric string instead of a JS number.
* Show the normal pointer cursor on sidebar project/workspace rows, keeping the grab cursor only during an active long-press drag.
* Align the project workspace count badge to the far right and keep row actions overlaid on hover/focus without reserving layout space.

### References

* [#128](https://github.com/sendbird/stave/pull/128), [#129](https://github.com/sendbird/stave/pull/129), [#130](https://github.com/sendbird/stave/pull/130), [#131](https://github.com/sendbird/stave/pull/131)
## [0.9.1](https://github.com/sendbird/stave/compare/v0.9.0...v0.9.1) (2026-07-09)

### Bug Fixes

* Restore the Information panel's horizontal content padding dropped by the long-press-drag change, and darken the sidebar background so it reads as a distinct layer from the GNB/chat panel across the default and built-in themes.
* Fix Settings cards stacking duplicate padding on top of the base card style, unify three hand-rolled selection-button grids into a shared toggle-chip control, and widen the Settings content column.
* Fix the status bar showing `—` for both Claude and Codex usage: map the credits-based `individualLimit` response shape for business-plan Codex accounts, probe `CLAUDE_CONFIG_DIR`-aware keychain/credential paths for Claude, and make the CLI `/usage` fallback parser more robust (strip ANSI escapes, wait for an idle prompt, raise the timeout); also swap the bar order so usage sits left of memory.

### References

* [#124](https://github.com/sendbird/stave/pull/124), [#125](https://github.com/sendbird/stave/pull/125), [#126](https://github.com/sendbird/stave/pull/126)

## [0.9.0](https://github.com/sendbird/stave/compare/v0.8.7...v0.9.0) (2026-07-09)

### Features

* Add a VSCode-style bottom status bar showing live Codex and Claude usage/rate-limit meters, polled every 60s; relocate the sidebar's memory/CPU popover into the bar as its first segment.
* Read Claude usage via the Claude Code CLI's own OAuth token (macOS Keychain, falling back to `~/.claude/.credentials.json`) with a hidden-CLI `/usage` fallback when the OAuth endpoint is unavailable — no separate API key needed.
* Replace the sidebar's dedicated "edit mode" reorder UI with press-and-hold drag directly on rows and section headers, applied to both the project/workspace sidebar and the Information panel's sections.
* Add `sidebarShowFleetView`, `sidebarShowActiveWorkspaces`, and `sidebarActiveWorkspaceLimit` settings to control sidebar display.
* Reorganize Settings into a searchable sidebar (command palette and Lens under Interface, provider sections under AI & Agents), standardize settings cards/fields, and move active-turn steering into Chat.

### Fixes

* Restore keyboard-accessible drag reordering via a shared `useLongPressSortableSensors()` hook, since removing the drag-handle buttons had left the pointer-only sensors with no accessible fallback.
* Guard the sidebar row's click-to-open and the Information panel section header's accordion toggle against firing right after a completed drag reorder.
* Skip the active-workspace status computation entirely when the "Active Workspaces" sidebar section is hidden, instead of only hiding it at render time.
* Mark Codex raw config as Advanced and remove an unused Rules section from Settings.

### References

* [#120](https://github.com/sendbird/stave/pull/120), [#121](https://github.com/sendbird/stave/pull/121), [#122](https://github.com/sendbird/stave/pull/122)

## [0.8.7](https://github.com/sendbird/stave/compare/v0.8.6...v0.8.7) (2026-07-08)

### Features

* Add a Settings toggle (Settings → Steer / Queue) as the primary on/off control for mid-turn steering, keeping the `STAVE_ENABLE_MID_TURN_STEERING` env var as a backward-compatible fallback; hide the steer option in chat input entirely when the setting is off.
* Add an `@lens` prompt mention that injects the live Lens browser state (current URL, page title, loading status) as retrieved context, with an `@info:browser` alias and a fallback message when the panel is closed or empty.
* Flatten the app shell to a Superset/Orca-style flat UI: remove glassmorphism app-wide, add a Fleet View entry and "Active workspaces" list above the project list, convert Settings into a full-screen surface, and extend the Information panel with an Amplify Link section, drag-to-reorder sections, markdown-rendered Notes, and a header-integrated Plans count/refresh.
* Add a "cover chat" display mode to Lens alongside the existing fullscreen mode.

### Fixes

* Redesign the Steer/Queue composer into a single morphing Send/Stop button (Codex-style), remove the floating "Adjust current work" secondary button and its dual-key tooltips, add Esc-to-stop while composing, and restyle queued-turn cards as floating hover-revealed cards.
* Interrupt the Claude provider turn as soon as `ExitPlanMode` is detected so a plan-mode turn always reaches a final `result`/`done` state instead of getting stuck "in progress".
* Stabilize the `@`-mention autocomplete palette so it only closes on outside pointer-down clicks, not transient focus changes, fixing autocomplete item clicks inside the portaled popover.

### References

* [#114](https://github.com/sendbird/stave/pull/114), [#115](https://github.com/sendbird/stave/pull/115), [#116](https://github.com/sendbird/stave/pull/116), [#117](https://github.com/sendbird/stave/pull/117), [#118](https://github.com/sendbird/stave/pull/118)

## [0.8.6](https://github.com/sendbird/stave/compare/v0.8.5...v0.8.6) (2026-07-07)

### Features

* Add explicit mid-turn steer controls so users can choose per message whether to queue a follow-up or inject it into the currently running turn, with a Settings option to swap the Enter/Tab mapping.
* Add token-budget guidance to injected Stave task awareness context, make Lens MCP reads cheaper by default with bounded HTML/log outputs, and document low-token Local MCP usage patterns.
* Improve the `stave-worktree-pr-flow` skill by reducing redundant guardrails and extracting PR/commit conventions for better progressive disclosure.

### Fixes

* Preserve pasted image MIME metadata through provider image contexts and stop transport compaction from sending empty image payload metadata.
* Fix preset settings behavior across the settings dialog, task preset editor, and app store.

### References

* [#109](https://github.com/sendbird/stave/pull/109), [#110](https://github.com/sendbird/stave/pull/110), [#111](https://github.com/sendbird/stave/pull/111), [#112](https://github.com/sendbird/stave/pull/112), [#18](https://github.com/sendbird/stave/pull/18)

## [0.8.5](https://github.com/sendbird/stave/compare/v0.8.3...v0.8.5) (2026-07-02)

### Features

* Replace the prompt textarea with a Lexical-backed editor that renders slash commands, skills, and Information references as inline chips.
* Add Information autocomplete via `@`, with support for section/item references included in provider context.
* Support chip stability across multiple insertions, Enter/Tab chip selection, Backspace chip deletion, and updated placeholder hint (`@ for Information`).

### Fixes

* Remove the accidental `packageManager` field that pinned the project to Yarn so the release build again follows the Bun dependency traversal path used by electron-builder.

### References

* [#104](https://github.com/sendbird/stave/pull/104), [#107](https://github.com/sendbird/stave/pull/107)

# Changelog

All notable changes to Stave are documented in this file.

## [0.8.3](https://github.com/sendbird/stave/compare/v0.8.2...v0.8.3) (2026-07-02)

### Fixes

* Add direct Settings navigation for Models and keep Auto routing model controls discoverable from the command palette.
* Move script editing into a dedicated Scripts settings section with reusable script manager tabs for actions, services, hooks, targets, environment values, and logs.
* Add command-palette actions for runnable workspace scripts and hooks, backed by the active workspace scripts runtime.
* Improve workspace script runtime state, origin handling, ANSI log rendering, and panel behavior for running, stopping, and inspecting scripts.
* Reduce terminal panel inset padding for both docked terminals and CLI session terminals.

### References

* [#100](https://github.com/sendbird/stave/pull/100), [#101](https://github.com/sendbird/stave/pull/101), [#102](https://github.com/sendbird/stave/pull/102)

## [0.8.2](https://github.com/sendbird/stave/compare/v0.8.1...v0.8.2) (2026-07-02)

### Features

* Add editable workspace labels in the project sidebar, including inline rename support for active workspaces.
* Allow optional labels when creating a workspace while preserving the underlying git branch name.
* Filter project workspaces by label or branch name.

### Fixes

* Constrain the New Workspace dialog to the viewport height and allow the form content to scroll when it grows taller than the screen.

### References

* [#97](https://github.com/sendbird/stave/pull/97), [#98](https://github.com/sendbird/stave/pull/98)

## [0.8.1](https://github.com/sendbird/stave/compare/v0.8.0...v0.8.1) (2026-07-02)

### Features

* Add Auto Routing with deterministic heuristics, optional Claude classification, provider stickiness, objective tuning, safety escalation, and eligible-model controls.
* Add a per-workspace settings dialog from workspace rows, grouping sync status and workspace scripts while simplifying the global Tooling settings section.
* Add Claude Sonnet 5, Claude Sonnet 5 (1M), and Claude Fable 5 to the model catalog while upgrading settings-scoped legacy Sonnet aliases.
* Preserve image attachments through prompt batch staging and provider context, with Lens visual comment screenshots gated by the image-context setting.

### Fixes

* Interrupt stalled provider turns when the user sends a new message and add Claude turn-behavior guardrails against impossible autonomous follow-up promises.
* Preserve bottom inset padding in docked terminals by moving terminal shell padding onto `.xterm`.
* Refine workspace-row action placement so expanded workspace rows keep title padding and hover controls aligned.

### References

* [#88](https://github.com/sendbird/stave/pull/88), [#89](https://github.com/sendbird/stave/pull/89), [#90](https://github.com/sendbird/stave/pull/90), [#91](https://github.com/sendbird/stave/pull/91), [#92](https://github.com/sendbird/stave/pull/92), [#93](https://github.com/sendbird/stave/pull/93), [#94](https://github.com/sendbird/stave/pull/94), [#95](https://github.com/sendbird/stave/pull/95)

## [0.8.0](https://github.com/sendbird/stave/compare/v0.7.7...v0.8.0) (2026-06-30)

### Features

* Queue multiple follow-up prompts while a task is running, with FIFO delivery, inline edit/delete controls, and automatic send of the next queued prompt after the active turn completes.
* Stage prompt fragments with `Shift+Enter` and merge the staged batch with the composer body on send.
* Attach Lens visual comments from the browser annotation overlay through Lens, chat state, assistant traces, and the composer as compact structured chips.
* Strengthen Lens element picker and box-inspect flows across browser session events, IPC, preload, and the Lens panel.

### Changes

* Extend prompt draft persistence for multi-turn queues, staged prompt batches, and structured annotation attachments while preserving legacy `queuedNextTurn` compatibility.

### References

* [#86](https://github.com/sendbird/stave/pull/86)

## [0.7.7](https://github.com/sendbird/stave/compare/v0.7.6...v0.7.7) (2026-06-30)

### Features

* Add a Git Graph editor view with lane visualization, commit detail/diff loading, and commit/ref context-menu actions backed by shell-safe git invocation.
* Add configurable Claude plan-mode approval scopes so read-only Bash, Task, and MCP tool classes can be auto-allowed while mutating tools stay denied.
* Open Markdown files in preview mode by default and add a persisted workspace-sidebar row display mode for expanded or compact workspace rows.

### Fixes

* Stop Claude plan-mode turns from continuing to run tools after `ExitPlanMode`, allowing the user to review the presented plan immediately.
* Preserve serialized tool input on approval message parts so approval history includes the full command or argument context.
* Improve Lens element picking and annotation prompts with compact selector/style/source summaries, safer picker teardown, and no raw HTML payload injection.
* Keep Lens visible only when floating surfaces actually intersect the preview, and move toast placement away from the embedded browser surface.

### References

* [#77](https://github.com/sendbird/stave/pull/77), [#78](https://github.com/sendbird/stave/pull/78), [#79](https://github.com/sendbird/stave/pull/79), [#80](https://github.com/sendbird/stave/pull/80), [#81](https://github.com/sendbird/stave/pull/81), [#82](https://github.com/sendbird/stave/pull/82), [#83](https://github.com/sendbird/stave/pull/83), [#84](https://github.com/sendbird/stave/pull/84)

## [0.7.6](https://github.com/sendbird/stave/compare/v0.7.5...v0.7.6) (2026-06-30)

### Fixes

* Prevent archived workspaces from reappearing after restart by persisting archived workspace paths and filtering them during store hydration.
* Keep file opening fast in large workspaces by removing project-wide source and `node_modules` type graph mirroring from the built-in Monaco path.

### Changes

* Remove the Zen Mode feature, including its layout components, command palette action, keyboard shortcut, tests, and public docs.
* Clarify language intelligence docs so project-wide module resolution and navigation are described as Project Language Server behavior.

### References

* [#73](https://github.com/sendbird/stave/pull/73), [#74](https://github.com/sendbird/stave/pull/74), [#75](https://github.com/sendbird/stave/pull/75)

## [0.7.5](https://github.com/sendbird/stave/compare/v0.7.4...v0.7.5) (2026-06-29)

### Fixes

* Speed up file opening by excluding `.stave` worktree data from filesystem and source-file scans.
* Avoid reloading shared workspace TypeScript declaration libraries for every focused source file while still refreshing file-specific source models.

### References

* [#71](https://github.com/sendbird/stave/pull/71)

## [0.7.4](https://github.com/sendbird/stave/compare/v0.7.3...v0.7.4) (2026-06-29)

### Features

* Add a Lens box-model inspector for content, padding, border, and margin, including MCP tools for element inspection and spacing measurement.

### Fixes

* Surface Codex goal progress near the prompt composer without redundant `/goal` transcript messages, while keeping turn and tool running indicators separate.
* Open generated Orbit service URLs in Lens by default, with external browser open and copy URL kept as secondary actions.

### References

* [#67](https://github.com/sendbird/stave/pull/67), [#68](https://github.com/sendbird/stave/pull/68), [#69](https://github.com/sendbird/stave/pull/69)

## [0.7.3](https://github.com/sendbird/stave/compare/v0.7.2...v0.7.3) (2026-06-25)

### Fixes

* Normalize Codex App Server `minimal` reasoning effort to `low` to avoid API rejections, and extract nested error messages for clearer inline display.
* Prevent application freeze when loading large files by checking file size before reading; oversized files report a `too-large` state with actionable size metadata instead of blocking the renderer.

### References

* [#64](https://github.com/sendbird/stave/pull/64)
* [#65](https://github.com/sendbird/stave/pull/65)

## [0.7.2](https://github.com/sendbird/stave/compare/v0.7.1...v0.7.2) (2026-06-24)

### Fixes

* Improve Lens browser session handling by using a project-scoped profile by default, with a workspace-isolated option.
* Route OAuth and SSO popup windows through the Lens browser profile and add clear-session controls.
* Hide the native Lens view behind app dialogs and overlays while simplifying the Lens toolbar layout.

### References

* [#61](https://github.com/sendbird/stave/pull/61)

## [0.7.1](https://github.com/sendbird/stave/compare/v0.7.0...v0.7.1) (2026-06-24)

### Bug Fixes

* Fix the packaged desktop white screen by resolving preload and renderer entries from emitted main chunks.
* Add regression coverage for packaged Electron asset paths from both `out/main` and `out/main/chunks`.

### References

* [#59](https://github.com/sendbird/stave/pull/59)

## [0.7.0](https://github.com/sendbird/stave/compare/v0.6.0...v0.7.0) (2026-06-24)

### Features

* Expand Lens with MCP-managed browser sessions, visual annotations, screenshots, downloads, CDP-gated inspection, console/network panels, fullscreen mode, and updated user docs.
* Add workspace and fleet workflows for verification runs, structured todos, checks, fix-with-agent/review flows, progress and failure notifications, and top-level fleet lanes.
* Persist turn events and workspace task context more durably, including current task awareness, richer Information panel resources, and stale workspace result fencing.
* Move Codex to the App Server protocol surface with the 0.142.0 baseline, plan-mode config overrides, slash-command handling, goal lifecycle, trusted tools, approval/elicitation mapping, and longer provider timeouts.
* Add source-control branch fetch/pull actions, PR opening and review surfaces, and intent-guard checks against pinned product intent.
* Improve terminal, layout, and sidebar UX with xterm.js dock rendering for zoom/DPR stability, unclipped toolbar buttons, and refined Information panel spacing and ordering.

### Bug Fixes

* Surface chat truncation warnings and keep persisted message IDs anchored to durable turn totals with a capped resident window.
* Preserve Lens annotation sessions and prevent Local MCP task starts from crashing when task message counts are forwarded.
* Keep archived or stale workspace task results from resurfacing and let Codex continue after `/goal` commands.
* Restore Pages build/typecheck CI and release-commit-only Pages deployment behavior.

### References

* [#21](https://github.com/sendbird/stave/pull/21), [#22](https://github.com/sendbird/stave/pull/22), [#23](https://github.com/sendbird/stave/pull/23), [#31](https://github.com/sendbird/stave/pull/31), [#32](https://github.com/sendbird/stave/pull/32), [#33](https://github.com/sendbird/stave/pull/33), [#34](https://github.com/sendbird/stave/pull/34), [#35](https://github.com/sendbird/stave/pull/35), [#36](https://github.com/sendbird/stave/pull/36), [#37](https://github.com/sendbird/stave/pull/37), [#38](https://github.com/sendbird/stave/pull/38), [#39](https://github.com/sendbird/stave/pull/39), [#40](https://github.com/sendbird/stave/pull/40), [#41](https://github.com/sendbird/stave/pull/41), [#42](https://github.com/sendbird/stave/pull/42), [#43](https://github.com/sendbird/stave/pull/43), [#44](https://github.com/sendbird/stave/pull/44), [#45](https://github.com/sendbird/stave/pull/45), [#46](https://github.com/sendbird/stave/pull/46), [#47](https://github.com/sendbird/stave/pull/47), [#48](https://github.com/sendbird/stave/pull/48), [#49](https://github.com/sendbird/stave/pull/49), [#50](https://github.com/sendbird/stave/pull/50), [#51](https://github.com/sendbird/stave/pull/51), [#52](https://github.com/sendbird/stave/pull/52), [#53](https://github.com/sendbird/stave/pull/53), [#54](https://github.com/sendbird/stave/pull/54), [#55](https://github.com/sendbird/stave/pull/55), [#56](https://github.com/sendbird/stave/pull/56), [#57](https://github.com/sendbird/stave/pull/57)

## [0.6.0](https://github.com/sendbird/stave/compare/v0.5.1...v0.6.0) (2026-06-17)

### Features

* Revamp Claude and Codex provider runtime integration, IPC schemas, runtime options, and model defaults.
* Streamline app surfaces by removing legacy Stave Auto, Muse, and Coliseum fan-out UI, docs, screenshots, helpers, and tests.
* Refresh workspace/task shell behavior, provider settings, prompt presets, command palette entries, and shared shadcn motion primitives.
* Update release workflow test coverage for the current GitHub CLI release upload path.

### References

* [#19](https://github.com/sendbird/stave/pull/19)

## [0.5.1](https://github.com/sendbird/stave/compare/v0.5.0...v0.5.1) (2026-04-29)

### Features

* **workspace:** improve branch selector ([#14](https://github.com/sendbird/stave/issues/14)) ([bc20e96](https://github.com/sendbird/stave/commit/bc20e967b9463d9cb254f2346c4409895c48b6f7))

### Bug Fixes

* **install:** point release flow to sendbird repo ([#12](https://github.com/sendbird/stave/issues/12)) ([329c284](https://github.com/sendbird/stave/commit/329c284ab3e21e14e6c0c43d4f7fbb239651d5a3))
* prefer gpt-5.5 defaults ([#13](https://github.com/sendbird/stave/issues/13)) ([dccd55e](https://github.com/sendbird/stave/commit/dccd55e5be0ee243f0eb13b8506ed707ab4158c9))
* **scripts:** use node-compatible entrypoint guards ([#15](https://github.com/sendbird/stave/issues/15)) ([4075cd5](https://github.com/sendbird/stave/commit/4075cd51fff7aa80e2e1c8284af38bb19164f988))

## [0.5.0] - 2026-04-22

### Highlights

- Open-source baseline release for `sendbird/stave` under Apache License 2.0.
- Desktop AI coding workspace with task-oriented Claude and Codex chats, editor and terminal surfaces, workspace memory, and local automation.
- GitHub-release-based macOS installer, in-app update flow, public docs site, and cleaned contributor documentation for the initial OSS release.

### Notes

- This release establishes the clean public starting point for the `sendbird/stave` repository.
