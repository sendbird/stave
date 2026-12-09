import { afterEach, beforeEach, expect, test } from "bun:test";
import { applyAppLocale } from "@/i18n";
import { applyHandoffDraft, emptyHandoffRecord, type TaskHandoffRecord } from "../src/lib/task-context/handoff-record";
import { buildHandoffFollowUpDraft, listHandoffFollowUpItems } from "../src/lib/task-context/handoff-follow-up";
import { useAppStore } from "../src/store/app.store";
import { collectTaskReferenceContextParts } from "../src/store/attached-task-context-runtime";
import { useTaskHandoffStore } from "../src/store/task-handoff-store";
import { flushPendingSnapshotPersists } from "../src/store/workspace-session-state";
import type { ChatMessage, Task } from "../src/types/chat";

const AT = "2026-12-09T10:00:00.000Z";
const RECORD = applyHandoffDraft({
  record: emptyHandoffRecord(),
  draft: {
    goal: "Ship CSV export",
    decisions: "- Keep the column order\n- Use semicolons",
    verified: "Export tests pass",
    remaining: "- Add a filename prompt",
    cautions: "Do not touch the billing exporter",
  },
  at: AT,
});
const task = (id: string): Task => ({ id, title: id === "source" ? "CSV export" : id, provider: "codex", updatedAt: "now", unread: false, controlMode: "interactive", controlOwner: "stave" });
const reply: ChatMessage = { id: "reply", role: "assistant", model: "test", providerId: "codex", content: "Long conversation result", parts: [] };
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

let saved: TaskHandoffRecord = RECORD;

// Earlier test files can leave a partial window or another locale behind.
beforeEach(() => {
  saved = RECORD;
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} },
    api: { persistence: { readTaskHandoff: async () => ({ ok: true, record: saved }) } },
  } });
  applyAppLocale("en");
});

function prepare(record: TaskHandoffRecord = RECORD) {
  saved = record;
  useAppStore.setState({
    ...useAppStore.getInitialState(),
    activeWorkspaceId: "workspace", activeTaskId: "source",
    workspaces: [{ id: "workspace", name: "Workspace", updatedAt: "now" }],
    tasks: [task("source")], taskWorkspaceIdById: { source: "workspace" },
    messagesByTask: { source: [reply] }, messageCountByTask: { source: 1 },
  });
  useAppStore.getState().updatePromptDraft({ taskId: "source", patch: { text: "Source draft" } });
  return { save: (next: TaskHandoffRecord) => { saved = next; } };
}

afterEach(async () => {
  await flushPendingSnapshotPersists();
  useAppStore.setState(useAppStore.getInitialState());
  useTaskHandoffStore.setState({ records: {} });
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
  applyAppLocale("en");
});

test("the items offered are the saved goal, decisions, verified and remaining work, not cautions", () => {
  expect(listHandoffFollowUpItems(RECORD).map((item) => item.id)).toEqual(["goal", "decisions", "verified", "remaining"]);
  expect(listHandoffFollowUpItems(null)).toEqual([]);
  expect(listHandoffFollowUpItems(emptyHandoffRecord())).toEqual([]);
});

test("the draft holds only the chosen items of that revision and a link to the source", () => {
  const draft = buildHandoffFollowUpDraft({
    record: RECORD, sections: ["remaining", "decisions"], source: { workspaceId: "workspace", taskId: "source", title: "CSV export" },
  })!;
  expect(draft).toBe([
    `Continuing from “CSV export” (handoff revision ${RECORD.revision}).`,
    "stave://workspace/workspace/task/source",
    "## Decisions\n- Keep the column order\n- Use semicolons",
    "## Remaining\n- Add a filename prompt",
  ].join("\n\n"));
  expect(draft).not.toContain("Ship CSV export");
  expect(draft).not.toContain("Export tests pass");
  expect(draft).not.toContain("billing");
  expect(buildHandoffFollowUpDraft({ record: RECORD, sections: [], source: { workspaceId: "w", taskId: "t", title: "T" } })).toBeNull();
  applyAppLocale("ko");
  expect(buildHandoffFollowUpDraft({ record: RECORD, sections: ["goal"], source: { workspaceId: "w", taskId: "t", title: "T" } }))
    .toContain("## 목표\nShip CSV export");
});

test("a new task in the same workspace gets the two chosen items; the source task and its conversation stay as they were", async () => {
  prepare();
  const sourceBefore = useAppStore.getState().messagesByTask.source;
  const result = await useAppStore.getState().createTaskFromHandoffItems({
    taskId: "source", workspaceId: "workspace", revision: RECORD.revision, sections: ["decisions", "remaining"],
  });
  expect(result).toMatchObject({ ok: true });
  const state = useAppStore.getState();
  const nextId = result.ok ? result.taskId! : "";
  expect(nextId).not.toBe("source");
  expect(state.activeTaskId).toBe(nextId);
  expect(state.tasks.find((row) => row.id === nextId)?.title).toBe("Follow-up: CSV export");
  const draft = state.promptDraftByTask[nextId]!;
  expect(draft.text).toBe(buildHandoffFollowUpDraft({
    record: RECORD, sections: ["decisions", "remaining"], source: { workspaceId: "workspace", taskId: "source", title: "CSV export" },
  }));
  expect(draft.attachments ?? []).toEqual([]);
  expect(state.messagesByTask[nextId]).toEqual([]);
  // The source keeps its conversation and its own draft.
  expect(state.messagesByTask.source).toBe(sourceBefore);
  expect(state.promptDraftByTask.source?.text).toBe("Source draft");
  // The link adds none of the source conversation to the new task's request.
  const contexts = await collectTaskReferenceContextParts({
    getState: useAppStore.getState, prompt: draft.text, promptDraft: draft, currentTaskId: nextId,
    tasks: state.tasks, messagesByTask: state.messagesByTask,
  });
  expect(contexts).toEqual([]);
});

test("a record saved again after the review is refused, and no task is made", async () => {
  const harness = prepare();
  harness.save(applyHandoffDraft({
    record: RECORD, draft: { goal: "Changed goal", decisions: "", verified: "", remaining: "", cautions: "" }, at: AT,
  }));
  const tasksBefore = useAppStore.getState().tasks;
  const result = await useAppStore.getState().createTaskFromHandoffItems({
    taskId: "source", workspaceId: "workspace", revision: RECORD.revision, sections: ["goal"],
  });
  expect(result).toMatchObject({ ok: false });
  expect(useAppStore.getState().tasks).toBe(tasksBefore);
});

test.each(["other-workspace", "deleted-source", "nothing-chosen"])("refuses %s without making a task", async (scenario) => {
  prepare();
  if (scenario === "other-workspace") useAppStore.setState({ activeWorkspaceId: "elsewhere" });
  if (scenario === "deleted-source") useAppStore.setState({ tasks: [] });
  const tasksBefore = useAppStore.getState().tasks;
  const result = await useAppStore.getState().createTaskFromHandoffItems({
    taskId: "source", workspaceId: "workspace", revision: RECORD.revision, sections: [],
  });
  expect(result.ok).toBe(false);
  expect(useAppStore.getState().tasks).toBe(tasksBefore);
});
