import { setTaskReadState, isTaskAutoReadSuppressed, resetTaskAutoReadSuppression } from "@/lib/task-read-state-client";
import { useEffect } from "react";
import {
  BRIDGE_RESULT_AUTO_REVIEW_DWELL_MS,
  findLatestFinishedTurnId,
  selectAutoReviewableResults,
} from "@/lib/bridge/result-auto-review";
import {
  listResultReviews,
  setResultsReviewed,
} from "@/lib/reviews/result-review-client";
import { useAppStore } from "@/store/app.store";

/** Enough headroom that a timer firing a hair early does not miss the deadline. */
const TIMER_SLACK_MS = 50;
const UNIT_SEPARATOR = "\u001f";

function isWindowFocused() {
  return (
    typeof document !== "undefined" &&
    typeof document.hasFocus === "function" &&
    document.hasFocus()
  );
}

function readSurface() {
  const state = useAppStore.getState();
  const taskId =
    state.activeAppSurface.kind === "workspace" &&
    state.activeSurface.kind === "task"
      ? state.activeSurface.taskId
      : null;
  const activeTurnId = taskId ? (state.activeTurnIdsByTask[taskId] ?? null) : null;
  return {
    workspaceId: state.activeWorkspaceId,
    taskId,
    activeTurnId,
    latestFinishedTurnId: taskId
      ? findLatestFinishedTurnId(state.messagesByTask[taskId], activeTurnId)
      : null,
    notifications: state.notifications,
  };
}

/**
 * Clears Bridge's `Result ready` and `Run failed` rows for turns the user has
 * demonstrably already looked at.
 *
 * Before this, a finished turn stayed in the Bridge rail until someone pressed
 * `Mark reviewed`, even after opening the task and reading the result — so the
 * rail filled up with work that was, from the user's point of view, done. The
 * durable result row is still the record of that review; this only supplies the
 * acknowledgement the user's own attention already implies.
 *
 * Mount once, at the shell level: the acknowledgement follows the task window,
 * not the Bridge view, and must work whether or not Bridge is open. It reads the
 * store imperatively rather than through a selector so that watching for
 * notifications and turn changes never re-renders the shell.
 */
export function useBridgeResultAutoReview() {
  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;
    /** The current uninterrupted viewing session, keyed by workspace and task. */
    let dwell: { key: string; startedAtMs: number } | null = null;
    /** Guards against re-running a pass the store has not invalidated. */
    let lastRunKey = "";
    let lastNotificationIds: string | null = null;
    /** The task the window shows, regardless of focus; a refocus is not a reopen. */
    let lastSurfaceTaskKey = "";

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const schedule = (delayMs: number) => {
      clearTimer();
      timer = window.setTimeout(() => void run(), Math.max(0, delayMs));
    };

    const run = async () => {
      timer = null;
      const session = dwell;
      if (cancelled || !session || !isWindowFocused()) {
        return;
      }
      const surface = readSurface();
      // The surface can move between arming the timer and firing it.
      if (
        !surface.taskId ||
        session.key !==
          `${surface.workspaceId}${UNIT_SEPARATOR}${surface.taskId}`
      ) {
        return;
      }

      if (isTaskAutoReadSuppressed({workspaceId:surface.workspaceId,taskId:surface.taskId})) return;

      // Only the turn the task window shows as finished may be acknowledged by
      // viewing it; its result row is matched by turn, not by storage order.
      const latestResultTurnId = surface.latestFinishedTurnId;
      let pending;
      try {
        pending = await listResultReviews({
          workspaceId: surface.workspaceId,
          taskId: surface.taskId,
          pendingOnly: true,
          includeEvidence: false,
          limit: 200,
        });
      } catch (error) {
        // Opportunistic: an unreadable result list leaves every row listed,
        // which is the safe direction. Explicit `Mark reviewed` still works.
        console.warn("[bridge] result auto-review read failed", error);
        return;
      }
      if (cancelled || dwell !== session || isTaskAutoReadSuppressed({workspaceId:surface.workspaceId,taskId:surface.taskId})) {
        return;
      }

      // Attention and manual reminders follow this viewing session. Output
      // acknowledgement stays below, fenced to the exact finished turn.
      try {
        await setTaskReadState({workspaceId:surface.workspaceId,taskId:surface.taskId,read:true,attentionOnly:true});
      } catch (error) { console.warn("[task-read] view acknowledgement failed",error); }
      if (cancelled || dwell !== session || isTaskAutoReadSuppressed({workspaceId:surface.workspaceId,taskId:surface.taskId})) return;

      const nowMs = Date.now();
      const ready = selectAutoReviewableResults({
        results: pending.results,
        surface: {
          activeWorkspaceId: surface.workspaceId,
          visibleTaskId: surface.taskId,
          windowFocused: true,
        },
        activeTurnId: surface.activeTurnId,
        latestResultTurnId,
        dwellStartedAtMs: session.startedAtMs,
        nowMs,
      });
      if (ready.length > 0) {
        try {
          await setResultsReviewed({
            scopes: ready.map((result) => ({
              repositoryPath: result.repositoryPath,
              workspaceId: result.workspaceId,
              taskId: result.taskId,
              turnId: result.turnId,
            })),
            reviewed: true,
          });
        } catch (error) {
          console.warn("[bridge] result auto-review write failed", error);
        }
      }
      if (cancelled || dwell !== session) {
        return;
      }

      /**
       * A result that landed while the user was already watching still owes its
       * own dwell, so it is skipped above. Re-arm for the moment it comes of
       * age instead of polling, which would otherwise be the only way it ever
       * clears without another store update.
       */
      const nextDueMs = pending.results
        .filter(
          (result) =>
            !result.reviewedAt &&
            result.taskId === surface.taskId &&
            result.workspaceId === surface.workspaceId &&
            result.turnId === latestResultTurnId &&
            !(surface.activeTurnId && result.turnId === surface.activeTurnId),
        )
        .map(
          (result) =>
            Date.parse(result.createdAt) + BRIDGE_RESULT_AUTO_REVIEW_DWELL_MS,
        )
        .filter((dueMs) => Number.isFinite(dueMs) && dueMs > nowMs)
        .sort((left, right) => left - right)[0];
      if (nextDueMs !== undefined) {
        schedule(nextDueMs - nowMs + TIMER_SLACK_MS);
      }
    };

    const sync = () => {
      if (cancelled) {
        return;
      }
      const surface = readSurface();
      const notificationIds = surface.notifications.filter(item => item.workspaceId === surface.workspaceId && item.taskId === surface.taskId).map(item => item.id).sort().join(UNIT_SEPARATOR);
      const notificationsChanged = lastNotificationIds !== null && notificationIds !== lastNotificationIds;
      lastNotificationIds = notificationIds;

      /**
       * The dwell survives unrelated store updates and even a new turn on the
       * same task, but not a change of task, workspace, or focus — those end the
       * viewing session this dwell was evidence for.
       */
      // An explicit unread mark lasts until the user opens the task again:
      // switching to it does, refocusing the window on it does not.
      const surfaceTaskKey = surface.taskId ? `${surface.workspaceId}${UNIT_SEPARATOR}${surface.taskId}` : "";
      if (surfaceTaskKey !== lastSurfaceTaskKey) {
        if (surface.taskId) resetTaskAutoReadSuppression({workspaceId:surface.workspaceId,taskId:surface.taskId});
        lastSurfaceTaskKey = surfaceTaskKey;
      }
      const dwellKey =
        isWindowFocused() && surface.taskId
          ? `${surface.workspaceId}${UNIT_SEPARATOR}${surface.taskId}`
          : "";
      if (!dwellKey) {
        dwell = null;
        lastRunKey = "";
        clearTimer();
        return;
      }
      if (dwell?.key !== dwellKey) {
        dwell = { key: dwellKey, startedAtMs: Date.now() };
      }

      // Only a change the store actually reported may cost another read.
      // The latest finished turn changes when a turn ends or the task's
      // messages finish loading; either is a reason to look again.
      const runKey = `${dwellKey}${UNIT_SEPARATOR}${surface.activeTurnId ?? ""}${UNIT_SEPARATOR}${surface.latestFinishedTurnId ?? ""}`;
      if (runKey === lastRunKey && !notificationsChanged) {
        return;
      }
      lastRunKey = runKey;
      schedule(
        BRIDGE_RESULT_AUTO_REVIEW_DWELL_MS -
          (Date.now() - dwell.startedAtMs) +
          TIMER_SLACK_MS,
      );
    };

    const unsubscribe = useAppStore.subscribe(sync);
    window.addEventListener("focus", sync);
    window.addEventListener("blur", sync);
    document.addEventListener("visibilitychange", sync);
    sync();

    return () => {
      cancelled = true;
      clearTimer();
      unsubscribe();
      window.removeEventListener("focus", sync);
      window.removeEventListener("blur", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);
}
