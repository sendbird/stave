import { useEffect, useRef, useState } from "react";
import { toast } from "@/lib/notifications/toast";
import { i18n } from "@/i18n";
import { useAppStore } from "@/store/app.store";
import {
  WORKSPACE_CREATION_STEPS,
  summarizeWorkspaceCreationFailure,
  useWorkspaceCreationStore,
  type WorkspaceCreationRetryOutcome,
} from "@/store/workspace-creation-progress";

type Result = {
  ok: boolean;
  workspaceId?: string;
  taskId?: string;
  message?: string;
  noticeLevel?: "success" | "warning";
};

/**
 * A retry succeeds only when preparation finished. Its first task's warning
 * (a run blocked by an account limit, a start that failed or is unconfirmed)
 * comes through, so a finished retry is not reported as a plain success.
 */
export function resolveCreationRetryResult({ outcome, stillPreparing }: {
  outcome: WorkspaceCreationRetryOutcome | undefined;
  stillPreparing: boolean;
}): Result {
  if (stillPreparing) return { ok: false };
  return { ok: true, ...outcome };
}

const modalSelector ='[role="dialog"][aria-modal="true"]:not([data-ending-style])';

export function useBackgroundWorkspaceCreation({
  open,
  onOpenChange,
  onError,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onError: (message: string) => void;
}) {
  const [draftRepository, setDraftRepository] = useState<{ path: string | null }>();
  const repository = useAppStore((state) => state.repositoryPath);
  const [recoveryId, setRecoveryId] = useState<string>();
  const progress = useWorkspaceCreationStore((state) => recoveryId ? state.byId[recoveryId] : undefined);
  const mounted = useRef(false);
  const submitted = useRef(false);
  const latest = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (open) {
      submitted.current = false;
      latest.current++;
    }
  }, [open]);

  function reset() {
    latest.current++;
    setRecoveryId(undefined);
    setDraftRepository(undefined);
  }

  async function run({
    work,
    loading,
    success,
    warning,
    failure,
    initialWorkspaceId,
  }: {
    work: (onPreparing: (id: string) => void) => Promise<Result>;
    loading: string;
    success: string;
    warning: string;
    failure: string;
    initialWorkspaceId?: string;
  }) {
    if (submitted.current) return;
    submitted.current = true;
    const attempt = ++latest.current;
    const source = useAppStore.getState();
    const originalModal = document.activeElement?.closest(modalSelector);
    let workspaceId: string | undefined;
    let unsubscribe: (() => void) | undefined;
    setDraftRepository({ path: source.repositoryPath });
    setRecoveryId(undefined);
    onError("");
    onOpenChange(false);
    const toastId = toast.loading(loading);

    function watch(id: string) {
      workspaceId = id;
      unsubscribe?.();
      const update = (state: ReturnType<typeof useWorkspaceCreationStore.getState>) => {
        const current = state.byId[id];
        const step = current && WORKSPACE_CREATION_STEPS.find((key) => current.steps[key].status === "running");
        if (step) {
          toast.update(toastId, { description: i18n.t(`workspace:creationProgress.steps.${step}`) });
        }
      };
      unsubscribe = useWorkspaceCreationStore.subscribe(update);
      update(useWorkspaceCreationStore.getState());
    }

    let result: Result;
    try {
      if (initialWorkspaceId) watch(initialWorkspaceId);
      result = await work(watch);
    } catch (error) {
      result = { ok: false, message: error instanceof Error ? error.message : failure };
    } finally {
      unsubscribe?.();
    }

    const current = useAppStore.getState();
    const ownsDraft = () => mounted.current && attempt === latest.current;
    if (result.ok) {
      if (ownsDraft() && submitted.current) setDraftRepository(undefined);
      const tone = result.noticeLevel === "warning" ? "warning" : "success";
      const targetId = result.workspaceId ?? workspaceId;
      const title = tone === "warning" ? warning : success;
      if (targetId && current.activeWorkspaceId !== targetId) {
        toast.dismiss(toastId);
        toast[tone](title, {
          description: result.message,
          action: {
            label: i18n.t("common:actions.open"),
            onClick: () => {
              void (async () => {
                const store = useAppStore.getState();
                const repositoryPath = store.recentRepositories.find((entry) =>
                  entry.workspaces.some(({ id }) => id === targetId))?.repositoryPath;
                if (result.taskId) {
                  await store.focusTaskAttention({ workspaceId: targetId, taskId: result.taskId, repositoryPath });
                  return;
                }
                if (repositoryPath && store.repositoryPath !== repositoryPath) {
                  await store.openRepository({ repositoryPath });
                }
                await useAppStore.getState().switchWorkspace({ workspaceId: targetId });
              })().catch(() => toast.error(i18n.t("workspace:creationProgress.openFailed")));
            },
          },
        });
      } else {
        toast.update(toastId, { title, description: result.message ?? "", tone });
      }
      return;
    }

    const failed = workspaceId ? useWorkspaceCreationStore.getState().byId[workspaceId] : undefined;
    const step = failed && WORKSPACE_CREATION_STEPS.find((key) => failed.steps[key].status === "failed");
    const description = failed && step ? summarizeWorkspaceCreationFailure(failed.steps[step]) : result.message;
    const canRecover = () => mounted.current && (
      Boolean(step) || (ownsDraft() && useAppStore.getState().repositoryPath === source.repositoryPath)
    );
    const recover = () => {
      if (!canRecover()) return false;
      setRecoveryId(step ? workspaceId : undefined);
      onError(step ? "" : description || failure);
      onOpenChange(true);
      return true;
    };
    const sameView = current.repositoryPath === source.repositoryPath
      && current.activeWorkspaceId === source.activeWorkspaceId
      && current.activeTaskId === source.activeTaskId
      && current.activeAppSurface === source.activeAppSurface
      && current.activeSurface === source.activeSurface;
    const anotherModal = Array.from(document.querySelectorAll(modalSelector)).some((modal) => modal !== originalModal);
    if (ownsDraft() && submitted.current && sameView && !anotherModal && recover()) {
      toast.dismiss(toastId);
      return;
    }

    toast.dismiss(toastId);
    const name = failed?.branch;
    toast.error(name ? i18n.t("workspace:creationProgress.backgroundFailed", { name }) : failure, {
      description,
      duration: 0,
      action: canRecover() ? {
        label: i18n.t("common:labels.details"),
        onClick: (event) => {
          if (!recover()) event.preventDefault();
        },
      } : undefined,
    });
  }

  function retry(retryStep: () => Promise<WorkspaceCreationRetryOutcome | undefined>, messages: {
    loading: string; success: string; warning: string; failure: string;
  }) {
    if (!recoveryId) return;
    void run({
      ...messages,
      initialWorkspaceId: recoveryId,
      work: async () => {
        const outcome = await retryStep();
        const stillPreparing = Boolean(useWorkspaceCreationStore.getState().byId[recoveryId]);
        return resolveCreationRetryResult({ outcome, stillPreparing });
      },
    });
  }

  return { keepDraft: draftRepository?.path === repository, progress, reset, run, retry };
}
