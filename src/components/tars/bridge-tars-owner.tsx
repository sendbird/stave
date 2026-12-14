import type { AgentRunDetail } from "@/lib/agent-runs/api";
import { findActiveTaskRun, tarsTaskTarget } from "@/lib/tars/ownership";
import type { XstyleProp } from "@/components/aui/utils/stylex";
import { useBridgeAgentRunsStore } from "@/store/bridge-agent-runs-store";
import { TarsOwnerLabel } from "./TarsOwnerBadge";

/**
 * A Bridge task's active agent run, as Bridge's run mirror holds it: the run's
 * detail, null when it has none, or undefined until the mirror has read them.
 * Ownership needs it so a run you started on the task is never Tars's.
 */
export function useBridgeTaskRun(workspaceId: string, taskId: string): AgentRunDetail | null | undefined {
  return useBridgeAgentRunsStore((state) => findActiveTaskRun(state.details, workspaceId, taskId) ?? (state.loaded ? null : undefined));
}

/** The Tars owner mark of a Bridge task, judged by the task and its own active run. */
export function BridgeTarsOwnerLabel({ workspaceId, taskId, xstyle }: { workspaceId: string; taskId: string } & XstyleProp) {
  const run = useBridgeTaskRun(workspaceId, taskId);
  return <TarsOwnerLabel target={tarsTaskTarget(taskId, workspaceId, run)} xstyle={xstyle} />;
}
