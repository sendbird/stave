/**
 * Agent runs across every workspace, for Bridge: attention rows, work queue
 * lanes, stage rails on workspace cards, and the notifications an agent run
 * raises when it stops for the user or finishes.
 *
 * The per-workspace `agent-runs-store.ts` serves the task surfaces of the
 * workspace in view; this one keeps only what Bridge needs: the active
 * agent runs, unresolved expiries, and other recently ended runs for half an hour.
 */
import { useEffect } from "react";
import { create } from "zustand";
import type { AgentRunDetail, AgentRunsBridgeApi } from "@/lib/agent-runs/api";
import { currentStageRecord, isActiveAgentRunState } from "@/lib/agent-runs/domain";
import { describeAgentRunNotification, describeSignOffReminder } from "@/lib/agent-runs/notifications";
import { isOlderAgentRunDetail } from "@/lib/agent-runs/agent-run-view";
import { findAgentRunStopEvent, resolveAgentRunAttentionSince } from "@/lib/agent-runs/attention-since";
import type { AppNotificationCreateInput } from "@/lib/notifications/notification.types";
import { persistRendererNotifications } from "@/store/app-store-notification-runtime";
import { useAppStore } from "@/store/app.store";

const LIST_ARGS = { limit: 100, includeActive: true, includeAttention: true } as const;
const REMINDER_CHECK_MS = 60_000;
/**
 * How long a launch read waits for the host. `agent-run.invoke` has no host
 * timeout, so one read that never answers would otherwise hold every later
 * retry. Longer than the host's own startup limit, so a slow boot still loads.
 */
const RUN_READ_TIMEOUT_MS = 120_000;

/** How long an ended agent run stays in Bridge after it ends. */
export const ENDED_AGENT_RUN_RETENTION_MS = 30 * 60_000;
type RunHead = Pick<AgentRunDetail["agentRun"], "id" | "createdAt">;
const runTaskKey = (run: AgentRunDetail["agentRun"]) => JSON.stringify([run.repositoryPath, run.workspaceId, run.leadTaskId]);
const newerRun = (run: RunHead, previous?: RunHead) => !previous || run.createdAt > previous.createdAt ||
  (run.createdAt === previous.createdAt && run.id > previous.id);

function rememberRunHeads(previous: Record<string, RunHead>, details: readonly AgentRunDetail[]) {
  const heads = { ...previous };
  for (const { agentRun } of details) {
    if (newerRun(agentRun, heads[runTaskKey(agentRun)])) heads[runTaskKey(agentRun)] = { id: agentRun.id, createdAt: agentRun.createdAt };
  }
  return heads;
}

interface BridgeAgentRunsState {
  /** Active runs, unresolved expiries, and other runs ended in the last half hour. */
  details: Record<string, AgentRunDetail>;
  /** Supersession survives detail eviction and late reads of an older run. */
  latestRunByTask: Record<string, RunHead>;
  /** Every run the last listing named has been read. */
  loaded: boolean;
  /**
   * Runs the listing named whose read failed, or null until a listing
   * succeeded. Reconciliation leaves only these runs' notifications alone,
   * so one unreadable run cannot hold every other run's stops open.
   */
  unreadRunIds: ReadonlySet<string> | null;
  load: () => Promise<void>;
  refresh: (agentRunId: string) => Promise<void>;
  /** Reads the runs the listing named but could not read; lists again when no listing succeeded. */
  retryUnread: () => Promise<void>;
  /** Drops ended history and superseded expiries, retaining current requests. */
  pruneEnded: (now: number) => void;
}

function endedLongAgo(detail: AgentRunDetail, now: number, retentionMs: number) {
  const needsInstruction = detail.agentRun.state === "stopped" && detail.agentRun.stopReason === "expired";
  return !needsInstruction && !isActiveAgentRunState(detail.agentRun.state) && now - Date.parse(detail.agentRun.updatedAt) > retentionMs;
}

/**
 * The details without agent runs that ended more than `retentionMs` before
 * `now`, except current expired requests. Returns the same object when nothing is dropped.
 */
export function dropEndedAgentRuns(
  details: Record<string, AgentRunDetail>,
  now: number,
  retentionMs = ENDED_AGENT_RUN_RETENTION_MS,
  latestRunByTask: Record<string, RunHead> = {},
): Record<string, AgentRunDetail> {
  const newest = rememberRunHeads(latestRunByTask, Object.values(details));
  let kept: Record<string, AgentRunDetail> | null = null;
  for (const [id, detail] of Object.entries(details)) {
    const supersededExpiry = detail.agentRun.state === "stopped" && detail.agentRun.stopReason === "expired" &&
      newest[runTaskKey(detail.agentRun)]?.id !== id;
    if (supersededExpiry || endedLongAgo(detail, now, retentionMs)) {
      if (!kept) kept = { ...details };
      delete kept[id];
    }
  }
  return kept ?? details;
}

function agentRunsApi(): AgentRunsBridgeApi | null {
  return typeof window === "undefined" ? null : (window.api?.agentRuns ?? null);
}

/** Names the notification needs, from what the app already knows. */
function notificationContext(detail: AgentRunDetail) {
  const state = useAppStore.getState();
  const workspace = state.workspaces.find((candidate) => candidate.id === detail.agentRun.workspaceId);
  const task =
    state.tasks.find((candidate) => candidate.id === detail.agentRun.leadTaskId) ??
    state.workspaceRuntimeCacheById[detail.agentRun.workspaceId]?.tasks.find(
      (candidate) => candidate.id === detail.agentRun.leadTaskId,
    );
  return {
    repositoryPath: detail.agentRun.repositoryPath,
    repositoryName: detail.agentRun.repositoryPath.split(/[\\/]/).filter(Boolean).at(-1) ?? null,
    workspaceName: workspace?.name ?? null,
    taskTitle: task?.title ?? null,
  };
}

/**
 * Whether the stop a run's notification describes began before `boundary`.
 * When its event scrolled out of the loaded tail, it came before the oldest
 * loaded event, so that event bounds it.
 */
function stopBeganBefore(detail: AgentRunDetail, boundary: number) {
  const event = findAgentRunStopEvent(detail);
  if (event) return Date.parse(event.createdAt) < boundary;
  const oldest = detail.events[0];
  return Boolean(oldest && oldest.sequence > 1 && Date.parse(oldest.createdAt) < boundary);
}

/**
 * How a run's notification is written. A change seen while this window is
 * open is announced. At launch every active run and unresolved expiry is read
 * again: a stop that began before this app session started was announced by
 * an earlier one, so it is restored silently and as read, without a sound, an
 * OS notification, a toast or a new unread "Needs you". A stop from this
 * session, including one the host recorded while it booted, or one Stave
 * cannot place before the session start, is announced.
 */
export function planAgentRunNotificationWrite(args: {
  detail: AgentRunDetail;
  notification: AppNotificationCreateInput;
  restoring: boolean;
  /** `AgentRunListResponse.appStartedAt` of the listing that named the run. */
  appStartedAt: string | null;
  now: string;
}): { notification: AppNotificationCreateInput; silent: boolean } {
  const boundary = Date.parse(args.appStartedAt ?? "");
  if (!args.restoring || !Number.isFinite(boundary) || !stopBeganBefore(args.detail, boundary)) {
    return { notification: args.notification, silent: false };
  }
  return { notification: { ...args.notification, readAt: args.notification.readAt ?? args.now }, silent: true };
}

/** The answer, or null when the request fails or does not answer in time. */
function readWithin<T>(request: () => Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), RUN_READ_TIMEOUT_MS);
  });
  return Promise.race([request().catch(() => null), timedOut]).finally(() => clearTimeout(timer));
}

/** The runs still unread after `readIds` were read or left the listing; null stays null. */
function withoutRead(unread: ReadonlySet<string> | null, readIds: readonly string[]) {
  if (!unread || !readIds.some((id) => unread.has(id))) return unread;
  const next = new Set(unread);
  for (const id of readIds) next.delete(id);
  return next;
}

export const useBridgeAgentRunsStore = create<BridgeAgentRunsState>()((set, get) => {
  let retrying = false;
  /** The session start the latest listing reported; launch restores compare stops with it. */
  let appStartedAt: string | null = null;

  function store(detail: AgentRunDetail, announce: boolean | "restore") {
    // An answer that left the host before the stored one must not replace it.
    if (isOlderAgentRunDetail(detail, get().details[detail.agentRun.id])) return;
    // Apply supersession before retention, even when the successor ended long ago.
    const latestRunByTask = rememberRunHeads(get().latestRunByTask, [detail]);
    set((state) => ({ latestRunByTask, details: dropEndedAgentRuns({ ...state.details, [detail.agentRun.id]: detail }, Date.now(), ENDED_AGENT_RUN_RETENTION_MS, latestRunByTask) }));
    if (detail.agentRun.stopReason === "expired" && get().details[detail.agentRun.id] !== detail) return;
    if (!announce) return;
    const notification = describeAgentRunNotification(detail, notificationContext(detail));
    if (!notification) return;
    const write = planAgentRunNotificationWrite({
      detail, notification, restoring: announce === "restore", appStartedAt, now: new Date().toISOString(),
    });
    void persistRendererNotifications([write.notification], { silent: write.silent });
  }

  /** Runs read after the launch listing, or gone from it: no longer unread, and `loaded` once none is. */
  function markRead(agentRunIds: readonly string[]) {
    const unreadRunIds = withoutRead(get().unreadRunIds, agentRunIds);
    if (unreadRunIds !== get().unreadRunIds) set({ unreadRunIds, loaded: unreadRunIds?.size === 0 });
  }

  /** Restores pending decisions, without replaying completed history after its dedupe row expired. */
  function restore(detail: AgentRunDetail) {
    if (isActiveAgentRunState(detail.agentRun.state) || detail.agentRun.stopReason === "expired") store(detail, "restore");
    else store(detail, false);
  }

  return {
    details: {},
    latestRunByTask: {},
    loaded: false,
    unreadRunIds: null,

    load: async () => {
      const api = agentRunsApi();
      if (!api) return;
      const listed = await readWithin(() => api.list(LIST_ARGS));
      if (!listed?.ok) return;
      appStartedAt = listed.appStartedAt ?? null;
      const responses = await Promise.all(
        listed.agentRuns.map((agentRun) => readWithin(() => api.get({ agentRunId: agentRun.id }))),
      );
      // Compare the entire read before dropping ended history. Otherwise an old
      // successor can be discarded before its expired predecessor arrives.
      const details = { ...get().details };
      for (const response of responses) {
        if (response?.ok && response.agentRun && !isOlderAgentRunDetail(response.agentRun, details[response.agentRun.agentRun.id])) {
          details[response.agentRun.agentRun.id] = response.agentRun;
        }
      }
      const latestRunByTask = rememberRunHeads(get().latestRunByTask, Object.values(details));
      const kept = dropEndedAgentRuns(details, Date.now(), ENDED_AGENT_RUN_RETENTION_MS, latestRunByTask);
      const unreadRunIds = new Set(listed.agentRuns.filter((_, index) => !(responses[index]?.ok && responses[index]?.agentRun))
        .map((agentRun) => agentRun.id));
      set({ details: kept, latestRunByTask, loaded: unreadRunIds.size === 0, unreadRunIds });
      for (const response of responses) {
        const detail = response?.ok ? response.agentRun : null;
        if (!detail || kept[detail.agentRun.id] !== detail) continue;
        // Restore pending decisions, without replaying completed history after
        // its notification dedupe row has expired.
        if (isActiveAgentRunState(detail.agentRun.state) || detail.agentRun.stopReason === "expired") store(detail, "restore");
      }
    },

    refresh: async (agentRunId) => {
      const api = agentRunsApi();
      if (!api) return;
      const response = await api.get({ agentRunId }).catch(() => null);
      if (response?.ok && response.agentRun) store(response.agentRun, true);
      else if (response?.ok && get().details[agentRunId]) {
        set((state) => {
          const { [agentRunId]: _gone, ...rest } = state.details;
          return { details: rest };
        });
      }
      if (response?.ok) markRead([agentRunId]);
    },

    retryUnread: async () => {
      const api = agentRunsApi();
      if (!api || retrying) return;
      retrying = true;
      try {
        if (!get().unreadRunIds) {
          await get().load();
          return;
        }
        // List again: a run deleted or ended since the last listing is not
        // named any more and has nothing left to read.
        const listed = await readWithin(() => api.list(LIST_ARGS));
        if (!listed?.ok) return;
        appStartedAt = listed.appStartedAt ?? null;
        const named = new Set(listed.agentRuns.map((agentRun) => agentRun.id));
        const unread = [...(get().unreadRunIds ?? [])];
        markRead(unread.filter((agentRunId) => !named.has(agentRunId)));
        await Promise.all(unread.filter((agentRunId) => named.has(agentRunId)).map(async (agentRunId) => {
          const response = await readWithin(() => api.get({ agentRunId }));
          if (!response?.ok) return;
          if (response.agentRun) restore(response.agentRun);
          markRead([agentRunId]);
        }));
      } finally {
        retrying = false;
      }
    },

    pruneEnded: (now) => {
      const details = get().details;
      const kept = dropEndedAgentRuns(details, now, ENDED_AGENT_RUN_RETENTION_MS, get().latestRunByTask);
      if (kept !== details) set({ details: kept });
    },
  };
});

/** Reconcile both hydration orders and subsequent run/notification changes. */
export function subscribeBridgeRunNotificationReconciliation() {
  const pending = new Set<string>();
  const reconcile = () => {
    const runs = useBridgeAgentRunsStore.getState();
    // Without a listing nothing says which runs ended; a run that could not be
    // read keeps its own notifications until a read succeeds.
    const unread = runs.unreadRunIds;
    if (!unread) return;
    const currentIds = new Set(Object.values(runs.details).flatMap((detail) => {
      const notification = describeAgentRunNotification(detail, notificationContext(detail));
      return notification ? [notification.id] : [];
    }));
    const state = useAppStore.getState();
    for (const notification of state.notifications) {
      // Read rows are resolved too: a current stop is kept until resolved, so a
      // stop the run moved past must not stay behind just because it was read.
      if (notification.resolvedAt || notification.kind === "agent_run.completed" || !notification.kind.startsWith("agent_run.") ||
          typeof notification.payload.agentRunId !== "string" || unread.has(notification.payload.agentRunId) ||
          currentIds.has(notification.id) || pending.has(notification.id)) continue;
      pending.add(notification.id);
      void state.markNotificationRead({ id: notification.id, resolvedAt: new Date().toISOString() })
        .catch(() => {})
        .finally(() => pending.delete(notification.id));
    }
  };
  const offNotifications = useAppStore.subscribe((state, previous) => {
    if (state.notifications !== previous.notifications) reconcile();
  });
  const offRuns = useBridgeAgentRunsStore.subscribe((state, previous) => {
    if (state.details !== previous.details || state.unreadRunIds !== previous.unreadRunIds) reconcile();
  });
  reconcile();
  return () => { offNotifications(); offRuns(); };
}

/** Active agent runs whose current stage waits for the user, with since when. */
export function listWaitingSignOffs(details: Record<string, AgentRunDetail>) {
  return Object.values(details).flatMap((detail) => {
    if (detail.agentRun.state !== "running") return [];
    const record = currentStageRecord(detail);
    if (record.status !== "awaiting-sign-off") return [];
    return [{ detail, since: resolveAgentRunAttentionSince(detail) }];
  });
}

/**
 * Mounted once in `App.tsx`: loads the agent runs, follows `agent-runs:changed`
 * for every workspace, and sends the batched sign-off reminder.
 */
export function useBridgeAgentRunSync() {
  useEffect(() => {
    const api = agentRunsApi();
    if (!api) return;
    const { load, refresh } = useBridgeAgentRunsStore.getState();
    const unsubscribeNotifications = subscribeBridgeRunNotificationReconciliation();
    void load();
    const unsubscribe = api.subscribeChanged((event) => void refresh(event.agentRunId));
    let lastRemindedAt: number | null = null;
    const timer = window.setInterval(() => {
      const now = new Date();
      const runs = useBridgeAgentRunsStore.getState();
      // A launch read that failed is tried again, so Bridge's view and the
      // cleanup of stops the runs moved past do not stay blocked on it.
      if (!runs.loaded) void runs.retryUnread();
      runs.pruneEnded(now.getTime());
      const minutes = Math.max(0, Math.min(1_440, useAppStore.getState().settings.runSignOffReminderMinutes || 0));
      const waiting = listWaitingSignOffs(useBridgeAgentRunsStore.getState().details).map((entry) => ({
        ...entry,
        taskTitle: notificationContext(entry.detail).taskTitle,
      }));
      const reminder = describeSignOffReminder({ waiting, now, intervalMinutes: minutes, lastRemindedAt });
      if (!reminder) return;
      lastRemindedAt = now.getTime();
      void persistRendererNotifications([reminder]);
    }, REMINDER_CHECK_MS);
    return () => {
      unsubscribe();
      unsubscribeNotifications();
      window.clearInterval(timer);
    };
  }, []);
}
