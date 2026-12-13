import { describe, expect, test } from "bun:test";
import { loadWorkingTreeDiff } from "@/components/git-graph/git-graph-actions";
import { resolveOpenableGitGraphWorkspaceId } from "@/store/app-store-editor-actions";

test("working tree diffs send the original rename paths without parsing arrow characters", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  const cwd = "/tmp/project";
  const calls: unknown[] = [];
  const getDiff = async (args: unknown) => {
    calls.push(args);
    return { ok: true, oldContent: "before", newContent: "after", stderr: "" };
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { api: { sourceControl: { getDiff } } },
  });
  try {
    const renamed = {
      path: "new -> file",
      oldPath: "old -> file",
      status: "R",
      additions: null,
      deletions: null,
    };
    await loadWorkingTreeDiff(cwd, renamed);
    await loadWorkingTreeDiff(cwd, { path: "old -> new" });
    expect(calls).toEqual([
      { cwd, path: "new -> file", oldPath: "old -> file" },
      { cwd, path: "old -> new" },
    ]);
  } finally {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

describe("resolveOpenableGitGraphWorkspaceId", () => {
  test("returns the active workspace when its path is available", () => {
    expect(
      resolveOpenableGitGraphWorkspaceId({
        activeWorkspaceId: "workspace-1",
        repositoryPath: "/tmp/project",
        workspaces: [{ id: "workspace-1" }],
        workspacePathById: {
          "workspace-1": "/tmp/project/.stave/workspaces/workspace-1",
        },
      }),
    ).toBe("workspace-1");
  });

  test("rejects an empty or stale active workspace", () => {
    const context = {
      repositoryPath: "/tmp/project",
      workspaces: [{ id: "workspace-1" }],
      workspacePathById: {
        "workspace-1": "/tmp/project/.stave/workspaces/workspace-1",
      },
    };

    expect(
      resolveOpenableGitGraphWorkspaceId({
        ...context,
        activeWorkspaceId: "",
      }),
    ).toBeNull();
    expect(
      resolveOpenableGitGraphWorkspaceId({
        ...context,
        activeWorkspaceId: "missing-workspace",
      }),
    ).toBeNull();
  });

  test("rejects an active workspace without a usable path", () => {
    expect(
      resolveOpenableGitGraphWorkspaceId({
        activeWorkspaceId: "workspace-1",
        repositoryPath: null,
        workspaces: [{ id: "workspace-1" }],
        workspacePathById: {},
      }),
    ).toBeNull();
  });
});
