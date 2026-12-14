import type { AgentRunDetail } from "@/lib/agent-runs/api";
import type { TarsTrayAttentionInput } from "@/lib/tars/tray-model";
import type { TarsBatchRecord } from "@/lib/tars/batch";
import type { TarsPublication } from "@/lib/tars/publication";
import type { TarsPendingDecision, TarsResponsibility } from "@/lib/tars/types";

/** What the tray fixtures hold that the card cases add to. */
interface TarsCardCaseTarget {
  responsibilities: TarsResponsibility[];
  pendingDecisions: TarsPendingDecision[];
  attentionItems: TarsTrayAttentionInput[];
  runs: Record<string, AgentRunDetail>;
}

/** The ids of the work `cardStates=true` adds, one per case. */
export const TARS_CARD_CASE_IDS = { hold: "card-hold", helper: "card-helper", signals: "card-signals", question: "card-question", preparing: "card-preparing" } as const;

/**
 * `cardStates=true`: five more pieces of work, one per state rule a work card
 * has to get right beyond the plain lanes:
 *
 * - `card-hold`: its run waits for a usage reset with a known time (on hold);
 * - `card-helper`: it waits on a helper, whose task holds an approval in
 *   another workspace (the card opens that task, not the work's own);
 * - `card-signals`: it runs while Bridge lists a pull request ready to merge
 *   and a quiet turn for its task (review rows; it still reads as working);
 * - `card-question`: its result waits for a check and Tars asks a question
 *   about it (the question is answered first);
 * - `card-preparing`: its workspace is still being prepared, so its task is
 *   named but does not exist yet (no action).
 *
 * Times count from `start`. Call it after the fixtures' running fix exists:
 * the runs here are copies of that fix's run.
 */
export function addTarsCardCases(target: TarsCardCaseTarget, start: Date, korean: boolean) {
  const at = (minutes: number) => new Date(start.getTime() + minutes * 60_000).toISOString();
  const base = target.responsibilities.find((row) => row.id === "billing")!;
  const baseRun = target.runs[base.agentRunId!]!;
  const work = (id: string, title: string, patch: Partial<TarsResponsibility>): TarsResponsibility => ({ ...base, id, requestId: `request-${id}`, title, agentId: null,
    branchName: undefined, workspaceId: base.workspaceId, executionWorkspaceId: `exec-${id}`, taskId: `task-${id}`, agentRunId: null, revision: 1, createdAt: at(10), updatedAt: at(10), ...patch });
  const runOf = (row: TarsResponsibility, patch: Partial<AgentRunDetail["agentRun"]>): AgentRunDetail => {
    const run = structuredClone(baseRun);
    run.agentRun = { ...run.agentRun, id: row.agentRunId!, leadTaskId: row.taskId!, workspaceId: row.executionWorkspaceId!, ...patch };
    for (const stage of run.stages) stage.agentRunId = row.agentRunId!;
    run.events = [];
    return run;
  };

  const hold = work(TARS_CARD_CASE_IDS.hold, "Refresh the pricing page copy", { state: "waiting", agentRunId: "run-card-hold", detail: "usage-limit", detailCode: "runPaused", detailParams: { reason: "usage-limit" } });
  target.runs[hold.agentRunId!] = runOf(hold, { state: "paused", pauseReason: "usage-limit",
    usageLimit: { turnId: "card-hold-turn", resetsAt: at(180), resumeAt: at(181), accountProfileId: "preview-account", fingerprint: baseRun.agentRun.fingerprint } });

  const helper = work(TARS_CARD_CASE_IDS.helper, "Migrate the invoices table", { state: "waiting", detail: "A helper task is waiting for your input or approval.", detailCode: "waitingForUser",
    waitingTaskId: "task-card-helper-child" });
  target.attentionItems.push({ id: "interaction:approval:exec-card-helper-child:task-card-helper-child:request-1", kind: "approval", taskId: helper.waitingTaskId,
    workspaceId: "exec-card-helper-child", detail: "Bash: bun run db:migrate --target invoices" });

  const signals = work(TARS_CARD_CASE_IDS.signals, "Tidy the export logs", { agentRunId: "run-card-signals" });
  target.runs[signals.agentRunId!] = runOf(signals, {});
  target.attentionItems.push(
    { id: `pr:pr-ready-to-merge:${signals.executionWorkspaceId}`, kind: "pr-ready-to-merge", taskId: signals.taskId!, workspaceId: signals.executionWorkspaceId! },
    { id: `turn:turn-stalled:${signals.executionWorkspaceId}:${signals.taskId}:turn-1`, kind: "turn-stalled", taskId: signals.taskId!, workspaceId: signals.executionWorkspaceId! });

  const question = work(TARS_CARD_CASE_IDS.question, "Show the saved card first at checkout", { state: "resultReady", completionGoal: "confirmation", revision: 2 });
  target.pendingDecisions.push({ kind: "ask", responsibilityId: question.id, messageId: "message-card-question", actionIndex: 0, operation: null, expectedRevision: question.revision,
    proposedAt: at(12), question: korean ? "모바일에서도 저장된 카드를 맨 앞에 둘까요?" : "Should the saved card stay first on mobile too?", optionCount: 2 });

  const preparing = work(TARS_CARD_CASE_IDS.preparing, "Add retries to the webhook sender", { state: "preparing", taskId: "tars-card-preparing", executionWorkspaceId: null });

  target.responsibilities.push(hold, helper, signals, question, preparing);
}

/** The ids of the work `mergeArchive=true` adds. */
export const TARS_MERGE_ARCHIVE_CASE_IDS = { archived: "merge-archived", kept: "merge-kept" } as const;

/**
 * `mergeArchive=true`: two pieces of work whose pull request merged.
 *
 * - `merge-archived`: Tars archived its execution workspace after the merge;
 *   the returned record is what the conversation shows for it, with Restore.
 * - `merge-kept`: the workspace still holds changed files, so it was kept and
 *   the card says why.
 *
 * Returns the cleanup record of the archive, for the preview's batch bridge.
 */
export function addTarsMergeArchiveCases(target: Pick<TarsCardCaseTarget, "responsibilities">, start: Date): TarsBatchRecord {
  const at = (minutes: number) => new Date(start.getTime() + minutes * 60_000).toISOString();
  const base = target.responsibilities.find((row) => row.id === "billing")!;
  const merged = (id: string, title: string, number: number, commit: string, mergeArchive: NonNullable<TarsResponsibility["mergeArchive"]>): TarsResponsibility => {
    const publication: TarsPublication = { agentRunId: `run-${id}`, state: "opened", failedStep: null, commit, branch: `tars/${id}`, base: "main", commitMessage: `fix: ${title.toLowerCase()}`,
      title, url: `https://github.com/example/web/pull/${number}`, number, error: null, reason: null, updatedAt: at(20),
      watch: { startedAt: at(12), nextAt: at(20), polls: 3, stopped: "merged", fixRounds: 0 } };
    return { ...base, id, requestId: `request-${id}`, title, agentId: null, branchName: `tars/${id}`, state: "completed", completionGoal: "merge", detail: null, detailCode: undefined,
      executionWorkspaceId: `exec-${id}`, taskId: `task-${id}`, agentRunId: `run-${id}`, resultVerifiedRunId: `run-${id}`, revision: 6, createdAt: at(8), updatedAt: at(21), publication, mergeArchive };
  };
  const archived = merged(TARS_MERGE_ARCHIVE_CASE_IDS.archived, "Trim the invoice export columns", 31, "4c1f0a9d2e3b5a6978877665544332211aabbccd",
    { state: "archived", commit: "4c1f0a9d2e3b5a6978877665544332211aabbccd", attempts: 1, reason: null, updatedAt: at(21) });
  const kept = merged(TARS_MERGE_ARCHIVE_CASE_IDS.kept, "Cache the currency rates", 32, "9b2e7d1c3fa4b5a6978877665544332211aabbcc",
    { state: "kept", commit: "9b2e7d1c3fa4b5a6978877665544332211aabbcc", attempts: 1, reason: "changedFiles", updatedAt: at(22) });
  target.responsibilities.push(archived, kept);
  return { id: `merge-archive:${archived.id}:${archived.mergeArchive!.commit}`, origin: "mergeArchive", state: "applied", createdAt: at(21),
    action: { kind: "cleanup", scope: { kind: "ids", ids: [archived.id] }, deleteBranches: false, permanentlyDeleteArchived: false },
    items: [{ responsibilityId: archived.id, revision: archived.revision, workspaceId: archived.executionWorkspaceId, name: archived.title, repositoryPath: archived.repositoryPath,
      bytes: null, reason: null, action: "archive", status: "applied" }] };
}
