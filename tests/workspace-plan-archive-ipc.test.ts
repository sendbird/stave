import { expect, mock, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const handlers = new Map<string, (event: unknown, args: unknown) => Promise<unknown>>();
mock.module("electron", () => ({
  dialog: {},
  shell: {},
  ipcMain: { handle: (channel: string, handler: (event: unknown, args: unknown) => Promise<unknown>) => handlers.set(channel, handler) },
}));
const knownRoots = new Set<string>();
const { registerFilesystemHandlers } = await import("../electron/main/ipc/filesystem");
registerFilesystemHandlers({ isKnownWorkspaceRoot: async (rootPath) => knownRoots.has(rootPath) });

test("plan archive and restore channels refuse an unregistered root", async () => {
  const rootPath = await mkdtemp(path.join(tmpdir(), "stave-plan-ipc-"));
  try {
    const expected = { ok: false, stderr: "Not a known workspace folder." };
    expect(await handlers.get("fs:archive-workspace-plans")!(null, { rootPath })).toEqual(expected);
    expect(await handlers.get("fs:restore-workspace-plans")!(null, { rootPath, moves: [] })).toEqual(expected);
    knownRoots.add(rootPath);
    expect(await handlers.get("fs:archive-workspace-plans")!(null, { rootPath })).toMatchObject({ ok: true, moves: [] });
    expect(await handlers.get("fs:restore-workspace-plans")!(null, { rootPath, moves: [] })).toMatchObject({ ok: true });
  } finally {
    knownRoots.clear();
    await rm(rootPath, { recursive: true, force: true });
  }
});
