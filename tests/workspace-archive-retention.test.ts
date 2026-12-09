import { afterEach, expect, test } from "bun:test";
import { classifyArchiveRetention, readArchiveRetention } from "@/lib/agent-runs/archive-retention";

const SAVED_PAGE = "stave-render://frame/0123456789abcdef-00000000-0000-4000-8000-000000000000?net=blocked";

function run(id: string, state: string, artifacts: Record<string, unknown>[], workflow = "Ship the change") {
  return {
    agentRun: { id, state, workflow: { name: workflow } },
    stages: [
      { report: { outcome: "complete", artifacts } },
      { report: { outcome: "blocked", missing: "x" } },
      { report: null },
    ],
  } as never;
}

test("saved pages, saved copies and ended run reports are kept; localhost and live app links need a server", () => {
  const retention = classifyArchiveRetention([
    run("run-1", "completed", [
      { label: "Comparison", url: SAVED_PAGE, livePreview: { scriptId: "dev", url: "http://localhost:5173/" } },
      { label: "Test log", url: "file:///tmp/ws/.stave/scratch/tests.log", savedAt: "2026-12-01T00:00:00.000Z" },
      { label: "Dev page", url: "http://127.0.0.1:4173/settings" },
      // Neither can be promised: an unsaved local file and an ordinary web link.
      { label: "Workspace file", url: "file:///tmp/ws/report.html" },
      { label: "Docs", url: "https://example.com/docs" },
    ]),
    run("run-2", "running", [{ label: "Comparison again", url: SAVED_PAGE }]),
  ]);
  expect(retention.kept).toEqual([
    { kind: "report", label: "Ship the change", key: "report:run-1" },
    { kind: "saved-page", label: "Comparison again", key: SAVED_PAGE },
    { kind: "saved-file", label: "Test log", key: "file:///tmp/ws/.stave/scratch/tests.log" },
  ]);
  expect(retention.needsServer).toEqual([
    { kind: "live-preview", label: "Comparison", key: "http://localhost:5173/" },
    { kind: "live-preview", label: "Dev page", key: "http://127.0.0.1:4173/settings" },
  ]);
});

test("a workspace without runs keeps nothing and needs nothing", () => {
  expect(classifyArchiveRetention([])).toEqual({ kept: [], needsServer: [] });
});

const originalWindow = globalThis.window;
afterEach(() => { Object.assign(globalThis, { window: originalWindow }); });

test("a failed read reports nothing rather than an incomplete list", async () => {
  const detail = run("run-1", "completed", []);
  Object.assign(globalThis, { window: { api: { agentRuns: {
    list: async ({ workspaceId }: { workspaceId: string }) => workspaceId === "broken"
      ? { ok: false, agentRuns: [] }
      : { ok: true, agentRuns: [{ id: "run-1" }] },
    get: async () => ({ ok: true, agentRun: detail }),
  } } } });
  expect(await readArchiveRetention(["ws"])).toEqual({ kept: [{ kind: "report", label: "Ship the change", key: "report:run-1" }], needsServer: [] });
  expect(await readArchiveRetention(["ws", "broken"])).toBeNull();
  Object.assign(globalThis, { window: { api: {} } });
  expect(await readArchiveRetention(["ws"])).toBeNull();
});
