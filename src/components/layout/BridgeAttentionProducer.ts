import { countBridgeNeedsYouTasks } from "@/lib/attention/task-header-attention";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { buildBridgeInbox, countHiddenBridgeAttention } from "@/lib/bridge/inbox-model";
import {
  buildBridgeAttentionProjection,
  getBridgeAttentionTaskKey,
  type BridgeLiveWorkspaceInput,
  type BridgeAgentRunInput,
  type BridgePrWorkspaceInput,
} from "@/lib/bridge/attention-projection";
import { loadWorkspaceShellSummary } from "@/lib/db/workspaces.db";
import { isTaskArchived, isExternallyManagedTask } from "@/lib/tasks";
import { useAppStore } from "@/store/app.store";
import type { Task } from "@/types/chat";
import { hasDurableResultReviewStore } from "@/lib/reviews/result-review-client";
import { useResultReviews } from "@/lib/reviews/useResultReviews";
import { useBridgeAttentionSnoozes } from "@/lib/bridge/useBridgeAttentionSnoozes";
import { useBridgeAgentRunsStore } from "@/store/bridge-agent-runs-store";
import {
  resolveBridgeQueueStatus,
  resolveTarsSourceStatus,
  TARS_SOURCE_WAIT_MS,
  type BridgeSourceLoadStatus,
} from "@/lib/bridge/bridge-queue-status";
import { collectTarsAttention } from "@/lib/tars/attention";
import { readTarsSnapshot, tarsBridge, useTarsSnapshotRefresh, useTarsSnapshotStore } from "@/store/tars-snapshot-store";
import {
  publishBridgeAttention,
  type BridgeAttentionSnapshot,
} from "@/store/bridge-attention-store";

interface BridgeWorkspaceIdentity {
  repositoryPath: string;
  repositoryName: string;
  workspaceId: string;
  workspaceName: string;
}

const EMPTY_CLOSED_TASK_KEYS: ReadonlySet<string> = new Set();
const shellTaskLoadByWorkspaceId = new Map<
  string,
  Promise<readonly Task[] | null>
>();

function loadColdWorkspaceTasks(workspaceId: string) {
  const existing = shellTaskLoadByWorkspaceId.get(workspaceId);
  if (existing) {
    return existing;
  }
  const pending = loadWorkspaceShellSummary({ workspaceId })
    .then((summary) => summary?.tasks ?? null)
    .finally(() => {
      if (shellTaskLoadByWorkspaceId.get(workspaceId) === pending) {
        shellTaskLoadByWorkspaceId.delete(workspaceId);
      }
    });
  shellTaskLoadByWorkspaceId.set(workspaceId, pending);
  return pending;
}

/**
 * Whether the Tars snapshot has answered (`resolveTarsSourceStatus`). A read
 * that fails, or does not settle within `TARS_SOURCE_WAIT_MS`, leaves the
 * queue not fully checked until a snapshot arrives from any read or push.
 */
function useTarsSourceStatus(hasSnapshot: boolean): BridgeSourceLoadStatus {
  const [failed, setFailed] = useState(false);
  const [waitedOut, setWaitedOut] = useState(false);
  const bridge = tarsBridge();
  useEffect(() => {
    if (!bridge) return;
    let cancelled = false;
    // Shares the read the refresh started; only its outcome is new here.
    void readTarsSnapshot(bridge).then(
      () => { if (!cancelled) setFailed(false); },
      () => { if (!cancelled) setFailed(true); },
    );
    return () => { cancelled = true; };
  }, [bridge]);
  useEffect(() => {
    if (!bridge || hasSnapshot) return;
    const timer = setTimeout(() => setWaitedOut(true), TARS_SOURCE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [bridge, hasSnapshot]);
  return resolveTarsSourceStatus({ hasBridge: Boolean(bridge), hasSnapshot, failed, waitedOut });
}

/**
 * Computes Bridge's attention snapshot from every source. Only
 * `BridgeAttentionProducer` calls it; entry points read the published snapshot
 * through `useBridgeAttention` (`src/store/bridge-attention-store.ts`).
 */
function useBridgeAttentionSnapshot(): BridgeAttentionSnapshot {
  const [
    currentRepositoryPath,
    currentRepositoryName,
    workspaces,
    recentRepositories,
    activeWorkspaceId,
    activeTasks,
    activeMessagesByTask,
    activeTurnIdsByTask,
    providerTurnActivityByTask,
    workspaceRuntimeCacheById,
    workspacePrInfoById,
    notifications,
    notificationsLoadStatus,
  ] = useAppStore(
    useShallow(
      (state) =>
        [
          state.repositoryPath,
          state.repositoryName,
          state.workspaces,
          state.recentRepositories,
          state.activeWorkspaceId,
          state.tasks,
          state.messagesByTask,
          state.activeTurnIdsByTask,
          state.providerTurnActivityByTask,
          state.workspaceRuntimeCacheById,
          state.workspacePrInfoById,
          state.notifications,
          state.notificationsLoad.status,
        ] as const,
    ),
  );

  const agentRunDetails = useBridgeAgentRunsStore((state) => state.details);
  const agentRunsLoaded = useBridgeAgentRunsStore((state) => state.loaded);
  // Tars-owned work that waits on the user joins the same projection.
  useTarsSnapshotRefresh();
  const tarsSnapshot = useTarsSnapshotStore((state) => state.snapshot);
  const tarsStatus = useTarsSourceStatus(tarsSnapshot !== null);
  const tarsAttention = useMemo(() => collectTarsAttention(tarsSnapshot), [tarsSnapshot]);
  const reviewWorkspaceIds = useMemo(() => Array.from(new Set([
    ...workspaces.map((workspace) => workspace.id),
    ...recentRepositories.flatMap((repository) => repository.workspaces.map((workspace) => workspace.id)),
  ])).sort(), [workspaces, recentRepositories]);
  const reviews = useResultReviews({ pendingOnly: true, latestPerTask: true, limit: 200, workspaceIds: reviewWorkspaceIds, includeEvidence: false });
  /**
   * Handing `resultReviews` to the projection makes durable results own
   * `result-ready` / `run-failed` attention outright, so a reviewed result stays
   * cleared even while its notification is unread. That trade only holds where a
   * durable store actually keeps those rows: in a browser session the reads fall
   * back to a best-effort localStorage mirror, and suppressing the notification
   * tier against it would drop every finished turn that was never mirrored.
   * Notifications stay the record there, exactly as before durable results.
   */
  const durableResultStore = hasDurableResultReviewStore();
  const snoozes = useBridgeAttentionSnoozes();
  const snoozedAttentionIds = useMemo(() => [...snoozes.activeIds], [snoozes.activeIds]);

  const coldNotificationWorkspaceIds = useMemo(() => {
    const knownWorkspaceIds = new Set(
      recentRepositories.flatMap((repository) =>
        repository.workspaces.map((workspace) => workspace.id),
      ),
    );
    for (const workspace of workspaces) {
      knownWorkspaceIds.add(workspace.id);
    }

    return Array.from(
      new Set(
        [...notifications, ...reviews.page.results]
          .map((notification) => notification.workspaceId?.trim())
          .filter((workspaceId): workspaceId is string => Boolean(workspaceId)),
      ),
    ).filter(
      (workspaceId) =>
        knownWorkspaceIds.has(workspaceId) &&
        !(currentRepositoryPath && workspaceId === activeWorkspaceId) &&
        !workspaceRuntimeCacheById[workspaceId],
    );
  }, [
    activeWorkspaceId,
    currentRepositoryPath,
    notifications,
    reviews.page.results,
    recentRepositories,
    workspaceRuntimeCacheById,
    workspaces,
  ]);
  const [closedTaskKeysFromShell, setClosedTaskKeysFromShell] = useState<
    ReadonlySet<string>
  >(EMPTY_CLOSED_TASK_KEYS);
  const [suppressedOutcomeTaskKeysFromShell, setSuppressedOutcomeTaskKeysFromShell] = useState<ReadonlySet<string>>(EMPTY_CLOSED_TASK_KEYS);

  useEffect(() => {
    if (coldNotificationWorkspaceIds.length === 0) {
      setClosedTaskKeysFromShell(EMPTY_CLOSED_TASK_KEYS);
      setSuppressedOutcomeTaskKeysFromShell(EMPTY_CLOSED_TASK_KEYS);
      return;
    }
    let cancelled = false;
    void Promise.all(
      coldNotificationWorkspaceIds.map(async (workspaceId) => ({
        workspaceId,
        tasks: await loadColdWorkspaceTasks(workspaceId),
      })),
    ).then((workspacesWithTasks) => {
      if (cancelled) {
        return;
      }
      const closedTaskKeys = new Set<string>();
      const suppressedOutcomeTaskKeys = new Set<string>();
      for (const { workspaceId, tasks } of workspacesWithTasks) {
        for (const task of tasks ?? []) {
          if (isExternallyManagedTask(task)) suppressedOutcomeTaskKeys.add(getBridgeAttentionTaskKey(workspaceId, task.id));
          if (isTaskArchived(task)) {
            closedTaskKeys.add(getBridgeAttentionTaskKey(workspaceId, task.id));
          }
        }
      }
      setClosedTaskKeysFromShell(
        closedTaskKeys.size > 0 ? closedTaskKeys : EMPTY_CLOSED_TASK_KEYS,
      );
      setSuppressedOutcomeTaskKeysFromShell(suppressedOutcomeTaskKeys.size ? suppressedOutcomeTaskKeys : EMPTY_CLOSED_TASK_KEYS);
    });
    return () => {
      cancelled = true;
    };
  }, [coldNotificationWorkspaceIds]);

  return useMemo(() => {
    const identityByWorkspaceId = new Map<string, BridgeWorkspaceIdentity>();

    for (const repository of recentRepositories) {
      for (const workspace of repository.workspaces) {
        identityByWorkspaceId.set(workspace.id, {
          repositoryPath: repository.repositoryPath,
          repositoryName: repository.repositoryName,
          workspaceId: workspace.id,
          workspaceName: workspace.name,
        });
      }
    }

    if (currentRepositoryPath) {
      for (const workspace of workspaces) {
        identityByWorkspaceId.set(workspace.id, {
          repositoryPath: currentRepositoryPath,
          repositoryName: currentRepositoryName ?? "project",
          workspaceId: workspace.id,
          workspaceName: workspace.name,
        });
      }
    }

    const liveWorkspaces: BridgeLiveWorkspaceInput[] = [];
    const prWorkspaces: BridgePrWorkspaceInput[] = [];

    for (const identity of identityByWorkspaceId.values()) {
      const isActive =
        identity.repositoryPath === currentRepositoryPath &&
        identity.workspaceId === activeWorkspaceId;
      const runtimeState = isActive
        ? {
            tasks: activeTasks,
            messagesByTask: activeMessagesByTask,
            activeTurnIdsByTask,
          }
        : workspaceRuntimeCacheById[identity.workspaceId];

      if (runtimeState) {
        liveWorkspaces.push({
          ...identity,
          tasks: runtimeState.tasks,
          messagesByTask: runtimeState.messagesByTask,
          activeTurnIdsByTask: runtimeState.activeTurnIdsByTask,
          providerTurnActivityByTask,
        });
      }

      const prInfo = workspacePrInfoById[identity.workspaceId];
      if (prInfo) {
        prWorkspaces.push({
          ...identity,
          status: prInfo.derived,
          url: prInfo.pr?.url,
          updatedAt: Number.isFinite(prInfo.lastFetched)
            ? new Date(prInfo.lastFetched).toISOString()
            : new Date(0).toISOString(),
        });
      }
    }

    const agentRuns: BridgeAgentRunInput[] = [];
    for (const detail of Object.values(agentRunDetails)) {
      const identity = identityByWorkspaceId.get(detail.agentRun.workspaceId);
      if (!identity) continue;
      const tasks =
        identity.workspaceId === activeWorkspaceId
          ? activeTasks
          : workspaceRuntimeCacheById[identity.workspaceId]?.tasks;
      agentRuns.push({
        ...identity,
        detail,
        taskTitle: tasks?.find((task) => task.id === detail.agentRun.leadTaskId)?.title,
      });
    }

    const projection = buildBridgeAttentionProjection({
      agentRuns,
      tarsAttention,
      workspaceNamesById: identityByWorkspaceId,
      notifications,
      resultReviews: durableResultStore ? reviews.page.results : undefined,
      liveWorkspaces,
      prWorkspaces,
      knownWorkspaceIds: new Set(identityByWorkspaceId.keys()),
      closedTaskKeys: closedTaskKeysFromShell,
      suppressedOutcomeTaskKeys: suppressedOutcomeTaskKeysFromShell,
      snoozedAttentionIds: snoozes.activeIds,
    });

    const inbox = buildBridgeInbox({
      items: projection.items,
      snoozedItems: projection.snoozedItems,
      notifications,
      attentionAuthoritative: durableResultStore ? reviews.loaded && !reviews.error : notificationsLoadStatus === "ready",
      knownAgentRunIds: new Set(Object.keys(agentRunDetails)),
      agentRunsAuthoritative: agentRunsLoaded,
      snoozedAttentionIds: snoozes.activeIds,
    });
    return {
      ...projection,
      snoozedAttentionIds,
      snoozedCount: countHiddenBridgeAttention({ snoozedItems: projection.snoozedItems, notifications,
        agentRunsAuthoritative: agentRunsLoaded,
        activeIds: snoozes.activeIds, knownAgentRunIds: new Set(Object.keys(agentRunDetails)) }),
      inbox,
      needsYouTaskCount: countBridgeNeedsYouTasks(inbox.itemEntries),
      queueStatus: resolveBridgeQueueStatus({
        blockingCount: projection.blockingItems.length,
        itemCount: projection.items.length,
        resultReviews: {
          tracked: durableResultStore,
          loaded: reviews.loaded,
          error: reviews.error,
        },
        notifications: notificationsLoadStatus,
        snoozeError: snoozes.error,
        tars: tarsStatus,
      }),
      resultReviewError: reviews.error,
      resultReviewTracked: durableResultStore,
      resultReviewLoaded: reviews.loaded,
      resultReviewTotal: reviews.page.total,
      resultReviewHasMore: reviews.page.hasMore,
      refreshResultReviews: reviews.refresh,
      snoozeError: snoozes.error,
      refreshSnoozes: snoozes.refresh,
    };
  }, [
    activeMessagesByTask,
    activeTasks,
    activeTurnIdsByTask,
    activeWorkspaceId,
    closedTaskKeysFromShell,
    suppressedOutcomeTaskKeysFromShell,
    currentRepositoryName,
    currentRepositoryPath,
    durableResultStore,
    notifications,
    notificationsLoadStatus,
    providerTurnActivityByTask,
    recentRepositories,
    workspacePrInfoById,
    workspaceRuntimeCacheById,
    workspaces,
    reviews.page,
    reviews.error,
    reviews.loaded,
    reviews.refresh,
    snoozes.activeIds,
    snoozedAttentionIds,
    snoozes.error,
    snoozes.refresh,
    agentRunDetails,
    agentRunsLoaded,
    tarsAttention,
    tarsStatus,
  ]);
}

/**
 * Publishes the attention snapshot for the whole app. Mount it once, in the
 * shell: it renders nothing, so the streamed state it reads re-renders only
 * this component, and each entry point re-renders only when its own slice of
 * the snapshot changes.
 */
export function BridgeAttentionProducer() {
  const snapshot = useBridgeAttentionSnapshot();
  useLayoutEffect(() => {
    publishBridgeAttention(snapshot);
  }, [snapshot]);
  return null;
}
