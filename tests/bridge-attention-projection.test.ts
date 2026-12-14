import { describe, expect, test } from "bun:test";
import {
  buildBridgeAttentionProjection,
  collectBridgeNotificationAttentionItems,
  getBridgeAttentionTaskKey,
  mapBridgePrAttentionKind,
  type BridgeLiveWorkspaceInput,
} from "../src/lib/bridge/attention-projection";
import type { AppNotification } from "../src/lib/notifications/notification.types";
import type { ChatMessage, Task } from "../src/types/chat";

function buildTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "Review checkout",
    provider: "codex",
    updatedAt: "2026-07-26T01:00:00.000Z",
    unread: false,
    archivedAt: null,
    controlMode: "interactive",
    controlOwner: "stave",
    ...overrides,
  };
}

function buildAssistantMessage(
  overrides: Partial<ChatMessage> = {},
): ChatMessage {
  return {
    id: "message-1",
    role: "assistant",
    model: "gpt-5.6-terra",
    providerId: "codex",
    content: "",
    isStreaming: false,
    parts: [],
    ...overrides,
  };
}

function buildNotification(
  overrides: Partial<AppNotification> = {},
): AppNotification {
  return {
    id: "notification-1",
    kind: "task.approval_requested",
    title: "Review checkout",
    body: "Bash: run tests",
    repositoryPath: "/workspace/project",
    repositoryName: "Project",
    workspaceId: "workspace-1",
    workspaceName: "checkout",
    taskId: "task-1",
    taskTitle: "Review checkout",
    turnId: "turn-1",
    providerId: "codex",
    action: {
      type: "approval",
      requestId: "approval-1",
      messageId: "message-1",
    },
    payload: {},
    createdAt: "2026-07-26T00:00:00.000Z",
    readAt: null,
    resolvedAt: null,
    expiresAt: null,
    ...overrides,
  };
}

function buildLiveWorkspace(
  overrides: Partial<BridgeLiveWorkspaceInput> = {},
): BridgeLiveWorkspaceInput {
  return {
    repositoryPath: "/workspace/project",
    repositoryName: "Project",
    workspaceId: "workspace-1",
    workspaceName: "checkout",
    tasks: [buildTask()],
    messagesByTask: {},
    activeTurnIdsByTask: {},
    providerTurnActivityByTask: {},
    ...overrides,
  };
}

describe("Bridge attention projection", () => {
  test("counts every pending question and approval once, including a persisted mirror", () => {
    const messages = [buildAssistantMessage({
      turnId: "turn-1",
      parts: [
        ...["input-1", "input-2"].map((requestId) => ({
          type: "user_input" as const, state: "input-requested" as const,
          requestId, toolName: "AskUserQuestion", questions: [],
        })),
        ...["approval-1", "approval-2"].map((requestId) => ({
          type: "approval" as const, state: "approval-requested" as const,
          requestId, toolName: "Bash", description: "Run tests",
        })),
      ],
    })];
    const projection = buildBridgeAttentionProjection({
      notifications: [buildNotification()],
      liveWorkspaces: [buildLiveWorkspace({
        messagesByTask: { "task-1": messages },
        activeTurnIdsByTask: { "task-1": "turn-1" },
      })],
      prWorkspaces: [],
    });

    expect(projection.blockingItems.map((item) => item.requestId).sort())
      .toEqual(["approval-1", "approval-2", "input-1", "input-2"]);
    expect(projection.count).toBe(4);
    expect(projection.attentionItemsByWorkspaceId["workspace-1"]).toHaveLength(4);
  });

  test("shows async requests without a live turn and excludes requests from a superseded synchronous turn", () => {
    const priorTurn = buildAssistantMessage({
      turnId: "previous-turn",
      parts: [
        { type: "user_input", requestId: "async", toolName: "AskUserQuestion", state: "input-requested", questions: [], delivery: "async" },
        { type: "user_input", requestId: "sync", toolName: "AskUserQuestion", state: "input-requested", questions: [] },
        { type: "approval", requestId: "approval-1", toolName: "Bash", description: "Run tests", state: "approval-requested" },
      ],
    });
    for (const activeTurnId of [undefined, "new-turn"]) {
      const projection = buildBridgeAttentionProjection({
        notifications: [],
        liveWorkspaces: [buildLiveWorkspace({
          messagesByTask: { "task-1": [priorTurn] },
          activeTurnIdsByTask: { "task-1": activeTurnId },
        })],
        prWorkspaces: [],
      });
      expect(projection.blockingItems.map((item) => item.requestId)).toEqual(["async"]);
    }
  });

  test("keeps unresolved cold approval notifications even when read", () => {
    const projection = buildBridgeAttentionProjection({
      notifications: [
        buildNotification({
          readAt: "2026-07-26T00:30:00.000Z",
        }),
      ],
      liveWorkspaces: [],
      prWorkspaces: [],
    });

    expect(projection.items).toHaveLength(1);
    expect(projection.items[0]).toMatchObject({
      kind: "approval",
      source: "notification",
      workspaceId: "workspace-1",
      requestId: "approval-1",
    });
  });

  test("deduplicates live and notification interactions while preserving actions", () => {
    const approvalMessage = buildAssistantMessage({
      parts: [
        {
          type: "approval",
          requestId: "approval-1",
          toolName: "Bash",
          description: "run tests",
          state: "approval-requested",
        },
      ],
    });
    const projection = buildBridgeAttentionProjection({
      notifications: [buildNotification()],
      liveWorkspaces: [
        buildLiveWorkspace({
          messagesByTask: { "task-1": [approvalMessage] },
          activeTurnIdsByTask: { "task-1": "turn-1" },
        }),
      ],
      prWorkspaces: [],
    });

    expect(projection.items).toHaveLength(1);
    expect(projection.items[0]).toMatchObject({
      id: "interaction:approval:workspace-1:task-1:approval-1",
      source: "live",
      notificationId: "notification-1",
      turnId: "turn-1",
    });
  });

  test("keeps a managed question alive after its notification is resolved", () => {
    // Managed tasks answer through the host, so their live need survives
    // without an active turn. Resolving only the notification therefore cannot
    // clear the item, which is why Dismiss must stay off live-sourced needs.
    const questionMessage = buildAssistantMessage({
      parts: [
        {
          type: "user_input",
          requestId: "input-1",
          toolName: "AskUserQuestion",
          questions: [],
          state: "input-requested",
        },
      ],
    });
    const liveWorkspaces = [
      buildLiveWorkspace({
        tasks: [buildTask({ controlMode: "managed", controlOwner: "stave" })],
        messagesByTask: { "task-1": [questionMessage] },
      }),
    ];
    const question = buildNotification({
      kind: "task.user_input_requested",
      action: null,
      payload: { requestId: "input-1" },
    });

    const before = buildBridgeAttentionProjection({
      notifications: [question],
      liveWorkspaces,
      prWorkspaces: [],
    });
    expect(before.items).toHaveLength(1);
    expect(before.items[0]).toMatchObject({
      source: "live",
      notificationId: "notification-1",
    });

    const after = buildBridgeAttentionProjection({
      notifications: [{ ...question, resolvedAt: "2026-07-26T02:00:00.000Z" }],
      liveWorkspaces,
      prWorkspaces: [],
    });
    expect(after.count).toBe(1);
    expect(after.items[0]).toMatchObject({ source: "live" });
    expect(after.items[0]?.notificationId).toBeUndefined();
  });

  test("drops resolved interactions and read terminal notifications", () => {
    const attentionItems = collectBridgeNotificationAttentionItems([
      buildNotification({
        id: "resolved",
        resolvedAt: "2026-07-26T01:00:00.000Z",
      }),
      buildNotification({
        id: "read-failure",
        kind: "task.turn_failed",
        action: null,
        readAt: "2026-07-26T01:00:00.000Z",
      }),
      buildNotification({
        id: "unread-result",
        kind: "task.turn_completed",
        action: null,
        turnId: "turn-result",
      }),
    ]);

    expect(attentionItems).toHaveLength(1);
    expect(attentionItems[0]).toMatchObject({
      kind: "result-ready",
      notificationId: "unread-result",
      turnId: "turn-result",
    });
  });

  test("orders input, approval, failure, PR blockers, results, and merge readiness", () => {
    const projection = buildBridgeAttentionProjection({
      notifications: [
        buildNotification({
          id: "approval",
        }),
        buildNotification({
          id: "input",
          kind: "task.user_input_requested",
          action: null,
          payload: { requestId: "input-1" },
        }),
        buildNotification({
          id: "failure",
          kind: "task.turn_failed",
          action: null,
          turnId: "turn-failure",
        }),
        buildNotification({
          id: "result",
          kind: "task.turn_completed",
          action: null,
          turnId: "turn-result",
        }),
      ],
      liveWorkspaces: [],
      prWorkspaces: [
        {
          repositoryPath: "/workspace/project",
          repositoryName: "Project",
          workspaceId: "workspace-pr-blocker",
          workspaceName: "blocker",
          status: "checks_failed",
          url: "https://example.test/pr/1",
          updatedAt: "2026-07-26T00:00:00.000Z",
        },
        {
          repositoryPath: "/workspace/project",
          repositoryName: "Project",
          workspaceId: "workspace-pr-ready",
          workspaceName: "ready",
          status: "ready_to_merge",
          url: "https://example.test/pr/2",
          updatedAt: "2026-07-26T00:00:00.000Z",
        },
      ],
    });

    expect(projection.items.map((item) => item.kind)).toEqual([
      "user-input",
      "approval",
      "run-failed",
      "pr-checks-failed",
      "result-ready",
      "pr-ready-to-merge",
    ]);
  });

  test("a quiet turn remains visible as review information, never as a blocking failure", () => {
    const lastEventAt = Date.parse("2026-07-26T00:50:00.000Z");
    const projection = buildBridgeAttentionProjection({
      notifications: [],
      liveWorkspaces: [
        buildLiveWorkspace({
          activeTurnIdsByTask: { "task-1": "turn-1" },
          providerTurnActivityByTask: {
            "task-1": {
              turnId: "turn-1",
              providerId: "codex",
              startedAt: lastEventAt - 60_000,
              lastEventAt,
              stalledAt: lastEventAt + 5 * 60_000,
              pendingInteraction: null,
              workItemsById: {},
              orderedWorkItemIds: [],
            } as never,
          },
        }),
      ],
      prWorkspaces: [],
    });
    expect(projection.items.map((item) => item.kind)).toEqual(["turn-stalled"]);
    expect(projection.blockingItems).toHaveLength(0);
    expect(projection.reviewItems).toHaveLength(1);
    // Quiet since the last event the turn reported.
    expect(projection.items[0]).toMatchObject({
      waitingSince: "2026-07-26T00:50:00.000Z",
      turnId: "turn-1",
    });
    expect(projection.items[0]?.detail).toBeUndefined();
  });

  test("excludes archived live tasks", () => {
    const projection = buildBridgeAttentionProjection({
      notifications: [],
      liveWorkspaces: [
        buildLiveWorkspace({
          tasks: [
            buildTask({
              archivedAt: "2026-07-26T02:00:00.000Z",
            }),
          ],
          messagesByTask: {
            "task-1": [
              buildAssistantMessage({
                parts: [
                  {
                    type: "user_input",
                    requestId: "input-1",
                    toolName: "request_user_input",
                    questions: [],
                    state: "input-requested",
                  },
                ],
              }),
            ],
          },
        }),
      ],
      prWorkspaces: [],
    });

    expect(projection.items).toEqual([]);
  });

  test("maps only actionable PR states", () => {
    expect(mapBridgePrAttentionKind("changes_requested")).toBe(
      "pr-changes-requested",
    );
    expect(mapBridgePrAttentionKind("checks_failed")).toBe("pr-checks-failed");
    expect(mapBridgePrAttentionKind("merge_conflict")).toBe("pr-merge-conflict");
    expect(mapBridgePrAttentionKind("behind_base")).toBe("pr-behind-base");
    expect(mapBridgePrAttentionKind("ready_to_merge")).toBe("pr-ready-to-merge");

    for (const status of [
      "no_pr",
      "draft",
      "review_required",
      "checks_pending",
      "merged",
      "closed_unmerged",
    ] as const) {
      expect(mapBridgePrAttentionKind(status)).toBeNull();
    }
  });

  test("ignores leftover pending parts once the turn is over", () => {
    const approvalMessage = buildAssistantMessage({
      parts: [
        {
          type: "approval",
          requestId: "approval-1",
          toolName: "Bash",
          description: "run tests",
          state: "approval-requested",
        },
      ],
    });

    const projection = buildBridgeAttentionProjection({
      notifications: [],
      liveWorkspaces: [
        buildLiveWorkspace({
          messagesByTask: { "task-1": [approvalMessage] },
          activeTurnIdsByTask: {},
        }),
      ],
      prWorkspaces: [],
    });

    expect(projection.items).toEqual([]);
  });

  test("keeps Stave-owned managed requests actionable without a renderer turn", () => {
    const approvalMessage = buildAssistantMessage({
      parts: [
        {
          type: "approval",
          requestId: "approval-1",
          toolName: "Bash",
          description: "run tests",
          state: "approval-requested",
        },
      ],
    });

    const projection = buildBridgeAttentionProjection({
      notifications: [],
      liveWorkspaces: [
        buildLiveWorkspace({
          tasks: [buildTask({ controlMode: "managed", controlOwner: "stave" })],
          messagesByTask: { "task-1": [approvalMessage] },
          activeTurnIdsByTask: {},
        }),
      ],
      prWorkspaces: [],
    });

    expect(projection.items).toHaveLength(1);
    expect(projection.items[0]).toMatchObject({
      kind: "approval",
      source: "live",
      requestId: "approval-1",
    });
  });

  test("omits externally managed requests from Stave action surfaces", () => {
    const approvalMessage = buildAssistantMessage({
      parts: [
        {
          type: "approval",
          requestId: "approval-1",
          toolName: "Bash",
          description: "run tests",
          state: "approval-requested",
        },
      ],
    });

    const projection = buildBridgeAttentionProjection({
      notifications: [
        buildNotification({
          payload: {},
        }),
      ],
      liveWorkspaces: [
        buildLiveWorkspace({
          tasks: [
            buildTask({ controlMode: "managed", controlOwner: "external" }),
          ],
          messagesByTask: { "task-1": [approvalMessage] },
          activeTurnIdsByTask: {},
        }),
      ],
      prWorkspaces: [],
    });

    expect(projection.items).toEqual([]);
  });

  test("omits notifications without an exact navigation target", () => {
    expect(
      collectBridgeNotificationAttentionItems([
        buildNotification({ repositoryPath: null }),
        buildNotification({ workspaceId: null }),
        buildNotification({ taskId: null }),
      ]),
    ).toEqual([]);
  });

  test("drops notification needs whose task has been archived", () => {
    const projection = buildBridgeAttentionProjection({
      notifications: [buildNotification()],
      liveWorkspaces: [
        buildLiveWorkspace({
          tasks: [buildTask({ archivedAt: "2026-07-26T02:00:00.000Z" })],
        }),
      ],
      prWorkspaces: [],
    });

    expect(projection.items).toEqual([]);
    expect(projection.count).toBe(0);
  });

  test("drops a closed-task notification resolved from a cold workspace shell", () => {
    const projection = buildBridgeAttentionProjection({
      notifications: [buildNotification()],
      liveWorkspaces: [],
      prWorkspaces: [],
      closedTaskKeys: new Set([
        getBridgeAttentionTaskKey("workspace-1", "task-1"),
      ]),
    });

    expect(projection.items).toEqual([]);
    expect(projection.count).toBe(0);
  });

  test("keeps a notification need when a same-id task is archived elsewhere", () => {
    const projection = buildBridgeAttentionProjection({
      notifications: [buildNotification()],
      liveWorkspaces: [
        buildLiveWorkspace({
          workspaceId: "workspace-2",
          tasks: [buildTask({ archivedAt: "2026-07-26T02:00:00.000Z" })],
        }),
      ],
      prWorkspaces: [],
    });

    expect(projection.items).toHaveLength(1);
    expect(projection.items[0]).toMatchObject({ workspaceId: "workspace-1" });
  });

  test("splits needs into blocking and review tiers", () => {
    const projection = buildBridgeAttentionProjection({
      notifications: [buildNotification()],
      liveWorkspaces: [],
      prWorkspaces: [
        {
          repositoryPath: "/workspace/project",
          repositoryName: "Project",
          workspaceId: "workspace-2",
          workspaceName: "docs",
          status: "ready_to_merge",
          url: "https://example.test/pr/1",
          updatedAt: "2026-07-26T00:00:00.000Z",
        },
      ],
    });

    expect(projection.blockingItems.map((item) => item.kind)).toEqual([
      "approval",
    ]);
    expect(projection.reviewItems.map((item) => item.kind)).toEqual([
      "pr-ready-to-merge",
    ]);
    expect(
      projection.blockingItems.length + projection.reviewItems.length,
    ).toBe(projection.count);
  });

  describe("waiting since and message", () => {
    const approvalPart = {
      type: "approval" as const,
      requestId: "approval-1",
      toolName: "Bash",
      description: "run tests",
      state: "approval-requested" as const,
    };
    const raisedAtMs = Date.parse("2026-07-26T00:42:00.000Z");
    function liveApprovalWorkspace(activityTurnId = "turn-1") {
      return buildLiveWorkspace({
        messagesByTask: {
          "task-1": [buildAssistantMessage({ id: "message-7", parts: [approvalPart] })],
        },
        activeTurnIdsByTask: { "task-1": "turn-1" },
        providerTurnActivityByTask: {
          "task-1": {
            turnId: activityTurnId,
            providerId: "codex",
            startedAt: raisedAtMs - 60_000,
            lastEventAt: raisedAtMs,
            stalledAt: null,
            pendingInteraction: "approval",
            workItemsById: {},
            orderedWorkItemIds: [],
            workGraph: {
              interactionsById: {
                "approval:approval-1": {
                  id: "approval:approval-1",
                  nodeKey: "turn:turn-1",
                  kind: "approval",
                  title: "run tests",
                  raisedAt: raisedAtMs,
                },
              },
            },
          } as never,
        },
      });
    }

    test("a live request waits from when its turn raised it, not from the task update", () => {
      const projection = buildBridgeAttentionProjection({
        notifications: [],
        liveWorkspaces: [liveApprovalWorkspace()],
        prWorkspaces: [],
      });
      expect(projection.items[0]).toMatchObject({
        source: "live",
        messageId: "message-7",
        waitingSince: "2026-07-26T00:42:00.000Z",
        createdAt: "2026-07-26T01:00:00.000Z",
      });
    });

    test("another turn's work graph says nothing about this request", () => {
      const projection = buildBridgeAttentionProjection({
        notifications: [],
        liveWorkspaces: [liveApprovalWorkspace("turn-0")],
        prWorkspaces: [],
      });
      expect(projection.items[0]?.waitingSince).toBeUndefined();
    });

    test("a merged item keeps the earliest observed start and the named message", () => {
      const projection = buildBridgeAttentionProjection({
        notifications: [
          buildNotification({ createdAt: "2026-07-26T00:40:00.000Z" }),
        ],
        liveWorkspaces: [liveApprovalWorkspace()],
        prWorkspaces: [],
      });
      expect(projection.items).toHaveLength(1);
      expect(projection.items[0]).toMatchObject({
        source: "live",
        notificationId: "notification-1",
        messageId: "message-7",
        waitingSince: "2026-07-26T00:40:00.000Z",
      });
    });

    test("cold notifications carry their own start and message", () => {
      const [approval, question] = collectBridgeNotificationAttentionItems([
        buildNotification(),
        buildNotification({
          id: "notification-2",
          kind: "task.user_input_requested",
          action: null,
          payload: { requestId: "input-1", messageId: "message-9" },
          createdAt: "2026-07-26T00:05:00.000Z",
        }),
      ]);
      expect(approval).toMatchObject({
        messageId: "message-1",
        waitingSince: "2026-07-26T00:00:00.000Z",
      });
      expect(question).toMatchObject({
        kind: "user-input",
        messageId: "message-9",
        waitingSince: "2026-07-26T00:05:00.000Z",
      });
    });

    test("pull request rows claim no waiting time", () => {
      const projection = buildBridgeAttentionProjection({
        notifications: [],
        liveWorkspaces: [],
        prWorkspaces: [
          {
            repositoryPath: "/workspace/project",
            repositoryName: "Project",
            workspaceId: "workspace-2",
            workspaceName: "docs",
            status: "checks_failed",
            url: "https://example.test/pr/2",
            updatedAt: "2026-07-26T00:00:00.000Z",
          },
        ],
      });
      expect(projection.items[0]?.waitingSince).toBeUndefined();
    });

    test("inside one urgency the longest wait comes first", () => {
      const projection = buildBridgeAttentionProjection({
        notifications: [
          buildNotification({
            id: "late",
            taskId: "task-late",
            createdAt: "2026-07-26T03:00:00.000Z",
            action: { type: "approval", requestId: "approval-late" },
          }),
          buildNotification({
            id: "early",
            taskId: "task-early",
            createdAt: "2026-07-26T01:00:00.000Z",
            action: { type: "approval", requestId: "approval-early" },
          }),
        ],
        liveWorkspaces: [],
        prWorkspaces: [],
      });
      expect(projection.items.map((item) => item.notificationId)).toEqual([
        "early",
        "late",
      ]);
    });
  });
});
