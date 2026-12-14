import { afterEach, describe, expect, test } from "bun:test";
import { deleteBridgeTask, removeDeletedBridgeTask } from "@/lib/bridge/task-control-client";
import { useAppStore } from "@/store/app.store";
import { useBridgeWorkspaceShellsStore } from "@/store/bridge-workspace-shells-store";
import { createEmptyWorkspaceState } from "@/store/workspace-session-state";

const initial = useAppStore.getState();
const originalWindow = globalThis.window;
const task = (id: string) => ({ id, title: id, provider: "codex" as const,
  updatedAt: "2026-11-16T00:00:00.000Z", archivedAt: "2026-11-16T00:00:00.000Z", unread: false });
const session = () => ({ ...createEmptyWorkspaceState(), tasks: [task("deleted"), task("kept")],
  activeTaskId: "deleted", activeSurface: { kind: "task" as const, taskId: "deleted" },
  openTaskTabIds: ["deleted", "kept"], messageCountByTask: { deleted: 3, kept: 2 },
  providerSessionByTask: { deleted: { codex: "session" }, kept: { codex: "other" } } });

afterEach(() => {
  useAppStore.setState(initial, true);
  useBridgeWorkspaceShellsStore.setState({ byWorkspaceId: {} });
  globalThis.window = originalWindow;
});

describe("Bridge deletion renderer reconciliation", () => {
  test("removes deleted task references without changing another task", () => {
    const before = session();
    const after = removeDeletedBridgeTask(before, "deleted");
    expect(after.tasks.map((item) => item.id)).toEqual(["kept"]);
    expect(after.openTaskTabIds).toEqual(["kept"]);
    expect(after.activeTaskId).toBe("");
    expect(after.activeSurface).toEqual({ kind: "task", taskId: "" });
    expect(after.messageCountByTask).toEqual({ kept: 2 });
    expect(after.providerSessionByTask).toEqual({ kept: { codex: "other" } });
    expect(before.tasks).toHaveLength(2);
  });

  test("a host refusal preserves current and cached task state", async () => {
    const before = session();
    useAppStore.setState({ ...before, activeWorkspaceId: "ws", workspaceRuntimeCacheById: { ws: before } });
    globalThis.window = { api: { taskControl: { deletePermanently: async () => ({ ok: false, message: "running" }) } } } as unknown as Window & typeof globalThis;
    const result = await deleteBridgeTask({ workspaceId: "ws", taskId: "deleted" });
    expect(result).toEqual({ ok: false, message: "running" });
    expect(useAppStore.getState().tasks).toBe(before.tasks);
    expect(useAppStore.getState().workspaceRuntimeCacheById.ws).toBe(before);
  });

  test("deleting a parent releases retained children in current, cached and cold workspaces", async () => {
    const parent = session();
    const child = { ...task("child"), parentTaskId: "deleted" };
    const childSession = { ...session(), tasks: [child] };
    useAppStore.setState({ ...childSession, activeWorkspaceId:"child-workspace", workspaceRuntimeCacheById:{parent,child:childSession} });
    useBridgeWorkspaceShellsStore.setState({byWorkspaceId:{cold:{status:"loaded",shell:childSession}}});
    globalThis.window = {api:{taskControl:{deletePermanently:async()=>({ok:true})}}} as unknown as Window & typeof globalThis;
    await deleteBridgeTask({workspaceId:"parent",taskId:"deleted"});
    expect(useAppStore.getState().tasks[0]?.parentTaskId).toBeNull();
    expect(useAppStore.getState().workspaceRuntimeCacheById.child?.tasks[0]?.parentTaskId).toBeNull();
    const cold = useBridgeWorkspaceShellsStore.getState().byWorkspaceId.cold;
    expect(cold?.status === "loaded" && cold.shell?.tasks[0]?.parentTaskId).toBeNull();
    expect(useAppStore.getState().tasks[0]?.title).toBe("child");
  });

  test("a successful host deletion purges current, inactive and cold snapshots", async () => {
    const before = session();
    useAppStore.setState({ ...before, activeWorkspaceId: "ws", workspaceRuntimeCacheById: { ws: before }, taskWorkspaceIdById: { deleted: "ws", kept: "ws" } });
    useBridgeWorkspaceShellsStore.setState({ byWorkspaceId: { ws: { status: "loaded", shell: before } } });
    const calls: unknown[] = [];
    globalThis.window = { api: { taskControl: { deletePermanently: async (args: unknown) => { calls.push(args); return { ok: true }; } } } } as unknown as Window & typeof globalThis;
    await deleteBridgeTask({ workspaceId: "ws", taskId: "deleted" });
    expect(calls).toEqual([{ workspaceId: "ws", taskId: "deleted" }]);
    expect(useAppStore.getState().tasks.map((item) => item.id)).toEqual(["kept"]);
    expect(useAppStore.getState().workspaceRuntimeCacheById.ws?.tasks.map((item) => item.id)).toEqual(["kept"]);
    expect(useAppStore.getState().taskWorkspaceIdById).toEqual({ kept: "ws" });
    const entry = useBridgeWorkspaceShellsStore.getState().byWorkspaceId.ws;
    expect(entry?.status === "loaded" && entry.shell?.tasks.map((item) => item.id)).toEqual(["kept"]);
  });
});
