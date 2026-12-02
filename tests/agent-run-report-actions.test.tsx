import { afterEach, expect, mock, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RepositoryMemoryStore } from "../electron/persistence/repository-memory-store";
import { useAgentRunReportActions, type AgentRunReportActions } from "../src/components/agent-runs/useAgentRunReportActions";
import type { AgentRunDetail } from "../src/lib/agent-runs/api";
import type { RepositoryMemoryRememberArgs } from "../src/lib/repository-memory";
import { agentRunFixture } from "./fixtures/agent-run-fixtures";

const handlers = new Map<string, (event: unknown, args: unknown) => Promise<unknown>>();
let store: RepositoryMemoryStore;
mock.module("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, args: unknown) => Promise<unknown>) =>
      handlers.set(channel, handler),
  },
}));
mock.module("../electron/main/state", () => ({
  ensurePersistenceReady: async () => ({
    rememberRepositoryMemory: store.remember.bind(store),
  }),
}));
const { registerRepositoryMemoryHandlers } = await import("../electron/main/ipc/repository-memory");
registerRepositoryMemoryHandlers();

const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
let database: Database;
afterEach(() => {
  database?.close();
  if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

const DECISIONS = [
  { decision: "Keep drafts local", reason: "The editor supports offline work." },
  { decision: "Use explicit retries", reason: "The job already records each attempt." },
];

function setup(collectAutomatically = true, decisions = DECISIONS) {
  database = new Database(":memory:");
  store = new RepositoryMemoryStore(database);
  const { agentRun, stages } = agentRunFixture();
  const { repositoryPath } = agentRun;
  store.settings.save({ repositoryPath, patch: { collectAutomatically }, expectedRevision: 0 });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      api: {
        repositoryMemory: {
          remember: (args: RepositoryMemoryRememberArgs) => handlers.get("repository-memory:remember")!({}, args),
        },
      },
    },
  });
  const detail: AgentRunDetail = {
    agentRun,
    stages,
    events: [],
    report: {
      agentRunId: agentRun.id,
      workflowName: "Draft decisions",
      assignment: "Record the decisions.",
      outcome: "completed",
      reason: null,
      startedAt: agentRun.createdAt,
      endedAt: "2026-09-26T10:30:00.000Z",
      turnCount: 1,
      stages: [{
        stageId: "work",
        title: "Work",
        kind: "ai",
        status: "completed",
        attempts: 1,
        summary: "Decisions recorded.",
        decisions,
        evidence: [],
        detail: null,
        plan: null,
      }],
      acceptanceCriteria: [],
      links: [],
      leftBehind: [],
    },
  };
  const actions: AgentRunReportActions = {};
  function ReadActions() {
    Object.assign(actions, useAgentRunReportActions(detail));
    return null;
  }
  renderToStaticMarkup(createElement(ReadActions));
  return {
    save: actions.saveDecisions!,
    list: () => store.list({ repositoryPath }),
    forgetSecond: () => {
      const { decision, reason } = DECISIONS[1]!;
      const result = store.remember({
        repositoryPath, kind: "decision", content: `${decision} — ${reason}`, confidence: 0.9, recallMode: "candidate",
      })!;
      store.softDelete({ id: result.memory.id });
    },
  };
}

test("report decisions are stored with the count returned to the user", async () => {
  const report = setup();
  const message = await report.save();
  const rows = report.list();

  expect(rows).toHaveLength(2);
  expect(rows.every((row) => row.recallMode === "candidate" && row.sourceTaskId === "task-1")).toBe(true);
  expect(message).toContain(`Saved ${rows.length} decisions`);
});

test("report save reports a refusal when the store saves nothing", async () => {
  const report = setup(false);

  await expect(report.save()).rejects.toThrow("The decisions were not saved.");
  expect(report.list()).toEqual([]);
});

test("report save reports the stored count when a forgotten decision is rejected", async () => {
  const report = setup();
  report.forgetSecond();

  await expect(report.save()).rejects.toThrow("Saved 1 of 2 decisions");
  expect(report.list()).toHaveLength(1);
});

test("report save reports the stored count when a later database write fails", async () => {
  const report = setup();
  database.exec(`CREATE TRIGGER reject_second_decision BEFORE INSERT ON repository_memories
    WHEN new.content LIKE 'Use explicit retries%' BEGIN SELECT RAISE(ABORT, 'Test write failure'); END;`);

  await expect(report.save()).rejects.toThrow("Saved 1 of 2 decisions");
  expect(report.list()).toHaveLength(1);
});

test("report save counts a repeated decision once", async () => {
  const report = setup(true, [DECISIONS[0]!, DECISIONS[0]!]);

  expect(await report.save()).toContain("Saved 1 decision");
  expect(report.list()).toHaveLength(1);
});
