import { create } from "zustand";
import type { RecentRepositoryState } from "@/store/repository.utils";

export const WORKSPACE_CREATION_STEPS = ["worktree", "copy", "setup", "task"] as const;
export type WorkspaceCreationStep = (typeof WORKSPACE_CREATION_STEPS)[number];
type StepStatus = "waiting" | "running" | "complete" | "skipped" | "failed";
type StepState = {
  status: StepStatus;
  detail?: string;
  /** The one line that names a failure, shown while its full `detail` log is closed. */
  reason?: string;
  retry?: () => Promise<WorkspaceCreationRetryOutcome | undefined>;
  /** When the step last started and ended (`Date.now()`), for its elapsed time. */
  startedAt?: number;
  endedAt?: number;
};
/**
 * What a retry that finished preparation reports: the workspace and its first
 * task, with the first task's warning when its run did not start (blocked,
 * unconfirmed). The original request already answered with the failure, so
 * whoever retried shows this.
 */
export type WorkspaceCreationRetryOutcome = {
  workspaceId: string;
  taskId: string;
  noticeLevel?: "warning";
  message?: string;
};
export type WorkspaceCreationProgress = {
  taskTitle: string;
  prompt?: string;
  /** The new workspace's branch, when it is known before checkout. */
  branch?: string;
  /** The setup command the setup step runs, shown while it runs. */
  setupCommand?: string;
  steps: Record<WorkspaceCreationStep, StepState>;
};

export const useWorkspaceCreationStore = create<{
  byId: Record<string, WorkspaceCreationProgress | undefined>;
}>(() => ({ byId: {} }));

export function beginWorkspaceCreation(workspaceId: string, task: { taskTitle: string; prompt?: string; branch?: string; setupCommand?: string }) {
  const waiting: StepState = { status: "waiting" };
  useWorkspaceCreationStore.setState(({ byId }) => ({
    byId: { ...byId, [workspaceId]: { ...task, steps: { worktree: waiting, copy: waiting, setup: waiting, task: waiting } } },
  }));

  const update = (step: WorkspaceCreationStep, value: StepState) => {
    useWorkspaceCreationStore.setState(({ byId }) => {
      const current = byId[workspaceId];
      if (!current) return { byId };
      return { byId: { ...byId, [workspaceId]: { ...current, steps: { ...current.steps, [step]: value } } } };
    });
  };

  return {
    current: () => useWorkspaceCreationStore.getState().byId[workspaceId],
    update,
    finish() {
      useWorkspaceCreationStore.setState(({ byId }) => {
        if (WORKSPACE_CREATION_STEPS.some((step) => byId[workspaceId]?.steps[step].status === "failed")) return { byId };
        const next = { ...byId };
        delete next[workspaceId];
        return { byId: next };
      });
    },
  };
}

export function isWorkspacePreparing(progress: WorkspaceCreationProgress | undefined) {
  return !!progress && (
    progress.steps.worktree.status !== "complete"
    || ["waiting", "running"].includes(progress.steps.copy.status)
    || ["waiting", "running", "failed"].includes(progress.steps.setup.status)
  );
}

/** A preparation still under way: no step failed, or a failed step is being retried. */
export function isWorkspaceCreationActive(progress: WorkspaceCreationProgress | undefined) {
  if (!progress) return false;
  const statuses = WORKSPACE_CREATION_STEPS.map((step) => progress.steps[step].status);
  return statuses.includes("running") || !statuses.includes("failed");
}

export function isWorkspaceCheckoutPending(workspaceId: string) {
  const step = useWorkspaceCreationStore.getState().byId[workspaceId]?.steps.worktree;
  return !!step && step.status !== "complete";
}

/**
 * A step failure whose log does not lead with its cause, such as a command whose progress
 * output precedes its error. `reason` names the cause; the message stays the full log.
 */
export class WorkspaceCreationStepError extends Error {
  constructor(message: string, readonly reason: string) {
    super(message);
  }
}

/**
 * The first task held before anything was sent, so retrying it cannot send
 * twice. Any other failure of the task step may have sent and is never retried.
 */
export class WorkspaceFirstTaskHeldError extends WorkspaceCreationStepError {}

/**
 * The line that names a failed step: its reason, else the log's first error line (Git
 * prints "Preparing worktree" before its "fatal:"), else the log's first line.
 */
export function summarizeWorkspaceCreationFailure(state: Pick<StepState, "detail" | "reason">) {
  if (state.reason) return state.reason;
  const lines = state.detail?.split("\n").map((line) => line.trim()).filter(Boolean) ?? [];
  return lines.find((line) => /^(?:fatal|error)\b/i.test(line)) ?? lines[0];
}

type CreationStepResult = Omit<StepState, "retry" | "status"> & { status: "complete" | "skipped" | "failed" };

export function runWorkspaceCreationSteps(
  progress: ReturnType<typeof beginWorkspaceCreation>,
  handlers: Record<WorkspaceCreationStep, () => Promise<CreationStepResult | void>>,
  retryOutcome?: () => WorkspaceCreationRetryOutcome | undefined,
) {
  let running = false;
  const runFrom = async (start: number) => {
    if (running) return;
    running = true;
    try {
      for (let index = start; index < WORKSPACE_CREATION_STEPS.length; index++) {
        const step = WORKSPACE_CREATION_STEPS[index]!;
        const startedAt = Date.now();
        progress.update(step, { status: "running", startedAt });
        try {
          const result = await handlers[step]();
          progress.update(step, { ...(result ?? { status: "complete" }), startedAt, endedAt: Date.now() });
        } catch (error) {
          const detail = (error instanceof Error ? error.message : String(error)).slice(-16_384);
          progress.update(step, {
            status: "failed", detail, startedAt, endedAt: Date.now(),
            reason: error instanceof WorkspaceCreationStepError ? error.reason : undefined,
            // A first send with an unknown outcome must never be replayed;
            // one held before it was sent can be.
            retry: step === "task" && !(error instanceof WorkspaceFirstTaskHeldError) ? undefined : async () => {
              if (progress.current()?.steps[step].status !== "failed") return undefined;
              await runFrom(index).catch(() => {});
              return progress.current() ? undefined : retryOutcome?.();
            },
          });
          throw error;
        }
      }
      progress.finish();
    } finally {
      running = false;
    }
  };
  return runFrom(0);
}


export function getPendingWorkspaceCheckouts() {
  return Object.keys(useWorkspaceCreationStore.getState().byId).filter(isWorkspaceCheckoutPending);
}

type WorkspaceRegistration = Pick<RecentRepositoryState,
  "workspaces" | "activeWorkspaceId" | "workspacePathById" | "workspaceBranchById" | "workspaceDefaultById" | "workspaceLastActiveAtById"
>;

export function withoutPendingWorkspaceRows<T extends WorkspaceRegistration>(repository: T, pending: string[]): T {
  if (!repository.workspaces.some(({ id }) => pending.includes(id))) return repository;
  const keep = <Value,>(values: Record<string, Value>) => Object.fromEntries(
    Object.entries(values).filter(([id]) => !pending.includes(id)),
  );
  return {
    ...repository,
    workspaces: repository.workspaces.filter(({ id }) => !pending.includes(id)),
    activeWorkspaceId: pending.includes(repository.activeWorkspaceId)
      ? repository.workspaces.find(({ id }) => repository.workspaceDefaultById[id])?.id ?? ""
      : repository.activeWorkspaceId,
    workspacePathById: keep(repository.workspacePathById),
    workspaceBranchById: keep(repository.workspaceBranchById),
    workspaceDefaultById: keep(repository.workspaceDefaultById),
    workspaceLastActiveAtById: keep(repository.workspaceLastActiveAtById ?? {}),
  };
}

export function withoutPendingWorkspaceRegistrations(repositories: RecentRepositoryState[], pending: string[]) {
  return pending.length ? repositories.map((repository) => withoutPendingWorkspaceRows(repository, pending)) : repositories;
}
