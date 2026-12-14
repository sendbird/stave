import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";
import { currentStageRecord } from "@/lib/agent-runs/domain";
import { canRecoverBlockedAgentRun } from "@/lib/bridge/agent-run-attention";
import { loadBridgeTask } from "@/lib/bridge/interaction-load";
import { getWorkspaceSessionForState } from "@/store/workspace-runtime-state";
import type { BridgeRow } from "@/lib/bridge/bridge-rows";
import { useAgentRunsStore } from "@/store/agent-runs-store";
import { useAppStore } from "@/store/app.store";
import { useBridgeAgentRunsStore } from "@/store/bridge-agent-runs-store";

export function BridgeRecovery({ conversation }: { conversation: BridgeRow }) {
  const { t } = useTranslation(["agentRuns", "bridge"]);
  const { row, run: detail } = conversation;
  const pause = useAppStore(state => state.usageLimitPauseByTask[row.task.id]);
  const run = detail?.agentRun;
  const pending = useAgentRunsStore(state => Boolean(run && state.pendingByAgentRun[run.id]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const sending = useRef(false);
  const recover = detail && canRecoverBlockedAgentRun(detail);
  const local = useAppStore(state => state.repositoryPath === row.repositoryPath);
  const pausedTask = local && pause?.workspaceId === row.workspaceId;
  if (!recover && !pausedTask) return null;
  const changed = t("bridge:bridge.changed");
  const submit = async () => {
    if (sending.current || pending) return;
    sending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      if (recover && run) {
        const runs = useBridgeAgentRunsStore.getState();
        if (runs.details[run.id] !== detail) return setError(changed);
        const { runCommand } = useAgentRunsStore.getState();
        const stage = currentStageRecord(detail);
        const result = run.state === "running"
          ? await runCommand("retryStage", { agentRunId: run.id, stageId: stage.stageId, attempt: stage.attempt })
          : await runCommand(run.pauseReason === "runtime-changed" ? "acceptRuntime" : "resume", { agentRunId: run.id });
        if (!result.ok && result.message) setError(result.message);
        await runs.refresh(run.id);
      } else {
        // The composer normally starts with a loaded session. Bridge can
        // show a persisted pause before its workspace has ever been opened.
        const taskId = row.task.id;
        await loadBridgeTask({ repositoryPath: row.repositoryPath, workspaceId: row.workspaceId, taskId });
        const state = useAppStore.getState();
        const session = getWorkspaceSessionForState({ state, workspaceId: row.workspaceId });
        if (!pause || state.repositoryPath !== row.repositoryPath || state.usageLimitPauseByTask[taskId] !== pause ||
            !session?.tasks.some(task => task.id === taskId && !task.archivedAt) ||
            session.activeTurnIdsByTask[taskId] || !session.messagesByTask[taskId]) return setError(changed);
        await state.resumePausedTaskWork({ taskId: row.task.id });
      }
    } catch {
      setError(changed);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  const runtime = recover && run?.pauseReason === "runtime-changed";
  return <>
    {runtime && <span>{run.reasonDetail ?? t("agentRuns:agentRunPanel.legacyWorkflowRunDetailView4")}</span>}
    <Button size="sm" variant="outline" disabled={busy || pending} onClick={() => void submit()}>
      {runtime ? t("agentRuns:agentRunPanel.legacyWorkflowRunDetailView5")
        : recover && run?.state === "running" ? t("agentRuns:stageCard.stageCard2")
        : run?.pauseReason === "wait-expired" ? t("agentRuns:eventWait.resume")
        : run?.pauseReason === "limit-reached" ? t("agentRuns:limit.resume")
        : t("agentRuns:usageLimit.resumeNow")}
    </Button>
    {error && <span role="alert">{error}</span>}
  </>;
}
