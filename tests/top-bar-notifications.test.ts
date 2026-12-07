import { describe, expect, test } from "bun:test";
import {
  countClearableHistory,
  describeClearedHistory,
  getNextNotificationView,
} from "@/components/layout/top-bar-notifications.utils";
import type { AppNotification } from "@/lib/notifications/notification.types";

describe("top-bar-notifications utils", () => {
  test("resets the notification view to unread whenever the popover opens", () => {
    expect(getNextNotificationView({
      isOpening: true,
      previousView: "history",
    })).toBe("unread");

    expect(getNextNotificationView({
      isOpening: true,
      previousView: "unread",
    })).toBe("unread");
  });

  test("keeps the current tab selection when the popover closes", () => {
    expect(getNextNotificationView({
      isOpening: false,
      previousView: "history",
    })).toBe("history");
  });

  const read = {
    id: "done", kind: "task.turn_completed", title: "Done", body: "", repositoryPath: null, repositoryName: null,
    workspaceId: "workspace-1", workspaceName: "Main", taskId: "task-1", taskTitle: "Task", turnId: null, providerId: "codex",
    action: null, payload: {}, createdAt: "2026-07-01T00:00:00.000Z", readAt: "2026-07-01T00:01:00.000Z",
  } satisfies AppNotification;
  const stop = { ...read, id: "stop", kind: "agent_run.blocked", payload: { source: "agent-run", agentRunId: "run-1" } } satisfies AppNotification;

  test("Clear history has nothing to clear when History holds only stops Stave would raise again", () => {
    expect(countClearableHistory([{ notifications: [stop] }])).toBe(0);
    expect(countClearableHistory([{ notifications: [stop] }, { notifications: [read] }])).toBe(1);
  });

  test("the message after clearing says what stayed in History", () => {
    expect(describeClearedHistory({ cleared: 2, remaining: [] })).toEqual({
      title: "Cleared 2 notifications",
      description: "Every notification that was in History was removed.",
    });
    expect(describeClearedHistory({ cleared: 1, remaining: [stop, { ...stop, id: "unread", readAt: null }] })).toEqual({
      title: "Cleared 1 notification",
      description: "1 notification stays while its agent run or Tars request still needs you.",
    });
    expect(describeClearedHistory({ cleared: 0, remaining: [stop, stop] })).toEqual({
      title: "Nothing to clear",
      description: "2 notifications stay while their agent runs or Tars requests still need you.",
    });
  });
});
