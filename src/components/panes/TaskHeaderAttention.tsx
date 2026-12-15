import { useMemo } from "react";
import * as stylex from "@stylexjs/stylex";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/aui/components/Button";
import { StateMark } from "@/components/aui/components/StateMark";
import type { WorkState } from "@/components/aui/components/state-vocabulary";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { useTranslation } from "@/i18n";
import { deriveTaskHeaderAttention } from "@/lib/attention/task-header-attention";
import type { TaskAttentionState } from "@/lib/attention/derive-task-attention";
import { collectBridgeLiveAttentionItems } from "@/lib/bridge/attention-projection";
import { activeAgentRunAttentionKind, isSupervisedTaskTurn } from "@/lib/bridge/agent-run-attention";
import { useAppStore } from "@/store/app.store";
import { useBridgeAttention } from "@/store/bridge-attention-store";
import { useTaskAgentRun } from "@/store/agent-runs-store";

/** Each attention state as a work state, drawn with the shared mark and its word. */
const presentation = {
  "needs-you": { key: "taskAttention.needsYou", state: "needs-you" },
  problem: { key: "taskAttention.problem", state: "failed" },
  working: { key: "taskAttention.working", state: "working" },
  "done-unseen": { key: "taskAttention.doneUnseen", state: "ready" },
  idle: { key: "taskAttention.idle", state: "idle" },
} as const satisfies Record<TaskAttentionState, { key: string; state: WorkState }>;

export function TaskHeaderAttention({ taskId }: { taskId: string }) {
  const { t } = useTranslation("panes");
  const [workspaceId, task, messages, activeTurnId, activity, repositoryPath, notifications] = useAppStore(useShallow((state) => [
    state.activeWorkspaceId, state.tasks.find((entry) => entry.id === taskId), state.messagesByTask[taskId],
    state.activeTurnIdsByTask[taskId], state.providerTurnActivityByTask[taskId], state.repositoryPath, state.notifications,
  ] as const));
  const bridgeItems = useBridgeAttention((snapshot) => snapshot.items);
  const agentRun = useTaskAgentRun(workspaceId, taskId);
  const liveItems = useMemo(() => {
    if (!task) return [];
    const rows = collectBridgeLiveAttentionItems([{
      repositoryPath: repositoryPath ?? "", repositoryName: "", workspaceId, workspaceName: "",
      tasks: [task], messagesByTask: { [taskId]: messages ?? [] },
      activeTurnIdsByTask: { [taskId]: activeTurnId }, providerTurnActivityByTask: { [taskId]: activity },
    }]);
    return rows.filter((item) => item.kind !== "run-failed" || !item.turnId || !agentRun || !isSupervisedTaskTurn(agentRun, taskId, item.turnId));
  }, [task, taskId, messages, activity, activeTurnId, repositoryPath, workspaceId, agentRun]);
  const { attention, target } = useMemo(() => deriveTaskHeaderAttention({
    taskId, workspaceId, activeTurnId, liveItems, bridgeItems, notifications,
    agentRunWorking: agentRun?.agentRun.state === "running" && !activeAgentRunAttentionKind(agentRun),
  }), [taskId, workspaceId, activeTurnId, liveItems, bridgeItems, notifications, agentRun]);
  const { key, state } = presentation[attention.state];
  const label = attention.reason === "approval" ? t("taskAttention.approval")
    : attention.reason === "user-input" ? t("taskAttention.question") : t(key);
  if (!task) return null;
  const mark = <StateMark state={state} size="xs" showLabel label={label} />;
  // A state with something to answer opens it; the others only say how the task stands.
  return target ? (
    <Button
      type="button"
      size="2xs"
      variant="quiet"
      xstyle={styles.indicator}
      data-testid="task-header-attention"
      onClick={() => void useAppStore.getState().focusTaskAttention({ taskId, workspaceId, target })}
    >
      {mark}
    </Button>
  ) : (
    <span className={sx(styles.indicator, styles.status)} data-testid="task-header-attention">
      {mark}
    </span>
  );
}

const styles = stylex.create({
  indicator: {
    flexShrink: 0,
    fontSize: vars["--aui-font-size-caption"],
    minWidth: 0,
    paddingInline: vars["--aui-space-4"],
    whiteSpace: "nowrap",
  },
  // The same box as the 2xs button, so the header does not move when a state gains a target.
  status: {
    alignItems: "center",
    display: "inline-flex",
    minBlockSize: vars["--aui-control-height-2xs"],
  },
});
