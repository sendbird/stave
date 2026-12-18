# Agent Runs And Their Stages

## Summary

When you assign work to an agent, one owner carries it through a **Work**
stage. By default, Implementer, Lead, Supervisor, Debugger and UI Polisher get
an independent review for unmerged source changes. A saved **workflow** defines its
own stages, including any Stave actions such as opening a draft pull request
or watching its checks. The run checks in at the points you choose under
**Check in with me**, or when it needs you.

The product calls one a **Run**; inside Stave the engine is called an *agent
run* (`AgentRun`). The product shows the agent, its stages and its result.
Legacy runs, started from playbooks before playbooks folded
into agents finish as they are, and their surfaces keep working.

## Hand Off A Goal And Leave It

You give an agent an outcome; the run carries it to a checked result and
calls you only when it needs a decision.

**Set up once**

1. Give the agent **Permission: Auto** (Agents → the agent → **How it runs**).
   With any other permission the run stops at each approval card.
2. Add a workspace check: Settings → Projects → **Runner** → a
   **Command** (an action in `.stave/scripts.json`) that runs your checks, for example `bun run typecheck && bun test`
   ([Workspace Scripts](workspace-scripts.md)). With one configured, a write
   agent's run is done only when Stave runs that action itself and it passes.
3. For work you want reviewed before it counts as done, add a review stage
   ([Bigger goals](#bigger-goals)).

**Start**: Agents → the agent → **Assign…**, write the outcome and what proves
it, pick where it works, **Assign**. Or pick the agent in the composer and
send.

**What happens without you**

| Situation | What the run does |
|---|---|
| The agent edits files or runs commands | The provider's classifier allows safe actions (Claude auto mode, Codex auto-review); only what it cannot decide asks you |
| The run takes many turns | Stave stops an unfinished run at the 200-turn ceiling and gives the reason |
| The agent asks a question | The card stays until you answer, across app restarts; your answer continues the run once |
| The agent says it is done | With a workspace check, done only when Stave's own check passes on the final work (**Met · checked by Stave**) |
| The next step waits for pull request checks, a review or a time | The run waits without using turns and continues when it happens |
| The subscription hits its usage limit | The run waits for the reset and continues on its own |

**When it needs you**: the run reads **Needs your answer** (answer the card)
or **Halted** with the reason (**Retry stage**, **Resume**, or **Take
control**). Bridge's **Action required** and a notification point to it. Every
other state continues on its own.

**Your Mac stays awake for it**: while Stave has work it continues without
you (a turn in progress, a running Run or Tars execution, or a Run waiting
for a usage reset or an outside event), it keeps the Mac from idle sleep. Once
everything left waits for you (an approval, a question, a secret request, a
sign-off, a blocked stage or a pause only you can lift), the Mac may sleep
again. A stage blocked only because Stave's reporting tool dropped still counts
as unattended work: it restarts once the tool is back. The display can
still turn off, and closing the lid can still put a Mac to sleep.

### Bigger goals

One run can take several related fixes at once. A passing check proves the
check passes, not that the change is right: a change can satisfy a check
without fixing its cause. An agent that edits files and has no workflow of its
own, such as Implementer, does this by itself: its **Review before done**
setting (Agents → the agent → **Workflow**, on **When behavior changes** by
default) adds Work → Review → Fix review findings. Under **When behavior
changes**, the Work agent assesses the verified result in its stage report
and may recommend skipping independent review for verified low-risk answers,
documentation and standalone previews. Work can also recommend skipping
Review and Fix when the whole result has already merged. Stave checks that
the clean commit is in the history of the local tracking ref for the remote
default branch. For squash or rebase merges it can also confirm a merged
GitHub PR from the same repository and branch to that default branch with
the exact same head commit. A push, pending merge or later edit does not
qualify. Work recommends review for other source, settings, agent instruction
or behavior changes and explicit review requests. For routine research,
name a specific risk that could reverse the conclusion and a way to test it
before recommending review.

At the start of Work and repair, Stave fingerprints existing changes separately
for documents and other files. It compares staged entries, file modes and
working bytes, including untracked files. Unchanged edits from before the stage
do not trigger review. Changes between the starting and final commits still
count. The 200-path report preview can be shorter than the verified scope.
The host checks up to 1,024 dirty files and 8 MiB of dirty file contents.
An incomplete fingerprint cannot establish that a change is low risk.

The decision log explains why the run kept Review. A missing verdict or a
pass that cannot be matched to the independent review and final workspace
holds the standard Review stage for verification. Check the commit and
retry Review. A request for changes still goes to repair. The run list shows
the last stage that ran, and the timeline retains skipped stages.

Stave keeps Review if the assessment is missing, the workspace revision no
longer matches, or required checks or sign-offs remain. After an independent review passes
on the final revision, Stave skips the repair if no required checks or
sign-off remain. **Always** reviews research conclusions and artifacts even
when there are no code commits. To shape the
stages yourself, give the agent three stages (Agents → the agent →
**Workflow** → **Add stage**):

1. **Implement**: do the assignment, run the workspace check, commit.
2. **Review**: **Done by** Reviewer, with **Work on the commit checked out when
   it starts** on. Instruction: review the committed change against the
   assignment without changing files. Done when: `The review lists each defect
   with file, line and reason, or says it found none.` Write a Done when the
   reviewer can meet by reporting; a reviewer asked to make defects disappear
   cannot, and its task halts.
3. **Fix review findings**: fix each defect at its cause, run the workspace
   check, commit. Done when every defect is fixed and the check passes.
   When the fix changed the reviewed commit, the run returns once to
   **Review** (attempt 2), which checks the fix commits against the earlier findings when the host can verify the first independent review. Otherwise the Reviewer checks the original work and all repairs. A passed re-review finishes the run and skips the second,
   empty repair; findings get one more repair, then the run finishes without a
   third review. The fix stage does not start its own review.

The run checks the assignment's completion criteria at the end. Only an AI
stage followed by another AI stage may leave criteria it adds unmet or
unverified for later stages; it still must meet the requirements defined for
it, including Stave workspace checks. An AI stage followed by any Stave action
is judged as before carry-forward: it must name every criterion it defines or
adds and report none of them unmet (one it could not check is reported
unverified and [does not block](#acceptance-and-check-evidence)), while
criteria from a planning stage, recorded by an earlier
stage or named in the assignment wait for the last stage, so a draft pull
request can open first. A criterion an earlier stage met stands unless a later
report or check reopens it.

The Reviewer runs on the other provider when it can and reports its findings
as its result. An agent may always call the agents its workflow names for
a stage, even when its **Can call** list leaves them out.

While a stage waits for another agent, the run reads **Running · Waiting ·
Delegated work**. A delegated run that reports a required criterion unmet
ends (**Criterion unmet**) instead of halting, and the waiting stage wakes
with its report. A delegated task that stops for your answer or a blocked
stage keeps the run waiting: open it from **Subagents** and answer or retry
it there.

A stage that reported complete waits for the work it delegated: a helper whose
turn is running, or that waits on an approval or a question, holds the stage.
A detached helper whose turn has ended does not. Its work is finished, so the
stage completes without stopping it, and the helper is recorded completed
instead of stopped (see [Delegated tasks](./delegated-tasks.md#key-controls)).

Reviewer traces a changed value to its caller and checks the guards on that path.
For design rationale, Researcher looks for the original decision in a commit or discussion.

For goals with separate parts, assign **Lead**, which splits the work across
agents and checks each result before it reports. Lead and Supervisor write
each helper's brief deeper, not bigger: the problem in the field's precise
terms, the first-hand material to start from (the failing run, logs, source or
real data), the methods to use, and the check other than the helper's own
judgment that shows the result is right. A helper settles by experiment any
choice an experiment can settle and recommends an option from what it observed;
product and preference choices come back to the lead. A planning stage writes
its acceptance criteria the same way: each one checkable by a test, a
command's output, a rendered page or a real run. **Supervisor** works like
Lead but owns one goal until it is really done: it plans, does small or tightly
coupled work itself and delegates only independent or large parts, picking
each part's provider and model from what the work needs and how much account
usage each provider has left. It runs the narrowest checks while it works and
the full checks once on the final revision, commits verified work on its own
branch, and opens or updates a draft pull request through Shipper only when
the goal asks for one. It never pushes to the default branch, merges or
releases without your request, and asks only about scope, correctness or
authority. Stave reviews its implementation commits on the other provider
when available (Review before done: behavior changes), and skips the
fix stage when that review passes. It runs on Auto with no preferred provider; a fixed or pinned model would keep
its helpers on its own provider.

## When To Use It

- For a fix or visual change, assign Debugger or UI Polisher. The agent
  follows its procedure through verification in one Work stage. For a repeated
  sequence that needs separate stages, define a workflow (Agents → the agent
  → **Workflow**) or assign Shipper to validate and publish a finished change.
- You want the task to keep moving while you do something else, and to be told
  only when it needs a decision.
- For a one-off question or a small edit, send a normal message instead. For
  scheduled work that starts a new task each time, use a
  [schedule](automations.md).

## Before You Start

- The task runs on Claude or Codex.
- Stave's local tools are on (Settings → MCP → Local MCP Server). The agent
  reports each stage through them; without them a run cannot start.
- For workflows with pull request stages, the GitHub CLI is signed in
  (`gh auth login`).

## Quick Start

1. Pick an agent in the composer's selector (`Alt+P` → **Agents**), or run
   **Assign to an agent…** from the command palette.
2. Type the outcome, for example
   `Fix the billing table overflow on narrow screens.`, and send.
3. The run starts at once. With more than one stage, the status line above the
   composer shows the stage track. Open **Overview → Run details** in the
   Task panel for each stage and its report. A one-stage run shows the agent's own plan instead: its latest to-do
   list (Claude's to-do tool, Codex's plan updates) as **Plan 3/5 · Now: Run
   the checks** on the status line and Bridge, between turns too. Until the
   first plan arrives the line says **Planning…**. A single step counts.
   The Task panel's **Overview** tab shows the plan with its count (`1 / 3`), marks the step in
   progress as the current one, and tells a screen reader only what changed
   after it first appears. It updates as the agent works and keeps the saved
   plan between turns; the report carries the final plan. Multi-step work uses
   the provider's plan tool when available, otherwise a short written plan.
   A missing plan tool does not block work, and a simple answer needs no plan.
4. The shelf summarizes the task's subagents, for example **Implementer
   running · Reviewer done**, or **Reviewer needs you** when a delegated Agent
   waits for a person (a question, an approval, or its own run halted or
   paused); open its task to answer. The Task panel's steps and **Subagents** show their
   latest step or tool and a one-line result in plain text: a delegated Agent
   run's result is its last stage's outcome, and the full report stays on hover
   and in its task. Saved tool parts preserve these summaries after completed
   turn events are compacted.

## Interface Walkthrough

In the task transcript, the five-line mark indicates thinking. Search, read,
edit and terminal steps repeat a short icon movement until the activity changes.
A blocking question or approval stops the animation, and reduced motion keeps
icons static. Expand the trace for the complete record or enable interim messages to keep progress text above the final reply.
The final response remains visible when you collapse the trace.

### Entry Points

- The composer's selector, **Agents** section, then send.
- **Assign to an agent…** in the command palette, or `!assign` in the
  composer.
- **Who** in [Workspace Kickoff](workspace-kickoff.md): pick an agent and
  click **Assign**.

### What a run will do

When the next send will start an agent run, a line on the composer shelf says
so before you send. It names the agent (for example **Send starts Lead**), then
how far the run acts on its own (for example **Edits in auto mode**, **Read-only**
or **Edits without asking**, the last in a warning colour), when it checks in
with you. When the draft carries attachments, the line says
the run keeps them, or that it reads saved copies of files attached by path.
On a narrow composer the check-in and the attachment note go first; **Details**
keeps them.

**Details** adds only what the line does not say: what the permission covers
and what still needs your sign-off, when the run counts as done (when that is
more than the default "complete and verified"), the stages that ask first, and
how attachments travel. The workspace is already in the
bar under the composer. Details stays open or closed for every task until you
change it, also after a restart. Open **Run details** in the Task panel for current permissions,
external actions, approval gates and completion checks. Select **Show rules** under
**What this run does** to see general approval and usage-reset guidance.
**Hide rules** folds that guidance again. The four parts are

- **Works in**: the task's workspace, its branch, and whether it is the
  repository folder or the run's own worktree.
- **Can do**: an Auto agent edits files and runs commands with the
  provider's auto mode deciding each action and asking when it cannot. The
  line follows the options the run applies: on a Codex without its reviewer
  for Auto, the run falls back to approvals off, and the line says it edits
  without asking. Before a run, Codex Auto is stated as unconfirmed ("Codex reviews edits and commands and asks when unsure. If your organization disables review, it proceeds without asking."), because an organization's managed policy is read
  only when a turn starts. During a run, the header follows what Codex
  confirmed for the run's current turn once that turn started, and stays
  unconfirmed until then (and for turns recorded before Codex confirmed its
  approvals). It reads only the turns the run linked to itself, so another
  run's or a plain turn on the same task never speaks for it. Other agents
  edit without asking; a Read only agent changes nothing. Writes outside
  the repository, credential files and irreversible remote actions still come
  to you. Publishing steps (such as **Open draft PR**) say whether they are
  allowed from the start or wait for your sign-off.
- **Done when**: the assignment, or each stage of the workflow, and the
  workspace checks Stave runs itself, with whether every script must pass or
  one is enough. For a write agent whose workspace has action scripts, the
  default check (one passing script) is named too.
- **Your input**: the check-in level, the stages that ask first,
  questions it cannot settle (said separately unless it already checks in only
  when stuck), and that at a usage limit it waits for the reset and continues
  on its own.

The conversation result card keeps unmet and unverified conditions in view.
Expand **Met criteria** to see which checks Stave verified and which the agent
reported. Select **Full summary** to read a long stage summary.
The conversation card uses your chat message font size. In the Task panel, stage summaries use compact text. Open the PR from the Result heading or select **Full summary** beside a stage name to expand its preview.

### Check in with me

An agent's **Check in with me** decides where a run waits for you between
stages:

- **Only when stuck** (default): never, unless a stage is blocked or stuck.
  Assigning the work is the go-ahead for the workflow's publishing stages.
- **Before publishing**: before the stage after a plan, before a publish
  stage and before **Ready for review**; every stage that acts outside this
  machine asks first.
- **Every stage**: before each stage after the first.

A run records its permission at start, from the agent that was assigned: an
**Auto** agent's runs use the provider's classifier (Claude auto mode, Codex
auto-review when available); every other permission runs on your own provider
settings, and a read-only agent stays read only. In every mode your sandbox,
deny lists, credential protection, file access and network setting stay as you
set them. **Auto** on Claude uses Claude's native permission classifier,
without bypassing permission checks. When the classifier cannot decide or Auto
is unavailable for the model or account, Claude hands the call to Stave. A
trusted tool, a read or edit inside the repository, or a Stave tool that needs
no approval still runs without asking; anything else asks, and the Run waits
for that approval. Codex Auto uses native auto-review when available: `on-request`
approvals with the `auto_review` reviewer, and Stave trusts its decision. When
auto-review is not available (an older or prerelease Codex, a managed policy
that does not allow it, a Codex that refuses the request, or a thread that
reports another reviewer), the turn runs as Codex Auto did before: approvals
`never`, and the run says so once.
Either way file access is at least the workspace, or your full access; network
stays as set; and Stave's own tools run without asking. A saved agent's
**Manual** or **Guided** permission does not change Auto on either provider;
a **Read only** agent stays read only. **Guided** and **Your settings** keep
their existing mapping.

Approval cards keep their time limit: after 45 minutes Stave declines an
unanswered approval and the turn continues. In a
[delegated task](./delegated-tasks.md) the host declines it after a few minutes.
The card shows the time it will be declined.

A native question in a Run stays on the task until you answer it, including
after its 45-minute callback timeout, a turn ending, or an app restart. The
Run shows **Needs your answer · Question** (**답변 필요 · 질문**) and waits
without nudging or declaring the stage stuck. After the callback timeout the
native turn ends; your answer starts one reply turn in that Run's current
stage. Answering the card again does not send another reply. Before the
callback ends, an answer goes directly to the waiting provider. This applies
to Claude's question tool and Codex's native user-input request; approval
cards and questions outside a Run keep their existing behavior.

### Run states

A Run wears one of six badges, the same on the task's tab mark, the Bridge
card and the run line, with a subtitle that says what it stands on. The Task
panel's state line reads the same badge as one of its five task states:
Running is `Working`, Needs your answer is `Waiting for you`, Paused and
Halted are `Blocked`, Completed is `Finished` and Stopped is `Stopped`. Every word is in English and Korean.

| Badge | Korean | What it means | Subtitle |
|---|---|---|---|
| **Running** | 실행 중 | A turn runs or is about to, or the Run waits between turns for an outside event or a usage reset | none; **Waiting · PR checks** (any event); **Waiting · Usage limit (resumes 3:05 PM)** |
| **Needs your answer** | 답변 필요 | A question or an approval card is open, a stage sign-off included | **Question**, **Approval** |
| **Paused** | 일시정지 | You paused the Run or took over; it has not ended | none; **Taken over** |
| **Halted** | 멈춤 | Nothing continues on its own until you act; it has not ended | **Blocked** (a blocked or stuck stage), **Recovery needed** (the task or its runtime changed), **Wait expired**, **Usage limit** (no reset time), **Limit reached** (only a run paused at the old turn limit before this version; **Resume** continues it) |
| **Completed** | 완료 | The Run finished | none |
| **Stopped** | 중지됨 | The Run ended before finishing: you stopped it, or Stave did because its deadline passed, the task became unavailable or it looped (the reason card says which) | none |

Each badge has its own state color, set by the theme: Running and Needs your
answer never share a color, even in themes whose accent and warning are the
same hue, and Needs your answer and Halted share the attention color with
different glyphs. A Run's waits keep the neutral tone. A question or approval
belongs to the lead task's turn, so a Run reads **Needs your answer** while
any such card in the lead task's conversation is unanswered, and goes back to
its badge once you answer the last one. The run line, the Task panel, the
task's mark, the Bridge card and Agent activity all read the cards the same
way, so answering one of two approvals leaves every surface on **Needs your
answer**.

### Agent run line

The run line of the composer shelf, above the prompt input, for as long as an
agent run is going, between its turns included (see
[Turn Activity](turn-activity.md#the-composer-shelf)):

- The current stage and what it is doing — a plain phrase such as
  **Running the tests** while a turn runs, or what it waits for and for how
  long, with the Run's badge, such as **Needs your answer · Approval · 8m**. A stage turn that stalls,
  steers, retries or fails says so instead, as the turn's line would:
  **Stalled · No updates for 2m** with how to stop or interrupt it.
- The stage track, one line high: the stage in progress and where it stands
  (`Verify 3/6`), then a progress bar the stages behind the run fill. When
  the composer is too narrow for the track, the line says `3/6` in words. A
  hand marks a stage that asks you first, and a waiting, failed or finished
  stage also wears its mark, so the bar's color is never the only signal.
- How long the run has worked: its active time (see **Active for** below), so
  a pause or a wait for your answer does not add to it.
- **Take over** pauses the agent run so your replies are your own; **Resume**
  hands the task back. A reply without Take over guides the current stage and
  the agent run carries on.
- The panel button opens the Task panel; the details toggle
  unfolds the current turn's rows.

### Sign-off

![A sign-off card asking Ready to start Verify?, with what Build produced, the turns used and what the agent run spent](../screenshots/run-sign-off.png)

When a stage waits for you, a card appears where tool approvals appear:
**Ready to start Verify?**, with what the previous stage produced (files
changed, evidence Stave verified) and its summary. Its corner shows the stage,
the turns used of the limit and what the agent run has spent, such as
**Stage 3 of 6 · 5 of 30 turns · $0.84**.

- The primary button names what happens, such as **Start Verify** or
  **Mark ready for review**.
- **Review changes** opens [Review](review-mode.md) on the stage the sign-off
  is about: its changes since its start commit, apart from anything changed
  after it, its checks, and **Sign off** or **Ask for changes** in one place.
- **Ask for changes** sends a note and runs the last AI stage again.

### Agent run in the Task panel

![Task overview with the current command, an open condition and a decision with its reason](../screenshots/guide/en/agent-run-panel.png)

The Task panel shows the current action when available, requests for your
input, results or blockers. **Still open** lists outstanding task conditions
and checks. Routine instructions for Work, Review and Fix stay hidden unless
the agent reports the condition as unmet or unverified.

- **Overview** shows the assignment, plan and reported decisions with their
  reasons. **Met criteria** expands to show completed checks.
- **Run details** holds the run rules, stages, team limits and usage. A
  blocked or stuck stage exposes recovery actions without opening this section.
- **Done when**: the acceptance criteria, each **Met · checked by Stave** (a
  workspace check Stave ran and saw pass on the final work), **Met · agent
  reported**, **Not met** or **Not verified**. A workspace check criterion
  never reads as met on the agent's word. Below them, **Checked by Stave**
  names the checks Stave saw pass, a workspace check by its action name.
- The **Run** card's permissions line is short (**Auto permissions**); hover it
  for what Auto does on that provider.
- **Stages** as a timeline. Each row shows how long the stage took (**now**
  for the one in progress) and what its turns spent over all its attempts:
  the cost when the provider reports one (Claude), tokens otherwise (Codex),
  and nothing until one of its turns has reported. The stage in progress
  opens below its row. Open a stage for its summary, decisions with their
  reasons, evidence (**Verified by Stave** first, with **Show** to jump to the
  tool call in the transcript), links, and the instruction it ran with.
- **Retry stage** and **Skip stage** on a blocked or stuck stage; **Pause**,
  and **Stop run** in the **⋯** menu.
- **Run**: who runs the agent run — the provider's mark, the model by name and
  the permissions — above its figures: **Turns** against the budget (the bar
  turns amber close to the limit, where the agent run halts), **Spent** (the
  cost and tokens the provider reported; tokens alone for a provider that
  reports no cost), and **Active for**: the time the run worked, with
  **since 11:17 AM · pauses not counted** under it. Pauses, waits for your
  answer, an approval or a sign-off, and the time Stave was closed are left
  out; hover the figure for the time since the run started. Stave works the
  time out from the run's recorded changes, so a restart keeps it. A run
  read from an older Stave shows **Running for**, the time since it started.
  A note says when a turn reported no usage.
- The task's wake-up, the other thing that can start turns on the task.

Expand **Subagents** under **Overview** to see delegated work. **Activity** shows the decision log with the turn history.

### Acceptance and check evidence

A finished provider turn or subagent does not complete a stage by itself. The
current turn must report completion and name every required criterion authored
for that stage, and none of them may be reported **Not met**. Criteria for the
overall goal are checked at the final stage; a Build stage can pass to Test
while future checks are still pending. At the final stage a goal criterion an
earlier stage already met stands unless the final report says otherwise; the
others must be named there and none may be **Not met**.

A criterion the agent reports **Not verified**, because it could not check it,
does not block the stage. It stays in the stage report with that status and is
not dropped: the report receipt tells the agent to name it to you as not
verified, later stages (including the review) receive it marked
`[unverified]`, **Done when** shows it as **Not verified**, and the run's
report marks it `[?]` and counts the required criteria left unverified. A run
with such a criterion does not skip its independent review or finish early
after a passed review, since those shortcuts need every required criterion
met. Stave's own checks are unaffected: a workspace check criterion is decided
by what Stave saw run, whatever the report says, and a check that has not
passed still blocks. A criterion only a planning stage recorded, which no
working stage ever reported on, still holds a final Stave action.

Stave matches a reported criterion to its stage criterion by its exact text
(surrounding spaces aside). A completion report that does not name every
required criterion it must settle that way, for example because the agent
rewrote a criterion together with its evidence, is not recorded:
`stave_report_stage` returns the missing texts, so the agent restates them in
the same turn instead of the run halting. Host checks and optional criteria
are not part of that rule. A report that names a criterion **Not met** is
recorded, and the stage blocks with what the report said ("The stage report
marked this criterion unmet: …"). A required criterion the report never names
blocks the same way ("The stage report did not name this criterion by its
exact text: …").

An agent keeps working while it can make progress within its permissions.
It reports a block when a specific prerequisite prevents progress, such as
a decision only you can make or a required service it cannot reach. Stave
rejects environment and external block reports without evidence of the
observed failure or unavailable dependency.
The stage card shows the agent's reported evidence. Tars can use it to decide
what to verify or do next.

Host checks from earlier stages remain valid only for
the current workspace revision; edits require another admitted check. A report
holds up to 240 criteria, covering all 12 stages' 20 criteria. Optional checks
can stay unverified without blocking required work. A simple answer or documentation stage requires no shell check
unless its workflow explicitly requires one. Manual sign-off and Skip remain
available.

Workflow stage criteria support `text`, optional `required` (true by default),
optional `verification` and, on AI stages, an optional `mode` (`all` or
`any`) for `stave-check` criteria. AI stages use `agent-report` for the agent's
assessment, or `stave-check` for a host workspace script result. A required
`stave-check` cannot be satisfied by an agent-reported **Met**. Run script
action stages keep the same check behavior, including when verification is
omitted. A bound Run script action checks its admitted definition before execution
and accepts a successful result only when its receipt names that same definition.
Other action stages cannot require a workspace script check. At admission, AI-stage `stave-check` criteria in custom and saved workflows also bind the configured action definitions; an existing default criterion is upgraded in place without changing `required: false`. Explicit `scriptIds` restrict the accepted actions; omitting them accepts any configured action. With `mode: "all"`, every listed action must pass; without `mode`, any one may. Missing action IDs, no configured actions for an explicit check, and delegated runs with AI-stage `stave-check` criteria are refused at start because those checks cannot be executed.

A workspace check saved without a `mode` keeps its original meaning: any one
of its actions that passes on the final revision meets it. A check whose
`mode` is `all` is met only when every listed action has its own passing result
on that same final revision; a pass on an earlier revision does not count, and
a script's later failure replaces its earlier pass. Checks added in the stage
editor (**Workspace checks** on an AI stage) pick their actions from a
searchable list of the workspace's action scripts and default to **All must
pass**; **Any one passes** is the other choice. Editing a saved check's scripts
keeps its choice, so a check saved without one still needs any one; a name the
editor generated follows the new list, and any other name stays. Wherever Stave shows such a criterion (Done when
on the result, the Run panel's checks and the sign-off card's summary), it adds
how many of the criterion's actions passed and which ones, for example
`Stave checks: 1 of 3 passed (setup)`, so a passing setup action is never
read as passing tests. A check that needs all of them also names the actions
still needed, for example
`Stave checks: 1 of 2 passed (lint); still needed: test`, and a stage blocked
by it names the first action that has not passed.

Read-only Agents cannot execute host action stages. Pausing, taking over,
cancelling or releasing the Agent withdraws permission for further work as soon
as the request arrives, including while the host is still reading task state.
It interrupts an action script and prevents further source-control operations.
A command already sent may finish; inspect any side effects before
retrying. Resuming does not automatically replay an interrupted action.

The implicit Work stage of Implementer, Supervisor, Debugger and UI Polisher
requires **Workspace checks pass** when the workspace has configured action
scripts. Researcher, Reviewer, Lead and read-only agents do not get this default. With one action,
that script is required; with several, all IDs are listed in sorted order and
any one may satisfy the criterion (the default carries no `mode`). Script configuration currently has no
verification-role marker. The criterion and hashes of the resolved execution definitions stay with the workflow on stage retry. A new run, including **Run again**, discards incoming hashes and binds the current host-resolved definitions. Changing commands, working directory, shell or configured environment after admission makes the tool refuse that script.
Without configured actions, completion remains agent-reported.

Stage context lists the workspace script IDs bound when the run started, or says that none are bound. The report receipt identifies passing host scripts on the reported revision and, during review and repair, the pinned independent review and its verdict. A clean tested tree can be identified by commit. The host decides the transition after the turn ends. After the second review, a final repair receives no third automatic review.

The agent calls `stave_run_workspace_script({ scriptId })` before reporting.
Stave runs the configured action, records its exit status, duration, bounded
output, the definition hash, the executed commands and before/after revisions on that stage, and displays the host check
in its evidence. Required checks need exit 0 and known matching source,
completed, report and final workspace revisions. A missing, failing or stale
check blocks completion with the script ID and tool to run before reporting
again. Write-capable primary AI-stage turns and the exact CI repair turn started
by **Watch checks** may run it; read-only, delegated, non-run and other action
callers are refused. A CI repair commits its fix, reruns the inherited frozen
checks, then ends without a stage report. Stave checks that evidence before
continuing publication. The latest result for each admitted script supersedes
its earlier results, including a later failure. Where a criterion allows
alternative scripts, another current passing alternative can still satisfy it.
Each stage retains up to 50 receipts, preserving the latest result of every
script before keeping older history. Repeated checks cannot erase another
script's failure. After 50 different scripts, that stage can rerun those scripts
but refuses additional identities before execution; use another stage for them.
A later AI stage can renew inherited evidence with the same admitted script;
completion, stage briefings and **Done when** use the same evidence.
Later stages can reuse a successful check across staging
or a commit only when the fingerprint proves that paths, modes and file contents
are unchanged. Unknown, conflicted or unsupported content cannot establish that
equivalence. Content fingerprints use actual worktree bytes, including line endings,
rather than normalized Git blobs. They are bounded to 20,000 paths and 128 MiB;
larger trees need the final commit before the check instead of reusing a pre-commit
result. The original check itself still needs matching source and completed
revisions; an AI report and independent review still require strict revision matches.
Before each push, pull request creation or ready-for-review update, Stave
rechecks inherited required checks against the current files. If a local commit
hook changed those files, it stops before the next remote update. Restore the
checked work before retrying, or start a new run to verify the changed work.
While Watch checks or Ready for review only polls remote state, it does not
rehash the workspace on every tick. Verification remains required before each
remote update and when the run completes.
Each run allows one script at
a time, with the same 30-minute cap as a Run script stage. Pause, Stop and Cancel abort the script process, including admission still reading its configuration.
Host shutdown also fences script requests queued before shutdown, so a delayed
read cannot start a process afterward. Unknown revisions and checks that modify the tree return an explanation, and a report whose revision cannot be read stays blocked with that reason. Admission reads no git snapshot, so the default check is never dropped because of the workspace state; only an invalid default-criterion insertion is skipped with a timeline/report notice, and that notice survives stage retry. Workspace renames do not change a script definition hash.

Check evidence separates **Provider result** and **Agent reported** claims from
successful host checks of unchanged work. A tool response without a structured
process exit code has an unknown exit status, even if its text says it passed.
Claude tool errors remain failures; Codex's structured process exit code is
preserved. A Run script check captures the workspace state before and after
the actual process. Required checks need exit 0 and matching known revisions.
Changes during or after the check make its evidence stale; unavailable or
bounded workspace snapshots show **Current work unverified**. Viewing a report
never stamps a new revision onto an older command. Historic records without
process or revision provenance remain unverified.

### Transcript

A quiet divider marks every turn an agent run started, with the reason, such as
**Stage 3 · Verify** — started automatically after Build reported done. An
agent run with a workflow gets the same dividers; a one-stage run has none.

For the message that starts a run, the bubble shows the words you wrote and
a folded **Full prompt sent to the agent** row shows the complete prompt Stave
assembled, including its instructions. A turn Stave starts for a later stage
shows no bubble of yours (you wrote nothing at that point): on the agent's
side, a **stage card** names the stage (**Stage 2 of 3 · Review**) and its
done-when, opens to the stage's instruction, and the same **Full prompt sent
to the agent** row follows it. A run follow-up with no user wording appears in
its own **Stave's follow-up to the agent** row. Open any of these to read the
Markdown prompt or copy it; the row says when the prompt is still being
prepared.

### Reply language

An agent run answers in your language: the one your instructions name,
otherwise the language of your own latest message. The stage instructions, wake
notices and tool output Stave writes are in English and do not change that, on
any turn of the run or in your replies inside a stage. The summary, decisions
and reasons of a stage report follow the same rule, because the stage card
shows them as written. Commit messages, pull request text and repository files
follow the repository's conventions instead.

When the lead hands work to another agent, it is told to pass your language
along (`userLanguage` on `stave_delegate_task`), so a reviewer's answer comes
back in it too. The argument is optional: when the lead leaves it out and your
instructions name no language, the other agent answers in the language of the
lead's brief. See [Delegated tasks](./delegated-tasks.md).

The **Response style** you set under **Settings → Prompts** applies to the
turns a run starts, as it does to the turns you type.

### Agent run report

On a turn that can be the run's last AI turn, Stave asks the agent to leave a
final reply covering the original assignment, what was delivered, what was
verified, and anything still open. This also applies when an independent review
passes and Stave can skip the repair stage. The reply calls out pending steps
when Stave still has checks, actions, or approvals to handle.

When a run completes, the result card at the end of its task conversation
shows the recorded summaries for the stages that ran, including the original
work, any repair and the latest review outcome. Checks that Stave confirmed on
the final revision appear with the completion criteria.
For a recorded independent review of a pinned commit, the card shows which
commit was reviewed and whether that review covers the final workspace
revision. If the last repair changed the revision after the review limit was
reached, the final change is outside that review.

When an agent run ends, open **Outputs** in the Task panel and expand **Agent run report and actions**. The Outputs disclosure
starts collapsed so saved task answers stay easy to scan. The report contains
outcome, figures (active time, stages, turns, verified evidence, what it spent), links,
decisions, what is still open, what was left behind, any account-pool switches,
every event wait (when it began, each wake, how it ended), and how much the
agent run needed you. **Copy Markdown** and **Add to PR description** act on it, and
**More** holds the rest:

- **Save decisions to memory** saves up to eight decisions to the run's repository
  for review in **Memory**. Enable collection for that repository first. The
  report shows how many decisions were saved and tells you if any were skipped.
- **Share to Slack…**: paste a thread link (the one in the assignment is
  filled in) and the agent run's task posts the report there once, as a reply,
  with your Slack tools. It changes no files and waits while the task is in a
  turn.

### Agent performance

The **Performance** tab of **Agents** (also opened from **Agent performance** in
the Bridge header and the Stave menu, or the command palette) compares ended runs
across workspaces over 7, 30 or 90 days. It shows completion
rate, median completion time, reported spend with cost coverage, follow-ups and
stop reasons. Expand an agent row to inspect its recent reports.

Both completions without a recorded change request and completions after a
change request count toward completion rate. Completion alone does not verify
quality. The sample is limited to ended runs among the 200 most recently created
agent runs; ordinary chat turns appear in the task's **Outputs** instead.

See [Agent performance and task outputs](results.md) for metric definitions,
sample limits and examples of when each screen helps.

### Bridge and notifications

- A sign-off, a blocker or a stuck stage appears in Bridge's attention list with
  approvals and questions. A sign-off can be given from the row.
- Bridge cards show the agent run's stage track (a one-stage run: **Plan 3/5**)
  and what it has spent, and the
  Radar puts the workspace in **Action required** or **In progress**.
- Stave notifies once when an agent run asks for a sign-off, is blocked, is stuck,
  stops waiting for an event that did not come, or completes. Waiting for an
  event and waking on it send no notification. **Settings → General → Run Sign-off Reminders** sets when
  a waiting sign-off reminds you again, batched into one notification.

## Common Workflows

### Steer a running agent run

- Reply in the task to add guidance; the stage continues with it.
- Click **Take over** to stop the agent run's turns while you work yourself,
  then **Resume** to hand it back.

### Recover a stuck or blocked stage

1. Open the Task panel: it reads `Blocked` and says why; its **Overview** tab shows
   the stage.
2. Answer the question in the task, or fix what it names.
3. Click **Retry stage**, or **Skip stage** to move on.

## Files And Data

- Agent runs are stored in Stave's local database with their stage records and
  events. Nothing is sent anywhere except what the stages themselves do (pull
  requests on GitHub, messages through your own tools).
- The agent's workflow is copied into the run when it starts; later edits to
  the agent do not change a running run.
- Each stage record keeps the paths the stage changed since its start commit
  (tracked changes, committed or not, and untracked files; up to 200), read
  when the stage reports. Review uses them to tell the stage's own changes
  from later ones. An untracked file that existed before the stage, or a
  later edit to one of the stage's own files, cannot be told apart. Stages
  recorded before this have no list.

## Limitations And Advanced Options

- Agent runs use Claude or Codex, one run per task at a time. If the selected
  model uses another provider, Stave keeps the draft and asks you to switch
  models or choose Chat before sending.
- Long requests reach the run in full. Run history keeps the first 8,000
  characters as its assignment.
- Before starting a run, Stave waits for its workspace changes to be saved and
  reads the current task state. If startup is refused or saving fails, the
  prompt is kept for retry and no ordinary turn is sent automatically.
- Saved file paths, images and context attachments can accompany a run,
  including attachments in staged prompts. Messages to an active run remain
  user turns that guide it.
- An agent run uses the task's current model. If you change it, the agent run
  pauses until you accept the new runtime for the remaining stages.
- Pull request stages use the GitHub CLI and watch every check reported for
  the pull request. **Open draft PR** commits what was left and pushes the
  branch before it opens the pull request, or before it continues one the
  branch already has, so a rerun after **Ask for changes** reaches it too.
  **Ready for review** pushes the workspace's latest commits first when the
  pull request lacks them.
- If Stave quits while a stage's turn runs, the stage continues with a new turn
  after the restart; that turn does not use up the stage's one reminder.
- If the provider fails for a reason that passes (a timeout, a dropped
  connection, an overloaded or unavailable service), the stage retries after
  30 seconds, then 2 minutes, then 5 minutes, without using up its reminder.
  Each retry is a turn and checks what the failed turn already did. After the
  third retry fails too, the stage is **Stuck** with the provider's error;
  **Retry stage** once the provider is back. A usage limit is not a provider
  failure: it waits for the reset instead.
- A run ends at its deadline when it has one
  (**Stopped**, reason: deadline passed), and at a usage limit it waits for the
  reset and continues. The agent's `tools.maxTurns` no longer bounds a run.
- What still stops a run that makes no progress: a stage gets one reminder,
  then it is **Stuck**; a provider failure retries three times, then the stage
  is **Stuck**; a stage has at most 20 attempts; and a run, primary or
  [delegated](./delegated-tasks.md), that takes 200 turns without finishing is
  **Stopped** as a likely loop. The largest run recorded locally took 29 turns,
  so a healthy run stays far below that. A report on that last turn still
  completes. There is no count to extend.
- A run paused at **Halted · Limit reached** (**멈춤 · 한도 도달**) by an
  earlier version stays paused after the update, so it spends nothing by
  itself. **Resume** continues it in the same session with its accumulated
  usage, with no new turn allowance to choose.
- An Agent run and the helper Agents it calls share the same 200-turn guard
  ([team limits](./agents.md#team-limits)); a helper's own max turns no longer
  stop it. Your replies in the main run's stages do not count; replies to a
  helper Agent do.
- **Spent** counts the turns the agent run started. Claude reports a cost with
  each turn; Codex reports tokens only, so a Codex agent run shows tokens. Turns
  whose provider reported nothing are counted and named, not guessed. Cache
  reads are part of the cost but not of the token count. A stage's row adds up
  only the turns Stave started for that stage.
- **Active for** stops while the run is paused, while it waits on you (an open
  approval or question, or a stage's sign-off) and while Stave is closed. Stave
  notices a wait within a few seconds. After Stave quit unexpectedly, the time
  stops where Stave last recorded something for the run. Stave keeps a run's
  pauses, waits and stops for its whole life, so a long run still leaves out
  an early pause.
- An agent run started at a later stage has no acceptance criteria from
  **Understand**, so its report shows only what the stages that ran reported.

## Troubleshooting

### "Reporting unavailable"

- Symptom: a stage is blocked with **Reporting unavailable**.
- Cause: Stave's local tools are off or not running, so the agent cannot
  report its stage.
- Fix: turn on Local MCP in Settings → MCP, then **Retry stage**.

### A pull request stage is blocked

- Symptom: **Open draft PR** or **Watch checks** stops with a sentence about
  GitHub.
- Cause: `gh` is signed out, the branch is protected, the push was refused, or
  the workspace is on the base branch (Stave never commits or pushes to it).
- Fix: follow the sentence (for example run `gh auth login`, or move the work
  to a feature branch), then **Retry stage**.

### Watch checks is stuck after a repair

- Symptom: **Watch checks** says the checks repair turn was stopped, failed or
  was interrupted.
- Cause: Stave pushes a repair only when its turn finished, so half a repair or
  your own edits are never pushed on their own.
- Fix: check the workspace, commit what should go up, then **Retry stage**.

### A stage is stuck

- Symptom: the stage says **Stuck** after the agent ended a turn without
  reporting, even after one reminder, because its turn could not start, or
  because the provider kept failing through three retries.
- Fix: read the transcript, reply with what is missing, and **Retry stage**.
  A stuck stage continues on its own only for a reply sent after it got stuck.

### A stage is stuck with "No response from the agent"

- Symptom: the stage says **Stuck** with **No response from the agent** (or
  **from the helper**, for a delegated Agent).
- Cause: the run's own turn went silent, and Stave's nudge and two restarts
  brought nothing back. See [When a turn goes silent](#when-a-turn-goes-silent).
- Fix: check that the provider works (sign-in, network, its status), then
  **Retry stage** for a fresh attempt, or **Stop run**.

## Related Docs

- [Agents](agents.md) — an agent's Workflow and Check in with me
- [Playbooks (retired)](playbooks.md)
- [Wake-ups](wake-ups.md) — an agent run pauses its task's wake-up while it runs;
  a Run waits for outside events itself ([Waiting for an outside event](#waiting-for-an-outside-event))
- [Notifications](notifications.md)
- [Agent Platform Taxonomy](../architecture/agent-platform-taxonomy.md)


## Queued helpers and replies

A helper that cannot start yet, and a reply that cannot be delivered yet, is
queued instead of refused when the reason clears by itself:

| What waits | Why it waits | Reason shown |
| --- | --- | --- |
| A new helper | The Run waits for a usage reset | `Queued: the provider limit resets at 14:00.`, or `Queued: waiting for the provider limit to reset.` when the time is unknown |
| A new helper | Its account, model, or daily usage ceiling holds it | The usage limit and its reset time, when known |
| A new helper | The Run is paused | `Queued: waiting for the paused run to resume.` |
| A new helper | As many helpers as may run at once are running, or an earlier request still waits | `Queued: waiting for a free helper slot.` |
| A reply to a supervised helper | The helper's run or its parent's Run is paused or waits for a usage reset | One of the reasons above |
| A reply to a supervised helper | The helper's turn is in progress, or it waits for an approval or an answer | `Queued: waiting for the turn in progress to end.` |

`stave_delegate_task` and `stave_follow_up_delegated_task` answer at once with
that reason. A queued helper is listed as **Queued** with the reason on its
delegation card in Bridge, and it still counts as work the
stage waits for. Stave starts queued helpers in the order they were queued,
and delivers a queued reply as the helper's next turn, once the reason is gone.
A request that arrives while earlier ones wait queues behind them. A reply held
by a daily usage limit is delivered when the limit clears. If the reply's prompt cannot
be saved, the reply stays queued for another attempt. Once saved, Stave
recovers a missing delivery record using that same turn.

The queue is saved: a helper as a run ledger row that has not started, a reply
as events of the helper's run. Both survive an app restart, and no database
migration is involved.

A queued item is dropped, with the reason recorded on it, when it can no longer
go ahead: the Run that asked for the helper ended or was stopped, the helper a
reply was meant for ended, its stage moved on, or starting it is refused for a
reason that does not clear. **Stop** removes a queued helper without stopping
any task.

Still refused with the reason, as before: the total helper budget or the team
turn ceiling is used up, the Run was stopped, the workspace is gone, the model
or provider is not allowed, and a retry of a helper that already ran while no
slot is free or usage admission is blocked. A reply typed into a helper's
own task while its parent's Run is paused is also still refused there.

## Waiting for a usage reset

When a provider usage limit ends a Run turn, the Run waits for usage instead
of requesting another report or marking the stage stuck. The Run keeps its
consumed turns and usage, its current attempt, and the account, model and
effort that ran the interrupted turn.

If the provider reports a reset time, Stave saves a resume reservation for one
minute after that time (or one minute from now if it already passed). The Run
reads **Running · Waiting · Usage limit** with the time it resumes, and the
reset time beside it, and sends no notification.
The host checks that same account when the reservation is due. Available usage
resumes work; an exhausted account with a later reset re-arms the reservation.
A failed usage read keeps the Run waiting and retries after five minutes.
The check does not wait for a turn you are running in the task: once usage is
back the Run is running again, so its helpers keep taking turns, replies and
new delegations, and the Run's own next turn starts after your turn ends.

While the Run waits, a helper it asks for and a reply to one of its helpers are
queued, not refused ([Queued helpers and replies](#queued-helpers-and-replies)).

Without a known reset time, Stave checks the same account every five minutes
and resumes only after confirmed headroom. Existing reservations without a
resume time recover the same way after restart. Quota exhaustion detected
before a turn starts also saves a reservation without spending a team turn.
A Run paused at the local daily limit resumes automatically when usage is
below the ceiling, including after the local midnight reset. It delivers any
queued replies in order. Manual pauses and takeovers still need your action.
Manual resume keeps the account, model, effort and accumulated counters.

The reservation survives an app restart. A due reservation is processed once,
on the Run's own supervisor queue. Resume starts a continuation
that checks existing work before finishing what remains; it does not replay
the original prompt or fall back to API billing. It moves to another account
only when the Run's account pool is on (below).

### Continue on another account (account pool)

The account pool is off by default. Turn it on before you send the
assignment: open the composer's **Account pool** button for an Agent task and
check **Continue on my other accounts at a usage limit**. The button appears
when the task's provider (Claude or Codex) has two or more subscription
accounts, and its label shows whether the pool is on.

- The pool lists the provider's signed-in subscription accounts: the account
  the Run starts on first, then the others in their Settings order. Clear an
  account to leave it out. The order cannot be changed here; reorder accounts
  in Settings to change it. API connections are never listed and a Run never
  switches to per-token billing. A long list scrolls and shows a search field
  that matches account names and ids.
- Only accounts whose sign-in check confirms a sign-in join the pool. At send,
  Stave runs any check that has not answered yet; an account that is signed
  out, or whose check failed, stays out.
- The pool is saved on the Run when it starts and never changes while it
  runs. While a Run is active the button shows its pool, read-only.
- When a usage limit stops a turn, Stave reads the other pool accounts' usage
  with the same official usage check, in pool order, and continues on the
  first one with usage left at the next turn boundary. An account whose usage
  read fails is skipped. The continuation always starts a new provider
  conversation on that account, even when the account already has one for the
  task; it never resumes an earlier conversation. It gets the Run briefing and
  an instruction to check the work already done. The Run's later turns stay on
  that account and continue the new conversation.
- If no pool account has usage left, the Run waits until one minute after the
  earliest reset any pool account reported, then checks the whole pool in
  order again. When no reset is known because a usage read failed, it checks
  the pool again five minutes later.
- A switch sends no notification. The transcript divider of the continued turn
  and the Run report show **Account switched · Work → Personal · usage limit**.
- Automatic account switching may be limited by each provider's terms.

## Waiting for an outside event

A Run can wait for something outside it without ending. When the next step
depends on a pull request's checks, a review, a time, or delegated work
finishing, the agent calls `stave_wait_for_event` and ends its turn. Shipper uses a dedicated Watch checks action after opening a draft pull request.

- While it waits the Run stays running and starts no turns. The run line and the Task panel read **Running ·
  Waiting · PR checks** (or **PR review**, **Scheduled time**, **Delegated work**) with what
  it waits for and when it stops waiting; a delegated task is named by the
  saved Agent it runs as (**Waiting for Reviewer to finish**), never by its id.
  The workspace stays **In progress**.
- The waiting clock does not move, so the line says what does instead. The
  composer line, the Bridge card and the Task panel's run steps show the
  same things:
  - How long the Run has waited, read as Bridge reads any wait (**45s**, **6m 5s**). The count
    starts when the Run last settled into its wait, so a turn in between (your
    reply, say) starts it again; its tooltip names that moment (**Waiting
    since 3:12 PM**).
  - When Stave last looked: **Checked just now**, or for a pull request when
    it last read it (**Checked 3m ago**). A read that fails says so and when
    Stave tries again (**Couldn't read the PR 3 times · next try in 14m**). If
    Stave has not looked for more than three minutes the line warns **Not
    checked for 5m**: the app stopped watching, not the event being slow.
  - The delegates under the line, each with its state's mark: a working one
    pulses and names its step, one waiting between its own turns shows the
    clock, one that needs you shows the hand. The one that needs you comes
    first and the line says it too (**Writer needs you**); settled ones fold
    into counts (**2 done**) while any is still going. While the Run's own
    turn is running and saying what it does, the delegates hold still.
  - **Delegated work finished 3m ago, but the run has not resumed** when work
    it waits for ended more than a minute ago by the same rule Stave wakes it
    with, and the Run has not moved on.
- On the Bridge card, a Run waiting for **PR checks** also offers **Open PR
  #128 checks in browser** under its line once Stave has read that pull
  request: the link opens that pull request's Checks page in your browser,
  from the repository Stave read it in, so two repositories with the same
  number each open their own, and a pull request the app's Reviews do not
  list still opens. Before the first read (a bare number names no
  repository), for any other wait, or once the wait ends, there is no link.
  A link clicked after the wait changed or ended opens the task instead, as
  the line itself does. GitHub's own sign-in and access apply in the browser.
- A turn that ends after asking to wait is not an unreported turn: Stave sends
  no reminder and does not mark the stage stuck.
- What wakes it:
  - **PR checks**: the pull request's checks finish. Failing checks wake it
    with their names and links; checks that all pass wake it so it can finish
    the stage. Without a pull request number it watches the workspace branch's
    pull request. A number (`7`, `#7`) names a pull request of the workspace's
    repository; a URL names one in the URL's repository, which every GitHub
    read then uses. A repository Stave cannot read that way fails the read
    instead of reading the workspace's pull request of the same number.
  - **PR review**: unresolved review comments, approvals or change requests
    submitted after the asking turn began, each once by its GitHub id. One
    that arrives before Stave first reads the pull request still counts, and
    a new approval after a change request wakes the Run again.
  - **Scheduled time**: the time the agent named, within seven days. Reaching
    it wakes the Run even when the wait's expiry falls at that same time; by
    default the wait never expires before its time.
  - **Delegated work**: a delegated task the agent named finishes, or, without
    a name, any delegated work of the task that finishes after the wait began.
    The woken turn sees the result under Subagent results. Delegated work
    that stops for a person (a stuck or blocked stage) wakes the waiting Run
    once per stall without ending the wait, so the parent answers, stops or
    replaces it instead of waiting on it.
  - A merged or closed pull request ends a pull request wait as its event.
- When the event comes, Stave starts the stage's next turn with what happened.
  The transcript divider reads
  **Stage 1 · Work — woke on 2 failing checks**. The same event never wakes the
  Run twice: a failing check counts once per commit, a comment once. Each
  event is remembered with the repository and number of its pull request, so
  passing checks on #7 never stand in for #8 on the same commit.
- A pull request or untargeted delegated-work wait stays active after a wake,
  so the agent can fix, push and keep waiting. A time, a named delegated task
  or a merged or closed pull request ends it. A Run has one wait at a time; a
  new request replaces the old one and keeps what the old one already
  delivered. A pull request is the same one however the agent names it
  (`7`, `#7` or its URL, or the branch's pull request once Stave found it).
- Stave reads what wake-ups read, with the same rules: the pull request watch
  reader every two minutes (backing off when GitHub cannot be read), the
  delegated-task ledger, and the clock. The pull request read runs in the
  background, so a slow GitHub never delays another Run, Pause or Stop; each
  GitHub CLI call times out, Pause and Stop end the call in flight and start
  no other, and a read still out after five minutes counts as a failed read.
  The wait is saved on the Run, so it survives a restart.

When the event does not come, the Run pauses and reads **Halted · Wait
expired** with the reason, for example **The event it waited for did not come: no PR checks by
Oct 15, 2:00 PM**, moves the workspace to **Action required**, and sends one
notification for that wait. That happens when the wait expires (after 24
hours unless the agent set another time, at most seven days), after its last
allowed wake (five by default) when the agent neither finished nor asked to
wait again, or when the pull request stays unreadable. **Continue** (or
**Resume**) starts one turn that tells the agent the wait ended so it can check
the state itself, wait again, or block the stage. A reply in the task after the
pause continues the Run with your reply as guidance.

Pausing, taking over or stopping a waiting Run suspends or ends the wait: a
paused Run never wakes. Resume re-arms a wait that has time left; a wait that
expired while the Run was paused ends on resume with the same one turn instead
of pausing again. While the Run is active, the task's own
[wake-ups](wake-ups.md) stay paused (`agent-run-active`): the Run owns the
task's automatic turns, and anything to do after the Run ends belongs in a
check-back or a start-a-task schedule.


## Global turn limit

In Settings → Providers, **Run at most N agent turns at once** is off by
default. Enable it to choose 1–16 concurrent provider turns across all tasks.
Manual messages have priority over automatic starts; starts of equal priority
keep their arrival order. Existing helper and automation limits still apply.
A queued task and Bridge show **Waiting for a free slot** and the number ahead.
Stop or cancel removes its pending start. The host counts active turns from
the current runtime.

Pending starts get one try after a restart. A message you sent is never started
on its own: it returns to its task's composer queue marked **Waiting to send
(restored)**, and you send or discard it. Automatic starts (delegated children,
Agent run stages, wake-ups, automations) start again only while their task and
workspace still exist. A start that cannot come back, or that waited more than
a day, is dropped with a notification on its task. A turn that had already
run, including a parent taking its slot back, ends as interrupted.

A parent waiting for delegated children releases its slot and acquires a slot
again before continuing, so a limit of one does not block its children. Several
waits of one parent give the slot back only when the last one ends, and the
wait never holds the tool call past its documented limit. A turn that ends
while taking its slot back drops that request.

## When a turn goes silent

A turn a Run started can stop producing anything without ending: the provider
process hangs, its stream stops, or the turn never produces its first event.
Stave's host watches each Run's own running turn, also with no window open,
and acts in steps. It applies to every Run, including a delegated Agent's.

| Step | When | What Stave does |
| --- | --- | --- |
| Silent start | The turn started and the provider has produced nothing for 5 minutes | Sends one nudge into the turn's own conversation |
| Silent turn | The turn produced something, then nothing for 10 minutes | Sends one nudge into the turn's own conversation |
| No answer | Still nothing 5 minutes after the nudge | Stops the turn and starts the stage's turn again with the same instruction |
| No answer after two restarts | The third turn in a row stays silent through its nudge | Stops the turn and marks the stage **Stuck** with **No response from the agent** |

- The nudge is a short message that says it is Stave's automatic check, not
  yours. It asks the agent to continue or to say where it stands. It appears
  in the task's conversation as a steered message. A provider or turn that
  cannot take a message mid-turn gets no nudge; the 5 minutes still run.
- Any provider activity after the nudge, or in a restarted turn, starts the
  count over. A later silence is a new one with its own nudge.
- The restarted turn keeps the task's provider conversation, so the provider
  resumes it where it supports that; a provider that cannot resume starts a
  new conversation from the task's history. The transcript divider reads
  **Stage 1 · Work — started again after no response**. A restart counts as a
  turn of the Run.
- Silence is not counted while a tool call or a background task the provider
  reported is running (a long build or test run is not a stall), while an
  approval or a question waits for an answer, while the turn waits for a free
  slot, while the Run is paused (a usage limit included), or while the
  computer slept. A Run at a usage limit or without its workspace keeps its
  own exit: [Waiting for a usage reset](#waiting-for-a-usage-reset).
- A stage stuck this way uses the same surface as any stuck stage: Bridge's
  attention list, one notification, **Retry stage** and **Stop run**. Retry
  starts a fresh attempt with the count at zero. A delegated Agent's parent
  is told through its [wait for delegated work](#waiting-for-an-outside-event)
  with the same sentence, which says Stave already nudged and restarted it.
- The steps are kept in the Run's record, so restarting Stave does not start
  the count of restarts over.

Limits:

- A tool call that never returns is not detected here: the turn counts as
  working for as long as the provider reports the tool running.
- A turn whose start never returns to the host at all is not covered; a turn
  the host began but that produces nothing is.
- One-turn and detached [delegated tasks](delegated-tasks.md) are not Runs and
  are not watched by these steps.
