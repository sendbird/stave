import { afterEach, expect, test } from "bun:test";
import {
  loadAllTaskMessages,
  loadTaskMessagesPage,
  upsertWorkspace,
  type WorkspaceSnapshot,
} from "@/lib/db/workspaces.db";
import { createEmptyWorkspaceInformation } from "@/lib/workspace-information";
import type { ChatMessage, Task } from "@/types/chat";
import { createLargeToolMessages, expectedReplayTextMessages } from "./task-message-replay-fixture";

const originalWindow = globalThis.window;

function createMemoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

function buildTask(id: string): Task {
  return {
    id,
    title: id,
    provider: "claude-code",
    updatedAt: "2026-07-31T00:00:00.000Z",
    unread: false,
  };
}

function buildMessage(id: string): ChatMessage {
  return {
    id,
    role: "user",
    model: "user",
    providerId: "user",
    content: id,
    parts: [{ type: "text", text: id }],
  };
}

function buildSnapshot(args: {
  tasks: Task[];
  messagesByTask: WorkspaceSnapshot["messagesByTask"];
}): WorkspaceSnapshot {
  return {
    activeTaskId: args.tasks[0]?.id ?? "",
    tasks: args.tasks,
    messagesByTask: args.messagesByTask,
    promptDraftByTask: {},
    providerSessionByTask: {},
    workspaceInformation: createEmptyWorkspaceInformation(),
  };
}

afterEach(() => {
  (globalThis as { window: typeof globalThis.window }).window = originalWindow;
});

test("browser quota failure rejects the save and retains the last durable messages", async () => {
  const localStorage = createMemoryStorage();
  (globalThis as { window: unknown }).window = { localStorage };
  const task = buildTask("quota-task");
  await upsertWorkspace({
    id: "quota-workspace",
    name: "Quota",
    snapshot: buildSnapshot({
      tasks: [task],
      messagesByTask: { [task.id]: [buildMessage("saved")] },
    }),
  });
  localStorage.setItem = () => {
    throw new Error("Quota exceeded");
  };
  await expect(
    upsertWorkspace({
      id: "quota-workspace",
      name: "Quota",
      snapshot: buildSnapshot({
        tasks: [task],
        messagesByTask: { [task.id]: [buildMessage("unsaved")] },
      }),
    }),
  ).rejects.toThrow("Quota exceeded");
  const page = await loadTaskMessagesPage({
    workspaceId: "quota-workspace",
    taskId: task.id,
    limit: 10,
    offset: 0,
  });
  expect(page.messages.map((message) => message.id)).toEqual(["saved"]);
});

test("browser fallback preserves omitted message pages for retained tasks", async () => {
  const localStorage = createMemoryStorage();
  const taskA = buildTask("task-a");
  const taskB = buildTask("task-b");
  localStorage.setItem(
    "stave:workspace-fallback:v1",
    JSON.stringify([
      {
        id: "ws-fallback",
        name: "Fallback",
        updatedAt: "2026-07-31T00:00:00.000Z",
        snapshot: buildSnapshot({
          tasks: [taskA, taskB],
          messagesByTask: {
            "task-a": [buildMessage("a-old")],
            "task-b": [buildMessage("b-durable")],
          },
        }),
      },
    ]),
  );
  (globalThis as { window: unknown }).window = { localStorage };

  await upsertWorkspace({
    id: "ws-fallback",
    name: "Fallback",
    snapshot: buildSnapshot({
      tasks: [taskA, taskB],
      messagesByTask: { "task-a": [buildMessage("a-new")] },
    }),
  });

  const preserved = await loadTaskMessagesPage({
    workspaceId: "ws-fallback",
    taskId: "task-b",
    limit: 10,
    offset: 0,
  });
  expect(preserved.messages.map((message) => message.id)).toEqual([
    "b-durable",
  ]);

  await upsertWorkspace({
    id: "ws-fallback",
    name: "Fallback",
    snapshot: buildSnapshot({
      tasks: [taskA],
      messagesByTask: { "task-a": [] },
    }),
  });

  const removed = await loadTaskMessagesPage({
    workspaceId: "ws-fallback",
    taskId: "task-b",
    limit: 10,
    offset: 0,
  });
  expect(removed.messages).toEqual([]);
  const explicitlyCleared = await loadTaskMessagesPage({
    workspaceId: "ws-fallback",
    taskId: "task-a",
    limit: 10,
    offset: 0,
  });
  expect(explicitlyCleared.messages).toEqual([]);
});

test("loads complete task history in chronological pages", async () => {
  const localStorage = createMemoryStorage();
  const task = buildTask("task-paged");
  const messages = Array.from({ length: 1_205 }, (_, index) =>
    buildMessage(`message-${String(index).padStart(4, "0")}`),
  );
  localStorage.setItem(
    "stave:workspace-fallback:v1",
    JSON.stringify([
      {
        id: "ws-paged",
        name: "Paged",
        updatedAt: "2026-07-31T00:00:00.000Z",
        snapshot: buildSnapshot({
          tasks: [task],
          messagesByTask: { [task.id]: messages },
        }),
      },
    ]),
  );
  (globalThis as { window: unknown }).window = { localStorage };

  const loaded = await loadAllTaskMessages({
    workspaceId: "ws-paged",
    taskId: task.id,
  });

  expect(loaded).toHaveLength(messages.length);
  expect(loaded.map((message) => message.id)).toEqual(
    messages.map((message) => message.id),
  );
});

test("content Find in browser dev searches persisted inline messages without a native bridge",async()=>{
  const storage=createMemoryStorage();
  (globalThis as {window:unknown}).window={localStorage:storage};
  await upsertWorkspace({id:"dev-find",name:"Dev",snapshot:buildSnapshot({tasks:[buildTask("t")],messagesByTask:{t:[buildMessage("devneedle")]}})});
  const {searchTaskContent}=await import("@/lib/db/content-search.db");
  const response=await searchTaskContent({query:"devneedle",workspaceId:"dev-find",taskId:"t"});
  expect(response.ok && response.results.map(hit=>hit.messageId)).toEqual(["devneedle"]);
});


test.each(["local storage", "inline IPC snapshot"] as const)(
  "projects large messages using the %s fallback",
  async (fallback) => {
    const workspaceId = "ws-replay";
    const task = buildTask("task-1");
    const messages = createLargeToolMessages();
    const snapshot = buildSnapshot({ tasks: [task], messagesByTask: { [task.id]: messages } });
    const localStorage = createMemoryStorage();
    if (fallback === "local storage") {
      localStorage.setItem("stave:workspace-fallback:v1", JSON.stringify([
        { id: workspaceId, name: workspaceId, updatedAt: task.updatedAt, snapshot },
      ]));
      (globalThis as { window: unknown }).window = { localStorage };
    } else {
      (globalThis as { window: unknown }).window = {
        localStorage,
        api: { persistence: {
          listWorkspaces: async () => ({ ok: true, rows: [] }),
          loadWorkspace: async () => ({ ok: true, snapshot }),
          upsertWorkspace: async () => ({ ok: true }),
        } },
      };
    }

    const query = { workspaceId, taskId: task.id };
    expect(await loadTaskMessagesPage({ ...query, limit: 3, projection: "replay-text" })).toEqual({
      messages: expectedReplayTextMessages, totalCount: 3, limit: 3, offset: 0, hasMoreOlder: false,
    });
    expect(await loadTaskMessagesPage({ ...query, messageId: "m-2", limit: 1, projection: "replay-text" })).toEqual({
      messages: [expectedReplayTextMessages[1]], totalCount: 3, limit: 1, offset: 1, hasMoreOlder: true,
    });
    expect((await loadTaskMessagesPage({ ...query, limit: 3 })).messages)
      .toEqual(messages.map((message) => ({ ...message, isStreaming: false })));
  },
);
