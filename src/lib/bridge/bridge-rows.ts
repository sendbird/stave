import type { WorkState } from "@/components/aui/components/state-vocabulary";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import { awaitsUsageReset } from "@/lib/agent-runs/usage-limit";
import type { ResultReview } from "@/lib/reviews/result-review";
import type { UsageLimitPauseByTask } from "@/store/task-work-pause";
import type { BridgeAttentionItem } from "./attention-projection";
import { bridgeSearchMatches } from "./card-task-rows";
import { bridgeStatusToWorkState } from "./task-status";
import { isBridgeAnswerNeed, isBridgeTaskRowInFlight, type BridgeTaskRow } from "./task-rows";

export type BridgeFilter = "all" | "attention" | "progress" | "results" | "problems";
export interface BridgeRow {
  row: BridgeTaskRow;
  items: BridgeAttentionItem[];
  requests: BridgeAttentionItem[];
  result?: ResultReview;
  run?: AgentRunDetail;
  state: WorkState;
  waitingSince?: string;
  attention: boolean;
  progress: boolean;
  results: boolean;
  problems: boolean;
}

function key(scope: { repositoryPath: string; workspaceId: string }, taskId: string) {
  return JSON.stringify([scope.repositoryPath, scope.workspaceId, taskId]);
}

function isProblem(item: BridgeAttentionItem) {
  return item.kind === "run-failed" || item.kind === "agent-run-stuck" ||
    item.kind === "agent-run-blocked" || item.kind === "tars-blocked" ||
    (item.source === "pr" && item.kind !== "pr-ready-to-merge");
}

/** Workspace-only PRs never count as conversations or requests for an answer. */
export function bridgePrMatches(item: BridgeAttentionItem, filter: BridgeFilter, normalizedQuery: string) {
  return item.source === "pr" &&
    (filter === "all" || filter === "results" || ((filter === "problems" || filter === "progress") && isProblem(item))) &&
    bridgeSearchMatches([item.workspaceName, item.repositoryName, item.prUrl ?? ""], normalizedQuery);
}

/** One row per open conversation. The filters overlap; its overview mark does not. */
export function bridgeRows(args: {
  rows: readonly BridgeTaskRow[];
  items: readonly BridgeAttentionItem[];
  runs: Readonly<Record<string, AgentRunDetail>>;
  pauses: UsageLimitPauseByTask;
  results: readonly ResultReview[];
}) {
  const byTask = new Map<string, BridgeAttentionItem[]>();
  const byRun = new Map<string, AgentRunDetail>();
  const byResult = new Map<string, ResultReview>();
  for (const detail of Object.values(args.runs)) {
    const run = detail.agentRun;
    const id = key(run, run.leadTaskId);
    const current = byRun.get(id)?.agentRun;
    if (!current || run.createdAt > current.createdAt ||
      (run.createdAt === current.createdAt && run.id > current.id)) byRun.set(id, detail);
  }
  const owners = new Map<string, string | null>();
  for (const [id, detail] of byRun) {
    for (const stage of detail.stages) {
      const action = stage.facts?.action;
      if (action?.type !== "open-draft-pr" && action?.type !== "mark-pr-ready") continue;
      const scope = key(detail.agentRun, action.prUrl);
      owners.set(scope, owners.has(scope) && owners.get(scope) !== id ? null : id);
    }
  }
  for (const item of args.items) {
    // Workspace PRs have no task id. Link only an exact URL recorded by a single
    // current run in this workspace. Never attach by title, branch or PR number alone.
    const id = item.taskId ? key(item, item.taskId) : item.source === "pr" && item.prUrl
      ? owners.get(key(item, item.prUrl)) : undefined;
    if (!id) continue;
    const list = byTask.get(id) ?? [];
    list.push(item);
    byTask.set(id, list);
  }
  for (const result of args.results) byResult.set(key(result, result.taskId), result);

  return args.rows.map((row): BridgeRow => {
    const items = byTask.get(row.key) ?? [];
    const requests = items.filter(isBridgeAnswerNeed);
    const result = byResult.get(row.key) ?? items.find((item) => item.resultReview)?.resultReview;
    const run = byRun.get(row.key);
    const pause = args.pauses[row.task.id];
    const hasLimit = pause?.workspaceId === row.workspaceId;
    const paused = run?.agentRun.state === "paused" && run.agentRun.pauseReason !== "taken-over";
    const auto = (hasLimit && pause.autoResumeAt != null) ||
      (paused && run.agentRun.pauseReason === "usage-limit" && awaitsUsageReset(run.agentRun));
    const missingReset = !auto && (hasLimit || (paused && run.agentRun.pauseReason === "usage-limit"));
    const attention = missingReset || items.some((item) => item.agentRunRecoveryAvailable || item.kind === "tars-blocked") || requests.length > 0 || row.status === "waiting-input" || row.status === "waiting-approval";
    const failed = row.status === "error" || items.some((item) => item.kind === "run-failed");
    const problems = missingReset || failed || items.some(isProblem);
    const results = (result ? !result.markedReviewedAt : items.some((item) => item.kind === "result-ready"))
      || items.some((item) => item.source === "pr");
    const running = isBridgeTaskRowInFlight(row) ||
      (run?.agentRun.state === "running" && !attention && !problems);
    const progress = running || paused || hasLimit || problems || items.some((item) => item.kind === "turn-stalled");
    const waitingSince = requests.flatMap((item) => item.waitingSince ? [item.waitingSince] : []).sort()[0];
    const state = attention
      ? requests[0]?.kind === "approval" || row.status === "waiting-approval" ? "approval" : "needs-you"
      : failed ? "failed" : problems ? "halted" : running ? "working" : results ? "ready" :
        auto ? "waiting" : paused || hasLimit ? "paused" : bridgeStatusToWorkState(row.status);
    return { row, items, requests, result, run, state, waitingSince, attention, progress, results, problems };
  }).sort((a, b) => Number(b.attention) - Number(a.attention) ||
    Number(b.problems) - Number(a.problems) ||
    (a.waitingSince ?? "~").localeCompare(b.waitingSince ?? "~"));
}

/** Signals can predate the creation of a task or arrive while its shell is loading.
 * Keep them selectable without inventing a task to send a message to. */
export function bridgeSignals(entries: readonly BridgeRow[], items: readonly BridgeAttentionItem[]) {
  const linked = new Set(entries.flatMap((entry) => entry.items.map((item) => item.id)));
  const groups = new Map<string, BridgeAttentionItem[]>();
  for (const item of items) {
    if (linked.has(item.id)) continue;
    const id = key(item, item.taskId ? "task:" + item.taskId :
      item.tarsResponsibilityId ? "tars:" + item.tarsResponsibilityId : "signal:" + item.id);
    const group = groups.get(id) ?? [];
    group.push(item);
    groups.set(id, group);
  }
  return Array.from(groups, ([id, group]) => {
    const problems = group.some(isProblem);
    const attention = group.some((item) => isBridgeAnswerNeed(item) || item.kind === "tars-blocked" || item.agentRunRecoveryAvailable);
    const results = group.some((item) => item.source === "pr" || item.kind === "result-ready" && !item.resultReview?.markedReviewedAt);
    return { key: "signal:" + id, items: group, attention, problems, results,
      progress: problems || group.some((item) => item.kind === "turn-stalled") };
  });
}
