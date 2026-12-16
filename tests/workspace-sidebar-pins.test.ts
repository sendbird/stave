import { expect, test } from "bun:test";
import {
  orderSidebarRepositoriesByPins,
  type RepositorySidebarCollapsedRepositoryView,
} from "@/components/layout/RepositoryWorkspaceSidebar.utils";
import { runWorkspaceCleanupAction } from "@/lib/workspace-cleanup-activity";
import type { WorkspaceCleanupApi } from "@/lib/workspace-cleanup-contract";
import { useAppStore } from "@/store/app.store";
import { defaultSettings } from "@/store/app-settings";
import type { AppState } from "@/store/app-store.types";
import { refreshWorkspaceCleanupRegistry } from "@/store/workspace-cleanup-sync";
import { moveWorkspacePinGroup } from "@/store/workspace-sidebar-pins";

function repository(name: string, ids: string[]): RepositorySidebarCollapsedRepositoryView {
  return {
    repositoryPath: `/tmp/${name}`,
    repositoryName: name,
    workspaces: ids.map((id) => ({ id, name: id, isDefault: false })),
    workspacePathById: {},
    activeWorkspaceId: ids[0] ?? "",
    isCurrent: false,
  };
}

test("repository and workspace pin reordering preserves regular registry order", () => {
  const pins = ["a-1", "c-1", "a-3"];
  const registry = [
    repository("a", ["a-1", "a-2", "a-3"]),
    repository("b", ["b-1"]),
    repository("c", ["c-1"]),
  ];
  const workspaceOrder = moveWorkspacePinGroup(pins, [["a-1"], ["a-3"]], 1, 0);
  expect(workspaceOrder).toEqual(["a-3", "c-1", "a-1"]);
  expect(orderSidebarRepositoriesByPins(registry, workspaceOrder)[0]?.workspaces.map(({ id }) => id))
    .toEqual(["a-3", "a-1", "a-2"]);

  const repositoryOrder = moveWorkspacePinGroup(workspaceOrder, [["a-3", "a-1"], ["c-1"]], 1, 0);
  expect(orderSidebarRepositoriesByPins(registry, repositoryOrder).map(({ repositoryName }) => repositoryName))
    .toEqual(["c", "a", "b"]);
  expect(orderSidebarRepositoriesByPins(registry, ["a-1"]).map(({ repositoryName }) => repositoryName))
    .toEqual(["a", "b", "c"]);
  expect(orderSidebarRepositoriesByPins(registry, ["a-1"])[0]?.workspaces.map(({ id }) => id))
    .toEqual(["a-1", "a-2", "a-3"]);
});

test("cleanup clears a removed pin, and restoring that workspace leaves it unpinned", async () => {
  let registry = [repository("a", ["kept"])];
  let state = {
    settings: { ...defaultSettings, sidebarPinnedWorkspaceIds: ["removed", "kept", "background"] },
    repositoryPath: null,
  } as AppState;
  const store = {
    getState: () => state,
    setState: (patch: Partial<AppState>) => { state = { ...state, ...patch }; },
  };
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  let registryOk = false;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      api: {
        persistence: {
          listWorkspaces: async () => ({ ok: true, rows: [] }),
          loadWorkspace: async () => ({ ok: true, snapshot: null }),
          upsertWorkspace: async () => ({ ok: true }),
          loadRepositoryRegistry: async () => ({ ok: registryOk, repositories: registry }),
        },
      },
    },
  });
  try {
    await expect(refreshWorkspaceCleanupRegistry(store)).rejects.toThrow("Failed to load repository registry");
    expect(state.settings.sidebarPinnedWorkspaceIds).toEqual(["removed", "kept", "background"]);
    registryOk = true;
    registry.push(repository("b", ["background"]));
    await refreshWorkspaceCleanupRegistry(store);
    expect(state.settings.sidebarPinnedWorkspaceIds).toEqual(["kept", "background"]);
    registry = [repository("a", ["kept", "removed"]), registry[1]!];
    await refreshWorkspaceCleanupRegistry(store);
    expect(state.settings.sidebarPinnedWorkspaceIds).toEqual(["kept", "background"]);
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("a registry request cannot remove a workspace pin created while the read is pending", async () => {
  let state = {
    settings: { ...defaultSettings, sidebarPinnedWorkspaceIds: ["kept"] },
    repositoryPath: null,
  } as AppState;
  const store = {
    getState: () => state,
    setState: (patch: Partial<AppState>) => { state = { ...state, ...patch }; },
  };
  const response = Promise.withResolvers<{ ok: boolean; repositories: RepositorySidebarCollapsedRepositoryView[] }>();
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { api: { persistence: {
      listWorkspaces: async () => ({ ok: true, rows: [] }),
      loadWorkspace: async () => ({ ok: true, snapshot: null }),
      upsertWorkspace: async () => ({ ok: true }),
      loadRepositoryRegistry: () => response.promise,
    } } },
  });
  try {
    const refresh = refreshWorkspaceCleanupRegistry(store);
    state = { ...state, settings: { ...state.settings, sidebarPinnedWorkspaceIds: ["kept", "new"] } };
    response.resolve({ ok: true, repositories: [repository("a", ["kept"])] });
    await refresh;
    expect(state.settings.sidebarPinnedWorkspaceIds).toEqual(["kept", "new"]);
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("acknowledged archive clears the pin even if the registry refresh fails until undo", async () => {
  const originalSettings = useAppStore.getState().settings;
  useAppStore.setState({ settings: { ...originalSettings, sidebarPinnedWorkspaceIds: ["archived", "kept"] } });
  const target = { workspaceId: "archived", repositoryPath: "/tmp/a" };
  let succeeds = false;
  const api = {
    act: async ({ workspaceId, action }) => ({ ok: succeeds, workspaceId, action, reason: null }),
  } satisfies Pick<WorkspaceCleanupApi, "act">;
  try {
    await runWorkspaceCleanupAction(api, { ...target, action: "archive" });
    expect(useAppStore.getState().settings.sidebarPinnedWorkspaceIds).toEqual(["archived", "kept"]);
    succeeds = true;
    await runWorkspaceCleanupAction(api, { ...target, action: "archive" });
    // Undo is available even when the registry cannot be read between actions.
    await runWorkspaceCleanupAction(api, { ...target, action: "restore" });
    expect(useAppStore.getState().settings.sidebarPinnedWorkspaceIds).toEqual(["kept"]);
  } finally {
    useAppStore.setState({ settings: originalSettings });
  }
});
