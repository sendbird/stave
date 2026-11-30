import { describe, expect, test } from "bun:test";
import { selectActivityMessages } from "@/components/session/activity-detail.utils";
import type { ChatMessage } from "@/types/chat";

function message(id: string, text: string): ChatMessage {
  return {
    id,
    role: "assistant",
    model: "gpt-5.6-sol",
    providerId: "codex",
    content: text,
    isStreaming: true,
    parts: [{ type: "text", text }],
  };
}

describe("ActivityDetailDialog live child attribution", () => {
  test("reads selected inactive child updates without falling back to parent messages", () => {
    const parent = message("parent-1", "Parent only text");
    const first = message("child-1", "Child started");
    const latest = message("child-2", "Child event arrived live");
    const baseState = {
      activeWorkspaceId: "parent-workspace",
      messagesByTask: { "parent-task": [parent] },
      taskWorkspaceIdById: { "delegated-task": "child-workspace" },
      workspaceRuntimeCacheById: {
        "child-workspace": {
          messagesByTask: { "delegated-task": [first] },
        },
      },
    };

    expect(selectActivityMessages({
      state: baseState,
      parentTaskId: "parent-task",
      delegatedTaskId: "delegated-task",
    })).toEqual([first]);

    expect(selectActivityMessages({
      state: {
        ...baseState,
        workspaceRuntimeCacheById: {
          "child-workspace": {
            messagesByTask: { "delegated-task": [first, latest] },
          },
        },
      },
      parentTaskId: "parent-task",
      delegatedTaskId: "delegated-task",
    })).toEqual([first, latest]);
  });

  test("returns no messages when a child's workspace cannot be attributed", () => {
    expect(selectActivityMessages({
      state: {
        activeWorkspaceId: "parent-workspace",
        messagesByTask: {
          "parent-task": [message("parent-1", "Parent only text")],
        },
        taskWorkspaceIdById: {},
        workspaceRuntimeCacheById: {},
      },
      parentTaskId: "parent-task",
      delegatedTaskId: "delegated-task",
    })).toEqual([]);
  });

  // Regression for React error #185: the dialog reads this selector through a
  // Zustand v5 hook, so an unchanged state must yield the same reference.
  test("returns a stable reference for every empty fallback", () => {
    const state = {
      activeWorkspaceId: "parent-workspace",
      messagesByTask: {},
      taskWorkspaceIdById: { "uncached-task": "child-workspace" },
      workspaceRuntimeCacheById: {},
    };
    const cases = [
      { parentTaskId: "parent-task" },
      { parentTaskId: "parent-task", delegatedTaskId: "unattributed-task" },
      {
        parentTaskId: "parent-task",
        delegatedTaskId: "active-task",
        delegatedWorkspaceId: "parent-workspace",
      },
      { parentTaskId: "parent-task", delegatedTaskId: "uncached-task" },
    ];
    for (const args of cases) {
      const first = selectActivityMessages({ state, ...args });
      expect(first).toEqual([]);
      expect(selectActivityMessages({ state, ...args })).toBe(first);
    }
  });
});

describe("ActivityDetailDialog status", () => {
  test("says the call's state in the activity row's words, never the raw part state", async () => {
    const { toolCallStatus } = await import("@/components/session/ActivityDetailDialog");
    expect(toolCallStatus(undefined)).toBeNull();
    expect(toolCallStatus({ state: "input-streaming" })).toBe("running");
    expect(toolCallStatus({ state: "input-available" })).toBe("running");
    expect(toolCallStatus({ state: "output-available" })).toBe("completed");
    expect(toolCallStatus({ state: "output-error" })).toBe("failed");
    const { i18n } = await import("@/i18n");
    expect(i18n.t("session:activityDetailDialog.result")).toBe("Result");
  });
});
