import type { BackgroundTaskEvent, BackgroundTaskRequest } from "@/lib/providers/background-tasks";
import { applyAppLocale } from "@/i18n";
import { useLayoutEffect, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { RightRailPanelShell } from "@/components/layout/RightRailPanelShell";
import { TaskPanel } from "@/components/session/TaskPanel";
import { AgentProgressPanel } from "@/components/agent-progress/AgentProgressPanel";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { applyCustomTheme, applyThemeClass, applyUiDensity } from "@/lib/themes/apply";
import { BUILTIN_CUSTOM_THEMES } from "@/lib/themes/builtin-themes";
import { buildAgentRunWorkflow } from "@/lib/agent-runs/agent-run";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import {
  createAgentRun,
  listExternalEffectStages,
  type AgentRunStageRecord,
} from "@/lib/agent-runs/domain";
import { createWorkflowFromStarter, findWorkflowStarter } from "@/dev/fixtures/legacy-workflow-starters";
import type { WorkspacePrInfo } from "@/lib/pr-status";
import type { ResultReview } from "@/lib/reviews/result-review";
import type { DelegatedTaskSummary } from "@/lib/runs/delegated-task";
import { createWorkGraph } from "@/lib/work-graph/work-graph-reducer";
import {
  providerAgentNodeKey,
  type AgentNode,
  type WorkGraph,
} from "@/lib/work-graph/work-graph.types";
import type { TaskAgent } from "@/store/agent-assignments-store";
import { useAgentAssignmentsStore } from "@/store/agent-assignments-store";
import { useAgentRunsStore, agentRunTaskKey } from "@/store/agent-runs-store";
import { useWakeUpsStore, wakeUpTaskKey } from "@/store/wake-ups-store";
import { useAppStore } from "@/store/app.store";
import { useSideChatStore, type SideChatExchange } from "@/store/side-chat-store";
import { SideChatPanel } from "@/components/session/side-chat/SideChatPanel";
import { buildAgentRunFixtures } from "@/dev/agent-run-preview/agent-run-fixtures";
import { ReturnSummaryCard } from "@/components/session/return-summary/ReturnSummaryCard";
import { useTaskReturnStore } from "@/store/task-return-store";
import { EMPTY_BRIDGE_ATTENTION, useBridgeAttentionStore } from "@/store/bridge-attention-store";
import { buildBridgeAttentionProjection, type BridgeAttentionItem } from "@/lib/bridge/attention-projection";
import type { ChatMessage } from "@/types/chat";
import { AttentionPane } from "./attention-pane";
import { PREVIEW_ANSWERED_APPROVAL, PREVIEW_HANDOFF_PROPOSAL, stubTaskHandoff, stubTurnHistory } from "./turn-history-fixtures";

/**
 * The Task panel on the dev preview (`?stavePreview=task-panel`), in a frame
 * the width of the right rail, with the stores seeded and no IPC.
 *
 * - `task=plain` (default): a direct task with a plan, changed files, a passing
 *   verification, an open pull request and one run waiting for review, whose
 *   saved answer, files and turn (tool calls included) Results renders.
 * - `task=new`: a task nothing has run in yet (the panel's empty states).
 * - `task=agent-run`: a task run by an agent, with a live turn, a running
 *   subagent, a finished delegated review and a scheduled wake-up.
 * - `outcome=completed` makes the direct task's newest saved turn finish
 *   instead of fail, so the panel leads with its pull request and answer.
 * - `panelWidth=320|384` sets the frame width (default 320).
 * - `attention=1` mounts the task pane and header instead of the right rail.
 * - `pending=approval|user_input` makes the live turn wait on the user.
 * - `older=question` (with `task=agent-run`) leaves an earlier turn's async
 *   question open while the live turn asks for an approval.
 * - `run=automatic|reviewing|completed` uses the built-in Agent workflow before or after Work reports.
 * - `run=usage-wait` (with `task=agent-run`) pauses the run for a usage limit
 * - `run=blocked-evidence` shows a stage blocked on an external dependency.
 *   that resets in two hours, with no live turn: the panel reads on hold.
 * - `restored=1` restores the direct task's messages only up to its earlier
 *   turn, while its saved history holds the newer one.
 * - `placement=docked` keeps the turn's activity list in the composer shelf.
 * - `theme=dark` or `theme=<built-in theme id>` renders under that theme.
 * - `proposal=1` adds an agent reply that proposes a handoff record update.
 * - `side=empty|asking|answered|failed|thread` adds a conversation stand-in with the
 *   side question panel in that state.
 * - `return=idle|need` adds the stand-in with the direct task's return
 *   summary: back after its last turn, or with an approval waiting.
 * - The direct task has saved turns: the newest failed (with a full digest),
 *   so the panel reads Stopped and opens Details on that record, and the Turn
 *   picker lists an older turn from before records existed.
 * - `stuck=1` (with `task=agent-run`) adds a delegated child that asks a
 *   question and one that failed, which the Subagents list shows first, and
 *   in-turn subagents that wait on an approval and that failed (open Details
 *   to see them). Retry is
 *   accepted without a ledger (`retry=refuse` refuses it) and recorded on
 *   `window.__staveSubagentRetries`.
 * - `shared=1` (with `stuck=1`) puts the asking and the failed child in
 *   worktrees of their own that both changed `server/users.ts` and
 *   `tests/users.test.ts`, for Shared files; `shared=none` makes them share
 *   nothing and `shared=missing` leaves the failed child's worktree unknown.
 *   Each change-list read is recorded on `window.__staveReviewDiffCalls`.
 */
const params = new URLSearchParams(window.location.search);
/** `stuck=1`: see above. */
const STUCK = params.get("stuck") === "1";
/** `shared=1|none|missing`: see above. */
const SHARED = params.get("shared");
/** `older=question`, `run=usage-wait`, `restored=1`: see above. */
const OLDER_QUESTION = params.get("older") === "question";
const USAGE_WAIT = params.get("run") === "usage-wait";
const COMPLETED = params.get("run") === "completed";
const AUTOMATIC = COMPLETED || params.get("run") === "automatic" || params.get("run") === "reviewing";
const BLOCKED_EVIDENCE = params.get("run") === "blocked-evidence";
const RESTORED = params.get("restored") === "1";
const CHANGELOG_WORKSPACE_ID = "task-panel-preview-ws-changelog";
const MIGRATE_WORKSPACE_ID = "task-panel-preview-ws-migrate";

const WORKSPACE_ID = "task-panel-preview-ws";
const REPOSITORY_PATH = "/tmp/task-panel-preview-repo";
const PLAIN_TASK_ID = "task-panel-preview-plain";
const AGENT_RUN_TASK_ID = "task-panel-preview-agent-run";
/** `task=new`: a task nothing has run in yet, for the panel's empty states. */
const NEW_TASK_ID = "task-panel-preview-new";
const RESULT_REVIEW_STORAGE_KEY = "stave:result-reviews:v1";

/** The latest run's final answer: a list, a fenced block wider than the panel, and enough lines to collapse. */
const PLAIN_ANSWER = [
  "Tightened the settings sidebar and kept the keyboard order.",
  "",
  "**What changed**",
  "",
  "- Row gap is now `8px` (was `12px`) and the list padding `12px`.",
  "- Rows center their icons, so the focus ring no longer clips.",
  "- Tab order still follows the visual order; nothing was re-parented.",
  "",
  "```ts",
  "export const sidebarStyles = stylex.create({",
  '  list: { gap: vars["--aui-space-8"], padding: vars["--aui-space-12"] },',
  '  row: { alignItems: "center", minBlockSize: 32, paddingInline: vars["--aui-space-12"], borderRadius: vars["--aui-radius-control"] },',
  "});",
  "```",
  "",
  "**Checks**",
  "",
  "1. `bun run typecheck` passes.",
  "2. `bun test tests/settings-sidebar.test.tsx` passes (12 tests).",
  "3. Tab and Shift+Tab walk the rows top to bottom.",
  "",
  "Left alone: the section headers keep their spacing; changing them is a separate pass.",
].join("\n");

const SIDEBAR_DIFF = {
  filePath: "src/components/settings/Sidebar.tsx",
  oldContent: "<nav className={sx(styles.list)}>\n  {rows}\n</nav>\n",
  newContent: "<nav className={sx(styles.list)} aria-label=\"Settings\">\n  {rows}\n</nav>\n",
};
const STYLES_DIFF = {
  filePath: "src/components/settings/sidebar.styles.ts",
  oldContent: "  list: { gap: 12, padding: 16 },\n  row: { minBlockSize: 32 },\n",
  newContent: '  list: { gap: vars["--aui-space-8"], padding: vars["--aui-space-12"] },\n  row: { alignItems: "center", minBlockSize: 32 },\n',
};

const PLAIN_MESSAGES: ChatMessage[] = [
  {
    id: "u0",
    role: "user",
    model: "",
    providerId: "user",
    content: "Look at the settings sidebar spacing and propose a change.",
    startedAt: "2026-09-29T08:30:00.000Z",
    parts: [],
  },
  {
    id: "a0",
    role: "assistant",
    model: "claude-sonnet-5",
    providerId: "claude-code",
    content: "",
    turnId: "turn-plain-0",
    startedAt: "2026-09-29T08:30:05.000Z",
    completedAt: "2026-09-29T08:40:00.000Z",
    terminalStopReason: "end_turn",
    parts: [
      {
        type: "tool_use",
        toolUseId: "tool-read-0",
        toolName: "Read",
        state: "output-available",
        input: JSON.stringify({ file_path: "src/components/settings/sidebar.styles.ts" }),
        output: "  list: { gap: 12, padding: 16 },",
      },
      { type: "text", text: "The rows use a 12px gap and 16px padding. I propose 8px and 12px, with centered icons." },
    ],
  } as unknown as ChatMessage,
  {
    id: "u1",
    role: "user",
    model: "",
    providerId: "user",
    content: "Tighten the spacing of the settings sidebar and keep the keyboard order.",
    startedAt: "2026-09-29T09:00:00.000Z",
    parts: [],
  },
  {
    id: "a1",
    role: "assistant",
    model: "claude-sonnet-5",
    providerId: "claude-code",
    content: "",
    turnId: "turn-plain-1",
    startedAt: "2026-09-29T09:00:05.000Z",
    completedAt: "2026-09-29T09:03:00.000Z",
    terminalStopReason: "end_turn",
    parts: [
      {
        type: "tool_use",
        toolUseId: "tool-read-1",
        toolName: "Read",
        state: "output-available",
        input: JSON.stringify({ file_path: "src/components/settings/Sidebar.tsx" }),
        output: "<nav className={sx(styles.list)}>",
      },
      {
        type: "tool_use",
        toolName: "TodoWrite",
        state: "output-available",
        input: JSON.stringify({
          todos: [
            { content: "Read the sidebar layout", status: "completed" },
            { content: "Tighten the row gaps", status: "completed" },
            { content: "Verify keyboard order", status: "completed" },
          ],
        }),
      },
      { type: "code_diff", ...SIDEBAR_DIFF, status: "accepted" },
      { type: "code_diff", ...STYLES_DIFF, status: "accepted" },
      {
        type: "tool_use",
        toolUseId: "tool-bash-1",
        toolName: "Bash",
        state: "output-available",
        input: JSON.stringify({ command: "bun run typecheck && bun test tests/settings-sidebar.test.tsx" }),
        output: "12 pass\n0 fail",
        exitCode: 0,
      },
      { type: "text", text: PLAIN_ANSWER },
    ],
  } as unknown as ChatMessage,
];

const PLAIN_PR_INFO: WorkspacePrInfo = {
  pr: {
    number: 128,
    title: "Tighten settings sidebar spacing",
    state: "OPEN",
    isDraft: false,
    url: "https://example.test/128",
    reviewDecision: "REVIEW_REQUIRED",
    mergeable: "MERGEABLE",
    mergeStateStatus: "BLOCKED",
    checksRollup: "SUCCESS",
    mergedAt: null,
    baseRefName: "main",
    headRefName: "feat/sidebar-spacing",
  },
  derived: "review_required",
  lastFetched: Date.parse("2026-09-29T09:04:00.000Z"),
};

const PLAIN_RESULTS: ResultReview[] = [
  {
    id: "task-panel-preview-result-1",
    repositoryPath: REPOSITORY_PATH,
    repositoryName: "preview-repo",
    workspaceId: WORKSPACE_ID,
    workspaceName: "sidebar-spacing",
    taskId: PLAIN_TASK_ID,
    taskTitle: "Tighten settings sidebar spacing",
    turnId: "turn-plain-1",
    outcome: "completed",
    summary: "Tightened the row gaps to 8px and kept the keyboard order; typecheck and the focused tests pass.",
    createdAt: "2026-09-29T09:03:00.000Z",
    reviewedAt: null,
    evidence: {
      messageId: "a1",
      providerId: "claude-code",
      model: "claude-sonnet-5",
      modelInfo: { effort: "medium" },
      answer: PLAIN_ANSWER,
      answerTruncated: false,
      files: [SIDEBAR_DIFF.filePath, STYLES_DIFF.filePath, "src/components/settings/SidebarRow.tsx"],
      filesTruncated: false,
      snapshots: [
        { ...SIDEBAR_DIFF, status: "accepted", truncated: false },
        { ...STYLES_DIFF, status: "accepted", truncated: false },
      ],
      snapshotsTruncated: false,
    },
  },
  {
    id: "task-panel-preview-result-0",
    repositoryPath: REPOSITORY_PATH,
    repositoryName: "preview-repo",
    workspaceId: WORKSPACE_ID,
    workspaceName: "sidebar-spacing",
    taskId: PLAIN_TASK_ID,
    taskTitle: "Tighten settings sidebar spacing",
    turnId: "turn-plain-0",
    outcome: "completed",
    summary: "Read the sidebar layout and proposed the spacing change.",
    createdAt: "2026-09-29T08:40:00.000Z",
    reviewedAt: "2026-09-29T08:50:00.000Z",
    evidence: {
      messageId: "a0",
      providerId: "claude-code",
      model: "claude-sonnet-5",
      answer: "The rows use a 12px gap and 16px padding. I propose 8px and 12px, with centered icons.",
      answerTruncated: false,
      files: [],
      filesTruncated: false,
      snapshots: [],
    },
  },
];

const AGENT_RUN_MESSAGES: ChatMessage[] = [
  {
    id: "mu1",
    role: "user",
    model: "",
    providerId: "user",
    content: "Add pagination to the /users API endpoint and open a PR.",
    startedAt: "2026-09-29T10:00:00.000Z",
    parts: [],
  },
  {
    id: "ma1",
    role: "assistant",
    model: "claude-sonnet-5",
    providerId: "claude-code",
    content: "",
    turnId: "turn-task-panel-1",
    startedAt: "2026-09-29T10:06:00.000Z",
    parts: [
      {
        type: "code_diff",
        filePath: "server/users.ts",
        oldContent: "return all(users);\n",
        newContent: "return page(users, limit, offset);\n",
        status: "accepted",
      },
      // The turn's approval record (Activity, under the list): one you
      // answered, two decided automatically, one denied when nobody answered.
      { type: "approval", toolName: "Edit", description: "", input: "server/users.ts", requestId: "preview-auto-edit", state: "approval-responded", prompted: false, resolution: { decision: "allowed", source: "provider-auto", reason: "permission-mode", decidedAt: "2026-09-29T10:06:20.000Z" } },
      { type: "approval", toolName: "Bash", description: "Run the users API tests", input: "bun test server/users.test.ts", requestId: "preview-user", state: "approval-responded", resolution: { decision: "allowed", source: "user", scope: "once", decidedAt: "2026-09-29T10:06:41.000Z" } },
      { type: "approval", toolName: "Bash", description: "", input: "bun run lint", requestId: "preview-auto-lint", state: "approval-responded", prompted: false, resolution: { decision: "allowed", source: "rule", reason: "autonomy", decidedAt: "2026-09-29T10:07:02.000Z" } },
      { type: "approval", toolName: "Bash", description: "Push the branch", input: "git push --force origin users-pagination", requestId: "preview-timeout", state: "output-denied", resolution: { decision: "denied", source: "rule", reason: "timeout", decidedAt: "2026-09-29T10:52:02.000Z" } },
    ],
  } as unknown as ChatMessage,
];

/** `older=question`: an async question an earlier turn left open. */
const OLDER_ASYNC_QUESTION = {
  id: "ma0",
  role: "assistant",
  model: "claude-sonnet-5",
  providerId: "claude-code",
  content: "",
  turnId: "turn-task-panel-0",
  startedAt: "2026-09-29T10:01:00.000Z",
  parts: [{
    type: "user_input", toolName: "AskUserQuestion", requestId: "preview-older-question", state: "input-requested", delivery: "async",
    questions: [{ question: "Should /users keep returning every row when no limit is sent?", header: "Default", options: [] }],
  }],
} as unknown as ChatMessage;

/** `older=question`: the live turn's own approval card. */
const LIVE_APPROVAL_PART = {
  type: "approval", toolName: "Bash", description: "Run the database migration", input: "bun run migrate",
  requestId: "preview-live-approval", state: "approval-requested",
} satisfies ChatMessage["parts"][number];

function agentRunMessages(): ChatMessage[] {
  const [user, live] = AGENT_RUN_MESSAGES;
  if (OLDER_QUESTION) {
    return [user!, OLDER_ASYNC_QUESTION, { ...live!, parts: [...live!.parts, LIVE_APPROVAL_PART] }];
  }
  if (params.has("attention") && params.get("pending") === "approval") {
    const first = { ...LIVE_APPROVAL_PART, requestId: "preview-first-approval", input: "bun run lint" };
    return [user!, { ...live!, parts: [...live!.parts, first, LIVE_APPROVAL_PART] }];
  }
  return AGENT_RUN_MESSAGES;
}

const AGENT_RUN_AGENT: TaskAgent = {
  assignmentId: "assignment-task-panel-1",
  agentConfigId: "implementer",
  agentName: "Implementer",
  agentContentHash: "preview",
  received: [{ sourceId: "implementer", kind: "agent", hash: "preview", included: true }],
  support: [
    { field: "instructions", level: "enforced" },
    { field: "permission", level: "enforced" },
  ],
  state: "started",
  providerId: "claude-code",
  model: "claude-sonnet-5",
  workspaceMode: "new-worktree",
  branch: "agent/implementer-users-pagination",
  detail: null,
  createdAt: "2026-09-29T10:00:00.000Z",
  updatedAt: "2026-09-29T10:00:20.000Z",
} as unknown as TaskAgent;

const AGENT_RUN_START = new Date(Date.now() - 22 * 60_000);
const at = (minutes: number) => new Date(AGENT_RUN_START.getTime() + minutes * 60_000).toISOString();

/** A real agent run from the request-to-PR starter, two stages in, so every surface reads it. */
function agentRunDetail(): AgentRunDetail {
  if (COMPLETED) {
    const fixtures = buildAgentRunFixtures(AGENT_RUN_START);
    const detail = params.has("singleStage") ? fixtures.ready : fixtures.repairedAfterReview;
    const report = detail.stages[0]?.report;
    if (report?.outcome === "complete") {
      report.summary += "\nThe invoice table still needs verification.\nKeyboard navigation was checked separately.\nSee the review below.";
    }
    return { ...detail, agentRun: { ...detail.agentRun, workspaceId: WORKSPACE_ID, leadTaskId: AGENT_RUN_TASK_ID } };
  }
  const working = params.get("run") === "automatic";
  const workflow = AUTOMATIC ? buildAgentRunWorkflow({
    agent: { name: "Implementer", permission: "auto" }, now: AGENT_RUN_START,
  }) : createWorkflowFromStarter(findWorkflowStarter("request-to-pr")!, {
    now: AGENT_RUN_START,
    id: "workflow_task_panel_preview",
  });
  const created = createAgentRun({
    id: "agent-run-task-panel-1",
    input: {
      workspaceId: WORKSPACE_ID,
      leadTaskId: AGENT_RUN_TASK_ID,
      workflow,
      ...(AUTOMATIC ? { origin: "agent" as const } : {}),
      assignment: "Add pagination to the /users API endpoint and open a PR.",
      consent: {
        checkIns: "plan-and-publishing",
        permissionMode: "guided",
        authorizedEffectStageIds: listExternalEffectStages(workflow).map((stage) => stage.id),
      },
    },
    repositoryPath: REPOSITORY_PATH,
    fingerprint: { providerId: "claude-code", model: "sonnet" },
    now: AGENT_RUN_START,
  });
  const record = (stageId: string, patch: Partial<AgentRunStageRecord>): AgentRunStageRecord => ({
    ...created.upserts[0]!,
    stageId,
    ...patch,
  });
  const [first, second] = workflow.stages;
  const resetsAt = new Date(Date.now() + 2 * 60 * 60_000).toISOString();
  return {
    agentRun: {
      ...created.agentRun,
      currentStageIndex: working ? 0 : 1,
      turnCount: 3,
      ...(USAGE_WAIT
        ? {
            state: "paused" as const,
            pauseReason: "usage-limit" as const,
            usageLimit: {
              turnId: "turn-task-panel-1",
              resetsAt,
              resumeAt: new Date(Date.parse(resetsAt) + 60_000).toISOString(),
              accountProfileId: "work-account",
              fingerprint: { providerId: "claude-code" as const, model: "sonnet" },
            },
          }
        : {}),
    },
    stages: working ? [record(first!.id, { status: "running", startedAt: at(0) })] : [
      record(first!.id, {
        status: "completed",
        startedAt: at(0),
        endedAt: at(3),
        reportRevision: 1,
        report: {
          outcome: "complete",
          summary: "Planned the pagination change: a limit and offset pair on the users router.",
          decisions: [{ decision: "Offset pagination", reason: "The client already sends page numbers." }],
          evidence: [{ label: "Typecheck", kind: "check", command: "bun run typecheck" }],
          artifacts: [],
          acceptanceCriteria: [
            ...(AUTOMATIC && first?.kind === "ai" ? [{ text: first.doneWhen, status: "met" as const }] : []),
            { text: "/users accepts limit and offset", status: "met" },
            { text: "The default page size is documented", status: "unverified" },
          ],
          reportedAt: at(3),
          turnId: "turn-1",
        },
      }),
      record(second!.id, {
        status: "running",
        startedAt: at(4),
        ...(BLOCKED_EVIDENCE ? {
          status: "blocked" as const,
          blockReason: "agent-blocked" as const,
          detail: "Restore access to the package registry.",
          reportRevision: 1,
          report: {
            outcome: "blocked" as const,
            kind: "external" as const,
            missing: "Restore access to the package registry.",
            evidence: "The package registry returned HTTP 503 for @example/request-validation-and-pagination-integration-test-fixtures.",
            reportedAt: at(6),
            turnId: "turn-2",
          },
        } : {}),
      }),
    ],
    events: [],
    report: null,
  };
}

/** A live turn with one running subagent, so Activity has rows and Team has a count. */
function liveTurnActivity(now: number, pending: string | null) {
  const turnId = "turn-task-panel-1";
  const graph = createWorkGraph({ turnId, providerId: "claude-code", startedAt: now - 95_000 });
  const explorerKey = providerAgentNodeKey("claude-code", "explore-1");
  const explorer: AgentNode = {
    key: explorerKey,
    identitySource: "provider",
    agentId: "explore-1",
    parentKey: graph.rootKey,
    label: "Explore the users router",
    badge: "Explore",
    status: "running",
    startedAt: now - 40_000,
    updatedAt: now,
    progress: ["Reading server/users.ts"],
  };
  // `stuck=1`: an in-turn subagent waiting on an approval it raised, and one
  // that failed, which only its calling turn may retry.
  const plannerKey = providerAgentNodeKey("claude-code", "plan-1");
  const checkerKey = providerAgentNodeKey("claude-code", "check-1");
  const stuckNodes: AgentNode[] = STUCK
    ? [
        {
          key: plannerKey,
          identitySource: "provider",
          agentId: "plan-1",
          parentKey: graph.rootKey,
          label: "Plan the users rollout",
          badge: "Plan",
          status: "running",
          startedAt: now - 70_000,
          updatedAt: now - 20_000,
          progress: [],
        },
        {
          key: checkerKey,
          identitySource: "provider",
          agentId: "check-1",
          parentKey: graph.rootKey,
          label: "Check the users index",
          badge: "Explore",
          status: "failed",
          startedAt: now - 80_000,
          updatedAt: now - 60_000,
          completedAt: now - 60_000,
          progress: [],
          reason: "The index file could not be read.",
        },
      ]
    : [];
  const workGraph: WorkGraph = {
    ...graph,
    updatedAt: now,
    nodesByKey: {
      ...graph.nodesByKey,
      [explorerKey]: explorer,
      ...Object.fromEntries(stuckNodes.map((node) => [node.key, node])),
    },
    orderedNodeKeys: [...graph.orderedNodeKeys, explorerKey, ...stuckNodes.map((node) => node.key)],
    interactionsById: STUCK
      ? {
          "approval:preview-plan": {
            id: "approval:preview-plan",
            nodeKey: plannerKey,
            kind: "approval",
            title: "Write docs/rollout.md",
            raisedAt: now - 20_000,
          },
        }
      : graph.interactionsById,
  };
  const item = (
    id: string,
    status: "completed" | "running",
    title: string,
    detail: string,
    toolName: string,
    startedAgo: number,
  ) => ({
    id,
    kind: "tool" as const,
    status,
    title,
    detail,
    toolName,
    toolUseId: id,
    progressMessages: [],
    startedAt: now - startedAgo,
    updatedAt: status === "running" ? now : now - startedAgo + 1_500,
    elapsedSeconds: status === "running" ? Math.round(startedAgo / 1000) : 1,
  });
  return {
    turnId,
    providerId: "claude-code" as const,
    backgroundTasks: params.has("background") ? backgroundTaskRows(now) : undefined,
    startedAt: now - 95_000,
    lastEventAt: now,
    stalledAt: null,
    pendingInteraction: pending === "approval" || pending === "user_input" ? pending : null,
    workGraph,
    workItemsById: {
      "tool-1": item("tool-1", "completed", "Read file", "server/users.ts", "Read", 90_000),
      "tool-2": item("tool-2", "completed", "Edit file", "server/users.ts", "Edit", 60_000),
      "tool-3": item("tool-3", "running", "Run command", "bun test tests/users", "Bash", 12_000),
    },
    orderedWorkItemIds: ["tool-1", "tool-2", "tool-3"],
  };
}

function backgroundTaskRows(now: number): BackgroundTaskEvent[] {
  return [
    {
      type: "background_task", id: "a0000000-0000-4000-8000-000000000001", providerId: "claude-code",
      description: "Watch the build for updates", status: "unknown", confidence: "inferred",
      startedAt: now - 65_000, endedAt: now - 4_000, canStop: false, hasOutput: false,
    },
    {
      type: "background_task", id: "a0000000-0000-4000-8000-000000000002", providerId: "claude-code",
      description: "Check the generated client", status: "failed", confidence: "confirmed",
      startedAt: now - 60_000, endedAt: now - 8_000, canStop: false, hasOutput: true,
      finalOutput: { text: "ERROR: generated client is out of date", truncated: false },
    },
    {
      type: "background_task", id: "a0000000-0000-4000-8000-000000000003", providerId: "claude-code",
      description: "Run the users integration tests", status: "running", confidence: "confirmed",
      startedAt: now - 34_000, canStop: true, hasOutput: true,
    },
  ];
}

function stubBackgroundTaskOutput() {
  if (!params.has("background")) return;
  const host = window as unknown as { api?: Record<string, unknown> & { provider?: Record<string, unknown> } };
  let reads = 0;
  host.api = {
    ...host.api,
    provider: {
      ...host.api?.provider,
      backgroundTask: async ({ operation }: BackgroundTaskRequest) => {
        if (operation === "stop") return { ok: false };
        reads += 1;
        return { ok: true, output: {
          text: `Running users integration tests…\n${"users-pagination-".repeat(8)}\n${"✓ Request accepted\n".repeat(18)}Batch ${reads}\n`,
          truncated: true,
        } };
      },
    },
  };
}

/** A finished delegated review with a Markdown answer, for the Subagents list. */
const DELEGATED_REVIEW: DelegatedTaskSummary = {
  runId: "child-task:agent-run:review",
  stepId: "child-task:agent-run:review:turn",
  parentTaskId: AGENT_RUN_TASK_ID,
  delegationKey: "review-users-pagination",
  delegatedTaskId: "task-panel-preview-review",
  delegatedWorkspaceId: WORKSPACE_ID,
  delegatedTurnId: "turn-review-1",
  providerId: "codex",
  requestedModel: "gpt-5.5",
  lifecycle: "one-turn",
  phase: "completed",
  reason: null,
  attempt: 0,
  createdAt: "2026-09-29T10:02:00.000Z",
  updatedAt: "2026-09-29T10:05:00.000Z",
  completedAt: "2026-09-29T10:05:00.000Z",
  result: [
    "Reviewed the pagination change. **Approve with one fix.**",
    "",
    "- `limit` is clamped to 1–100; good.",
    "- `offset` is not validated: a negative value reaches the query.",
    "",
    "```ts",
    "const offset = Math.max(0, Number(req.query.offset ?? 0));",
    "```",
  ].join("\n"),
};

/** `stuck=1`: a child that asks the user a question and one that failed. */
const DELEGATED_ASKING: DelegatedTaskSummary = {
  ...DELEGATED_REVIEW,
  ...(SHARED ? { delegatedWorkspaceId: CHANGELOG_WORKSPACE_ID } : {}),
  runId: "child-task:agent-run:changelog",
  stepId: "child-task:agent-run:changelog:turn",
  delegationKey: "write-changelog-entry",
  delegatedTaskId: "task-panel-preview-changelog",
  delegatedTurnId: "turn-changelog-1",
  providerId: "claude-code",
  accountLabel: "System default",
  requestedModel: "claude-sonnet-5",
  phase: "running",
  createdAt: "2026-09-29T10:03:00.000Z",
  updatedAt: "2026-09-29T10:04:00.000Z",
  completedAt: null,
  result: undefined,
};
const DELEGATED_FAILED: DelegatedTaskSummary = {
  ...DELEGATED_REVIEW,
  ...(SHARED ? { delegatedWorkspaceId: MIGRATE_WORKSPACE_ID } : {}),
  runId: "child-task:agent-run:migrate",
  stepId: "child-task:agent-run:migrate:turn",
  delegationKey: "migrate-users-table",
  delegatedTaskId: "task-panel-preview-migrate",
  delegatedTurnId: "turn-migrate-1",
  phase: "failed",
  reason: "The migration test failed: users.offset is NOT NULL.",
  createdAt: "2026-09-29T10:01:00.000Z",
  updatedAt: "2026-09-29T10:02:30.000Z",
  completedAt: "2026-09-29T10:02:30.000Z",
  result: undefined,
};

/**
 * The browser dev bridge has no delegation ledger; list the delegated review
 * the way the desktop bridge would. Left alone when a real ledger exists.
 */
function stubDelegatedTasks() {
  const host = window as unknown as {
    api?: Record<string, unknown> & { runs?: Record<string, unknown> };
  };
  if (host.api?.runs?.listDelegatedTasks) return;
  host.api = {
    ...host.api,
    runs: {
      ...host.api?.runs,
      listDelegatedTasks: async (args: { parentTaskId: string }) =>
        args.parentTaskId === AGENT_RUN_TASK_ID
          ? STUCK ? [DELEGATED_REVIEW, DELEGATED_ASKING, DELEGATED_FAILED] : [DELEGATED_REVIEW]
          : [],
      // Accepted without a ledger (`retry=refuse` refuses it); each call is
      // kept on the window for the e2e.
      retryDelegatedTask: async (args: { delegationKey: string; prompt: string }) => {
        const calls = ((window as unknown as { __staveSubagentRetries?: unknown[] }).__staveSubagentRetries ??= []);
        calls.push({ delegationKey: args.delegationKey, prompt: args.prompt });
        return params.get("retry") === "refuse"
          ? { accepted: false, duplicate: false, reason: "invalid-state", message: null, child: null }
          : { accepted: true, duplicate: false, reason: null, message: null, child: null };
      },
    },
  };
}

/**
 * `shared=*`: each child worktree's changes since it left the default
 * branch, as the change-list read returns them, and each file's two sides.
 */
const PREVIEW_BASE = "3f2a9c1d0b8e7f6a5c4d3e2f1a0b9c8d7e6f5a4b";
const PREVIEW_HEAD = "9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d";
function stubWorktreeChanges() {
  if (!SHARED) return;
  const host = window as unknown as { api?: Record<string, unknown> & { sourceControl?: Record<string, unknown> }; __staveReviewDiffCalls?: unknown[] };
  const calls: unknown[] = [];
  host.__staveReviewDiffCalls = calls;
  const filesByPath: Record<string, Array<{ path: string; status: string; additions: number; deletions: number; untracked?: boolean }>> = {
    "/tmp/task-panel-preview-changelog": [
      { path: "CHANGELOG.md", status: "M", additions: 3, deletions: 0 },
      { path: "server/users.ts", status: "M", additions: 4, deletions: 1 },
      { path: "tests/users.test.ts", status: "M", additions: 6, deletions: 0 },
    ],
    "/tmp/task-panel-preview-migrate": SHARED === "none"
      ? [{ path: "db/migrations/003_users_offset.sql", status: "A", additions: 5, deletions: 0, untracked: true }]
      : [
          { path: "db/migrations/003_users_offset.sql", status: "A", additions: 5, deletions: 0, untracked: true },
          { path: "server/users.ts", status: "M", additions: 2, deletions: 2 },
          { path: "tests/users.test.ts", status: "M", additions: 1, deletions: 0 },
        ],
  };
  host.api = {
    ...host.api,
    sourceControl: {
      ...host.api?.sourceControl,
      getReviewDiff: async (args: { cwd: string; base: { kind: string; sha?: string } }) => {
        calls.push({ cwd: args.cwd, base: args.base.kind });
        const files = filesByPath[args.cwd];
        return files
          ? { ok: true, baseSha: PREVIEW_BASE, baseRef: "origin/main", headSha: PREVIEW_HEAD, files, stderr: "" }
          : { ok: false, baseSha: null, baseRef: null, headSha: null, files: [], stderr: "fatal: not a git repository" };
      },
      getReviewFileDiff: async (args: { cwd: string; baseSha: string; path: string; untracked?: boolean }) => {
        calls.push({ cwd: args.cwd, file: args.path, baseSha: args.baseSha, ...(args.untracked ? { untracked: true } : {}) });
        return {
          ok: true,
          oldContent: `// ${args.path} at the base\n`,
          newContent: `// ${args.path} in the worktree\nexport const offset = 0;\n`,
          stderr: "",
        };
      },
    },
  };
}

function seedResultReviews() {
  let rows: unknown[] = [];
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(RESULT_REVIEW_STORAGE_KEY) ?? "[]");
    if (Array.isArray(parsed)) rows = parsed;
  } catch {
    rows = [];
  }
  const others = rows.filter(
    (row) => !(typeof row === "object" && row !== null && (row as { workspaceId?: unknown }).workspaceId === WORKSPACE_ID),
  );
  window.localStorage.setItem(RESULT_REVIEW_STORAGE_KEY, JSON.stringify([...others, ...PLAIN_RESULTS]));
}

function seedStores(args: { task: string; pending: string | null; placement: string | null }) {
  const now = Date.now();
  const activeTaskId = args.task === "agent-run" ? AGENT_RUN_TASK_ID : args.task === "new" ? NEW_TASK_ID : PLAIN_TASK_ID;
  const store = useAppStore.getState();
  seedResultReviews();
  stubDelegatedTasks();
  stubWorktreeChanges();
  stubTurnHistory({ plainTaskId: PLAIN_TASK_ID, messages: PLAIN_MESSAGES });
  stubTaskHandoff();
  stubBackgroundTaskOutput();
  useAppStore.setState({
    repositoryPath: REPOSITORY_PATH,
    repositoryName: "preview-repo",
    defaultBranch: "main",
    activeWorkspaceId: WORKSPACE_ID,
    activeTaskId,
    ...(params.has("attention") ? { hasHydratedWorkspaces: true, activeSurface: { kind: "task", taskId: activeTaskId } } : {}),
    // Named like a real worktree, so the panel's caption reads as it does in the app.
    workspaces: [{ id: WORKSPACE_ID, name: AUTOMATIC ? "users-api" : "sidebar-spacing", updatedAt: "2026-09-29T09:04:00.000Z" }],
    workspaceBranchById: { [WORKSPACE_ID]: "feat/sidebar-spacing" },
    workspaceDefaultById: { [WORKSPACE_ID]: false },
    workspacePathById: {
      [WORKSPACE_ID]: REPOSITORY_PATH,
      ...(SHARED ? { [CHANGELOG_WORKSPACE_ID]: "/tmp/task-panel-preview-changelog" } : {}),
      ...(SHARED && SHARED !== "missing" ? { [MIGRATE_WORKSPACE_ID]: "/tmp/task-panel-preview-migrate" } : {}),
    },
    // Known files, so inline code in answers stays code unless it names one.
    repositoryFiles: [
      SIDEBAR_DIFF.filePath,
      STYLES_DIFF.filePath,
      "src/components/settings/SidebarRow.tsx",
      "server/users.ts",
    ],
    taskWorkspaceIdById: { [PLAIN_TASK_ID]: WORKSPACE_ID, [AGENT_RUN_TASK_ID]: WORKSPACE_ID, [NEW_TASK_ID]: WORKSPACE_ID },
    tasks: [
      {
        id: NEW_TASK_ID,
        title: "Untitled task",
        provider: "claude-code",
        updatedAt: "2026-09-29T11:00:00.000Z",
        unread: false,
        controlMode: "interactive",
        controlOwner: "stave",
      },
      {
        id: PLAIN_TASK_ID,
        title: "Tighten settings sidebar spacing",
        provider: "claude-code",
        updatedAt: "2026-09-29T09:04:00.000Z",
        unread: false,
        controlMode: "interactive",
        controlOwner: "stave",
      },
      {
        id: AGENT_RUN_TASK_ID,
        title: "Add pagination to /users",
        provider: "claude-code",
        updatedAt: "2026-09-29T10:06:00.000Z",
        unread: false,
        controlMode: "interactive",
        controlOwner: "stave",
      },
    ],
    messagesByTask: {
      [PLAIN_TASK_ID]: [
        ...(RESTORED ? PLAIN_MESSAGES.filter((message) => message.turnId !== "turn-plain-1" && message.id !== "u1") : PLAIN_MESSAGES),
        ...(params.get("proposal") === "1" ? [PREVIEW_HANDOFF_PROPOSAL] : []),
        ...(params.get("record") === "empty" ? [PREVIEW_ANSWERED_APPROVAL] : []),
      ],
      [AGENT_RUN_TASK_ID]: agentRunMessages(),
    },
    // The whole history is resident, so "Show the turn" reads it from here.
    messageCountByTask: {
      [PLAIN_TASK_ID]: PLAIN_MESSAGES.length,
      [AGENT_RUN_TASK_ID]: AGENT_RUN_MESSAGES.length,
    },
    activeTurnIdsByTask: COMPLETED || USAGE_WAIT || BLOCKED_EVIDENCE ? {} : { [AGENT_RUN_TASK_ID]: "turn-task-panel-1" },
    providerTurnActivityByTask: COMPLETED || USAGE_WAIT || BLOCKED_EVIDENCE
      ? {}
      : { [AGENT_RUN_TASK_ID]: liveTurnActivity(now, OLDER_QUESTION ? "approval" : args.pending) },
    turnVerificationByWorkspace: {
      [WORKSPACE_ID]: {
        workspaceId: WORKSPACE_ID,
        taskId: PLAIN_TASK_ID,
        status: "pass",
        totalEntries: 3,
        executedEntries: 3,
        failures: [],
        completedAt: Date.parse("2026-09-29T09:03:30.000Z"),
      },
    },
    workspacePrInfoById: { [WORKSPACE_ID]: PLAIN_PR_INFO },
    // The asking child's open question, which is how a parent learns it waits.
    notifications: STUCK
      ? [{
          id: "preview-changelog-question", kind: "task.user_input_requested", title: "", body: "",
          repositoryPath: REPOSITORY_PATH, repositoryName: "preview-repo", workspaceId: WORKSPACE_ID, workspaceName: "sidebar-spacing",
          taskId: DELEGATED_ASKING.delegatedTaskId, taskTitle: null, turnId: null, providerId: "claude-code", action: null,
          payload: {}, createdAt: "2026-09-29T10:04:00.000Z", readAt: null, resolvedAt: null,
        }]
      : store.notifications,
    layout: {
      ...store.layout,
      sidebarOverlayVisible: true,
      sidebarOverlayTab: "task",
    },
    settings: {
      ...store.settings,
      turnActivityPlacement: args.placement === "docked" ? "docked" : "panel",
    },
  } as never);

  useAgentAssignmentsStore.setState({
    byTaskId: { [AGENT_RUN_TASK_ID]: AGENT_RUN_AGENT },
    loaded: true,
  });

  if (params.has("attention")) {
    const state = useAppStore.getState();
    useBridgeAttentionStore.setState({ snapshot: {
      ...EMPTY_BRIDGE_ATTENTION,
      ...buildBridgeAttentionProjection({
        notifications: [],
        prWorkspaces: [],
        liveWorkspaces: [{
          repositoryPath: REPOSITORY_PATH, repositoryName: "preview-repo",
          workspaceId: WORKSPACE_ID, workspaceName: "sidebar-spacing",
          tasks: state.tasks, messagesByTask: state.messagesByTask,
          activeTurnIdsByTask: state.activeTurnIdsByTask, providerTurnActivityByTask: state.providerTurnActivityByTask,
        }],
      }),
    } });
  }

  const detail = agentRunDetail();
  if (params.has("runHistory")) {
    const host = window as unknown as { api?: Record<string, unknown> };
    const earlier = {
      ...detail.agentRun, id: "earlier-pagination", assignment: "Investigate pagination options",
      state: "stopped", createdAt: "2026-08-07T10:00:00.000Z",
    };
    host.api = { ...host.api, agentRuns: {
      list: async ({ offset = 0 }: { offset?: number } = {}) => offset === 0
        ? { ok: true, agentRuns: [detail.agentRun], nextOffset: 200 }
        : ({ ok: true, nextOffset: null, agentRuns: [
        earlier,
        { ...earlier, id: "wrong-task", leadTaskId: PLAIN_TASK_ID, assignment: "Different task" },
        { ...earlier, id: "wrong-workspace", workspaceId: "other", assignment: "Different workspace" },
      ] }),
      get: async ({ agentRunId }: { agentRunId: string }) => ({
        ok: true, agentRun: agentRunId === earlier.id ? { ...detail, agentRun: earlier } : null,
      }),
    } };
  }
  useAgentRunsStore.setState({
    workspaceId: WORKSPACE_ID,
    loadedWorkspaceId: WORKSPACE_ID,
    details: { [detail.agentRun.id]: detail },
    agentRunIdByTask: { [agentRunTaskKey(WORKSPACE_ID, AGENT_RUN_TASK_ID)]: detail.agentRun.id },
    agentRunIdsByTask: { [agentRunTaskKey(WORKSPACE_ID, AGENT_RUN_TASK_ID)]: [detail.agentRun.id] },
  } as never);

  useWakeUpsStore.setState({
    workspaceId: WORKSPACE_ID,
    byTask: AUTOMATIC ? {} : {
      [wakeUpTaskKey(WORKSPACE_ID, AGENT_RUN_TASK_ID)]: {
        wakeUp: {
          id: "wake-task-panel",
          workspaceId: WORKSPACE_ID,
          taskId: AGENT_RUN_TASK_ID,
          trigger: { kind: "schedule", schedule: { every: 1, unit: "hours" } },
        },
        summary: {
          wakeUpId: "wake-task-panel",
          taskId: AGENT_RUN_TASK_ID,
          triggerKind: "schedule",
          state: "paused",
          reason: "A run is running on this task. This wake-up resumes when the run ends.",
          nextRunAt: null,
          occurrenceCount: 3,
          skippedCount: 1,
        },
      },
    },
  } as never);
}

const SIDE_QUESTION = "What is it doing right now, and why the 8px gap?";

function sideThread(state: string | null): SideChatExchange[] | undefined {
  if (state === "thread") {
    const earlier = sideExchange("answered");
    const followUp: SideChatExchange = {
      id: "preview-side-2",
      question: "Will that change the keyboard order?",
      providerId: "claude-code",
      status: "asking",
    };
    return earlier ? [earlier, followUp] : [followUp];
  }
  const exchange = sideExchange(state);
  return exchange ? [exchange] : undefined;
}

function sideExchange(state: string | null): SideChatExchange | undefined {
  const base = { id: "preview-side", question: SIDE_QUESTION, providerId: "claude-code" as const };
  if (state === "asking") return { ...base, status: "asking" };
  if (state === "answered") {
    return {
      ...base,
      status: "answered",
      answer: [
        "It is tightening the settings sidebar. It has read `Sidebar.tsx`, changed the row gap from **12px to 8px**, and is now running the tests.",
        "",
        "The 8px gap matches the list padding the design tokens use, so rows line up with the section headers.",
      ].join("\n"),
    };
  }
  if (state === "failed") {
    return { ...base, status: "failed", reason: "error", detail: "Claude Side question failed: the account is signed out." };
  }
  return undefined;
}

export function TaskPanelPreview() {
  const theme = params.get("theme");
  const builtinTheme = BUILTIN_CUSTOM_THEMES.find((candidate) => candidate.id === theme) ?? null;
  const task = params.get("task") === "agent-run" ? "agent-run" : params.get("task") === "new" ? "new" : "plain";
  const requestedWidth = Number(params.get("panelWidth"));
  const panelWidth = Number.isFinite(requestedWidth) && requestedWidth > 0 ? requestedWidth : 320;
  const [seeded, setSeeded] = useState(false);
  // View on a subagent opens the Agent panel in the rail; the frame follows it.
  const railTab = useAppStore((state) => state.layout.sidebarOverlayTab);
  useLayoutEffect(() => {
    applyAppLocale(params.get("lang") ?? "en");
    if (params.has("background") || params.has("density")) applyUiDensity({ density: params.get("density") === "compact" ? "compact" : "regular" });
  }, []);
  useLayoutEffect(() => {
    applyThemeClass({ enabled: theme === "dark" || builtinTheme?.baseMode === "dark" });
    applyCustomTheme({ theme: builtinTheme });
  }, [theme, builtinTheme]);
  const side = params.get("side");
  const returning = params.get("return");
  useLayoutEffect(() => {
    seedStores({ task, pending: params.get("pending"), placement: params.get("placement") });
    if (returning) {
      const now = Date.now();
      useTaskReturnStore.setState({
        arrivalByTask: { [PLAIN_TASK_ID]: { at: new Date(now).toISOString(), leftAt: null, baseline: null } },
        collapsedByTask: returning === "collapsed" ? { [PLAIN_TASK_ID]: { at: new Date(now).toISOString(), collapsed: true } } : {},
      });
      const approval: BridgeAttentionItem = {
        id: "preview-return-need",
        kind: "approval",
        priority: 1,
        repositoryPath: REPOSITORY_PATH,
        repositoryName: "preview-repo",
        workspaceId: WORKSPACE_ID,
        workspaceName: "Default Workspace",
        taskId: PLAIN_TASK_ID,
        createdAt: new Date(now - 125 * 60_000).toISOString(),
        waitingSince: new Date(now - 125 * 60_000).toISOString(),
        source: "live",
        detail: "Run the sidebar tests",
      };
      useBridgeAttentionStore.setState({
        snapshot: { ...EMPTY_BRIDGE_ATTENTION, items: returning === "need" ? [approval] : [] },
      });
    }
    if (side) {
      useSideChatStore.setState({
        openTaskId: PLAIN_TASK_ID,
        draftByTask: { [PLAIN_TASK_ID]: side === "empty" ? "Why did it pick the 8px gap?" : "" },
        threadByTask: { [PLAIN_TASK_ID]: sideThread(side) },
      });
    }
    setSeeded(true);
  }, [task, side, returning]);
  if (params.has("attention")) {
    return (
      <main className={sx(styles.page)} style={{ width: panelWidth }}>
        {seeded ? <AttentionPane taskId={AGENT_RUN_TASK_ID} /> : null}
      </main>
    );
  }
  return (
    <main className={sx(styles.page)}>
      <p className={sx(styles.caption)}>
        Task panel · {task === "agent-run" ? "agent run task" : task === "new" ? "new task" : "direct task"} · {panelWidth}px
      </p>
      {seeded ? (
        <div className={sx(styles.row)}>
          {side || returning ? (
            <div className={sx(styles.conversation)} data-testid="side-chat-frame">
              {returning ? <ReturnSummaryCard taskId={PLAIN_TASK_ID} /> : null}
              {side ? <SideChatPanel taskId={PLAIN_TASK_ID} host="conversation" /> : null}
            </div>
          ) : null}
          <div
            className={sx(styles.frame, params.has("background") && styles.backgroundFrame)}
            style={{ width: panelWidth }}
            data-testid="task-panel-frame"
          >
            {railTab === "agent" ? (
              <RightRailPanelShell panelId="agent" ownHeader>
                <AgentProgressPanel />
              </RightRailPanelShell>
            ) : (
              <RightRailPanelShell panelId="task" ownHeader>
                <TaskPanel />
              </RightRailPanelShell>
            )}
          </div>
        </div>
      ) : null}
    </main>
  );
}

const styles = stylex.create({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: vars["--aui-space-12"],
    height: "100vh",
    padding: vars["--aui-space-16"],
    backgroundColor: vars["--aui-color-canvas"],
    color: vars["--aui-color-text"],
  },
  caption: {
    margin: 0,
    flex: "none",
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-caption"],
  },
  row: {
    display: "flex",
    flex: "1 1 auto",
    gap: vars["--aui-space-12"],
    minHeight: 0,
  },
  conversation: {
    backgroundColor: vars["--aui-color-canvas"],
    borderColor: vars["--aui-color-border"],
    borderRadius: vars["--aui-radius-panel"],
    borderStyle: "dashed",
    borderWidth: vars["--aui-border-width-hairline"],
    flex: "none",
    position: "relative",
    width: 560,
  },
  backgroundFrame: { flex: "0 1 auto", minWidth: 0 },
  frame: {
    flex: "1 1 auto",
    minHeight: 0,
    borderWidth: vars["--aui-border-width-hairline"],
    borderStyle: "solid",
    borderColor: vars["--aui-color-border"],
    borderRadius: vars["--aui-radius-panel"],
    overflow: "hidden",
  },
});
