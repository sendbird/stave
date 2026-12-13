# AI usage statistics

Open **AI usage** in the sidebar (also available in the collapsed rail), or
choose **View usage statistics** in a status-bar usage popover. The popover
opens the report for that provider and account. Close the page or press Escape
to return to your workspace.

Use **Tokens & cost** for totals, trends and account/model breakdowns,
**Quota** to compare subscription windows and upcoming resets, **Projects**
for usage and disk per project and workspace, and **History** for individual
runs. A status-bar usage popover opens the
account-quota view directly.

## Daily provider limits

At the bottom of **Settings > Providers**, **Today’s daily limits** sets one
app-wide limit per provider in tokens, or in USD after that provider reports a
cost. Every limit starts off. In **AI usage > Quota**, expand **Today’s daily
limits** below the account quota report to see recorded task usage across all
accounts and workspaces. The same totals appear in Tars’s usage insights and
are independent of the report filters.

Limits reuse the usage report’s measured-token convention (excluding cache
reads) and reported costs only. Completed turns count on their start date in
the machine’s local calendar day; local midnight starts a fresh day, including
shorter or longer daylight-saving days. Unreported usage is not estimated.
Tars’s own conversation replies are not recorded task turns and are excluded.

At or above a limit, Tars work, helpers and agent runs cannot start a new unit
on that provider. Active turns finish; the next stage boundary pauses with a
usage-limit reason. Concurrent turns may exceed the limit before they finish.
**Change daily limit** opens the setting. A Run paused at the daily limit
resumes automatically when you raise or disable the limit or the next local day
starts. This also works after an app restart.

## Browse an account

Choose a provider, account, period and daily or hourly grouping. Presets cover
today, 7/30/90 calendar days and this month. **Custom dates** adds one **Dates**
field that starts from the period you were viewing. It opens the same presets
beside a two-month calendar: select a start day, then an end day, and
**Apply**. **Cancel**, Escape or a click outside leaves the applied dates as
they were. The footer names the range, its number of days and the time zone.
Custom dates include the final date, cannot pass today and span at most 366
days. Your local timezone or UTC controls both date
boundaries and grouping; repeated daylight-saving hours retain their UTC offset.
The bars of **Usage over time** are one Tab stop: the arrow keys, Home and End
move between them, and Enter (or a click) on a daily bar opens that day's
hourly report. The line above the bars reads the bar under the pointer or
keyboard focus: its date, value and turns. **Split by provider** stacks each
bar by the provider that ran the turns, and the line names each provider's
value; the legend buttons show or hide a provider. Tables expose exact bucket
values.

Each figure at the top compares itself with the period of equal length just
before the selected one (for **Last 30 days**, the 30 days before it), under
the same filters: an arrow and a percent, the earlier dates and, for a single
value, the earlier value. The comparison is neutral; more tokens or spend is
not marked good or bad. A figure that either period did not measure says
**Not compared** and why, instead of a percentage.

**By account** and **By model** show each row's **Share** of the measured
tokens as a small bar and a percent; a row that reported no tokens shows a
dash. Turn history groups records by date in the selected timezone,
with time, model, tokens and reported cost visible in each summary. Expand a
turn for its account, exact start time, input/output and cache counters.
Turn history shows the most recent records first, up to 20 per page. Use
**Previous turns** and **Next turns** to browse the selected period.
Select a model in **By model** to filter totals, trends and turn history to that
provider and model. **Clear model filter** returns to all models. Records with
no saved model remain available as **Model not recorded**. Model filters never
filter subscription quota, which applies to an account rather than a local run.

These filters are read-only. They do not change the account used for new turns,
running turns, queued work or terminal sessions. Account names follow the
registry; removed accounts keep their history. Identity is the registered
account profile: signing in as a different person in the same profile does not
create a new statistics identity. Use separate profiles to keep totals separate.

## Projects

**Projects** reads the same period, provider, account, model and timezone as
the other views and splits the totals by the workspace each turn ran in,
grouped by project. The top figures show tokens (excluding cache reads) and
provider-reported cost with the same comparison against the earlier period as
**Tokens & cost**, plus how many workspaces had turns.

**Tokens by project per day** stacks each day's tokens by project. The six
largest projects keep a color each; the rest share **Other projects**. Hover or
use a screen reader on a bar to read the day's value per project.
**By project** lists each project with its workspaces underneath: tokens,
reported USD and the start of the latest turn in the period. **Sort by**
orders it by **Tokens**, **Cost** or **Recent**; rows that reported no tokens
or no cost go last instead of reading as zero. Tokens count for every
provider. Cost appears only where the provider reports one (Claude); other
rows show a dash and cost is never estimated. Turns of deleted tasks, and
workspaces Stave no longer lists, stay counted under **Removed projects and
tasks**.

**Disk used by workspaces** shows the space each project's workspace folders
take, active and archived with a kept checkout, plus the worktrees Claude Code
sub-agents left under `<project>/.claude/worktrees`. Those are counted in the
project's size and listed under its name ("Includes 2 worktrees left by
sub-agents"), not in the Workspaces column. A project's own checkout is
not counted, since workspace folders live inside it. Folders are measured one
at a time at the lowest CPU priority, each for at most 30 seconds (`du` on
macOS and Linux, a counted walk on Windows or when `du` is unavailable).
Results are kept and measured again at most every five minutes while the view
is open; **Measure again** measures now. A folder that is not fully measured
makes its total a lower bound (`≥`), and a project with no measured folder
says **Not measured**.

**Free up space** lists the workspaces the workspace cleanup checks allow
removing now (no blocker such as changed files, unpushed commits, a running
turn or an open terminal), largest first, with their total size. Sub-agent
worktrees with no blocker appear in the same order labeled **Left by
sub-agents**. It removes nothing itself: **Review in cleanup** opens the same
cleanup dialog, where you choose what to archive, delete or remove
([worktrees left by sub-agents](resource-manager.md#worktrees-left-by-sub-agents)).

## What the numbers mean

| Metric | Source and meaning |
| --- | --- |
| Tokens excluding cache reads | Completed Stave turns: Claude adds cache creation to uncached input, Codex removes cache reads from inclusive input, then output is added. Other providers use their reported input and output. Reasoning is not added to output again. This matches the status-bar token convention. |
| Input / output | Raw counters as each provider reports them; their cache conventions differ. |
| Cache / reasoning | Optional reported counters. Missing counters contribute nothing; zero totals do not establish that a provider reported them. |
| Provider-reported USD | Sum only of reported costs, with the number of turns reporting USD. No reported cost displays **Not reported**; a measured zero remains zero. This is not an invoice or a conversion of subscription quota. |
| Turns | Completed persisted task turns, including agent runs and MCP task turns. Running turns appear on completion. Missing measurements remain visible in the coverage count. |
| Account quota | Provider account readings, including usage outside Stave. Each window is independent; percentages from different windows/accounts are never averaged or summed. API billing connections have no subscription quota. |

Token and cost totals cover this device's Stave task turns across workspaces.
Standalone CLI sessions, terminal commands, other applications and secondary
queries without persisted task turns are not token records in this report.
Some runtimes do not report tokens or cost. Unknown measurements are not
displayed as free usage. Models use runtime-resolved identity when available,
otherwise the requested model, or **Model not recorded**.

## Quota history and freshness

The quota summary shows the latest saved observation regardless of the selected
token period. Its observation and reset times remain visible. Observations
older than 15 minutes, or with a reset time already passed, are marked older;
Stave does not turn an expired reading into an assumed 0% usage.
Cached responses, including those served during failure backoff, do not create
new observations or advance the saved observation time.
Fresh turn-time quota updates are saved at their actual observation time for
their execution account. A partial Claude update records only the window it
observed; other cached windows keep their earlier times. Codex native-cache
reads keep the original observation time instead of recording another sample.
Each account groups its windows together and shows the last observed remaining
percentage and time until reset. A window is coloured as worth watching from
80% used and as about to bind from 97%; the status bar ring and strip read the
same quota thresholds (`src/lib/usage/usage-thresholds.ts`), so one reading
has one colour everywhere. Within a provider, accounts with the soonest
upcoming reset appear first. Expired readings remain marked older, and registered
accounts with no quota observations display **No saved quota** instead of zero.

Choose a provider and one registered account to **Refresh quota**. Existing
provider read caching, request floors and CLI-fallback rules still apply. A
failed read explains the failure and retains the dated saved observations.
The refresh result says whether the provider was read or the last reading was
reused, and shows when another manual refresh is allowed. After a failure it
also shows when automatic reads may resume; a manual retry still follows the
one-minute request floor. Cached results keep their original observation times.
Local report refreshes never call a provider. Opening the statistics page does
not start an extra provider polling loop.

**Show quota history** displays readings within the selected period. Each dot
is an observed reading; it does not estimate usage between observations or
allocate a percentage to a turn. The latest observation per account/window per
minute is retained for 366 days. Reports include at most the latest 2,000 quota
observations; a notice asks for a narrower period when that limit is reached.
No historical readings can be reconstructed before recording began.

## Local storage

The local database stores execution profile IDs, model IDs, timestamps, token
counters and reported cost. Quota history stores account/window IDs, percentages,
reset times and source. It stores no prompts, credentials or account-directory
paths. Usage history survives workspace deletion and application restarts.

Existing persisted turns are imported once. They have no account or model
evidence, so they remain **Unattributed history**, separate from every registered
account. They are never assigned to whichever account happens to be selected.
