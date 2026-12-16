# Tars

Tars is your personal representative in Stave: an ongoing conversation,
reachable from every workspace, where you ask about your work, shape plans and
hand over outcomes. You can keep several of them as [profiles](#profiles),
each with its own conversation, work and instructions. When you explicitly ask it to do something, it delegates
the work to a supervised agent team in an isolated copy of your repository,
follows it until the result is verified and comes back to you when a decision
is needed. Its name, instructions, conversation and responsibilities persist
across workspaces, tasks and restarts.

The header's **How Tars works** button explains giving a task, following its
progress and checking the result in three steps. Confirmation requirements and
keeping Stave open stay visible; **More about running tasks** expands the remaining
conditions. Selecting a request example fills the composer without sending it.
Icon buttons show their action in a tooltip on hover or keyboard focus,
including the header, side views, question navigation and attachment removal.

Tars replies in your language in plain, complete sentences, and the length
follows the question: a sentence or two for a quick question, more when you ask
about several pieces of work or ask for depth. It works out what you mean from
the conversation, so a short follow-up such as "why?" or "go ahead" refers to
what you were just discussing; when a message could mean two things, it says
which reading it took, and asks only when the readings would lead to different
actions. Status answers put what needs you first and end with the next step.
When Tars cannot do something, it says what stops it and offers the closest
thing it can do or what you can do in Stave instead. Questions that need no
work in Stave are answered directly. Technical details appear only when
requested. Result and report headlines show one plain sentence; **Full
summary…** keeps the complete summary, criteria, evidence and diagnostics.
Long record and Activity descriptions stay on one line with their full text on hover.

## Give Tars work from a source

From a pull request's menu, choose **Summarize CI failures in Tars**, or paste its GitHub PR link into Tars and send it. The reply identifies the checked commit and failed checks. If GitHub provides logs, use the linked checks to inspect the evidence. If access is missing or the commit changes during the read, the reply explains what to do next. Reading CI leaves the branch and checks untouched. When a check failed, choose **Draft a fix request** under that reply to prepare a follow-up for the same PR. Review the request before sending it.

In a task Tars started, choose **Open original Tars request** in the task header to read what you asked for and find related work. A pending decision opens the proposal with its full context. If the request was refused before a task was created, open **Activity**, expand the request and edit its text to try again. If the changes were verified and only PR creation failed, choose **Retry publishing** to continue from that step.

For work Tars still owns, **Needs you** or a blocked helper first goes to Tars for judgment. Under **Balanced** and **Hands-off**, Tars can answer a complete ordinary task question from the original mandate or project evidence and return bounded instructions to a blocked or stuck helper in the same Run. Recovery keeps the helper's permissions, account and model constraints. A changed report or stage invalidates older guidance. **Careful** still asks for confirmation. Tool approvals, explicit stage sign-offs, credentials, new authority and choices that only you can make remain yours; Tars asks when the mandate cannot resolve them. Paused, taken-over and cancelled work is not resumed this way.


Automatic execution reads usage for the captured Claude and Codex accounts before assigning new work. It prefers a provider with confirmed room when the current one is low, critical, exhausted or unknown; an unknown reading never counts as room. Explicit model pins and fixed-agent provider constraints stay in place. Each admitted Run keeps its provider and accounts, and refreshes missing or expired usage before starting another turn.

One work owner implements, debugs and verifies a unit in the same task. Independent units may run in parallel; implementation, debugging and validation are not separate hand-offs for one unit. Changed files receive one independent review after Work, and only findings open the fix stage. Routine completion and internal Run updates from Tars-managed tasks and their descendants stay as read notification history without pop-ups or sounds. Tars announces the final result, a decision or a blocker. Direct approvals, questions and stage sign-offs still notify you; taking over a task restores its normal notifications.


In **Issues**, choose **Ask Tars** on a GitHub, Jira or Crane issue to draft its
title, link and a bounded body excerpt, with a mapped repository/workspace
suggestion. Enable GitHub in **Settings > Integrations > Issues** after signing
in with `gh auth login`; it reads up to 200 assigned issues and never writes back.
Remember a GitHub repository mapping in the issue kickoff form when needed.
In a Markdown editor's **More** menu, **Ask Tars** attaches the current contents,
including plan files under `.stave/context/plans/` (32 KB total text limit).
To share a document by link, paste the link into the message. Edit your
direction and send; opening a draft starts no work and preserves existing draft
text and attachments.
On narrow screens, open **More conversation actions** below a reply to fork or roll back. Expand consecutive approvals to see who decided each request and when beside the tool name. Pending requests keep their own allow and deny buttons.

On a task's reply or your own message, **Draft in Tars** drafts a
follow-up in Tars with a bounded excerpt of that message, marked as untrusted
context. Above the message box, **Context from:** names the source task (title
and project) and **Sends to:** the work the draft goes to; they are
separate lines. When the selected work is not the one the source task runs,
or the selection changed after the import, nothing is sent until you choose:
**Keep target**, **Choose again** (clears the selection; send waits for an
explicit pick) or **Cancel import** (restores the draft's earlier text, files,
selected work and working-changes choice). Importing starts no work.
Pasted Slack thread links stay source links. The execution lead is instructed
to read them read-only with your Slack tools, or ask you to paste the text if
access is unavailable. Stave has no Slack token flow.

### Ask Tars to use conversation tools

Ask Tars to look up a Jira issue, summarize a Slack thread, or use another
tool configured for your Claude or Codex conversations. Include the issue key,
link, or search terms. Tars proposes a task in a registered workspace and
asks which workspace to use if the target is unclear. Select **Start work** to
start it, including in **Hands-off** mode. The execution task uses your
provider's configured tools, account access and permission settings. Respond
to any tool approvals or questions as you would in a conversation. Open the
work's report or task for results, sources or the access error it encountered.

## Select existing work for a follow-up

Type `@` in the composer to open work candidates, then keep typing there to
search titles, repository paths, state labels and stable work IDs. No separate
selector or search box is shown while no `@` token is active. Use arrow keys and
Enter to choose; Escape or leaving the input closes the candidates. Selection
removes only the active mention and keeps the surrounding draft and caret.
The selected work chip shows its title, current state and short repository name.
The title and arrow open its result report; the separate × control (**Clear
target**) removes only the selection and returns focus to the unchanged draft.
Hover or keyboard-focus the title for the full repository path and stable ID.
Same-title work uses a distinguishing repository suffix; identical titles in the
same repository also show a work number. If selected work disappears, the chip
says it is unavailable and keeps the draft until you clear or replace it. Choosing
another `@` candidate replaces the target.

**Follow up** on a work card, result card or side view selects that same work
and focuses the composer without sending anything. **View result** opens its
existing report panel. Quotes from the changes view keep that panel's work as
the target. Selection and draft text survive restarting Stave; messages, Tars's
automatic re-asks and reply-option answers preserve the stable responsibility ID,
not the title.

An explicit selection narrows the representative's routing to that one existing
work item. The host refuses new delegations and clearing, and any
action that reaches other work: controls and views of another item, reading
another item's details while reasoning, opening
another task or workspace, workspace information edits outside the work's own
execution workspace, bulk control or cleanup beyond that one item, and
withdrawing a waiting decision about other work. Missing targets are never
substituted. When the words conflict with a selection, or several prior works
fit a natural-language reference, the representative is instructed to ask for
clarification before proposing an action. Clear the target before commissioning
independent work or acting on several work items.

Selection does not change the execution engine. A follow-up for selected work,
including completed work, takes the [Continue existing work](#continue-existing-work)
path with its confirmation, revision and ownership checks. When that path
refuses, nothing is sent to the task and no replacement work is created.

Viewing a result, HTML preview or comparison, or choosing a reply option, grants
no tool permission or publication authority. Structured reply choices retain the
question's selected target. PR requests still use the existing completed-work
checks and final publish confirmation. Persistent HTML artifacts and completed-work
continuation belong to their own contracts; this selection layer stores neither
HTML nor a second execution engine.

## Profiles

A profile is a Tars of its own: a name, a purpose, instructions, the
repositories it works in, and its own conversation, work and message draft.
Every profile's work keeps running whichever one is on screen. Stave starts
with one profile, the default one, which holds everything Tars did before
profiles existed and cannot be archived.

**Switch.** The title of the Tars header is the profile switcher. It names the
profile on screen and shows an amber count when work in *another* profile needs
you. Open it with a click or with Enter, move with the arrow keys and choose a
profile: each is listed with what runs and what needs you in it. Switching
changes the conversation, the Work tray and where the message box sends; what
you typed stays with the profile you typed it in and is there when you come
back, after a restart too. The sidebar's Tars entry counts what runs and what
needs you across all profiles.

**Create.** Choose **New profile…** in the switcher. **Start from** offers six
starting points that fill the form, and every field can be changed before you
create the profile:

| Template | For |
| --- | --- |
| **General** | Any request in any repository. |
| **Bug fixer** | Reproducing a bug, fixing its cause and proving the fix with a test. |
| **PR finisher** | Carrying open pull requests through review comments and failing checks. Starts with three pieces of work at a time. |
| **Researcher** | Answering a question from the code and its history without changing files. |
| **Docs keeper** | Keeping documentation in step with the code. |
| **UI polisher** | Fixing layout, spacing and visual defects with the design system. |

Nothing is created until you press **Create**. A profile has:

- **Name** (unique among active profiles) and a one-line **Purpose**.
- **Instructions**, added after Tars's standing instructions for this
  profile's conversation and its work.
- **Repositories**: all of them, or the registered ones you pick. Asked for
  work outside them, the profile says it is out of scope and names a profile
  that covers that repository. It starts work there only when you ask for it in
  your own message and confirm the card; work that Tars itself follows up on
  never leaves the scope.
- **How independently it acts** and **Reasoning model**: the same as Tars
  settings, or the profile's own. A model from another provider uses that
  provider's default account.
- **Work at the same time**: how many of the profile's pieces of work run at
  once (a new profile starts with one). More waits in that profile's queue.
  The limit across all profiles in Tars settings still applies.

**Suggested for you.** When the work you gave the default profile points to a
habit, the New profile dialog opens with up to three suggestions, each with
the count it rests on ("10 of the 12 pieces of work in the last 60 days were
bug fixes."). **Use** fills the form, which you can still change, and creates
nothing; the X puts a suggestion away for good, and so does creating its
profile. Stave counts this on your device from the saved work: no model is
asked and nothing is sent anywhere. The rules are fixed:

- Only work given to the default profile in the last 60 days counts, and
  nothing is suggested under eight pieces of work.
- A kind of work (bug fixes, pull requests and reviews, investigations,
  documentation, interface work) is suggested when at least four pieces of
  work and a quarter of them were of that kind. The kind is read from each
  work's title, in English or Korean, and from a Debugger assignment.
- A repository is suggested when the work spans more than one repository, at
  least four pieces of work and half of them were in it, and no active
  profile's repositories already include it. It fills a General profile for
  that repository.
- Dismissals are remembered on this device.

**Manage.** **Manage profiles…** lists every profile with **Open**, **Edit**,
move up and down, keep at the top, and **Archive**. Archiving hides a profile
and keeps its whole history; **Restore** brings it back. A profile cannot be
archived while it has work that has not ended or a message still being
answered: the list says which, so you can finish or stop it first.

**What belongs to a profile, and what is shared.** Per profile: name, purpose,
instructions, repositories, autonomy level, reasoning model, concurrent work
limit, the conversation and its clears, the work, the message draft, the
"while you were away" summary, and the **Always allow** rules saved from its
cards (a rule saved in one profile never allows an action in another; the
default profile's rules are the ones in Tars settings). Shared by all
profiles: standing instructions, execution model and turn budget, the agents
Tars may use, the **Never do** rules, the limit on work across all profiles,
how long ended work stays in the panel, and usage. **Tars settings** therefore
says so on a profile other than the default and links to **Edit this
profile…**.

A queue move reorders only the work in that profile. **Undo** and **Withdraw request**
check which profile owns the original action, including a workspace edit or a
batch. To undo an action after switching profiles, return to its original profile.

With more than one profile, a notification names the profile its work belongs
to ("PR finisher needs your decision: ..."), and opening it, or opening Tars
work from Bridge or a task, shows that profile.

## How it works

1. **You talk.** Open **Tars** at the top of the sidebar and write. There is
   no task, workspace, form or mode to choose. Questions, status requests and
   discussion use the available context. A request that needs conversation
   tools follows the confirmed task flow above.
2. **Tars proposes.** When you explicitly ask for work, the reply proposes one
   or more bounded work units, each with a title, an instruction, required
   acceptance criteria, a priority, a registered target workspace,
   optionally a named agent, and a one-line reason the flow block shows under
   **Tars decision**. If the goal or the target is unclear, Tars asks
   instead of guessing. Tars reasons over a bounded summary of your
   repositories, workspaces and work that Stave supplies; it has no file,
   shell or MCP tools of its own. When there is more work than the summary
   holds (20 pieces), it keeps the work your message names by title or id
   first, then work that has not ended (running, waiting on you, blocked,
   paused, queued), then the most recently updated ended work, and says how
   many it left out. When recorded, the summary includes the assigned agent,
   how many times a run's reviewers requested changes and whether you requested
   changes. Review feedback can help Tars adjust the agent, instructions or
   work split in its next proposal.
3. **The host admits or refuses.** Before anything runs, Stave's host checks
   every unit: the workspace is registered and its repository resolves, a
   named agent exists, is allowed and is suitable, and the units fit the turn
   limit. Each unit's outcome appears under the reply as admitted or refused
   with a translated reason. Admission is not completion.
4. **New workspace in the repository.** Each admitted unit gets a new
   workspace of its own in the target repository, created from the target
   workspace's branch (or the repository's default branch when the target has
   none). Its branch follows the repository's **Kickoff branch naming rule**
   in repository settings (without one, a Conventional Commits prefix such as
   `feat/` or `fix/` and a short description): Tars proposes the name, and
   Stave keeps only git-safe characters and adds a short suffix, for example
   `fix/billing-export-empty-3fa9c1`, so the new workspace never reuses a
   branch or workspace you already have. Uncommitted changes in your
   workspace are not part of it unless you turn on **Include my working
   changes**, the icon button next to **Send**, for that message: then, when
   the work is admitted, Stave snapshots the target workspace's working tree (modified,
   staged and new files, and deletions; files your `.gitignore` ignores stay
   out) as a commit on top of its current commit, without changing your files
   or staging, and the new workspace starts from that commit. A tree without
   changes starts from the branch as usual. The choice is off by default and
   turns off again after each send.
5. **One owner per unit.** The unit becomes a normal Stave task with an
   [agent run](agent-runs.md). When Tars names a built-in agent that edits
   files (Implementer, Debugger or UI Polisher), that agent leads the run and
   does the whole unit itself, in one context: it reads the code, makes the
   change, checks it and commits it. It hands no part of the work to another
   agent; the review is the run's only hand-off. Tars names such an agent
   whenever one fits. A unit with no named agent, a read-only agent
   (Researcher, Reviewer) or one of your saved agents is led by the built-in
   Supervisor instead, which delegates the work stage to that agent or, with no
   agent named, splits the unit among helpers.
6. **Work, then review only when needed.** The run has one **Work** stage. Its
   owner runs the narrowest checks while it works, commits on the execution
   workspace's own branch, then runs final checks in the reporting turn through
   Stave workspace check scripts when configured. A Supervisor lead does small
   or tightly coupled work itself, delegates only independent or large units
   and repeats the checks a helper ran. Work that
   changed no files (an answer or research) ends after its report. Changed files go to an
   independent read-only **Review** on the provider that did not write them,
   also when you pinned an execution model;
   the **Fix review findings** stage runs only when that review asks for
   changes. A fix that changed files returns once to the Reviewer to check the fixes. If the first independent review lacks matching delegation evidence, the Reviewer checks the original work as well. The result card uses the same review evidence as the host. The Reviewer confirms the reported evidence and runs only checks
   covering the changed files when its read-only policy permits those commands.
   Claude reviewers may run the approved test, lint and typecheck scripts from
   `package.json`; other commands require existing permission. When no check
   is allowed, the reviewer reports that limitation and inspects the evidence.
   Broader checks require missing, failed or stale evidence; it still cannot
   write files. The
   agent's own claim is not enough: Tars completes the work only on a check
   Stave saw pass on the revision the run ended on, a passed independent review
   of that revision, or work Stave saw change no files. Otherwise work with a
   pull request or merge goal still goes on to its draft pull request, whose body
   says **Not verified by Stave**: the pull request's CI and review check it
   next. Work that ends in the workspace asks you whether to accept it.
7. **Report and publish.** A completed or ended run leaves a frozen **Result
   report**, its **Changes** and **Review**. Verified changes are committed on
   the Tars workspace's own branch. Work that changes repository files ends at a
   pull request unless you named another endpoint or said not to publish.
   At Balanced or Hands-off the PR opens by itself after verification. Work
   that changed no files is complete without one. For completed, verified work, **Create
   PR** (or asking Tars, such as "open a PR for it") opens a
   confirmation card unless Balanced or Hands-off already authorizes the verified
   PR endpoint. Stave pushes the verified commit and opens a PR ready for review. See
   [Publish completed work](#publish-completed-work).

**Follow-ups.** Saved status changes appear in the conversation and the
**Work** tray without you asking. When a change needs judgment (the work
blocked, its run's stage stopped to ask you or at one of Stave's own checks, a completion could not be verified,
criteria were left unmet, or a plain wait went an hour without change), Tars
starts one **Automatic follow-up** turn of its own to explain and advise. See
[Automatic follow-up](#automatic-follow-up) for the exact rules.

**Ownership.** Work Tars delegated is held by Tars and carries a **Tars**
owner label in Bridge and on the task's run line. Working in its task yourself
does not take the work from Tars: a message you send there, or a **Stop**,
applies to that turn only. Only **Take over** hands the work to you.

- **A message while Tars's run is going** is your own turn in the task. While
  it runs the work reads **Working** with "You are working in this task. Tars
  continues when your turn ends." Tars starts nothing in the task meanwhile:
  the run starts no turn beside yours, and a command that would start or move
  the run (resume, retry stage, skip stage, approve stage, request changes) is
  refused as busy, whoever asks. When your turn ends the same run goes on under
  Tars.
- **Stop** halts the turn that is running. The run is held, not cancelled, and
  the work reads **Paused** with "You stopped a turn in this task." Tars
  resumes the run by itself once your next turn in the task has ended and the
  task is free; it never restarts the stopped turn on its own before that.
  **Resume** continues at once. A pause from the work's card or Bridge is not
  lifted this way: it stands until you resume.

You can also continue in the task after Tars's run ended (for example
"implement it and open the PR"): the responsibility stays
open and follows the task. On its next pass (within a few seconds) the work
follows the run you started, which keeps your own permission; the work's state,
report and outputs, including a pull request that run opened, follow it, and
the earlier run stays in the work's history. This also applies after the work
ended (completed or result ready). Tars only ever follows a run in the work's
own task, in its execution workspace and repository.

While your run is going, Tars **observes it and does not act in it.** Everything Tars may do by
itself was granted for the run it started: publishing for a pull request goal,
answering ordinary questions, run controls (resume, retry, message and the
rest) and delivering queued follow-ups. None of it carries over to your
run while it goes on. If Tars thinks something should be done there, it asks on a decision card
for that run, and only your confirmation applies it. A control is checked
against the run and revision it was approved for just before it acts: when you
started a newer run in the meantime it is refused and nothing happens. A
follow-up waiting for Tars's run is never said to yours; it is marked not sent.

When your run ends, Tars still owns the work and carries on from what the run
left:

- **Your run opened the pull request the goal asks for** (a pull request
  GitHub shows from the work's branch to the base Tars would publish to, the
  branch the work was requested from, or the repository's default branch, all
  in the work's own repository (the execution workspace's `origin`: the same
  host, owner and name, so not a fork, another repository with the same branch
  names, or a repository of the same name on another GitHub server), whose
  head carries the branch's commits; merged, for a merge goal). The work is
  recorded as finished by you, with the pull request number, and the record
  says Tars did not verify it. Tars opens no second pull request.
- **Your run completed with a report.** If the report would complete the work,
  the work waits for you to **Accept as done**, **Resume**, or **Cancel work**.
  The report answers your run's own request, so you confirm whether it
  finished the work Tars was given. A result ready for a pull request or
  merge goal stays ready. Confirm before Tars publishes it, and confirm
  separately before Tars merges it or enables auto-merge. This applies at
  every autonomy level and for every saved rule.
- **Your run opened the work's pull request and a merge goal still waits for
  the merge.** The work is **Blocked** with the choices below, and the pull
  request is read again every few minutes until it is merged.
- **You cancelled or stopped your run, or it left no report Tars can read.**
  The work is never cancelled with your run. When the work's own pull request
  was already open and the goal reached, the work stays **Finished** with that
  pull request, and the record says Tars did not verify what your later run
  changed. Otherwise Tars cannot tell where the work stands, and it is
  **Blocked** with three choices: **Resume** starts a new run in the same task
  that inspects what is there and then finishes and verifies the original
  request; **Accept as done** records the work as finished by you; **Cancel
  work** ends it.

A pull request Tars already opened for the work stays on the work through all
of this, whether you sent a message, stopped a turn, or started and ended a
run of your own. When the repository cannot be determined or GitHub cannot be
read, your run's pull request does not count. When the report links several
pull requests, they are read newest mention first, at most ten, until one
counts, so a closed or unrelated one never hides it.

Your explicit **Pause**, **Take over** and **Cancel** work as before. **Take
over** (from the work's card, Bridge or the task's run line), or releasing or changing the
task's agent, makes the work yours; from then on Tars no longer watches or
resumes it, and only an explicit **Hand back** returns it. Work you paused
through Tars or cancelled is not followed. Work that an earlier version left
taken over after a Stop in its task stays taken over until you hand it back.

**Persistence and restart.** The conversation, settings, responsibilities,
decisions and their records are saved. After a restart Tars reconnects to the
same worktree, task and run instead of starting another copy. A reasoning
request that was interrupted is not run again automatically.

**When it runs.** Tars works only while the Stave desktop app is running. It
does not execute while Stave is closed or the computer is asleep; it catches up
when Stave starts again. While a Tars execution or other unattended work runs
or will continue on its own, Stave keeps the Mac from idle sleep; once
everything left waits for you, it lets the Mac sleep
([Agent Runs](agent-runs.md#hand-off-a-goal-and-leave-it)). The display may
turn off, and a closed lid can still put a Mac to sleep. The browser-only
development runtime has no Tars service.

## Edit workspace information

Ask Tars to add notes, track or update a todo, set an existing custom field,
or link a resource in a registered workspace. For example, “Add a release-check
todo to the API workspace” or “Link this pull request in the release workspace.”
These requests edit the Information panel directly without starting a coding task.
Tars can append or replace notes, add/update/remove todos, set/remove existing
fields, and add/remove supported resources. It cannot create a field through
this action. If an existing item's ID is unavailable, Tars asks for the target
rather than guessing. Workspace creation and reading/inspection are separate
from these information edits.

Edits apply at once at every autonomy level. **Careful** asks for confirmation
before replacing notes or removing a todo, field or resource; other levels apply
those edits immediately. A matching **Never do** rule still asks first.
Every applied edit leaves a translated receipt and an activity record with
**Undo**. Undo restores the saved prior Information panel, including deleted
item IDs and metadata. It refuses if any information changed afterward or the
workspace no longer belongs to the same registered repository, preserving newer
user edits. Retrying a saved action or its confirmation never repeats the edit.
Only known, uniquely registered workspaces can be changed. Automatic follow-ups
cannot edit workspace information.

## Attach files

Use **Attach files** beside **Send**, or drop or paste files onto the input.
Text files and PNG, JPEG, GIF and WebP images are supported, including files
outside a registered workspace. You can attach up to eight files: text is
limited to 32 KB total; images to 4 MB each and 6 MB total. Before sending,
each image shows as a small preview of its own pixels and each text file as a
chip; remove either with its remove button. Unsupported or oversized selections
show an error and leave the existing draft intact.
Files with the same name stay separate; a number distinguishes their attachment names.

Stave saves the selected contents with the message and passes them to the
conversation model. A retry uses the same snapshot; switching workspaces or
reopening Stave preserves the attachments in the conversation. A sent message
shows its images as the same small previews, in the order attached, and its
text files as chips with their name, type and size. Select a preview or press
Enter or Space. The arrows browse saved images across the loaded conversation.
Home and End jump to the first and last image. Choose **Download image** to
save the current image or Escape to return to the original thumbnail.
Unsent previews stay together in their own viewer.

Select a sent text file to see the saved copy and choose **Download file**.
The preview reads only that attachment from the message in the current
profile. It never follows a local path. The conversation refresh still carries
only names, types and sizes. An unavailable image appears as a chip and an
unavailable text file shows a notice. Web links in your message open on
selection. Use the work name above a targeted message to inspect the work
and its arrow to open the linked task when available.

Attached
material supplies context and does not authorize delegated work on its own.
You can discuss attachments without text; to start work, include a written
instruction with them. The host refuses delegation from an attachment-only message.

The attachments also reach the work the message delegates, so you can send a
screenshot with "fix this" and the agent doing the work sees it. Each work
keeps a reference to the message's attachments, never a copy: their content
stays saved with the message, and the work's run reads it for its first turn
only, as attached files and images (images as image input on Claude and Codex,
text files the way the task composer sends them). Later turns of that run do
not send them again, and the run's helpers receive only what the lead passes
on. When one message starts several works, each carries every attachment
unless Tars gives a work only the ones it needs, for example one screenshot per
bug; a work Tars gives an attachment the message does not have is refused with
that reason. Queued work keeps the reference through a restart, and starting
queued work now sends them the same way. If the saved attachments cannot be
read when the run's first turn starts, that turn does not start and the stage
waits with the reason, instead of running without them. The **Request** view
lists the attachments a work carries by name, and Tars sees their names when it
reports on the work.

## What it can do

- Answer questions about your work from what Stave observed, saying when an
  observation is stale or missing. General conversation works even before you
  add a repository.
- Clear this conversation, or the ended work in the panel's **Done** and
  **Outputs**, or reset the whole Work panel, when you ask; it shows a card
  first and only your confirmation applies anything. See [Clear the conversation and the panel](#clear-the-conversation-and-the-panel).
- Turn an explicit request into one or more work units in registered
  workspaces, each with acceptance criteria and a priority, from a single
  message, starting from the branch or, when you ask, from your uncommitted
  changes.
- Hand a unit to a specific agent: the built-in Implementer, Debugger, UI
  Polisher, Reviewer or Researcher, or a saved agent you allowed.
- Run work by priority (higher first, oldest first on a tie) and change the
  order of queued work when you ask, from a queued card's **Do first** and
  **Do later**, or by dragging it in the tray. Start queued work at once,
  beside the work already running, from **Start now** or your words ("run it
  now", "대기 중인 거 강제로 실행해").
- Do what you would do to the run in its task, from your words: retry a
  blocked or stuck stage, skip the current stage, sign off a stage waiting for
  your approval, or resume a run paused by a usage limit. Resume and retry
  apply at once at Balanced or Hands-off; skip and sign-off always need
  confirmation. A run's turn ceiling cannot be extended, and a run that reached
  it has stopped rather than paused. An extend proposal saved by an earlier
  version shows as closed, with Resume as the way to continue a run that
  version paused at its turn limit.
- Answer what waits in the work's task from your words: approve or deny a
  tool approval, answer a question the run asked, send your words to the run
  as your reply ("tell it to use the existing index"), or request changes on a
  stage waiting for your sign-off. Denying applies at once. Approving and
  answering for you always need confirmation; instructions to Tars's run follow
  the autonomy level.
- Supervise each unit through work, an independent review when it changed
  files, and fixes when the review asks for them, and refuse to call it done on
  the agent's word alone.
- Ask you to choose between 2 to 4 options as a decision card you answer by
  click, key or a short word.
- Pause, resume, take over, hand back and cancel work, from a click or from
  your words ("stop it", "I'll take it from here", "take it back").
- Follow up by itself when work blocks, asks you, or cannot be verified, so
  stuck work does not wait for you to ask.
- Open a responsibility's request (your message, Tars's instruction and the
  completion criteria), report, changes, timeline or review beside the
  conversation, also on request ("show me the report", "what changed?").
- Push and open a pull request for completed, verified work,
  automatically for a verified PR goal at Balanced or Hands-off; otherwise after
  you confirm its card.
- Quote selected diff lines into your message so you can ask about them.
- Act as independently as you choose: one setting with three levels decides
  what Tars applies at once and what waits for you, and **Never do** rules in
  your own words make Stave ask first. See
  [How independently Tars acts](#how-independently-tars-acts).
- Show what it knows and what its work spent: the standing instructions, the
  agents it may use and each repository's branch rule and memory, and tokens,
  turns and time by work and by model. See
  [What Tars knows, and usage](#what-tars-knows-and-usage).
- Summarize what happened while you were away, in one card where you left the
  conversation.
- Recover saved work after a restart without duplicating it.

## Limits

- **Publishing through the host only.** Delegated work commits verified changes
  on its execution branch. Neither
  the lead nor its helpers may push, open pull requests, merge, deploy, send
  messages or spend money. Stave itself
  commits, pushes and opens a pull request automatically for a verified
  PR goal or matching saved allow rule at Balanced or Hands-off, or after you confirm a publish card.
  A verified result opens **ready for review**. An unverified result opens as a **draft**. Stave merges
  that pull request only through the merge action in [Merge a published pull request](#merge-a-published-pull-request); nothing is
  deployed or force-pushed. Agents that publish or deliver outside the
  workspace, such as Shipper, are never used. This is enforced by refusing
  publishing agents and by authorizing no publishing stage; it is not a shell
  sandbox, so the task's provider permissions and safety controls still apply.
- **Only while Stave is open.** Nothing executes while Stave is closed or the
  computer is asleep.
- **No schedules.** Tars starts work when you ask and cannot run it later or
  on a repeat. For that, use Stave's [Schedules](automations.md).
- **Independent work runs concurrently.** There is no cap unless you set
  **Settings → Concurrent responsibilities** to a positive number; then work
  beyond it waits in the queue, and a queued card says only the reason Stave
  observed (the limit, a busy database, or not confirmed). Work waiting for
  your answer gives up its slot. Only queued work can change its place; work
  that started keeps it, and priorities stay between 0 and 100. **Start now**
  starts the work you chose even when the limit is reached.
- **Read before deciding.** The conversation model has no shell or MCP tools.
  It can request `inspect` for a personal responsibility's report, changes,
  recent task transcript, recorded checks, or pull request. Stave reads the
  existing host views and gives the same message another reasoning round.
  It should inspect before judging a result, choosing what to do about failed
  or blocked work, or answering questions about work details. `show` still
  only opens a view for you. A compact translated status names what it reads.
  Each view is capped at 12,000 characters; all observations for one message
  share a 24,000-character serialized budget, including JSON escaping. Large
  or unavailable reads are labeled, never treated as evidence of success.
  Changes include at most four files with bounded before/after excerpts;
  transcripts include the latest 40 task messages. Pull requests include saved
  publication state and, when available, the existing live PR/check summary.
  No commands that change work run through inspection.
  There are at most two extra rounds: enough to follow up on discovered
  evidence, with a fixed cost ceiling. Every round has its own run-ledger
  claim, completion and failure keys and retains the existing one transient
  retry. Only the final response's actions can apply; an inspecting response
  discards every other action, including on the final round, where further
  reads are refused. Reading status is persisted; after an interruption Stave
  marks the message interrupted rather than silently billing another call or
  applying an intermediate decision. Retrieved content is untrusted evidence,
  not a new instruction or authority. Inspection changes no autonomy policy.
- **Uncommitted changes only when you include them.** The Tars workspace
  starts from the branch, not from your working copy, unless the message had
  **Working changes** on. Then it starts from a snapshot taken when
  the work was admitted, not when you sent the message; later edits are not
  part of it. Ignored files, Stave's own `.stave` folder and changes inside
  submodules are never included.
  Every unit one message admits in the same workspace starts from the same
  snapshot.
- **Registered workspaces only.** Tars never invents a target, never silently
  picks the active workspace and does not adopt existing tasks.
- **Claude Code and Codex only**, for both the conversation and the work.
  Cursor, Kiro and OpenCode are not supported.
- **Agent allowlist.** Saved agents are usable only after you allow them in
  settings (none at first). The host still refuses an unsuitable one.
- **Run limits.** A work unit's run can end at its deadline and waits when
  provider usage is exhausted and has a reset time. Stave stops an unfinished
  run at 200 turns, shared with its supervised helpers. One message proposes at most 8 work
  units.
- **Follow-up timing.** One follow-up per change. A running run whose stage
  stops to ask you is followed up at once; a plain wait (a paused run, a usage
  limit, a tool approval or question waiting in the task) only after an hour
  without change. At most six follow-ups start per hour; no count since your
  last action stops them, so work that needs nothing from you is not left
  waiting for your next message. Progress does: a repeated ask, or ended work
  whose automatic continuations keep ending with the same result, goes to you
  after two follow-ups, and ended work after five continuations in any case. A
  follow-up never starts new work, starts queued work now, pauses, takes over,
  hands back, skips a stage or accepts work as done.
- **Answers in the task are once and yours.** Tars answers a tool approval
  once, never with an "always allow" rule, and only for a request it observed
  in the work's own task or the task of a helper its run delegated to. An
  approval waits for your confirmation (**Approve**) and is never a recommended or default
  choice. Your words reach the run only while no turn runs in its task;
  otherwise say them in the task or ask again after the turn.
- **Never through Tars.** Merging anything but the pull request Tars published, force-pushing, arbitrary task deletion, permanent tool approvals, spending money and
  messaging other people are not available through Tars at all.
- **Message limits.** A message holds up to 32,000 characters and at most 32
  messages can be outstanding. A message too long to sit in the run's
  8,000-character assignment reaches the run whole as context on every turn
  of its execution lead; nothing is cut. One reasoning attempt times out after
  five minutes. A timeout, a cut-short answer or a passing provider problem (a
  rate limit, an overload, a dropped connection) is retried once by itself, with
  the same input, and the message says so while it retries. When the selected
  conversation model cannot be used (it does not exist, the account cannot use
  it, or the installed CLI does not support it yet), Tars answers that message
  once on the provider's default model, with the same account; the message says
  so while it runs, and a note under the answer keeps saying which model wrote
  it, even after a later retry. Cancelling the message also cancels that
  default-model attempt. Actions are read only when the whole answer is one
  structured reply, optionally inside one code fence. Any text before or after
  it makes the whole answer prose: it is kept as the reply as written and
  nothing is proposed from it, so an explanation that quotes an example of the
  structured reply never proposes the example. A short answer that only
  declines, with no reason, question or other way on, stays the answer, and a
  note under it suggests adding details or choosing another conversation model.
  A second failure, a refusal or an account problem fails the message, and its
  notice says why and what to do next (send it again later, check the account,
  choose another conversation model, or split a request that was too long).
  Before a Codex model turn starts, temporary workspace-routing discovery
  failures get up to two short retries. If starting still fails, Stave shows a
  short error so you can try again; it does not replay an executing turn.
- **One malformed action never costs the reply.** If one of the actions Tars
  returns does not match its rules (or goes past a reply's limit, such as a
  second question), only that action is left out and the message says how many
  were; the reply and the valid actions stay. Nothing is done for a left-out
  action.
- **Queued messages say why they wait.** A message waits behind an earlier
  action whose result the host has not confirmed yet, or for the saved agents
  it allows to load, and says which under the message. Either wait lasts at
  most a minute: then later messages go on (the earlier action keeps being
  retried on its own), or a message still waiting for agents fails with that
  reason so you can send it again.
- **Settings apply forward.** Changing settings affects later messages and new
  work, not runs already admitted (removing an agent from the allowlist also
  applies to messages already sent, and a more careful autonomy level or a new
  **Never do** rule applies from Tars's next decision).

## Quick start

### 1. Send a first message

Open **Tars** at the top of the sidebar and write as you would to a colleague.
For example:

- "What is running right now, and does anything need me?"
- "In the `web` workspace, fix the flaky date-picker test. Done means its
  test passes."
- "Add a `slugify` helper with unit tests in the `api` workspace. Use the
  Implementer."

Name the workspace and say what "done" means; Tars turns that into acceptance
criteria. If something is unclear it asks first. The first send saves the
conversation settings (see [Settings and models](#settings-and-models)).

An empty conversation, and one you cleared, shows a start screen:

- a greeting with the name you gave Tars;
- **Right now**: how many pieces of work need you, are running and finished
  in the last day. Each count opens its section of the work list (**Needs
  you**, **In progress**, **Done**) and moves focus there. Counts of zero are
  left out, and the line is hidden when there is nothing to count;
- **Try asking**: example requests grouped by what Tars can do: hand off work,
  check or steer work, decide and answer, open results, publish, and tidy up.
  Pressing one (or Enter on it) adds its full text to the message box and
  focuses it; nothing is sent until you send it. Handing off work is offered
  only when a repository is registered, and an example a suggestion chip
  already asks about your real work is left out;
- **Where Tars can work**: the names of up to four registered repositories and
  how many more there are, or, with none, how to add one (**Open repository**
  in the sidebar).

**⋯ → How Tars works** in the header shows what Tars can do and its limits in
short form at any time.

### 2. Answer decisions

When Tars cites an earlier observation for a question, **Prior evidence**
shows the source and result it cited. Bridge and the task's return summary
show the same options, reasons, recommendation and evidence while the
decision waits. Open the decision in Tars to answer it.

Waiting decisions and publish confirmations appear one at a time above the
message box, with their position and total count. When several are waiting,
open **All requests** to search by request text, work title, agent or ID.
Selecting a result opens that card without sending an answer. **Previous waiting item** and
**Next waiting item** move between them without submitting; your selected option
and edited publish words stay with each card. Answering advances to the next
waiting item. A failure or refused attempt stays on its card. History keeps the
question and **Review above message box** while it waits, then the settled record.
Long cards scroll inside the dock so the message box remains reachable.

Answer whichever way is handy:

- **Click** an option to choose it, then **Answer**.
- **Keys**, while the card or one of its options has focus: **1** to **4** or
  the arrow keys choose an option, and **Enter** answers with it. The
  recommended option starts chosen, so Enter alone answers with it. A
  confirmation's single button answers with **1**. **Esc** chooses **Not now**:
  it leaves the item waiting and moves to the next item, or back to the message
  box when it is the only one.
- **Dismiss** closes the card for good without choosing anything. Nothing is
  applied, and the decision leaves the tray and Bridge.
- **Words**: reply "1" to "4", or "yes", "ok", "네" and similar to pick the
  recommended option, when exactly one decision waits in Tars's newest message.
  If another request is in front, the first send reveals the decision and
  keeps your words in the composer. Check the question before sending again.

Cancelling and accepting as done are never chosen by default; pick them
explicitly. Details are in [Decisions](#decisions).

### 3. Control work

| Control | Effect |
|---|---|
| **Start now** | The one action on a queued card: starts that work at once, beside work already running, bypassing the configured admission limit. Other queued work keeps its priority and follows normal admission. |
| **Pause** | Holds the responsibility. A manual pause stays paused after a restart. |
| **Resume** | Continues paused or blocked work. Never continues work you took over. |
| **Take over** | Stops Tars's execution and makes the work yours; continue in its task. |
| **Hand back** | Returns work you took over; Tars verifies it again before completing. |
| **Cancel work** | Ends supervision permanently. Changes, worktree, task and history stay. |
| **Cancel message** | Stops a queued or running reply. Admitted work is not undone. |
| **Do first** / **Do later** | In **Manage** on a queued card: moves it ahead of the queued work before it, or behind the work after it. Dragging the card's grip does the same (see [Queue order](#queue-order)). |

You can ask in words too ("run the queued work now", "바로 실행해"). Start now,
pause and take over apply at once at the default level. Resume follows the
autonomy level; hand back and cancel always need confirmation. **Stop** in a Tars task
halts that turn and holds the run without cancelling it; Tars goes on after
your next turn there (see **Ownership**). **Pause** in Bridge pauses the work
until you resume it.

Words also reach what you would do to the run in its task. The autonomy policy
decides confirmation, and the run checks its own state again, so a command that does not
fit (for example, sign-off while no stage waits for it) is refused with
"The run cannot do this in its current state":

| Ask | Effect on the run |
|---|---|
| "Retry it" (**Retry stage**) | A blocked or stuck current stage starts a fresh attempt. |
| "Skip this stage" (**Skip stage**) | The run moves past its current stage. It cannot be undone, so it is never the recommended choice. |
| "Approve it" (**Approve stage**) | A stage waiting for your sign-off starts. |
| "Resume it" (**Resume**) | Also continues a run paused by a usage limit, an expired wait, or the old turn limit of an earlier version; that last one always waits for your confirmation, at every autonomy level and over any always-allow rule. Over a run whose stage waits for an answer, resume is refused: retry, skip or answer in the task instead. |

None of these apply to work you took over, including a run you took over in
its task before Tars noticed, or to work you paused through Tars: resume it
first.

Requests waiting in the work's task (or a helper's task) appear in what Tars
observes, so you can answer them in the conversation:

| Ask | Effect in the task |
|---|---|
| "Approve it" / "Deny it" (**Approve request** / **Deny request**) | Answers one tool approval once. Deny applies at once; approve waits for **Approve** on a card that shows the request as a code block labelled with its tool, with its line breaks. A request longer than 500 characters ends in "…" with a note that only its start is shown and **Open task**, which opens the task where it waits so you can read it whole. |
| "Answer existing" (**Answer question**) | Answers one question the run asked; the card lists each question and its answer. |
| "Tell it to …" (**Send to task**) | Sends your words to the run as your reply in its task; the card shows the words. While a turn runs there, Stave keeps them and says them once that turn ends (see below). |
| "Ask it to change …" (**Request changes**) | On a stage waiting for your sign-off: the stage before it runs again with your feedback (at most 2,000 characters). |

Words you confirm while the work's task is in the middle of a turn are not
refused. Stave keeps them with the confirmation and says them in the task as
your reply exactly once, after that turn ends and nothing else waits there (a
paused run keeps them until it resumes). Under the card a line says **Waiting
for the run's current turn to end**, then **Said in the task after its turn
ended**, or that they were not said and why: taking the work over, cancelling
it or explicitly accepting its unverified completion first cancels them, and so does its run changing owner; a run that refuses them leaves them **Not said in the task**. Automatic, verified completion instead lets queued follow-ups continue in the same execution task. A stopped run, incomplete report or stale or missing verification does not authorize continuation; the delivery settles with its reason and keeps the requested words in the record.
Several are said in order, each after the turn the previous one started; words
you confirm while earlier ones for the same work still wait are kept behind
them even if the task is free by then. One work's words never wait for
another work: each is said on its own, however many other works are paused or
busy. They survive a restart: before saying them Stave names the turn they
start, so words that were being said when Stave stopped count as said only if
the run took that very turn (another reply you typed in the task does not
count), and are otherwise said once after the restart, provided the work is
still Tars's. Taking the work over, cancelling it or accepting it also cancels
words that were being said and did not reach the run, and handing the work
back never says words kept from before you took it over. Your words are only
your reply in the task: they grant no permission and never answer a waiting
approval or question.

### Continue existing work

Completed follow-ups obey the configured concurrent-responsibility limit and keep their confirmed words queued across restart until capacity is available. An uncertain start acknowledgement retains one reserved slot and reconciles the same scope. A definitive failure before start settles that delivery instead of silently retrying it.

Use **Withdraw request** on a pending message's record to withdraw only those
words. This keeps the completed work, previous run reports and other queued
requests. The request cannot start after withdrawal, including after a restart.
If its start acknowledgement is uncertain, Stave first checks that exact
request's execution. A confirmed new run is kept and the record opens the
current task, where you can use its existing controls. If Stave cannot establish
whether it started, withdrawal stays pending across restart and blocks new
dispatch for those words until reconciliation succeeds; it never guesses or
cancels the previous completed run.

Corrections and additions such as "add error handling to that work" use the
existing responsibility's **Send to task** confirmation. Tars considers the
original request, delegation, conversation and observed execution identity;
independent work still receives a new delegation. If more than one earlier
work could be meant, Tars asks which one before proposing a mutation.

Confirmed messages are saved before dispatch and delivered in order to the
actual execution task, which can be in a different workspace from the source
you originally selected. If that work completes before delivery, or you ask to
improve already completed work, the message starts a fresh execution (Work,
then Review and Fix only when needed) in the same task and workspace. The branch, code, conversation
and artifacts stay there. The original delegation stays unchanged; previous
run IDs, reports and verification remain in the run store. The new run has its
own follow-up assignment and verification, so an earlier success cannot finish
it. A restart reconciles the saved scope with its run instead of starting it
again.

A follow-up does not resume paused, cancelled, taken-over or user-owned work.
Use the existing ownership controls first where available. If the execution
task, workspace or assignment cannot be reused, delivery reports a reason;
Stave never silently falls back to the source or a replacement workspace.
Follow-up text uses the existing 8,000-character message limit. Select the work
and attach a saved Markdown report copy from that task's report archive. Its
chip shows **Sent with the request**. Tars sends the selected revision once,
with the next available turn or the new continuation's first turn. If the
revision is missing or has changed, the delivery record explains why the
follow-up was not sent. Reports from other work and other files are marked
**Text only to** the selected work. Attach those files in the execution task
when it needs them. Errors opening a task, navigating or loading work appear above the message box without moving the conversation. If opening a task fails, choose **Retry opening task** or
**Close**. Leaving Tars clears the failure and cancels any pending task opening.

A request that is no longer waiting, or a set of requests that changed since
you saw it, is refused instead of answering something else. These answers are
confirmed only on the conversation card that shows them: the tray and Bridge
name the waiting proposal and lead you to Tars instead of offering
**Confirm**. A stage command applies only to the stage attempt Tars had observed at
the revision you saw; if the run moved to another stage or attempt since, it
is refused as changed, so a confirmed skip never skips a later stage.

New queue-move records offer **Undo**, which restores the earlier priorities,
including any neighboring work that the move renumbered. A pause or takeover
of queued work also offers **Undo** if execution had never started. Undo
refuses if the work, its queue or its registered scope changed meanwhile; it
never overwrites newer work. Older records without saved prior values, active
run controls, starts, task replies, completion decisions and publication have
no Undo. Clearing keeps its separate Undo.

### 4. See progress

- **Sidebar**: the **Tars** entry shows the number of running work with the
  moving running mark and an amber count of what needs you; collapsed, one dot
  (amber when something needs you, otherwise the running color).
- **Conversation**: a flow block for each delegated unit (folded, the work's
  title; where the work stands is its card's to say), one-line status and
  control records, and **Automatic follow-up** turns. A message sent with
  **Working changes** on carries that chip; where a reply Tars is still
  writing will appear, **Thinking** shimmers beside the moving mark.
- **Composer**: while work runs, one status line above the message box says
  how many pieces run now; selecting it opens the Work tray. It steps aside while the timeline of the only running task is open.
- **Work** tray: the header indicator ("1 needs you · 2 in progress · 3 done")
  opens three groups, **Needs you**, **In progress** and **Done**; the
  **Outputs** button in the tray's title bar lists what the work produced. Each
  card has its title, which opens the work's task, one line that says who has
  to do what next, and at most one primary action. **Manage** opens the controls. The chevron button opens
  progress and details (see
  [Work cards](#work-cards-and-the-while-you-were-away-summary)). When the card has an Agent run, **View progress** opens its turns and stage progress in the Agent panel.
- **While you were away**: when you return after ten minutes or more, one
  summary card sits in the conversation where you left.
- **Side view**: **Request**, **Report**, **Changes**, **Timeline** and **Review** of one
  responsibility, opened from an output, a flow stage or your words.
- **Bridge**: the **Tars** owner label and **Tars decision** rows in
  [Bridge](bridge-needs-me.md) under **Attention**.
- **Task**: **Open task** leads to the execution conversation, where you answer
  the run's tool approvals and questions.
- **Agents**: the Supervisor's **Work** list includes Tars's work once you turn
  on **Show Tars work**.

While work runs, its card's detail shows the selected model and effort for the current attempt’s latest linked turn, including user replies, below the branch, for example **GPT-6.1 Sol · High**. An unreported effort is omitted; without a model selection the detail says **Checking model**. These are routing selections, not provider-confirmed execution values. Paused, queued and ended work does not show a current model.

Use the **Group by project** icon beside the Work tray title to group work and outputs by project within each lane. Its tooltip names the option, and it highlights while grouping is on. The title row stays above the scrolling list without a separate toolbar row. Project counts count work cards or outputs, not attention requests. Registered project names are used when available, otherwise the repository folder name; missing ownership appears as **Unknown project**. Queued work stays outside project groups in its existing order across all projects; drag and earlier/later actions still change that global queue. Lane filters, Clear and Undo keep their existing scope. The grouping choice lasts while the tray is open.

## FAQ and troubleshooting

**Tars answered but no work started.** Look at the outcome under the reply. A
unit may have been refused (with its reason), Tars may have asked a question
instead, or it treated the message as conversation; ask explicitly for the
outcome and name the workspace. Admitted work also waits while another
responsibility runs.

**My work was refused.** Common reasons: the workspace is not registered, the
named agent is unknown, archived, not allowed, publishing, fixed to another
provider or model than a pinned execution model, or needs more permission than
delegated work allows.

**My uncommitted changes are missing from Tars's work.** Tars starts from the
target workspace's branch unless you turn on **Working changes** next to
**Send** for that message; the toggle turns off after each send. With
it on, the tray card's detail says **From your working changes** with the snapshot's
short commit, or **No working changes to include** when the workspace had
none. Files your `.gitignore` ignores are never included. If Stave could not
take the snapshot, the work is refused with that reason instead of starting
from the branch.

**Where are the results?** In the work's own workspace (its branch follows
the repository's naming rule, with a short suffix), committed there once
verified and not pushed until you publish them. Open **Changes** in the side view, or **Open task**.

**How do I get a pull request for Tars's work?** Choose **Create PR** on
the completed work's card in **Done** or in its report, or ask Tars ("open a
PR for it", "PR 올려줘"). Either way a confirmation card shows the
repository, base and head branch, changed files, the commit message and pull
request title you can edit, and the body. Press **Open PR** or Enter to
publish; Decline or Esc publishes nothing. The pull request opens as a draft
and is merged only when you ask Tars to merge it.

**Publishing was refused or stopped.** The card or its line says why: the work
is not completed or was accepted without a Stave-verified check, it changed
since the card was shown, its workspace has no changes, it is not on its own
branch, the repository has no GitHub `origin`, or the GitHub CLI (`gh`) is not
installed or signed in. A step that failed (commit, push or the pull request)
offers **Retry**, which opens the card again and continues from that step.

**Why am I asked to "Accept as done"?** The run reported completion but Stave
saw no passing check on the final revision and no passed independent review.
Accept it, cancel it, or ask Tars for new verification work.

**Tars did not follow up.** It follows up once per change; plain waits wait an
hour; at most six follow-ups start per hour (the card's detail shows **Next check**);
nothing follows up while Stave is closed, for work you paused or took over, or for a
change you already wrote about. After two follow-ups that saw nothing change (the
same ask, or continuations that ended with the same result), or after five
continuations of ended work since your last action, the decision is yours; the
conversation and the work's card say so.

**Stop held the run instead of cancelling it.** That is intended while Tars
holds the work: Stop ends the turn, not the work. Tars continues after your
next message in the task, or when you press **Resume**. Take the work over or
cancel the responsibility if you want Tars to stop working on it.

**I sent a message in a Tars task and Tars waited.** While your own turn runs
there Tars starts nothing in the task, and a resume or stage command is
refused as busy. It continues when your turn ends.

**I cannot change the task's agent.** Changing it would end Tars's run. Take
the work over first.

**Hand back was refused.** The run already ended, is held for a reason only
its task can clear, or the stage it would restart
(the fix stage, or a review that may end the run) has no attempts left. Open the task, or cancel and ask for new work.

**A message shows as interrupted after a restart.** Reasoning is never re-run
automatically, to avoid repeated cost. Send it again.

**Does Tars cost usage while idle?** Unchanged observations and reads start no
model call. Each message or automatic follow-up starts one reasoning job on
the conversation model. It may make an initial call plus two inspection rounds,
with one extra attempt per round (a transient retry, or one attempt on the
provider's default model): up to six provider attempts. Delegated work
uses the execution model.

---

The sections below are the detailed reference.

## Conversation details

You can talk while delegated work runs, and switching workspaces keeps the
same conversation.

- Delegated work must target a currently registered workspace. Its repository
  is resolved and checked by the host before work is admitted.
- An answer describes a proposal; its action outcomes show whether each unit
  was admitted or rejected. Follow admitted work in the **Work** tray and its
  task.
- **Cancel message** stops queued or running reasoning. It does not undo
  already admitted responsibilities; use their own controls.

**Your draft is kept.** What you type in the message box, with its
**Include my working changes** choice, stays when you leave Tars for a
workspace and after Stave restarts. Attached files stay with it while Stave is
open, but are not saved across a restart: attach them again after one. Files
still being read hold **Send** until they are attached, even if you leave Tars
and come back. A
message Tars saved clears the draft. A send that fails keeps it, so you can
retry or edit it; a retry of the unchanged draft, with the same files, is the
same request, so a send whose response was lost cannot become a second
message. Editing the words, the choice or the attached files makes it a new
message. If the draft cannot be saved when you press **Send**, nothing is
sent: the send shows as failed and the draft stays, so a restart cannot send
the same words twice. If it cannot be saved when Stave quits, Stave says it
could not save your latest workspace changes or Tars draft and offers **Keep
Stave open**, **Retry saving** or **Quit without saving**. This includes
pending saves from other Tars profiles. A retry writes each draft to the
profile it came from, even after you switch profiles.
Answering a decision with a short word clears the word only once the answer
is taken.

**Reading the conversation.** Your messages sit on the right in a bubble only
as wide as their words, with their files (name, type and size) and the
**Includes working changes** chip above it. Tars's replies start on the left,
without a bubble or a name line; screen readers announce each side by name. A
thin rule names each day (**Today**, **Yesterday**, then the weekday and
date). A message's clock time ("2:32 PM") shows beside your bubble, on its
last line, while you hover or focus the message, so it never moves the text;
focus or hover the time for the full local and UTC time. Records sit on a
timeline rail between messages: the first record of a run shows its time, and
later ones show theirs on hover or focus.
Until Tars replies, its place shows the message's state: **Thinking**,
**Queued** or **Cancelled**, with **Cancel message** as an icon button beside
a message in progress. Text follows the chat font size setting, as in a task.
Prose keeps a readable line length;
code blocks and tables may use a wider measure when the window has room, and a
long code line scrolls sideways inside its block instead of widening the view.
**Include my working changes** is an icon button at every width, like
**Attach files** and **Send**; hover or focus it to see its name and what it
does. It looks pressed while it is on.

Messages, answers and action outcomes survive restart. If a send loses its
response, Tars checks the profile's saved messages once. When the matching
request is there, Tars shows it without sending it again. If delivery remains
uncertain, **Retry** uses the same request ID. Editing the draft, its target,
files or working-changes choice removes that retry. Sending an edit creates
a new request. A message Tars could not answer shows a
notice in place of its reply with the reason and what to do next, read from
the failure: the account is signed out, a usage limit was reached, the
conversation model cannot be used, the model did not respond in time or
declined, the message was too long, or its answer could not be read; an interrupted reasoning request
is marked failed rather than run again. **Edit and resend** puts the message's
words (and its working-changes choice, but not its files) back in the message
box to send as a new message. Finish or clear a different draft and deselect
other work first. Restoring the same message twice does not append a copy.
Reads and unchanged execution
observations do not start model calls.

### Suggested requests

While the message box is empty, Tars uses its saved conversation provider,
model and reasoning settings to generate up to four suggested requests about
work Stave has read. This is a separate read-only turn with tools disabled.
Generating, failure and a valid empty result are shown separately; fixed
requests never replace a failed model response. Choose a Tars model first if
none is saved. A failed generation offers **Try again**.

The same facts, language and model settings reuse their result while the view
is open; changing them requests a new generation. Responses for older facts
are not shown. Closing and reopening the view can generate again.
Pressing a chip only fills and focuses the message box with the model's prompt;
nothing is sent until you send it. Chips step aside while the box holds words.
Before work is read there are no chips, and cleared ended work is excluded.
Bridges without generation support show a failure, never template suggestions.

## Clear the conversation and the panel

Clearing hides; it never deletes. Every clear leaves a record with **Undo**
(for the conversation, **Restore**), and survives a restart. Resetting Work is
the one clear that also changes work: it cancels Tars's unfinished work.

- **Conversation.** **⋯ → Clear conversation** in the header asks
  first, then hides the conversation so far: the start screen returns and Tars's
  recent conversation memory starts fresh, so its next reply does not draw on
  the hidden messages. Your work, the requests that admitted it, decisions and
  records stay saved and Tars still knows your work. Some things always stay
  in view: a message still queued or being answered (and its reply, even when
  it arrives after the clear), a question or confirmation still waiting for
  you, a PR or clear proposal still waiting for its card, and words
  still waiting to be said in a task. The record at the top says how many messages it hid;
  **Restore** brings them back.
- **Work.** In the same dialog, **Also reset Work** empties the Work panel
  (In Progress, Needs You and Done). Before you confirm, it lists how many
  unfinished work items will be cancelled, how many ended cards and outputs
  will be hidden, and how many are kept. Tars's unfinished work (queued,
  preparing, running, waiting, blocked or result-ready) is cancelled through
  the normal **Cancel**, so each run stops; Tars's questions waiting on that
  work close, so they are not asked again. Questions whose targets have all
  finished also close, including targets that finish during the reset; natural
  completion is not reported as cancellation. Work you took over or paused, and
  work still publishing a PR, is kept exactly as it is. A cancel the host
  refuses keeps that work, and the record names it as kept. Every ended card
  and its outputs then leave the panel. The record says what was cancelled and
  kept; **Restore** shows the cards again but never restarts cancelled work.
  If Stave stops while cancelling, retrying the same reset joins the
  cancellations already sent, using the original scope and work membership.
  Once a reset Tars proposed has started, its confirmation card can no longer
  be dismissed, even after a failure or a restart; only retrying the reset
  settles it. A refused cancellation keeps its question visible. Resetting more than 1,000
  work items is refused before any cancellation.
- **Done and Outputs.** **Clear** in the tray's **Done** group hides ended
  work's cards; **Clear** in the **Outputs** list hides ended work's outputs. Only ended
  (completed or cancelled) work is hidden; running, waiting, paused, blocked
  and taken-over work never is, and neither is completed work whose PR
  is still committing or pushing, failed and waiting for a retry, or proposed
  and waiting for your confirmation. The section then says how many ended
  items it hides, with **Undo** for the latest clear; clearing the conversation
  afterwards keeps that **Undo**. Hidden work stays in Bridge
  and in its task, and Tars can still report on it.
- **By asking.** Say "clear the chat", "대화 지워줘", "done 정리해줘",
  "In Progress 정리해줘", "reset Work" or "clear everything". Tars proposes one
  clear card (never a separate question first) that lists what each part
  would hide or cancel now and what stays; **Clear** (Enter) applies it through
  the same path as the buttons, **Not now** (Esc) leaves everything as it is. A
  card that resets Work uses the danger tone and **Clear and cancel**, and
  applies only by click. When nothing is left to clear (for example after you
  cleared Outputs yourself), the card offers **Close**, which settles it, so
  it does not wait again after a restart.
  Tars never proposes a clear on its own initiative, and an automatic
  follow-up cannot.
- **Retention.** **Keep ended work in the panel** in settings hides ended
  work's card and outputs once the work last changed more than that many days
  ago: 1, 3, 7 (the default), 14 or 30 days, or **Until I clear it**. It is
  judged each time the tray is read and needs no background job; work a clear
  never hides is never aged out either. Choosing **Until I clear it** shows such
  work again.

## Delegation and execution

Each work unit's run is bounded by time and provider usage, like any Agent
run; it and its supervised helpers share only the guard against loops. Local
MCP must be
enabled for supervised runs to report their stages; when it is not, the run is
not admitted and the responsibility is blocked.

### Who does the work

Built-in agents that can take delegated work (Implementer, Debugger, UI
Polisher, Reviewer and Researcher) are always available. Your saved agents are
available only after you allow them under **Agents Tars may use** in Tars
settings; none are allowed at first. Agents that publish or deliver outside
the workspace, such as Shipper or a saved agent with a pull request or publish
stage, are never used: Stave carries out publication through its guarded host
path under the autonomy policy.
When reasoning, Tars sees only the agents it may use, with each one's name,
kind of work, and "use when" and "don't use when" descriptions.

The host checks a named agent again before admitting the work. It refuses the
unit, with a translated reason in the conversation, when the agent:

- does not exist or is archived,
- is a saved agent you have not allowed, or you removed it from the list after
  the message was sent,
- publishes or delivers outside the workspace,
- cannot take delegated work on Claude or Codex, such as a primary-only agent
  or one fixed to another provider,
- is fixed to a different provider or model than a pinned execution model, or
- would run with more permission than Tars's delegated work allows.

The allowlist only offers active saved agents; ones that cannot take delegated
work or that publish are disabled there. Provider, pin and permission
conflicts are caught at admission, not in the list.

Right after Stave starts, saved agents are not known until the app has loaded
them. Work naming a saved agent waits for them and is then checked; it is not
refused just because they had not loaded yet.

A named built-in agent that edits files leads its own run: the run's lead
carries that agent's instructions and may call only the read-only Reviewer and
Researcher. Every other run's lead carries the Supervisor's instructions. Either
way the lead is recorded under the built-in Supervisor agent. Work that started
before this rule keeps the Supervisor lead it started with, including when you
continue it. In **Agents**, the
Supervisor's **Work** list leaves out what Tars delegated, so your own
Supervisor work stays easy to find; once Tars has had work, turn on **Show Tars
work** there to include it.

Each responsibility owns a normal Stave task and agent run. It may create
tasks and isolated worktrees, execute, repair and review within the delegated
goal, and commit verified work on its own execution branch. It does not push
or open pull requests; publication follows Tars's host policy. The
generated workflow authorizes no publishing action stage at admission. Its
lead runs the Supervisor's own instructions with Tars's rules after them. Instructions describing the delegated scope are not an additional
shell sandbox; review the configured provider safeguards before leaving work
unattended.

## Follow and control work

The **Work** tray (**맡긴 일** in Korean) shows responsibilities, priority,
required criteria, status and any waiting or failure detail. Tars, Bridge and
the owner labels update as soon as Tars saves a change; nothing polls, and the
conversation also reads again when the window regains focus. Status sentences
Tars writes itself (such as "waiting for your answer or approval") appear in
the app's language. When a run stops or is cancelled with a reason in its
own words, or a stage's turn could not start, the card says so in the app's
language and keeps the run's or provider's own words, untranslated, under
**Technical details**. Other reasons the run gave in its own words are shown
as written. **Open task** leads to its execution conversation, where you answer
questions and approvals, give further direction and inspect the run's review,
report and check evidence.

A completed worker reply alone does not finish the responsibility: its run and
required acceptance report must also complete, and the report's "met" must
rest on more than the agent's own claim. The run ends on the last stage that
ran (`tarsFinalStageRecord`; a skipped review or fix stage did not run). That
revision needs a check Stave saw pass in a stage on it (`classifyStageEvidence`
+ `isVerifiedEvidence`), or a passed independent review of it, or the run ended
on its first stage with no files changed (`changedPaths` empty, as
`canFinishUnchangedWork` read it). After a hand-back only stage attempts that
started after it count; unchanged work counts when Stave read it afterwards.
A hand-back during a stage that may end the run (the fix stage, or a review
whose pass skips it) restarts that attempt.
Otherwise a pull request or merge goal becomes **Result ready** with
`resultUnverifiedRunId` set to that run instead of `resultVerifiedRunId`. It
publishes like a verified result under the same autonomy policy, and its draft
pull request body starts its verification section with **Not verified by
Stave**. When the pull request was already open, its body is left as written and
the same note is posted as a comment; a comment that cannot be posted leaves the
publication unfinished. A merge goal completes on an observed merge either way. Accepting a result cannot stand in for a pull request, so blocking this
work left only **Cancel work**. A report that leaves a required criterion unmet
still blocks it. A result recorded for an earlier run, or a restored record that
names no run, is never published.
For local-result endpoints the responsibility is blocked with `unverifiedCompletion`; only the
user's `acceptCompletion` (a click, or a model proposal the user confirms)
completes it, recorded as `acceptedWithoutVerification`, and the run is not
touched. The conversation shows this as a [decision card](#decisions) with
**Accept as done**, **Cancel work** and **Ask Tars for new
verification work**; the last only writes that request into the message box
for you to send. While it waits, pause, resume, take over and hand back are
refused for that work.

The tray and result report show **Goal** separately from the execution report.
An explicitly requested design delivery or implementation with validation can
finish after the existing evidence checks. A PR goal stays **Result ready**
until the host records the PR for that exact execution through the existing
publication path, automatically when the autonomy policy allows it. A failed publish remains unfinished and can retry
from that card. A merge goal stays open after PR creation: neither CI nor merge
is inferred from a PR link. This version does not observe merge completion.
When the endpoint was not specified, Tars leaves the result ready for your
confirmation instead of choosing a wider goal. Accepting an execution result
cannot substitute for a missing PR or merge.

Older saved completion records without an endpoint or explicit acceptance are
shown conservatively as result ready. Their request, task, workspace, branch,
reports and conversation remain intact. They need a current verification before
publication; reading them does not rewrite their history. Further edits belong
to the same responsibility: tell Tars what to correct and confirm the message
card. For a completed or result-ready execution, that message starts a fresh
run (Work, then Review and Fix only when needed) in the existing task,
workspace and branch.
The original goal stays intact. The Outputs section retains earlier reports,
reviews, artifact links and recorded PRs; opening a report keeps it bound to
its own execution. Each follow-up requires new verification and publication
confirmation. Earlier PRs remain in history and cannot complete the new run.
Queued follow-ups survive restart and wait for capacity. Publishing waits until
queued or uncertain follow-up work is resolved; a follow-up cannot start while
publication is in progress. Ended results are not polled as active executions. A lost start response
is reconciled with the saved run instead of starting twice. Paused, cancelled
or taken-over work cannot restart through a message. Missing execution locations
or changed ownership are refused without creating replacement work.

In **Work**, a refused control names the work and the reason. A control still
being processed keeps its request ID. **Cancel work** asks you to confirm the
named work even if no messages are queued. It ends supervision and keeps
existing changes. For **Take over**, **Hand back**, **Cancel work** and
**Accept as done**, Work shows how many messages are queued or awaiting
delivery confirmation when there are any. Continuing cancels queued messages.
Delivered instructions cannot be recalled. **Go back** leaves the work and
messages alone.

If a result repeats or automatic continuation reaches its limit, **Follow up**
in the notice selects that work in an empty composer. It sends nothing until
you enter and send a message. The shortcut disappears when the work changes
or you have another draft. A report distinguishes a completed run from work
that needs fresh verification or was accepted without it. Counts reflect
reported criteria. Open the details to see the evidence for each one.

If refreshing Work fails, Tars keeps the last list visible and retries reads
while this view is visible, backing off from two seconds to thirty. **Reload
work** checks immediately. Until a successful refresh, you can inspect tasks
and draft messages. Work controls, agent answers and messages targeting a
specific work item wait for a current list. A refresh never repeats a command.

Control details beyond the [quick start table](#3-control-work):

- **Take over** keeps the run paused for you rather than ending it. Taking over
  a task's run from the task itself or from Bridge has the same effect (see
  [Controls from Bridge and the task](#controls-from-bridge-and-the-task)).
- **Hand back** continues within the same registered scope and, because you
  may have changed the result, completes the responsibility only after a final
  verification done after the hand-back. Handing back during the final
  verification restarts that verification. It is refused when the run already
  ended while you held the work, when the run is paused for a reason only its
  task can clear, or when the final verification has no attempts left.
- **Cancel work** cancels a run still in progress but does not undo
  changes already made or delete its worktree, task or history.
- **Start now** applies only to queued work you delegated earlier: right after
  the control settles, Tars prepares the worktree and task and starts the run
  outside the configured admission limit, so it runs beside work already
  running. Pause or cancel still apply while it prepares.
  It does not change the priority or the order of the rest of the queue. If
  preparation fails, the work is blocked with its reason. If a restart or a
  database lock interrupts preparation, it continues like any interrupted
  preparation in its reserved slot. Started, paused, blocked or
  taken-over work is refused (`notStartable`). An automatic follow-up never
  proposes or offers it.

When a control comes from the conversation, resume, hand back and cancel wait
for you as a decision card under the reply, its button named by the action (**Resume**, **Hand back**, **Cancel work**); Tars's reply alone
never returns work to Tars or cancels it. Until you confirm or refuse it, such
a proposal counts as a Tars decision waiting on you; it stops waiting when a
newer proposal for the same work replaces it, when the work's revision changes
(any saved change to it), or when the work ends. Words and clicks go through
one host check: a control based on an outdated view, an unknown
responsibility, a resume of work you took over, or any control of ended work is
refused with its reason, and retrying the same request applies it at most
once. Each click adds a record row to the conversation: the control, the
work, where it came from and its outcome, such as "Pause · Verify the release
candidate · click · Applied"; it is not shown as a message from you.

- To sequence work, ask explicitly, for example "Start the audit only after
  the migration is complete." Name up to eight prerequisites from earlier
  delegations in the same reply or existing work in the same profile. The
  queued card names the main blocker. **View prerequisite** jumps to its
  Work card. Expand the queued card for the count of satisfied prerequisites.
  Select another row by title and status to view its card. Go back to return
  to the previous card and its search and filter. Navigation never starts or
  resumes a task. A saved instruction on a prerequisite keeps the next item
  waiting until the instruction is processed, even during recovery.
  Every prerequisite must finish, including any required confirmation.
  Blocked or cancelled work cannot release the next item. **Start now** and
  queue moves cannot bypass the condition. Waiting reserves no slot.
- To use files from separate work, ask explicitly, for example "Start the
  audit with the changes from both migrations once their PRs merge."
  **Open prerequisite PR** opens the tracked pull request. This request
  grants no permission to publish or merge. **Needs you** flags a missing
  publication or lost PR access. Each required revision must be
  published and merged into the same base branch of the same repository.
  Tars checks the published head and verifies that the remote base contains
  each merge result, then creates an isolated workspace at that commit.
  A restart revalidates the saved commit. A later PR from this workspace
  targets that same base branch, even if the source workspace uses another.
  Expand the work card to see the verified starting branch and commit.
  If verification fails, check the PRs and repository access before resuming.
  The source branch is never used as a fallback. Keep unmerged edits together in one work item.
  You cannot combine this mode with **Include working changes**.
- If Tars cannot assess a change, look in **Needs you** or the conversation.
  **Draft a status check** selects that work and prepares an editable request
  in an empty composer. It never sends the request or replaces a draft.
  A pending approval or question still takes priority. A new assessment,
  a response to your status request or a change that resolves the issue
  retires the alert. A failed assessment does not replay the same change.
  If Tars fails before deciding how to fix CI or review feedback, the
  reservation for that run and revision is returned. An actual model call
  still counts toward the hourly limit.
- Eligible independent responsibilities start concurrently by default, including
  isolated worktrees of the same repository. No portfolio cap is imposed unless
  **Settings → Concurrent responsibilities** is a positive integer; `0` (the
  default, including earlier saved settings without this field) adds no cap.
  This is separate from the team helper limits.
- Work cards identify the profile or global limit that prevents admission.
  They show occupied slots, including reservations during preparation or
  recovery. The running count above the composer counts active runs only.
- Saved controls recover in order within each responsibility. A delayed
  control holds back observation and queued messages for its own work while
  independent work continues within the configured limits.
- A configured cap counts running work, preparation and uncertain execution
  receipts. Waiting work yields its slot; admitted runs may resume when their
  own constraints clear. Lowering the cap does not interrupt admitted work.
- Tars prepares, observes and controls each responsibility on its own queue, so
  slow worktree or task preparation, a denied scope or an unavailable provider
  for one responsibility does not hold back another's preparation. The runs
  underneath do the same: each run starts, advances, takes a reply and takes
  pause or cancel on its own queue, so a slow task read, start or update of one
  run never delays another responsibility's run start, words or control. Two
  operations on the same run still happen one after the other, in the order
  they were asked. Task/run identity checks, SQLite write transactions, native
  provider/account limits and same-task duplicate protection remain in force.
- Queued cards display the scheduler's observed active count and configured
  cap, or an observed database lock with automatic retry. Before observation,
  the reason is explicitly unconfirmed. A different running task alone is never
  evidence of a blocking dependency. These live facts use `queueWait` on the
  responsibility snapshot; they do not add timeline events or imply progress.
- An unreadable task or run is shown as blocked rather than as completed.
  Open its task to inspect the cause; a refused control shows why.

### Queue order

Queued work starts by priority, higher first, and oldest first on a tie. In
the tray's **Running** lane, work that started comes first and queued work
follows in the order it will start. The queued card's **Manage** menu offers **Do first** (move it ahead of the queued work before it) and
**Do later** (behind the work after it), each only where it applies. The grip
leading the card's state line moves it too:
drag it to another queued card, or focus the grip and press **Alt/Option+Up** or
**Alt/Option+Down**. Asking in words ("do the search fix first") still works and sets
the priority Tars proposes.

A move goes through the same host check as words: the work must be yours to
control through Tars, still queued and unchanged since you saw it, and its
registered workspace must still resolve. Stave computes the new priority from
the queue as it is when it applies the move: the middle between the two
neighbors, or ten past the neighbor at either end, within 0 to 100. Only the
moved work changes when such a priority exists (an equal priority is enough
when oldest-first already orders the pair); otherwise Stave renumbers as few
other queued items as it can, all in the one move. Each move leaves a record
row such as "Do first · Refresh the API reference · click · Priority 70 ·
Applied" in the conversation, or **Not applied** with the reason on the line
under it. A move changes which work starts next, never work
already running.

### Work cards and the "while you were away" summary

With six or more cards, the search field and status filters stay above the
scrolling list. Choose **All**, **Needs you**, **In progress** or **Done**.
Search all pages in that group by title, project, branch, agent, work ID or
task ID. Combine terms such as an agent name and a branch. Escape clears
the query and keeps the status filter. Use **All** to restore every group.
Opening work from the running status or a start-screen count clears both filters.
The header still counts all work. Clear the search before batch actions.
Reordering is available with the whole queue visible and no search active.
Cards identify a helper request or the assigned agent when known. Work waiting
its turn shows its position when several items are queued.
The ungrouped Done list starts with 12 items plus any outstanding reviews.
**Show more** reveals another 12. Group by project to see all project counts.
Each project's Done group has its own 12-item pages and keeps pending reviews
visible. Search covers all pages. If the selected group has no match, use
**Search all work**. Collapsing and reopening Work in the same profile view
keeps the search, filter and scroll position. A direct shortcut can reset them.

For multiple delegations in one reply, expand **Work from this request** to see the workspace, confirmation status and recorded queue reason. Request order does not guarantee start order. Opening a proposal leaves confirmation to you.

Use the request count under a work title to pick a particular question or
approval. The list is limited to that work. Picking an item only opens it.
**New request** in the queue header opens an arrival without moving focus as
it arrives. Visited forms keep their drafts. Expand work to see recorded helper
runs and the source tasks of pending helper requests. Missing run details are
not inferred. **Issues** in Activity filters recorded blocks, rejected actions,
failed checks and unavailable inspections. **Needs attention** in a mixed
away summary focuses on waiting and blocked items without resolving them.
The Outputs list offers **Open source run** for links with a recorded run.

A work card in the tray reads top to bottom:

1. **The work's title.** It is a link that opens the work's task, where the
   run's conversation is. Work that has no task yet (it is queued or its
   workspace is still being prepared) shows the title as plain text, with a
   tooltip that says the task opens once the work starts. **Manage** opens the available controls without expanding the card. The chevron button
   at the end of the title's line opens and closes the card's detail.
2. **One line that says who has to do what next**, as "who: what". The first
   word is one of four: **You**, **Tars**, **Waiting** or **Done**.
3. **Shortcuts and one button.** The shortcuts lead to what the work made:
   **PR #n** (opens in the browser), **n changed files** (opens the side
   view's **Changes**) and **Workspace** (switches to the work's workspace).
   Each is a real link or button, reachable with Tab, and is left out when its
   target does not exist: no pull request yet, no recorded changes, or a
   workspace that was archived. The one button is the step the line calls for.
   A card with neither shortcuts nor a button has no third line.

The group a card sits in follows the first word of its line, so the line, the
group and the counts cannot disagree:

| Line starts with | Group | When |
|---|---|---|
| **You** | **Needs you** | Tars proposes a control or asks a question; a question, an approval or a stage sign-off waits in the work's task or a helper's task; a result waits for your check or for publishing; or the work stopped and only you can clear it. |
| **Tars** | **In progress** | Tars is preparing the workspace, working a stage, waiting for a helper, checking work already in the task, opening a pull request, or looking at the latest change. Only work that actually runs wears the moving mark. |
| **Waiting** | **In progress** | Nobody has to act: the work is queued; its run waits for a provider limit to reset, an outside event or Tars's next check; you are working in its task; or it is held by choice, because you paused it, stopped a turn in its task or took it over. |
| **Done** | **Done** | The work completed or was cancelled. |

The line and the button for each case:

| Line | Button |
|---|---|
| **You: confirm Tars's proposal to …** (pause, resume, cancel, hand over, start now, add turns, retry or skip a stage, sign off, approve, deny, answer, send, request changes) | **Confirm …**, in danger tone when it cannot be undone. |
| **You: answer "…"**, **You: decide whether this is done — no check confirmed it** | **Answer**, which shows the decision card above the message box. |
| **You: approve …**, **You: answer the request waiting in the task**, **You: answer it yourself — the same question kept coming back** | **Open task**, which opens the task the request waits in (a helper's task when a helper asks). |
| **You: sign off the … stage** | **Review**, which opens that task. |
| **You: check the result and accept it**, **You: decide how to continue — the same result kept coming back** | **Open report**. |
| **You: confirm publishing to open a PR** | **Publish**. |
| **Tars: opening the pull request** | None. |
| **You: retry publishing — …** (the reason) | **Publish**. |
| **You: review PR #n** | **Open PR #n**. |
| **You: see which criteria are unmet**, **You: check the result — stopped as a likely loop**, **… it ran too long**, **You: see what was not verified**, **You: see what failed** | **Open report**. |
| **You: see why it stopped**, **You: check the task — Tars could not read it**, **You: continue in the task — it is controlled there now**, **You: clear what blocks it: "…"** | **Open task**. |
| **You: cancel and ask again — its task is gone**, **… its source workspace left the project**, **… the saved copy of your changes is gone** | **Cancel work**. |
| **You: resume so Tars can check what your run did**, **You: check the post-create command, then resume**, **You: make the Supervisor agent available, then resume**, and the four pauses Stave made (**check the task, then resume**; **resume to continue with the new provider settings**; **resume, or tell Tars what to do — what it waited for did not happen**; **resume to continue past the old turn limit**) | **Resume**. |
| **You: ask Tars to check again — its last check is out of date**, **You: ask Tars to start this again — its task changed** | **Follow up**, which puts the work in the message box as the subject of your next message. |
| **You: retry the stage — it could not start**, **… no report came back** | **Retry stage**. |
| **You: raise the daily limit, or wait for it to reset** | **Change limit**, which opens Tars settings. |
| **Waiting: global limit · 1/1 slots used**, **Waiting: Stave is saving other changes — starts shortly**, **Waiting: its turn in the queue** | **Start now**. |
| **Waiting: paused by you**, **Waiting: your next message in the task, or resume** | **Resume**. |
| **Waiting: you took this over** | **Hand back**. |
| **Waiting: provider limit resets …**, **Waiting: …** (the outside event), **Waiting: Tars checks again at …**, **Waiting: you are working in the task — Tars continues when you finish**, **Waiting: your follow-up starts when a slot is free** | None. |
| **Tars: no update for 5m** | **Open task** when available. The detail shows the last observed stage without a live clock. The quiet indicator does not stop or restart the run. |
| **Tars: preparing the workspace**, **Tars: on stage …**, **Tars: working — no progress reported yet**, **Tars: current progress unconfirmed**, **Tars: waiting for a helper to finish**, **Tars: checking the work already in this task**, **Tars: looking at the latest change** | None. |
| **Done: PR #n open**, **Done: PR #n merged**, **Done: PR #n open — your later run left no result** | **Open PR #n**. |
| **Done: PR merged — the workspace was kept: …** (see [Archive after a merge](#archive-after-a-merge)) | **Open PR #n**. |
| **Done: …** (the first sentence of the run's summary, else that the requested goal is complete), **Done: accepted by you without a verified check**, **Done: cancelled — changes already made stay** | **Open report**. |
| **Done: finished by you in the task — not verified by Tars** | None. |

A card shows at most one primary action, and none when no step is yours or the button
would lead nowhere: a report opens only where this view can open the side
view, and ended work opens its report once its run has been read. Use **Manage** for other controls. The rule is one function,
`tarsNextStep` in `src/lib/tars/next-step.ts`, with the wording and the button
in `tarsNextAction` (`src/lib/tars/card-view.ts`); tests:
`tests/tars-next-action.test.ts`.

A card never grows wider than the tray. Its title wraps beside the chevron,
its line takes two lines at most and ends in an ellipsis when it is longer,
and the shortcuts and the button stay inside the card, wrapping onto a second
row when they do not fit, down to a 360 px wide window in both languages and
both densities.

Only a real request and a real stop move a card to **Needs you**. Bridge's
review rows for the work's task (a pull request ready to merge or with failed
checks, a turn that went quiet while still active, a result to read) are
listed in the card's detail and leave the line as it is. A question or a
proposal from Tars comes before a result's check: while both wait, the card
offers **Answer** or **Confirm …**, and **Open report** stays in the detail.
While work is paused or you hold it, what Bridge lists for its task leaves the
card as it is; a decision Tars asks about it still starts with **You**.

Work you are working on in its task (see **Ownership**) says so in its
line. While your own turn runs in the task of Tars's run, or a run you started
there works, the card reads **Waiting: you are working in the task — Tars
continues when you finish**; what Stave observed moves to the detail. After a
**Stop** in the task the card reads **Waiting: your next message in the task,
or resume**, and offers **Resume**. When your run opened the pull request the
goal asks for, the card reads **Done: finished by you in the task — not
verified by Tars**, with the pull request among its shortcuts. When your run
ended and Tars cannot tell whether the work is done, the card reads **You:
resume so Tars can check what your run did**, its button is **Resume**, and
the card's **Manage** menu also offers **Accept as done** and
**Cancel work**. While your run goes on, and on that blocked card, the detail
identifies you as the owner of the run Tars followed, Bridge lists the task
under **You**, and the run's badge says **Tars observing**; once Tars carries
the work on from your run's result, it reads as Tars's again.

**Progress and context.** Use the chevron button beside the
title to expand or collapse the card. This leaves the work running. While
work runs, the detail shows active helpers, usage and the selected model
when known. It omits the default owner when the status already names Tars.
Requests that need your attention come first. The stage count, progress
bar and elapsed time share a line. Each segment represents a workflow
stage and shows whether it finished, is in progress, has yet to start or
stopped early. The branch and goal appear when set.

In the shaded area, a Tars decision fits on one line with an amber mark (read aloud as "Tars decision waiting") and the proposal's own
text, with **Can't be undone** at its end when it applies; other items (such
as **Blocked**) put their kind on a short line, then their text across the
card's width. Open **Manage** for the available controls, such as **Pause**, **Resume**,
**Take over**, **Follow up**, queue moves, **Show in Bridge** and **Cancel work**.
The primary action is omitted from the menu. The detail also offers **Follow up**
and **Create PR** when applicable. The **Request** icon opens
[what the work was handed](#results-changes-and-the-side-view).
Select **Timeline** for recent changes and their ages. Values the run did not record, such as a
start time, are left out rather than shown as zero.

**One piece of work, one place for its progress.** The card says where the
work stands. The conversation keeps the delegation as a record (the flow
block, folded to the work's title) and its completion, block or cancel as a
notice with its result; the composer keeps one status line. Neither repeats
the card's stage, state or live line.

**States never share a look.** The mark before a card's line follows the
work's state, and running work alone wears the one moving mark (reduced motion
settles it). The side view's timeline and Agents keep Tars's finer state tag
(**Queued**, **Paused**, **Taken over** and so on). The header
indicator uses the lanes' own names and the numbers their headers show
("16 need you · 2 in progress · 4 done"), so the two never
disagree: running work that needs you is in **Needs you** and counted there.
Outputs are not work, so the indicator does not count them; the **Outputs**
button carries their number.
Every header counts the cards under it. A question and a result for the same
work count once. In Bridge the same conversation can appear in both
**Attention** and **Results**. The sidebar's amber count is the same number.
The sidebar's Tars entry still counts what is actually running. Each lane
header keeps its place at the top of the tray while you scroll through it,
and an empty lane shows a zero count. In a wide window, collapse the tray to one line. The answer shortcut opens the original request without acting on it. When no work needs you, the line shows the most recently updated work. The
conversation's notices use the state's own word: **Completed**, **Blocked**,
**Cancelled**.

**Ended work shows what it came to.** Where work completes or stops, the
conversation shows a result card, aligned with the conversation's outer edge, under the notice's row (the state, the work,
its agent and how long the run worked). The timeline connector stops at a
full-width result surface and resumes between text-only records, so it never
runs through a card. The card shows only what the run
recorded:

- Under **Full summary, criteria and evidence**, completion criteria use short
  **Check passed**, **Reviewed**, **Reported**, **Not met**, **Unconfirmed** or
  **Not reported** badges. The detail header counts criteria confirmed by a
  current check or review; agent-only results say **2/2 reported met**.
  **Evidence & review** unfolds full sources and stage-wide checks, with
  **Open review**. Stale or failed checks and missing reviews never increase
  the confirmed count. Extra space above the result state separates groups;
  narrow columns place badges below wrapping criteria.
- A short excerpt of the final recorded summary and the report's output links first, with **Open report**. No summary is invented when none was recorded.
- **Full summary, criteria and evidence** expands the complete stage summaries, criteria and stage evidence. The Report view uses the same order: summary and outputs first, full detail folded. Unmet, unverified and unreported criteria, recorded remaining work, explicit caveats in the final summary, stale checks and completion accepted without a Stave check stay visible above the fold. The criterion count summarizes met statuses without implying a source; the details distinguish agent reports, checks and reviews. Empty criterion sets have no count. Earlier-stage caveats remain visible as historical notes labeled with their stage and may have been superseded; they are not presented as current unresolved warnings. Stop or cancellation reasons precede the summary. Result text follows the chat font size, while Report text keeps the panel scale.
- The changed files with lines added and removed, and **View changes**; the
  review's result; and the pull request as a link, or **Create PR** where the work can be published.
- For blocked work, and for work that **Failed** (a step that could not start,
  or a run that stopped for a reason other than unmet criteria): the reason in
  your language, the tool's own message under **Technical details**, the
  controls that state admits (the tray's own, such as **Resume**, **Take
  over** and **Open task**) and **Open timeline**.

A cancel stays one row. So does an earlier stop the work has since moved on
from: only the newest notice of a piece of work carries its card and controls.

**The composer band is one status line.** Above the message box, running work
is one line: how many pieces run now, and how many of them Stave has not
observed for a while ("2 running now · 1 not updated recently"). Selecting it
(or Enter/Space) focuses the oldest running card without recent updates.
With no alert, it focuses the oldest running card.

**Live progress is observed, never inferred.** On the work's card and at the
top of the timeline, Tars says what it
observed about running work, from two sources only: the run Stave read (its
stage, its recorded events) and the provider turn of the run's lead task,
which the host relays for every workspace.

- While the turn reports steps, its latest tool call in plain words and when
  it was reported ("Running the tests · updated just now"). Only a reported step
  counts: a turn adopted after a reload, or one that has not reported a step,
  reads "Working · no activity reported yet", never as live.
- After the relayed turn finished, "Waiting to take the next step"; when no turn
  has reached this window yet (such as right after a restart), "No activity
  reported yet". Both add the run's last update.
- When nothing was observed for five minutes (`TARS_PROGRESS_STALE_MS`, the
  provider stall threshold) or the provider marked the turn stalled, the
  card warns once in its status line. The detail keeps the last known
  activity. The timeline shows the full warning and the age of that activity.
- Without a run read in this window, "No progress information yet"; work that is
  not running never borrows a turn's words and is not called out of date for
  being quiet.

**Recent progress** lists the run's latest recorded changes, newest first, in
plain sentences with their age: stages starting turns, reporting, completing,
retrying, blocking, waits on you, pauses and resumes, the run ending. Repeated
turns of one stage fold into the newest; bookkeeping rows are left out. The
timeline lists up to eight. If a card has no timeline link, its detail
can show up to three recent changes instead.

The conversation has a **While you were away** summary, so coming back does
not mean reading every record row. It is the only one: the work tray shows no
recap of its own. Stave notes when you last saw the end
of the conversation: the window visible and focused, Tars open and the
transcript scrolled to its end. When you come back ten minutes or more later
(`TARS_AWAY_MIN_GAP_MS`) and something happened meanwhile, one card sits in the
transcript where you left, and the view scrolls to it:

- **Decisions waiting for you**: questions and confirmations Tars raised.
- **Blocked or failed**: work that is blocked, ended without finishing, that
  Tars stopped following up, or whose PR did not open.
- **Finished** work, and **PRs opened**.

Each group says its count and names up to three pieces of work, newest first,
then "And N more". A work chip opens the work's request; the link beside it
opens its report or timeline, or goes to its decision card or its record in
the conversation. Work is listed as it stands now: work that was blocked and
then went on is not listed as blocked. **Jump to first new item** moves to the
first entry after the card, and **Dismiss** removes the card for good; the
records under it are unchanged either way. A card you did not dismiss is still
there after a restart, and a later absence replaces it once you have seen the
end of the conversation. Nothing shows after a shorter absence, when nothing
happened, or on a profile that never opened the conversation. The summary is
read from the conversation already on screen (no model call), and the seen
time and the dismissal are saved with the Tars view settings in Stave's
database (`tars:get-away`, `tars:save-away`): saved at most once a minute while
you stay and when you leave, never per scroll.

### Results, changes and the side view

The **Outputs** button in the tray's title bar ("Outputs (7)") opens a list
of what each responsibility produced: its
**Result report** once the run ended, its **Changes** when the run recorded
changed files, its **Review** once the independent reviewer reported, the
pull request Stave opened after you confirmed it, and the links the
run's report recorded, which open in the browser. Each row shows its kind's
icon, and at its end where it opens: a side-panel icon for the side view, an
arrow for the browser. The button shows only when there is an output to
list or a cleared one to bring back, and opening an output in the side view
closes the list. A card's own shortcuts open the same pull request and
changes without the list.

An output or a card's **Request** opens the side view: one panel about one
responsibility, with a switch between **Request**, **Report**, **Changes**,
**Timeline** and **Review** at its top. In a wide Tars view (1,088 px or more) it takes the tray's column at the
tray's width (26rem), so opening, switching or closing it never moves the
conversation, and the tray folds to its header indicator until the side view
closes; the conversation never gets narrower than 440 px. Both panels open with
the same title bar: the tray's names it **Work**; the side view's names its kind
(such as **Run timeline**), with the work's title and the switch under it.
Content wider than the column, such as a long diff line, scrolls inside it. In a narrower view it opens
between the conversation and the message box, at most 40% of the view's
height, and scrolls. Esc or the close button closes it and returns focus to
what opened it. Opening, switching and closing it are view-only and never
recorded in the conversation.

- **Request**: what the work was handed, readable from the moment it is
  admitted, before it has a task, a run or an execution workspace, and in
  every later state and after a restart. **Your message** is the message that
  admitted the work exactly as you sent it, with when you sent it (and, when
  it was your choice on a Tars question, that question). **Tars's
  instruction** is the instruction Tars wrote for this unit; the run receives
  it together with your message. **N attachments** lists, by name, the files
  and images from your message that the work carries; its run's lead receives
  them with its first turn. **Completion criteria** lists the criteria
  saved with the work. Texts are shown whole as plain text: line breaks,
  indentation and code blocks are kept and long lines wrap, and each text has
  a copy button. Work Tars admitted before this view existed did not keep your
  message apart. For such work Stave reads the message that admitted it back
  from the conversation (the same message, so the text is exact) and shows it
  as **Your message**, next to the whole saved instruction the run received.
  Only when that message is no longer in the conversation, or the work was not
  admitted from a message, does it say **The original message was not saved
  for this work** and show the whole saved instruction (and, for a long
  message, the text attached in full) instead of a guess. Two work units from
  one message share that message, never each other's instruction. If the
  saved texts cannot be read, the criteria stay and **Retry** reads again.
  You can also ask Tars for your requests in the order you sent them, for
  example "show the queued ones in the order I asked". Tars sees, for up to
  the 20 most recent requests, when each was sent, its first 300 characters
  and which work it started, plus when each work was created. It quotes only
  that excerpt, says when it was cut and points you to this view for the full
  text; it says so when a work's message was not stored.
- **Report**: per acceptance criterion, its status and what decided it: the
  agent's report in a named stage, or a Stave check with its result, each with
  the workspace revision it was checked on and whether that is the revision the
  run ended on (or that the final revision is unknown). Evidence is listed once,
  under **Evidence reported in** the stage that reported it, labelled by source
  (**Verified by Stave**, **Provider result** or **Agent reported**); it is not
  tied to a single criterion. A criterion Tars delegated that the run never
  reported reads **Not reported**. The report is frozen when the run ends and
  says when; it then lists unmet criteria and what the run left behind. Work
  whose run has not ended has no report yet.
- **Changes**: the execution workspace's changed files since the run started
  and each file's diff, read the way Review reads them. Unlike the report this
  is the workspace as it is now, not frozen; **Refresh** reads it again. Select
  lines in the diff and choose **Ask about this** to put the file, the line
  range and the lines into the message box as a quote. Nothing is sent until
  you send it. For the current run, select lines and choose **Add review note**
  to collect comments from different files. **Prepare feedback** checks each file
  and fills an empty composer for the same work. Nothing is sent yet. Remove and
  reselect notes on changed files. While this Tars view remains open, sending the
  prepared message checks both sides of each file again. If this check fails,
  **Remove review quotes** removes the original quotes. If you edited or replaced
  them, confirm **Unlink review** to keep the draft and stop automatic file
  checks for it. Neither action sends the message. The notes and automatic
  recheck are session-local. After leaving the view, a saved message is ordinary
  editable text and needs manual review. **Compare with the previous run** in
  Changes or Report groups paths by which run recorded them. A missing path does
  not prove a deletion. The publication preview requires the same work revision.
- **Timeline**: **Now** first (the state tag, the stage the active run is on,
  what Stave observed and how current it is, and up to eight recent changes),
  then the run's stages with their attempts and what each produced (the
  current stage's time keeps counting while the run is active), the run's own
  decisions (routes, waits, retries, account switches), the hand-offs and
  controls recorded in Tars, and the commands and tool calls, folded. Without
  a run it says whether the run has not started yet, the work ended before one
  started, or the run is not loaded in this window.
- **Review**: the reviewer stage's verdict, findings with their reasons and
  cited evidence, on the revision it reviewed.

In a delegated work flow, the request node opens the request, a stage opens
its place on the timeline, the review stage opens the review and completion
opens the report. A blocked or stuck
stage shows its reason and opens the report on its unmet criteria. **Show in
Bridge** stays in each stage's menu and the tray card's **Manage** menu.

A blocked card in the tray says its reason and offers **Open report**, which opens
the report on its unmet criteria with the next steps the work admits, through
the same host check as the tray: **Resume**, **Take over** and **Cancel
responsibility**, or, for a completion Stave could not verify, its decision
card.

Words open it too: "show me the report", "보고서 보여줘" or "what changed?"
lets Tars propose a `show` of one responsibility's report, changes, timeline or
review. The host admits it only for a responsibility Tars holds for you; it
grants nothing, changes no work and its receipt only says what opened. A reply
opens at most one view, and reopening Tars never replays an earlier one.

### Publish completed work

Work that Stave verified opens a pull request ready for review. Tars gives work that
changes repository files a pull request goal unless you named another endpoint
or said not to publish. At Balanced or Hands-off, a `resultReady` execution
with a PR or merge goal publishes automatically. A result Stave could not verify opens as a draft with that limitation in the body. Other eligible results show a confirmation card:

- **Words**: ask Tars to commit, push or open a pull request for one completed
  piece of work. Tars may propose a `publish` at the revision it saw; it is
  applied automatically when the policy allows it, or saved as a proposal with
  a confirmation card. An automatic follow-up may propose publication too.
- **Click**: **Create PR** on a **Done** card or in the work's report
  opens the same card at the end of the conversation (or brings Tars's waiting
  proposal for that work into view).

The card shows the repository, the base branch (the source workspace's branch
if it exists on origin, otherwise origin's default branch, with a line saying
which branch was missing), the head branch (the work's own
branch, `tars/<id>` for older work), the number of changed files, an editable
commit message and pull request title prefilled as a Conventional Commit
subject from the work's title (such as `feat: show the saved card first`; the
type is a choice on the card), and the body: each acceptance criterion with
its met or unmet status and the verification evidence from the frozen report.
The body shows as rendered markdown; **Raw text** shows exactly the text that
is sent, which is the same either way. The card labels the new PR **Ready for review** or **Draft PR** and shows that publishing cannot be undone. Enter, while the card or one of its fields has
focus, or **Open PR** (the card's primary button, in the danger tone)
publishes. For an existing PR the button says **Update PR** and the card says
that its review status is preserved. Esc or **Decline** publishes nothing and
records nothing.

Before publishing, the host checks everything again from saved state, not from
the card or Tars's words: Tars holds the work, it is completed with Stave's
verification, its revision is still the one you saw, its execution workspace
exists, is clean, matches the full verified workspace revision, and has commits ahead of the base, it is on its
own branch (never the base), and the repository has a GitHub `origin` that the
GitHub CLI can reach. Then, in the execution workspace, it pushes the exact verified commit to the work's branch (never forced) and
opens a PR against the base. It reuses a PR for the same repository, base, head
and commit without changing its draft status. If the create command fails or
its response is incomplete, Stave checks GitHub for that same PR before
reporting a failure. If it cannot verify the match, the PR goal stays unfinished. Each step is saved on the work, so **Retry**
continues where it stopped, and a restart in the middle turns it into a
retryable stop. While a publication stands failed, its result is in **Needs
you** (and in Bridge as blocked work) with the reason and **Retry publishing**,
which opens the card again; it leaves when the pull request opens, its commit
is observed merged, or you cancel the work. An automatic publication refused
before its first step (for example because origin could not be read) is saved
as a failed publication too, so it asks you instead of resting in **Done**.

When the base branch is not on origin, Tars does not ask and does not stop: it
opens the pull request against origin's default branch, for an automatic
publication and for one you confirmed alike. The change is recorded on the
publication and its record row ("Opened against main, the remote default,
because int970 is not on the remote."), and the pull request body says it in
one sentence. This replaces only a missing base. The verified commit, the clean
workspace, the reuse rules for an existing pull request and the refusal of a
card whose work or base changed after it was shown all stay as they are. If
origin names no default branch, or its default is the work's own branch, the
publication fails with the base as its reason; if the default already contains
the work, it fails as nothing to publish. A base that exists on origin is
always used, even when it is behind.

 A failed publish whose commit reached a pull request another
way and merged is recorded as published and merged, and work that only waited
for that pull request completes: Stave reads the branch's merged pull requests
for three hours after the failure, once at each start after that, and whenever
you check the workspace for cleanup. If the previous base disappeared before the PR opened,
the retry opens the pull request against the remote default the same way, including for a
publication that failed earlier only because its base was missing. A
retry after a successful push checks the remote head. If the work branch was
deleted, the retry pushes the saved verified commit again before creating the
PR. Ask Tars whether the work branch reached
origin to check its current commit, even before a PR exists. The card folds to a record row such as "PR #12 opened ·
Show the saved card first at checkout · click" with **Open on GitHub**; the pull request becomes an output in the tray's **Outputs** and a link
in the report. Publishing never merges or deploys.

After a PR opens, the host reads its checks immediately, then at one-minute
intervals backing off to five minutes, for at most three hours across restarts. It stops on closure or
unavailable GitHub CLI access, with one notice. Cards and `inspect pullRequest`
show the saved check summary. At Balanced or Hands-off, a failing published
head can trigger at most two automatic CI-fix continuations in the same task,
workspace, branch and PR; Careful asks first. Each new execution must pass
Stave verification before it can update the PR. Further failures ask you.
If an open PR is a draft when all reported checks pass for the published head, Tars offers **Mark ready
for review** or **Keep as draft**. A PR that is already ready only gets the passing-check notice.
Only your explicit choice marks a draft ready;
zero reported checks do not count as passing. Marking a draft ready does not merge it.

Publication requires a clean execution workspace matching the full verified revision; changed work must be committed and verified again. Transient PR-read failures retry with backoff. After three hours or an access failure, Tars shows a stopped notice with **Keep watching**, preserving the two-round automatic fix cap. A merge goal completes only when GitHub reports the PR merged, whether you merged it or asked Tars to. After three hours, Stave checks only for a merge or closure when a result still waits on its PR or when a completed PR goal is eligible for automatic archiving. It checks once each time Stave starts, then after 30 minutes, 1 hour, 2 hours and every 4 hours. A merge of the published commit completes the work, a PR closed without a merge is recorded as closed, and checks and reviews stay unread until you choose **Keep watching**. After an access failure, eligible work gets up to four merge-only recovery attempts, after 30 minutes, 1 hour, 2 hours and 4 hours. Restarting Stave keeps the retry count. If access returns and the PR is open, slow merge checks continue. After four consecutive failures, use **Keep watching** to restart monitoring.

Current-head unresolved code comments and changes-requested reviews wake Tars once per review round. At Balanced or Hands-off it continues the same work, branch and PR, then republishes only after verification; Careful asks first. Review rounds have a separate limit of two per PR across restarts and new heads, then Tars asks you. Approvals and reviews without requested changes only leave a short notice. Reads follow the same bounded PR-watch window; Tars does not post review replies on GitHub.

### Merge a published pull request

Ask Tars to merge the pull request it published for a piece of work ("merge
it"), or to turn on auto-merge ("merge it once the checks pass"). The host
runs the same merge Stave's pull request controls use, with the repository's
default merge method, and only under these checks:

- The work is one Tars owns, its execution ended, and the pull request is the
  open one Tars published for the current result. A pull request you opened
  yourself is merged from the top bar or on GitHub, not through Tars.
- The pull request's head is still the commit Tars published. If anyone pushed
  to the branch afterwards, Tars refuses with **the pull request head moved**;
  GitHub also receives the expected commit and refuses a different head.
- Nothing republished the work after you asked. The pull request watch's own
  saves do not count as a change.
- **Merge now** requires GitHub to report the pull request mergeable with every
  reported check passed. A failing or still-running check, a conflict, a
  missing required review or a branch behind its base is refused with that
  reason; Tars never uses an administrator override.
- **Auto-merge** asks GitHub to merge once the required checks pass. A
  repository without auto-merge is refused with that reason. When GitHub has
  nothing left to wait for, Tars reads the pull request again and merges it
  only if it is still open at the published head and base and passes the
  merge-now checks.

A draft pull request is marked ready for review first. The remote branch is
kept. A refusal (no pull request, closed, already merged, head moved, not
mergeable, checks not passed, GitHub CLI unavailable, GitHub's own error)
appears on the receipt and changes nothing on the work.

When you ask, Careful shows a **Merge** confirmation card and Balanced and
Hands-off merge at once. An automatic follow-up never merges on its own: its
merge always waits on a card, and its auto-merge applies without a card only
at Hands-off for work whose goal is a merge. A Never-do rule that names
merging always asks first, a saved allow rule never applies a merge, and the
card has no **Always allow** and no Enter default. A merge has no Undo.

The merge does not complete the work by itself. The pull request watch reads
GitHub right after the merge and records it the same way as a merge made
anywhere else: a merge goal completes, and a completed pull request goal shows
its pull request merged. After auto-merge the work stays as it is until GitHub
merges the pull request.

If the PR merged a different commit, its work card moves to **Needs you** with
a link to the PR. A merge goal still waits for the published result, and Tars
does not archive the workspace for that merge.

### Decisions

One waiting decision at a time appears above the message box, whatever asked it:

- a control Tars proposed that waits for your confirmation (resume, hand back,
  cancel, accept as done),
- new work or a queue change that your
  [autonomy level](#how-independently-tars-acts) or one of your **Never do**
  rules held: its button (**Start work** or **Change priority**) applies the
  saved proposal, and nothing is started or reordered before it,
- Stave's own choice for a completion it could not verify, and
- a question Tars asks when it needs you to choose: 2 to 4 options, each with
  a short label and a one-line reason, and a recommended option when Tars has
  one. An option either controls one responsibility at the revision Tars saw,
  or sends the option back to Tars as your answer. A question grants nothing
  by itself; choosing an option takes the same host check as a click. When
  the question is about one request waiting in a task, its card names where
  that request waits (workspace and task, or **Helper task**) and why Tars did
  not answer it itself: the **Never do** rules a held answer for that same
  request recorded, or **No reason recorded**. Once that request is no longer
  waiting, the question closes as settled.

While it waits, the card has a full attention outline. A question's options
(an ask, or Stave's choice for a completion it could not verify) are a radio
group: each option shows its label, its reason on the line under it and its
number key, the recommended one is marked **Recommended** and starts chosen,
and an option that cannot be undone carries **Can't be undone**. **Answer**
sends the chosen option. A confirmation has one button named by what it does,
such as **Resume**, **Cancel work**, **Approve**, **Skip step** or **Send
answer**, with its key. A waiting card carries no "waiting" tag: its buttons
already say it waits. Answering is the same action three ways:

- **Click** an option to choose it, then **Answer** (on a confirmation, click
  its button).
- **Keys**, only while the card or one of its options has focus: **1** to
  **4** or the arrow keys choose an option and **Enter** answers with the
  chosen one (nothing chosen: Enter does nothing). On a confirmation **1**
  confirms, and **Enter** too when it is recommended. Enter on another button
  in the card (**Details**, the work, **Open task**, **Not now**) is that
  button's own press and confirms nothing. Keys typed in the message box stay
  text; the card never takes focus by itself.
- **Words**: a short reply binds only when exactly one decision waits in
  Tars's newest message and you said nothing after it. "1" to "4" pick that
  option; an affirmative picks the recommended option (none recommended: not
  bound). Affirmatives are "yes", "y", "yeah", "yep", "ok", "okay", "sure",
  "응", "어", "네", "넵", "예", "그래" and "좋아", ignoring case and trailing
  punctuation. The decision must be visible. If hidden, it opens for review
  without applying the answer. Retrying a saved message keeps its request
  identity even when its text looks like an answer. Otherwise the message
  goes to Tars as usual.

A confirmation, a proposed control or Stave's unverified-completion choice,
leads with what will happen: what it does ("Cancel this work?"), the work it is
about as a chip, then the effect in one sentence. What it carries follows only
when it has it: the request a tool approval answers, as a code block labelled
with its tool ("Request from Bash"), the answers or the words to send. The
repository and workspace, when Stave knows them, are under a
collapsed **Details**. A single action that cannot be undone (cancelling,
accepting as done, approving a tool request, skipping a step) says **Can't be
undone** once, in the card's header; in a choice it is on each option it
applies to. Its footer offers **Dismiss**, which closes the card for good
without choosing (see below), and **Not now** (Esc while the card has focus),
which leaves the decision waiting and opens the next queued item (or focuses the
message box when it is the only one), next to
the card's button and its key. Card text follows the chat font size: the
title and effect at the messages' size, the other lines one step under it, as
records are.

Cancelling and accepting as done cannot be undone, so they are never a
default: they are never recommended (Stave drops such a recommendation and
keeps the question), so they never start chosen, and an affirmative never
applies one. Choose them explicitly: in a question, choose the option, then
**Answer** or Enter; on a confirmation, its button or **1** (never Enter). The
card's main button is always the primary one, in the danger tone when it cannot
be undone.

Each answer folds the card to a record row with the option, the question, how
you answered (click, key or words) and its outcome, such as "Keep it running ·
Should I pause the release check? · click · Answered"; a click or key is never
shown as a message from you.
Answering twice applies once, and a different answer to an answered decision
is refused with that reason. If an answer is refused for a reason other than
the work changing or ending (for example the run could not be reached), the
card stays open with a short alert under its options saying which choice was
not applied and why, so you can try again or choose another option. Answering one responsibility's proposal retires only
the other options for that same responsibility. A decision is bound to the
work its options control: when that work moves past the revision Tars saw, or
ends, the card says it is no longer valid, offers no buttons, and Tars asks
again by itself, at most once per reply while its work has not been addressed.
That follow-up can only ask; it cannot act. Stave's unverified-completion
choice is not asked again: it simply stops waiting once the work changes.

#### Requests from a work's agents

An approval or a question waiting in a task of work Tars owns, or in one of
that work's helper tasks, joins the same queue above the message box, so you
can answer it without opening the task. Waiting items are ordered oldest
first, Tars's decisions and agents' requests in one sequence under one count.
Each card names who asks (the work's agent, or a helper task) and the work,
with **Open source task** next to them.

- **Approval** ("Allow this request?"): the request as a code block labelled
  with its tool, then **Deny** and **Approve once**. It approves that one
  request; a permanent grant is not offered here. No key approves or denies:
  press the button.
- **Question with options**: up to four options as a radio group, each with
  its number key, and **Other answer** for your own words when the agent
  accepts them. Nothing starts chosen. **Answer** or **Enter** sends the
  choice; typed words replace a picked option.
- **Question without options**: a text field. **Enter** adds a line;
  **Cmd/Ctrl+Enter** or **Answer** sends.

A request the dock cannot show in full (more than four options, several
choices at once, a typed value such as a number, a link, or more questions
than Tars keeps) says so and offers **Open source task** instead of a form.

The answer takes the same route as an answer Tars gives in the task: `act`
with the request's reference, checked by the host against the requests that
work currently lists, then the task's own approval or question response. A
request of work Tars does not own never appears, and a reference that the
work does not list is refused. The card leaves once the host confirms
delivery, and a record line in the conversation says what was answered. If
delivery fails or is not confirmed, the card stays with the reason and
**Retry**, which sends the same answer under the same request so it applies
once. A request answered in its task, from the notification bell or by Tars
leaves the queue without an error, and so does one whose work ended, paused
or was taken over. A request stays listed while your own turn runs in that
task. A new request never moves focus out of the message box.

When Tars itself asks you about a request (see above), that question is the
queue item for it; the request is not listed a second time.

A waiting card also closes in three other ways, none of which applies anything:

- **Dismiss.** Every waiting card has it. The card folds to one record line,
  "Dismissed", with how you did it (click). The decision leaves the tray's
  **Needs you** and Bridge's **Tars decision** rows, it can no longer be
  confirmed from anywhere, and dismissing it again changes nothing. Dismissing
  Stave's choice for a completion it could not verify leaves the work blocked:
  it stays in the tray as blocked work with its own controls, and the record
  line says so.
- **The conversation moves on.** A question or a proposed control stops
  waiting when a newer request addresses that same work, reading "No longer waiting: the
  conversation moved on." Unrelated messages and automatic follow-ups do
  not count. Short answers still bind only to the newest message's one
  decision. Stave's unverified-completion choice does not expire this way: it
  waits until you answer or dismiss it, or the work changes.
- **Tars withdraws it.** When an earlier proposal or question of its own no
  longer fits, Tars can take it back. The card reads "Withdrawn by Tars" and
  the reply says why. A withdrawal only closes a card that still waits; it
  applies no option and grants nothing.

Tars also notifies you through the notification bell when a decision waits,
a result is ready for your next step, or work is blocked. This includes an
unverified completion, a pull request ready for your review decision, and CI
fixes that reached their automatic attempt limit. Each fact notifies once;
answered, dismissed, expired or withdrawn decisions resolve automatically, as
does work that moves on. Actions Tars applies by itself stay quiet. Opening a
notification focuses its decision in Tars's decision dock, or opens the work's
report for a result or blocker. Sound and desktop notifications use your
existing notification settings; desktop notifications are suppressed while
Stave's window has focus.

Decisions about work also wait in the tray's **Needs you** and as **Tars
decision** rows in [Bridge](bridge-needs-me.md). Every Tars row there offers
**Open in Tars**, and a single proposal also keeps its **Confirm**. A question
about no particular work appears only in the conversation.

### Controls from Bridge and the task

Work Tars holds shows a **Tars** owner label in the Bridge conversation list and on the run line above the task's composer. Stopping or taking over
that work, from anywhere, goes through the same host check as a click in Tars
and never cancels its run:

- Every **Stop** of the task's turn (the composer's Stop, Esc, the command
  palette's stop, the review status line, the composer shelf and the run line)
  holds the run through Tars, then stops the in-flight turn. The run is not
  cancelled or released and the work stays Tars's: Tars resumes the run after
  your next turn in the task has ended, or when you press **Resume**.
- In a Bridge row's control panel, **Pause** pauses the responsibility and
  **Take over** is Tars's takeover. The attention band opens the same panel.
- On the task's run line, **Take control** is Tars's takeover. It keeps the
  run paused for you instead of ending it and releasing the task's agent.
- Each control adds a record row to the conversation with where it came
  from, such as "Pause · Verified result · Bridge · Applied" or "… · task view ·
  Applied". A refusal shows its
  translated reason where you pressed it. When Tars refused the pause or could
  not be asked, the run goes on, so its automatic turn keeps running; only a
  turn you started yourself stops.
- Changing or clearing the task's agent in the composer's picker is refused
  while Tars holds the work, because it would end Tars's run. Take the work
  over first, then change the agent.

Once Tars has the work paused, **Stop** ends only your own in-flight turn: no
Tars control is sent, nothing is recorded, and the paused run is kept. Tars
holds a task through the work's run: a run you start there while Tars still
holds the work becomes that run on Tars's next pass, which Tars only
observes while it goes on and carries on from when it ends (until then its controls act directly); once you took the work over, a run you start there is
yours everywhere (no **Tars** label, and Stop cancels it as before).
Before acting, a control reads ownership again, so it names the current
revision and never misses newly delegated work. If ownership cannot be read
and the last snapshot or the run's own Tars marker shows Tars holding the
work, the run is kept and the reason is shown. Work you took over, ended work
and work Tars does not hold keep their usual controls: **Stop** there cancels
the task's run and ends the turn as before. Answering, approving, steering and
queueing a reply stay task actions and are not recorded in the conversation.
The owner label is read when Bridge, a control panel or a run line opens, and
again whenever Tars saves a change; it does not poll.

Tars reconciles the stable worktree, task and run references after restart
instead of starting another copy. If Stave stopped after a run was created but
before that was saved, Tars finds and adopts the same run, with the evidence it
already has, instead of creating another. The host reads execution snapshots
every five seconds; an unchanged observation does not start another model turn.

### Automatic follow-up

Tars records each change it observes in a responsibility. Changes it can settle
by itself (verified completion, a pause or a takeover) are applied and shown as
a one-line notice at most. A change that needs judgment starts one automatic
follow-up turn of Tars's own, so blocked work does not wait silently for you to
ask:

- the work became blocked,
- its run is paused at the old turn limit of an earlier version (`limitReached`): Tars follows up immediately and may propose to resume it, which always waits for your confirmation because the pause may be days old,
- its run's own stage stopped while the run is still running: the stage
  blocked, got stuck or awaits your sign-off. A helper the run delegated to
  counts the same way when its stage stops, since the run waits for that
  helper. Tars shows the work as waiting for you and follows up at once, not
  after the quiet hour, and the work is in the tray's **Needs you** for the
  helper's row that Bridge shows. Tars tells apart what the stage waits for. Only a stage
  whose agent blocked it for your input or permission asks you a question:
  Tars gets that question and the agent's suggested action in the agent's own
  words, and the line reads **Auto-check · Needs your answer or approval**. A
  stage awaiting your sign-off reads the same. A stage that one of Stave's own
  checks stopped (a required criterion not met or not verified, no report, the
  reporting tools unavailable, a failed stage action) or that the agent
  blocked on its environment or an outside service asks you nothing: the line
  reads **Auto-check · A Stave check stopped progress** (in
  Korean, **자동 확인 · Stave 검사에서 멈춤**), and Tars says what needs
  verifying or which next step fits instead of saying the run asked you
  something. When the stage blocked on an acceptance criterion, the reason
  Tars reads says whether the stage report marked it **Not met** or **Not
  verified**; a report that left a required criterion out or reworded it is
  refused while the run's turn is still going, so it does not reach you,
- its run reported completion Stave could not verify,
- it ended with required criteria unmet or a verification older than a hand-back,
- it waited an hour without any change (a turn the run took counts as a
  change) in a plain wait: a run you paused, a run paused for a usage limit or
  another run pause, or a tool approval or question you answer in its task
  (or in the task of a helper the run delegated to), or
- a question Tars asked became invalid because its work changed.

The follow-up appears in the conversation as **Auto-check ·** its
reason and the work's title (in Korean, **자동 확인 ·**), never as your words.
That line heads Tars's reply: the reply and anything it proposes hang from the
line's mark on the record rail, so they read as one item Tars wrote by itself.
It goes through the same queue as your messages: it is only added while none
of your messages can start, and a follow-up still queued starts nothing once
you have written to Tars about the change. It may ask a question, propose a
resume, cancel, stage retry, instructions or sign-off when what
it observed fits, or open a view. The autonomy policy decides which need
confirmation. A verified resultReady execution can also offer or open its
PR under the publication rule. It never proposes
skipping a stage or starting queued work now, and never answers in the task
for you: for a waiting approval it can only ask you with **Approve** and
**Deny** options, and your choice applies it. When only you can decide what
happens next, it asks a question whose options may send instructions or
requested changes to its own work's run, or answer a complete question still
waiting in that work's task; the card shows those words, and nothing is sent
until you choose the option. It never
changes a priority, because that applies at once; it can ask whether you want it. It never starts work by itself: to suggest new work it asks, for
example "Start new work to fix it?", and only your answer can lead to it. It
never pauses, takes over or hands back anything, never offers accept as done
(or repeats the cancel Stave's own unverified-completion card offers), and
proposes no controls for work you paused or took over, or that ended, including
when that happened while Tars was thinking. The run's own words reach Tars only
as an untrusted observation. A change you already wrote about after it
happened starts nothing, and a follow-up whose change is no longer current
just before Tars would think about it is cancelled without a model call: its
line stays as one item with "Tars did not follow up: the work changed before
it could." under it. That check runs again right before the model call.

Each change gets one follow-up, however often the host sees it again. A stage
that asks you is one change until the run continues: new words from the same
stage start nothing more, and it gets no second follow-up after an hour; if the
run takes another turn or starts the stage again and asks again, that is a new
change, even when Stave did not see it running in between. If the follow-up
for an ask never reached Tars or the assessment failed and the question
remains open, the ask can still get its scheduled check after an hour
without change. Several
changes of the same work are combined into one. Follow-ups are limited:

- At most six start in any rolling hour across all work, counted when Tars
  actually starts thinking, not when the follow-up was queued; one cancelled
  before Tars thought about it does not count. Re-asks after an invalidated
  question count too. Starts are counted from the time Stave began recording
  them; inbox rows written by earlier development builds are not migrated.
  Past that, the change waits, and the detail of the work's tray card says when Tars
  looks next.
- No lifetime count of automatic turns stops follow-ups; progress does.
  Answering an ask can return the work to running while the same provider
  turn asks again, which spends no run turn. So when the work's last two
  follow-ups saw it at the same progress (same run, run turn and stage
  attempt; a helper's also its report revision) and it asks again, Tars does
  not answer: the ask is recorded as stopped, the conversation and tray say
  Tars stopped answering it, and no quiet-wait follow-up repeats the notice.
  A new run turn, stage attempt or report, or your action toward the work,
  starts the count again. Two allows one retry of an answer that was
  incomplete; a third ask with nothing moved means Tars's answers do not
  help.
- The same holds for work whose run ended (a result ready, blocked, completed
  without verification Stave could confirm, or with checks incomplete). In
  Balanced and Hands-off, Tars's follow-up may continue it at once as a new
  run, which gets its own 200-turn guard and a new run id, so the run id is
  never progress there. Progress is a change Stave actually observed in what
  the run ended with: its outcome (state, code, whether Stave verified it, the
  stage it ended on), that stage's workspace revision at its report (a new
  commit or edit changes it), the review verdict, or which required criteria
  are unmet. A part Stave could not read (an unknown revision, a review without
  a verdict, a missing report) is never a change, so a revision read that
  alternates between known and unknown does not restart the count. A result is
  new only when it differs from every result since your last action, and
  repeats are counted from the last new one, so results alternating between two
  values stop too. When two automatic continuations since the last new result
  ended without a new result, Tars does not follow up the next one: the conversation says Tars stopped
  continuing the work because its continuations kept ending with the same
  result or reached their limit, and the work's card says so and keeps its own next steps (accept,
  publish, cancel, or a message to Tars). Asks answered during those
  continuations do not restart the count; your action toward the work does.
  The count is saved with the work and its changes, so a restart keeps it. It
  is kept where a continuation Run starts, per piece of work: every automatic
  start takes from it, whatever proposed it (a follow-up, a CI-fix or review
  follow-up, or Tars's answer to your message) and however many messages one
  answer held. An automatic follow-up answer continues each work at most once.
  Once the brake engages, the messages still kept for that work are not sent
  and the conversation and card say so once; a continuation you start
  yourself is never braked and starts the count again. At most two automatic
  runs of ended work start with the same result (three when results alternate
  between two values), and never more than five between two of your actions,
  whatever the results say. Careful already asks you before any continuation.
- One follow-up
  counts once in the hourly limit even when it uses inspection rounds or
  transient retries (up to six provider attempts). A notice that Tars stopped
  after 20 automatic follow-ups, recorded by an earlier version, shows with the
  text for its kind (a repeated ask, or ended work) and stays in the
  conversation until your next action.

A stalled answer delivery explains its wait and releases later conversation messages within one minute, without resending an in-flight request; settlement wakes the queue. Storage contention keeps retrying at a capped delay until storage becomes available.

A waiting card's detail shows **Next check** with the time Tars follows up if nothing
changes before then; it never shows a time that has passed, and shows nothing
once that wait was followed up or when the run's stage asked you (that was
followed up when it asked). Processed changes older than 30 days are removed
when Stave starts, for work that is completed, cancelled or taken over;
unprocessed ones, and those of work that is still open, are kept, so the
count that stops automatic continuations survives any wait and restart.

## Settings and models

Open **Tars settings** in the conversation
header to change the name, standing instructions, how long ended work stays in
the panel, conversation model and account, execution model, the agents Tars may
use and how many responsibilities run at once. These settings are shared by
every [profile](#profiles); a profile's own name, instructions, repositories,
autonomy level, reasoning model and concurrent work limit are in **Edit this
profile…** in the header's profile switcher. The name here is the default
profile's name. Changes in either Settings or **Edit profile…** appear in both places.
Until you change them, the conversation uses Codex when it is available
(otherwise Claude Code) with that provider's model from your app settings; the
first send saves these choices for the conversation.
Settings have three tabs: **General** (name, standing instructions and ended-work
retention), **Models** (conversation model/account, execution model and allowed
agents), and **Work** (autonomy, rules and work limits). Draft edits survive
switching tabs. **Save** remains visible below the scrolling panel.

Saving settings affects later messages and new work, not already admitted
runs. Instructions do not grant new permissions.

**Standing instructions** have a short default in your app language: lead with
the answer or the decision needed, restate the goal and completion criteria
before delegating, prefer small reviewable work without lowering criteria, say
what happened and what you need to decide when work blocks, and say when an
observation is stale or unknown. A profile that has never used Tars starts with
it. An empty saved profile also opens with this default filled into the draft;
existing custom text is preserved. **Reset to default** replaces a custom draft.
Clearing the field remains an explicit edit, with **Use default** available to
restore it. **Save** applies the draft; opening settings alone changes nothing.
An empty field means Tars follows only its built-in rules.

**Keep ended work in the panel** sets the retention period described in
[Clear the conversation and the panel](#clear-the-conversation-and-the-panel).

### How independently Tars acts

**How independently Tars acts** is one choice between three levels. It decides
which of Tars's proposals Stave applies at once and which wait for your
confirmation on a card. **Actions and confirmations** expands a list for the level you
picked: what Tars does on its own, asks first, always asks and never does.
The list reads the same policy Stave applies. A saved change applies from
Tars's next decision, without a restart.

| Action | Careful | Balanced (default) / Hands-off |
| --- | --- | --- |
| Start requested work, reorder the queue, start queued work now | Confirm | Immediate |
| Resume, retry a stage, instruct Tars's own run, request changes | Confirm | Immediate, including automatic follow-ups |
| Publish a verified `resultReady` execution whose original goal is a PR or merge | Confirm | Push the verified commit to the execution branch and open a PR ready for review |
| Publish other eligible results | Confirm | Confirm: "Open a PR?" |
| Merge the pull request Tars published, or turn on its auto-merge, when you ask | Confirm | Immediate, under the host's merge checks |
| Merge proposed by an automatic follow-up | Confirm | Confirm |
| Auto-merge proposed by an automatic follow-up | Confirm | Confirm; immediate only at Hands-off for a merge goal |
| Cancel, skip a stage, accept completion, approve a tool request, hand back authority, sign off, answer for the user, clear | Confirm | Confirm |
| Pause, take over, deny a tool request | Immediate | Immediate |

Every automatic action leaves a
visible receipt or activity record. Resume and retry offer **Undo** to pause
the same execution; Undo does not rewind code already changed. Instructions
already sent to a run and the turns it took cannot be undone. Pending
message delivery retains its existing withdrawal control.

After execution verifies, an automatic follow-up may offer publication without
another user message. An originally requested PR or merge endpoint authorizes automatic publication
after verification of the current run. A saved allow rule can also permit draft
publication for other eligible results. Existing revision,
workspace, base/branch and default-branch guards still apply. There is no
force-push or deploy, and a follow-up merges only as the table above states.

Automatic follow-ups never delegate new work, reorder the queue, answer a
question for you or reclaim work you paused or took over. Pausing, taking over
and denying a tool request remain immediate at every level. Tars never deletes
branches, worktrees or tasks, grants permanent tool approval, spends money or
messages other people.

Stave uses the more careful of the level saved now and the level that was saved
when you sent the message, so lowering the level takes effect immediately and a
message never carries a looser level than your settings.

**Always allow** on an eligible waiting confirmation applies the action and saves
permission for that action in the card's repository (up to 24 rules). At
Balanced and Hands-off this skips confirmation for user requests and automatic
follow-ups, including eligible draft publication; Careful is unchanged.
Always-confirmed actions and matching **Never do** rules take precedence.
The saved record offers **Undo**; Settings lists rules with **Remove**. Both
remove only the permission, without reverting the applied action.

**Never do** holds up to 12 rules in your own words, such as "never touch
production branches". Tars receives them as hard constraints. Stave also asks
you first when a proposed action plainly names a rule's repository, branch or
action, even at a level that would apply it, and shows the rule and the word
that matched on the card; confirming is then never the Enter or "yes" default.
The rules guide Tars's decisions. Stave does not block an action because of a
rule, and it does not read a rule's meaning beyond those words, so a rule that
names nothing Stave can match depends on Tars following it.

The **Conversation model** is used only for talking with Tars, including its
automatic follow-ups. Delegated work runs separately:

- **Execution model: Automatic** (the default) forces no model. Stave Auto
  uses the shared policy selected in Task's Stave Auto controls: **Quality-first**,
  **Balanced**, **Cost-saver**, or your custom rules. This explicit Automatic
  choice applies even when the app-wide Stave Auto toggle is off, without
  changing that toggle or your saved policy. It routes each turn of the work
  on the conversation's provider and account, and
  helpers, including the reviewer, can run on the other provider so the
  review is independent of the provider that wrote the change. Helpers use the
  same saved policy within their own role and provider; fixed Agent models and
  explicit model or effort pins still take priority. The Automatic choice and
  shared policy survive a restart through the saved Run and host settings.
- **Pinning an execution model** runs the lead's own turns on that model and
  its provider, starting at the model's default effort, and the saved agent you
  named for the work stage runs on it too. Other helpers, including the
  reviewer, are not bound by it: they choose their own model and effort, and
  the review still goes to the provider that did not write the change. A pin
  on the other provider runs with that provider's System default account.

Conversation delegation keeps the selected account; other conversation runtime
preferences, including its reasoning effort, are not copied into supervised
work. A task's completion report remains distinct from host-verified checks or
a live external outcome. Use [Bridge](bridge-needs-me.md) for the detailed
cross-workspace conversation list.

## What Tars knows, and usage

In the header’s **⋯** menu, choose **What Tars knows** or **Usage** to open
its view beside the conversation. Opening them changes nothing and is
not recorded in the conversation.

### What Tars knows

Everything Tars carries from one message to the next, grouped by where it
applies, each part with its source and the editor that changes it:

- **Everywhere**
  - **Standing instructions**: the text as saved, whether you wrote it or it is
    Stave's default, and when it was last saved. Tars reads it with every
    message and hands it to the agents it starts. **Edit** opens
    **Tars settings**.
  - **Agents Tars may hand work to**: the saved agents you allowed. Built-in
    agents are always allowed. **Edit** opens **Tars settings**.
- **Per repository** (the first 12 registered repositories, which is what Tars
  is shown; more are counted)
  - **Branch naming rule**: the repository's own rule, or Stave's default when
    none is set. **Edit** opens **Settings > Repository**.
  - **Repository memory**: the repository's
    [memories](repository-memory.md), read when you open the repository's
    section. Tars does not read these itself: the tasks it starts in that
    repository receive the relevant ones, at most 6 per turn. Memories in use
    are listed first, the always-included ones leading; candidates waiting for
    review and memories not confirmed for a long time are listed under **Not
    used yet**. Each row shows its kind, how it is used, when it was last
    confirmed and the task it came from, and has the same edit and forget
    actions as the Memory section (forgetting offers **Undo**). When memory is
    turned off for a repository the view says its tasks receive none.
- **What Tars does not remember**: Tars reads the current work and recent
  conversation in this profile. It considers excerpts of the last 8 exchanges
  and short excerpts of your own instructions for the same target from the
  preceding 32 messages. When you select work or Tars follows it up, it also
  checks the request that created that work (up to 4,000 characters) and your
  later messages to that work in order (up to 128 messages and 8,000 characters).
  Tars uses these updates to interpret corrections and withdrawals.
  Separately, it reads up to 12 recent questions you answered by choosing a
  reply for this target. A new choice for the same
  question replaces the earlier choice. Clearing the conversation removes
  this history from future planning. If instructions for the selected work
  are missing, Tars is prompted to ask for the current scope. These excerpts and choices give context only and can be cut
  for space. They grant no permission and create no repository memories.
  Save a lasting restriction in **Never do** and remove it there when it ends.

The view adds no memory store. It shows a time only where one is saved: the
standing instructions' last save and each memory's last confirmation. The
allowed agents and the branch rule have no saved time, and no item records when
it was last used.

### Usage

What the work Tars started spent, as the providers reported it, for **Today**,
**7 days** (the first shown) and **30 days**. Days are calendar days in your
local time: today from midnight, 7 days as today and the six days before it.

- **Totals**: tokens, turns and time working. **Reported cost** appears only
  when a provider reported a cost for a turn in the period; Stave never applies
  a price to tokens. When some turns reported no token count, or only some
  reported a cost, the view says how many.
- **By work**: each piece of work with its share of the period as a bar, its
  tokens, turns, time, repository and the models its turns ran on. The title
  opens that work's timeline (or its request when it has no run).
- **By model**: the same figures per model, with its provider.

Tokens are new prompt plus output; prompt read back from a provider's cache is
not counted, on the same rule as the **AI usage** screen. A turn belongs
to the period in which it started. The figures include the work's own task, including your turns there,
and helper tasks linked by a recorded delegation. The helper subtotal is part
of the work total. It counts completed turns started during the recorded
delegation window. Each task is counted once. The report follows up to 500
delegation records, including nested helpers. Repeated or ambiguous links
and exhausted limits mark the report as partial.

Not counted, and said in the view:

- Tars's own replies. Their number is shown; their tokens and cost are not
  recorded.
- Helper tasks without a recorded delegation link.

The report is read when the view opens and on **Refresh**, never on a timer. It
reads at most the 200 most recently changed pieces of work and 20,000 turns; if
there were more, it says the totals are a lower bound.

## Live verification

`tests/e2e-electron/tars-live-provider.electron.e2e.ts` runs Tars against the
installed Claude Code (and once Codex) binaries with their existing sign-ins,
in a throwaway Git repository and an isolated Stave profile. It is skipped
unless you opt in, because every scenario spends real usage:

```sh
bun run build:desktop
STAVE_TARS_LIVE_E2E=1 STAVE_TARS_LIVE_RESULTS=/tmp/tars-live.json \
  bun run test:e2e:electron tests/e2e-electron/tars-live-provider.electron.e2e.ts -g "A:"
```

`STAVE_TARS_LIVE_CLAUDE_MODEL` picks the conversation and pinned execution
model (default `claude-sonnet-5-5`); each scenario is capped at 25 minutes. Each scenario records every expectation with its
evidence, turns, wall time and the run's recorded cost, appends that entry to
`STAVE_TARS_LIVE_RESULTS`, then fails if any expectation failed.

- **A, words**: a message asks for a small function and its test. Tars
  delegates, the run starts with work and conditionally runs review and
  fix-review. Completion needs a passing check Stave observed on the final
  revision or a same-revision passed review. The frozen report lists every
  criterion with its source; the flow block, tray and Bridge agree. Changed
  work is committed locally for review; publication is separate. A Codex conversation
  then opens the report with a `show`.
- **B, clicks**: pause, resume, take over, a refused resume while taken
  over, and hand back, each a click record in the conversation; the hand-back
  restarts the final stage that ran before completion.
- **C+D, a failing decisive check and a restart**: the required check cannot
  pass without editing generated files the repository forbids. Stave is
  closed while the first turn runs and relaunched on the same profile: the
  same responsibility, task, run, worktree and conversation continue, with no
  copy. The work never completes and no model call repeats while nothing
  changes.

Latest results (2026-11-06, Claude Sonnet 5.5 pinned, Codex for one
conversation turn; details in `.stave/context/plans/tars-live-results.json`):
A and B passed every control and completion expectation (A about $2.5–2.7 and
3–4 run turns, B about $1.9 and 5 run turns). B's last recorded run failed one
expectation, "Bridge shows the Tars owner label on the running work", and has
not been run again since, and in both A runs the read-only reviewer helper was
refused shell access, so it relied on the lead's check evidence. The runs
found that a
repository registered through a symbolic link (macOS `/var` → `/private/var`)
lost its Tars work on restart and never showed it in Bridge, because the
worktree's workspace id was derived again from Git's resolved path; worktree
discovery now keeps the registered path, and A, C and D pass after the fix.
When the agent itself blocks on the failing check, Tars shows the work as
waiting for you, so its automatic follow-up came only after an hour without
change; a stage that asks you is now followed up at once (see Automatic
follow-up). One planner turn failed once without a recorded cause.


## Saved HTML outputs

An agent can report a local `file://` HTML artifact from its execution workspace.
Before accepting the stage report, Stave archives the document and its local
images, stylesheets (including CSS imports and fonts), and standalone JavaScript
in app data. It embeds those assets into the saved HTML; no report server stays
running. The report and **Outputs** open the saved page directly in an isolated,
network-blocked in-app preview. Execution workspace cleanup and app restarts do
not remove these saved copies. Identical source/content reuses its saved ID within the run. Changed content
gets a distinct saved ID. Repeated labels show a version number and saved time. Corrected reports and retried stages retain saved
originals alongside new versions, up to 100 artifacts per run. Each report call
can add up to 10. Existing frozen
reports keep their original links; a stopped localhost server cannot be recovered
without the source files. Report artifacts remain in local app data until that
app data is removed; clearing an Outputs view hides entries, not their saved files.

Each accepted stage report also records, by turn and report revision, which
saved pages that report itself submitted, before they join the stage's retained
set. The answer of that turn shows **Saved by this answer · Open <label>** and
opens it in the same preview. So when one attempt reports comparison A and a
later turn reports comparison B, each answer opens its own page. A corrected
report in the same turn replaces that turn's pages; a page reused by identical
content opens from every answer that submitted it; a page the answer already
previews inline is not repeated; a page the run no longer keeps is counted, not
linked. The record is part of the saved report, so it survives a restart.
Reports recorded before this change have no record and show nothing extra.

The preview identifies agent-reported actual component renders, example data,
captures, or an unspecified source. These labels are declarations, not a Stave
verification of the page's contents. A static comparison cannot prove that the
real app, login or backend works.

An artifact may also name an existing Runner process and HTTP URL via
`livePreview`. **Start real app** runs that configured process only after a click;
**Open real app** then opens its URL. The workspace, login and backend still need
to be available. A process-start receipt does not prove server readiness. When
starting fails, the saved comparison remains visible. Ordinary HTTP links stay
live external links; Stave does not fetch or archive a running application.

A local `file://` screenshot, log, text, JSON or PDF file (for example one the
agent saved under `.stave/scratch/`) is copied into app data too, up to 20 MB
per file, and the report points at the copy, so it still opens after the
execution workspace is archived. The report shows its label with **Saved copy**;
selecting it opens the copy in the system's default app. Reporting the same
unchanged file again reuses its copy; a changed file gets a new one. Only regular
files inside the execution workspace are copied. A larger file, a missing file, a
file outside the workspace (including through a link) or another type stays a
plain link to the original, as before, and does not fail the report.

Static exports are bounded to 100 reads and 3 MiB of source assets, and the
existing 5,120,000-character saved HTML limit. Missing, remote or out-of-workspace
assets (including escaping symlinks) fail the report call so the agent can repair
and retry. Export modules, responsive images (`srcset`), nested documents, and
preload dependencies into a standalone static page first. Runtime network calls
are blocked in the saved preview. Generated HTML is not an archive of a running
server or its authenticated state.

Saved HTML provenance and timestamps are assigned by the host. Helpers can hand
a local export path inside the execution workspace to the lead task; they cannot
promote another task's inline render. `livePreview` is supported only on saved or
local HTML artifacts. HTTP links must omit it. Root-relative asset paths require
a static export with relative paths. Markdown copied outside Stave describes
saved artifacts as local-only and omits their app-specific URI.

### Activity and opening screens

The header's **Activity** button (Ctrl/Command+Shift+A while Tars has focus) opens
a separate history panel, newest first and grouped by local day. **All**, **Done
by Tars**, and **Needs you** filter retained actions, workspace edits, delegation,
publications, PR checks, inspections and decisions that were dismissed, withdrawn
or stopped waiting. Each entry shows its time, work and origin. **Undo** uses
the existing guarded restoration only; old or irreversible actions have none.
Clearing the conversation and its retention limit also limit this history.

Ask Tars to open a task, a registered workspace, Bridge or Activity. Navigation
applies immediately and is recorded without granting authority or changing work.
Task navigation requires the exact task ID of Tars work; workspace navigation
requires a registered workspace ID. Unknown or ambiguous targets are refused.
If opening a task fails, choose **Retry opening task** to open the same task.


## Bulk control and cleanup

Say "stop everything" or "pause all running work" to propose pausing many responsibilities. Ask to resume all or explicitly cancel many, scoped to all work, a repository, or selected responsibility IDs. Every bulk action requires one confirmation card, at every autonomy level. Automatic follow-ups cannot propose these actions. The card lists only work the operation can act on; ended work is counted on one line, and the 1,000-item limit applies after that filter. Pause and resume keep the listed set but re-check each item's current state at confirmation, so running work whose revision moved is still paused. Cancel keeps the exact revision the user saw and leaves work the user took over (reason `takenOver`). Cancellation has no default Enter confirmation and cannot be undone.

Cleanup archives execution workspaces; it does not remove cards from Work (use Clear for that). Ended work with no workspace (never prepared, or already removed) is listed as **No workspace to archive**. When nothing on the card can be archived or changed, the card says why and offers only **Close** instead of a disabled action.

Say "clean up the finished work's workspaces" or use **Clean up finished work** in Done. The button opens a separate preview dialog. If the check fails, retry there or close the dialog. The card lists included and skipped work, repository, reasons and known disk sizes. Only completed or cancelled responsibilities qualify; unfinished work is counted on one line. The host inspects only each candidate's workspace and looks up its pull request once. When pull request status is unavailable, every item is skipped and one line explains it. The host rechecks ownership, running work, pending/open PRs, dirty files and unpushed commits for every workspace. It archives eligible workspaces using the same guarded cleanup operations as the cleanup center. The record retains per-item results and **Restore** for archived workspaces.

Explicitly requested branch deletion uses safe deletion only; it never forces a branch deletion. Permanent deletion applies only to workspaces already archived when the card was prepared. Branch deletion and permanent deletion cannot be undone. An interrupted destructive item is not automatically replayed; inspect its state in the cleanup center. For cleanup and cancel, a changed revision is skipped rather than expanding the confirmed scope.

A batch that was executing when Stave stopped reads as interrupted: its record shows what ran and offers **Continue**, which runs the same frozen remaining items and re-checks each one. A failed archive counts as applied only when this batch made the archive; a workspace someone else archived meanwhile is reported as already archived and is not restored by this record's **Restore**. A restore whose branch was deleted is labelled read-only. Each profile has its own cleanup previews. Opening **Clean up finished work** again reuses an unchanged preview in that profile. If the list changes, a new preview opens, and confirmation still applies only to the items shown in the preview you confirm. Declining a preview removes it. Unconfirmed previews expire after a day, and at most 50 finished Done-lane records are kept; each sits in the conversation at the time it was prepared.

### Archive after a merge

When Stave observes that the work's pull request merged at the commit Tars published, Tars archives that work's execution workspace by itself. This covers work that completes because of the merge and work whose goal was the pull request: that work completed when the pull request opened, and is archived when the merge is observed later. Archiving removes its managed worktree and keeps the workspace's history, local branch and remote branch. Work that ends another way (you accepted it, you finished it in its task, a later run of yours followed the publication, or it has no pull request) is not archived automatically.

After three hours, checks and review monitoring stop. With automatic archiving on, Stave continues checking eligible completed work for a merge at startup and at increasing intervals of up to four hours. The merge must match the saved PR URL and number, source branch and published commit in the same repository. The destination branch may change when an earlier PR in a stack merges. Stave leaves the workspace in place if it cannot verify that match.

Tars archives only the workspace it created for that work. It leaves a workspace a request was made from, one that other unfinished work runs in, and one that holds another open task that is not the work's own task or a task its run delegated to. The archive is the cleanup center's automatic archive, so every blocker is read again with the workspace's execution stopped and none is forced: changed files, unpushed commits, hidden changes, a request waiting for your answer, an open terminal, a running turn or script, an unfinished publication.

A blocker that can pass by itself (a running turn, run or script, other active work, the workspace being the one on screen, a check that could not be read) is tried again after 30 seconds, 2 minutes, 5 minutes and 15 minutes. After the fifth refusal, or at once for any other blocker, Tars stops and the work's card in Done reads **Done: PR merged — the workspace was kept:** with the reasons, which its detail repeats; archive it with **Clean up finished work** or the cleanup center when it is ready. The note goes when the workspace is archived or the work continues.

The archive is saved before it is dispatched and after it settles, so a restart in between archives at most once. Each archive Tars made leaves a record in the conversation that reads **Archived the workspace after the merge** and names the work, with the same **Restore** as a confirmed cleanup; Tars does not archive a workspace you restored again.

**Archive the workspace after a merge** in Tars settings (the **Work** tab, with the limits) turns this on or off. It is on unless it was saved as off (`archiveMergedWorkspaces`), and is read when the archive runs. Owner: `src/lib/tars/merge-archive.ts` and `electron/host-service/tars-merge-archive.ts`; tests: `tests/tars-merge-archive.test.ts`, `tests/tars-cleanup-git.test.ts`.

Tars can continue a blocked independent review through the supervised stage path, preserving the current reviewer route, permissions and team limits. It does not substitute an implementation chat turn or skip review. Provider quota exhaustion waits for a saved reset reservation; with no reset time, usage is rechecked every five minutes and work resumes only after confirmed headroom. Manual pauses, takeovers, approvals and daily limits remain under user control.
