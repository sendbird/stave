import { describe, expect, test } from "bun:test";
import {
  openOrbitUrlWithLensPriority,
  matchesRunnerEntry,
  partitionAutomationRuntimeEntries,
} from "../src/components/layout/workspace-scripts-panel.utils";
import type { ResolvedWorkspaceScript } from "../src/lib/workspace-scripts/types";

const actionEntry: ResolvedWorkspaceScript = {
  id: "lint",
  kind: "action",
  label: "Lint",
  description: "",
  commands: ["bun run lint"],
  targetId: "workspace",
  target: {
    id: "workspace",
    label: "Workspace",
    cwd: "workspace",
    env: {},
  },
  source: "script",
};

const serviceEntry: ResolvedWorkspaceScript = {
  ...actionEntry,
  id: "dev",
  kind: "service",
  label: "Dev",
};

describe("workspace automation runtime views", () => {
  test("search matches an ID even when the display label differs", () => {
    const entry = { ...actionEntry, label: "Check", description: "Validate the UI" };
    for (const query of [" LINt ", "Check", "validate", "Workspace"]) expect(matchesRunnerEntry(entry, query)).toBe(true);
    expect(matchesRunnerEntry(entry, "other")).toBe(false);
  });

  test("separates live runs from recent activity and orders newest first", () => {
    const entries = [
      actionEntry,
      serviceEntry,
      { ...actionEntry, id: "test", label: "Test" },
    ];
    const result = partitionAutomationRuntimeEntries(entries, {
      "service:dev": {
        running: true,
        log: "ready",
        startedAt: 300,
      },
      "action:lint": {
        running: true,
        log: "checking",
        startedAt: 350,
      },
      "action:test": {
        running: false,
        log: "",
        endedAt: 200,
        exitCode: 1,
      },
    });

    expect(result.running.map(({ entry }) => entry.id)).toEqual(["lint", "dev"]);
    expect(result.activity.map(({ entry }) => entry.id)).toEqual([
      "test",
    ]);
  });
});

describe("workspace scripts panel Lens/Orbit helpers", () => {
  test("opens Orbit URLs in a lens tab before the external browser", async () => {
    const openSessionCalls: unknown[] = [];
    const navigateCalls: unknown[] = [];
    const focusedLensSessions: string[] = [];
    const externalUrls: string[] = [];

    const result = await openOrbitUrlWithLensPriority({
      url: " https://dev.stave.localhost ",
      workspaceId: "ws-1",
      repositoryPath: "/workspace",
      lensSessionScope: "project",
      lensApi: {
        openSession: async (args) => {
          openSessionCalls.push(args);
          return { ok: true };
        },
        navigate: async (args) => {
          navigateCalls.push(args);
          return { ok: true };
        },
      },
      resolveLensSessionId: () => "lens-1",
      focusLensSurface: (lensSessionId) =>
        focusedLensSessions.push(lensSessionId),
      openExternalUrl: (url) => externalUrls.push(url),
    });

    expect(result).toEqual({
      ok: true,
      target: "lens",
      lensSessionId: "lens-1",
    });
    expect(focusedLensSessions).toEqual(["lens-1"]);
    expect(openSessionCalls).toEqual([
      {
        workspaceId: "ws-1",
        lensSessionId: "lens-1",
        sessionScope: "project",
        repositoryKey: "/workspace",
      },
    ]);
    expect(navigateCalls).toEqual([
      {
        workspaceId: "ws-1",
        lensSessionId: "lens-1",
        url: "https://dev.stave.localhost",
      },
    ]);
    expect(externalUrls).toEqual([]);
  });

  test("uses the external browser when openSession is unavailable", async () => {
    // There is no `createView` fallback anymore: `openSession` is the one way a
    // Lens session opens, so without it the Orbit URL goes to the system
    // browser rather than to a surface that cannot be created.
    const navigateCalls: unknown[] = [];
    const externalUrls: string[] = [];

    const result = await openOrbitUrlWithLensPriority({
      url: "https://dev.stave.localhost",
      workspaceId: "ws-1",
      repositoryPath: "/workspace",
      lensSessionScope: "workspace",
      lensApi: {
        navigate: async (args) => {
          navigateCalls.push(args);
          return { ok: true };
        },
      },
      resolveLensSessionId: () => "lens-2",
      focusLensSurface: () => {},
      openExternalUrl: (url) => {
        externalUrls.push(url);
      },
    });

    expect(result).toEqual({
      ok: true,
      target: "external",
      reason: "lens-unavailable",
    });
    expect(navigateCalls).toEqual([]);
    expect(externalUrls).toEqual(["https://dev.stave.localhost"]);
  });

  test("falls back to the external browser when Lens is unavailable", async () => {
    const focusedLensSessions: string[] = [];
    const externalUrls: string[] = [];

    const result = await openOrbitUrlWithLensPriority({
      url: "https://dev.stave.localhost",
      workspaceId: "ws-1",
      repositoryPath: "/workspace",
      lensSessionScope: "project",
      lensApi: null,
      resolveLensSessionId: () => "lens-1",
      focusLensSurface: (lensSessionId) =>
        focusedLensSessions.push(lensSessionId),
      openExternalUrl: (url) => externalUrls.push(url),
    });

    expect(result).toEqual({
      ok: true,
      target: "external",
      reason: "lens-unavailable",
    });
    expect(focusedLensSessions).toEqual([]);
    expect(externalUrls).toEqual(["https://dev.stave.localhost"]);
  });

  test("falls back to the external browser when no lens tab can be resolved", async () => {
    const externalUrls: string[] = [];
    const navigateCalls: unknown[] = [];

    const result = await openOrbitUrlWithLensPriority({
      url: "https://dev.stave.localhost",
      workspaceId: "ws-1",
      repositoryPath: "/workspace",
      lensSessionScope: "project",
      lensApi: {
        openSession: async () => ({ ok: true }),
        navigate: async (args) => {
          navigateCalls.push(args);
          return { ok: true };
        },
      },
      resolveLensSessionId: () => null,
      focusLensSurface: () => {},
      openExternalUrl: (url) => externalUrls.push(url),
    });

    expect(result).toEqual({
      ok: true,
      target: "external",
      reason: "missing-workspace",
    });
    expect(navigateCalls).toEqual([]);
    expect(externalUrls).toEqual(["https://dev.stave.localhost"]);
  });

  test("does not automatically open the external browser when Lens navigation fails", async () => {
    const externalUrls: string[] = [];

    const result = await openOrbitUrlWithLensPriority({
      url: "https://blocked.stave.localhost",
      workspaceId: "ws-1",
      repositoryPath: "/workspace",
      lensSessionScope: "project",
      lensApi: {
        openSession: async () => ({ ok: true }),
        navigate: async () => ({ ok: false, message: "Blocked host" }),
      },
      resolveLensSessionId: () => "lens-1",
      focusLensSurface: () => {},
      openExternalUrl: (url) => externalUrls.push(url),
    });

    expect(result).toEqual({
      ok: false,
      target: "lens",
      message: "Blocked host",
    });
    expect(externalUrls).toEqual([]);
  });
});
