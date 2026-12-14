import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { listDirectoryEntries } from "../electron/main/utils/filesystem";
import { ArchiveWorkspacePlansArgsSchema, RestoreWorkspacePlansArgsSchema } from "../electron/main/ipc/schemas";
import {
  archiveWorkspacePlanFiles,
  restoreArchivedWorkspacePlanFiles,
} from "../electron/shared/workspace-plan-archive";
import { LEGACY_WORKSPACE_PLANS_DIRECTORY, WORKSPACE_PLANS_DIRECTORY } from "../src/lib/plans";

const roots: string[] = [];
function workspace() {
  const root = mkdtempSync(path.join(tmpdir(), "stave-plan-archive-"));
  roots.push(root);
  return root;
}
function put(root: string, relative: string, content = "x") {
  const target = path.join(root, relative);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, content);
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const NOW = new Date("2026-12-10T01:02:03Z");
const ARCHIVE = ".stave/context/plans/archive/2026-12-10T01-02-03";

describe("workspace plan archive", () => {
  test("archives current and legacy plan files into a timestamped folder", async () => {
    const root = workspace();
    put(root, `${WORKSPACE_PLANS_DIRECTORY}/a.md`, "A");
    put(root, `${LEGACY_WORKSPACE_PLANS_DIRECTORY}/b.md`, "B");
    put(root, `${WORKSPACE_PLANS_DIRECTORY}/notes.txt`, "N");
    mkdirSync(path.join(root, WORKSPACE_PLANS_DIRECTORY, "keep"), { recursive: true });

    const result = await archiveWorkspacePlanFiles({ workspaceRoot: root, now: NOW });

    expect(result.archiveDirectory).toBe(ARCHIVE);
    expect(result.moves).toEqual(
      expect.arrayContaining([
        { from: ".stave/context/plans/a.md", to: `${ARCHIVE}/a.md` },
        { from: ".stave/plans/b.md", to: `${ARCHIVE}/b.md` },
      ]),
    );
    expect(result.moves).toHaveLength(2);
    expect(readFileSync(path.join(root, ARCHIVE, "a.md"), "utf8")).toBe("A");
    expect(readFileSync(path.join(root, ARCHIVE, "b.md"), "utf8")).toBe("B");
    expect(existsSync(path.join(root, WORKSPACE_PLANS_DIRECTORY, "a.md"))).toBe(false);
    expect(existsSync(path.join(root, LEGACY_WORKSPACE_PLANS_DIRECTORY, "b.md"))).toBe(false);
    expect(readFileSync(path.join(root, WORKSPACE_PLANS_DIRECTORY, "notes.txt"), "utf8")).toBe("N");
    expect(existsSync(path.join(root, WORKSPACE_PLANS_DIRECTORY, "keep"))).toBe(true);
  });

  test("prefixes a legacy file whose name collides", async () => {
    const root = workspace();
    put(root, `${WORKSPACE_PLANS_DIRECTORY}/a.md`, "current");
    put(root, `${LEGACY_WORKSPACE_PLANS_DIRECTORY}/a.md`, "legacy");
    const result = await archiveWorkspacePlanFiles({ workspaceRoot: root, now: NOW });
    expect(result.moves).toHaveLength(2);
    expect(readFileSync(path.join(root, ARCHIVE, "a.md"), "utf8")).toBe("current");
    expect(readFileSync(path.join(root, ARCHIVE, "legacy-a.md"), "utf8")).toBe("legacy");
  });

  test("archived files drop out of the plan listing", async () => {
    const root = workspace();
    put(root, `${WORKSPACE_PLANS_DIRECTORY}/a.md`);
    await archiveWorkspacePlanFiles({ workspaceRoot: root, now: NOW });
    const listing = await listDirectoryEntries({ rootPath: root, directoryPath: WORKSPACE_PLANS_DIRECTORY });
    const files = listing.filter((entry) => entry.type === "file");
    expect(files.filter((entry) => entry.name.endsWith(".md"))).toEqual([]);
  });

  test("matches the plan listing's case-sensitive .md filter", async () => {
    const root = workspace();
    put(root, `${WORKSPACE_PLANS_DIRECTORY}/a.md`, "A");
    put(root, `${WORKSPACE_PLANS_DIRECTORY}/LOUD.MD`, "B");
    const result = await archiveWorkspacePlanFiles({ workspaceRoot: root, now: NOW });
    expect(result.moves.map((move) => move.from)).toEqual([".stave/context/plans/a.md"]);
    expect(existsSync(path.join(root, WORKSPACE_PLANS_DIRECTORY, "LOUD.MD"))).toBe(true);
  });

  test("returns no moves when there is nothing to archive", async () => {
    const root = workspace();
    expect(await archiveWorkspacePlanFiles({ workspaceRoot: root, now: NOW })).toEqual({
      archiveDirectory: null,
      moves: [],
    });
    mkdirSync(path.join(root, WORKSPACE_PLANS_DIRECTORY), { recursive: true });
    expect(await archiveWorkspacePlanFiles({ workspaceRoot: root, now: NOW })).toEqual({
      archiveDirectory: null,
      moves: [],
    });
    expect(existsSync(path.join(root, WORKSPACE_PLANS_DIRECTORY, "archive"))).toBe(false);
  });

  test("restores moved files and skips a file recreated at the original path", async () => {
    const root = workspace();
    put(root, `${WORKSPACE_PLANS_DIRECTORY}/a.md`, "A");
    put(root, `${LEGACY_WORKSPACE_PLANS_DIRECTORY}/b.md`, "B");
    const { moves } = await archiveWorkspacePlanFiles({ workspaceRoot: root, now: NOW });
    put(root, `${WORKSPACE_PLANS_DIRECTORY}/a.md`, "new A");

    const result = await restoreArchivedWorkspacePlanFiles({ workspaceRoot: root, moves });

    expect(result.restored).toEqual([{ from: ".stave/plans/b.md", to: `${ARCHIVE}/b.md` }]);
    expect(result.skipped).toEqual([{ from: ".stave/context/plans/a.md", to: `${ARCHIVE}/a.md` }]);
    expect(readFileSync(path.join(root, LEGACY_WORKSPACE_PLANS_DIRECTORY, "b.md"), "utf8")).toBe("B");
    expect(readFileSync(path.join(root, WORKSPACE_PLANS_DIRECTORY, "a.md"), "utf8")).toBe("new A");
    // a.md stays archived, so the folder is kept.
    expect(readdirSync(path.join(root, ARCHIVE))).toEqual(["a.md"]);
  });

  test("removes the archive folder once everything is restored", async () => {
    const root = workspace();
    put(root, `${WORKSPACE_PLANS_DIRECTORY}/a.md`, "A");
    const { moves } = await archiveWorkspacePlanFiles({ workspaceRoot: root, now: NOW });
    const result = await restoreArchivedWorkspacePlanFiles({ workspaceRoot: root, moves });
    expect(result.restored).toHaveLength(1);
    expect(existsSync(path.join(root, ARCHIVE))).toBe(false);
  });

  test("rejects a plans directory that is a symlink outside the workspace", async () => {
    const root = workspace();
    const outside = workspace();
    put(outside, "a.md");
    mkdirSync(path.join(root, ".stave/context"), { recursive: true });
    symlinkSync(outside, path.join(root, WORKSPACE_PLANS_DIRECTORY));
    await expect(archiveWorkspacePlanFiles({ workspaceRoot: root, now: NOW })).rejects.toThrow();
    expect(existsSync(path.join(outside, "a.md"))).toBe(true);
  });

  test("rejects a legacy plans directory that is a symlink outside the workspace", async () => {
    const root = workspace();
    const outside = workspace();
    put(outside, "a.md");
    mkdirSync(path.join(root, ".stave"), { recursive: true });
    symlinkSync(outside, path.join(root, LEGACY_WORKSPACE_PLANS_DIRECTORY));
    await expect(archiveWorkspacePlanFiles({ workspaceRoot: root, now: NOW })).rejects.toThrow();
    expect(existsSync(path.join(outside, "a.md"))).toBe(true);
  });

  test("rejects moves that escape the plan store", async () => {
    const root = workspace();
    await expect(
      restoreArchivedWorkspacePlanFiles({ workspaceRoot: root, moves: [{ from: "../x.md", to: `${ARCHIVE}/x.md` }] }),
    ).rejects.toThrow();
    await expect(
      restoreArchivedWorkspacePlanFiles({
        workspaceRoot: root,
        moves: [{ from: ".stave/context/plans/x.md", to: `${ARCHIVE}/../../../../x.md` }],
      }),
    ).rejects.toThrow();
    await expect(
      restoreArchivedWorkspacePlanFiles({ workspaceRoot: root, moves: [{ from: "src/x.md", to: `${ARCHIVE}/x.md` }] }),
    ).rejects.toThrow();
  });
});

describe("workspace plan archive IPC schemas", () => {
  const move = { from: ".stave/plans/a.md", to: ".stave/plans/archive/a.md" };

  test("restore schema accepts valid input and rejects 501 moves or NUL in rootPath", () => {
    expect(RestoreWorkspacePlansArgsSchema.safeParse({ rootPath: "/tmp/ws", moves: [move] }).success).toBe(true);
    expect(
      RestoreWorkspacePlansArgsSchema.safeParse({ rootPath: "/tmp/ws", moves: Array.from({ length: 500 }, () => move) }).success,
    ).toBe(true);
    expect(
      RestoreWorkspacePlansArgsSchema.safeParse({ rootPath: "/tmp/ws", moves: Array.from({ length: 501 }, () => move) }).success,
    ).toBe(false);
    expect(RestoreWorkspacePlansArgsSchema.safeParse({ rootPath: "/tmp/w\0s", moves: [move] }).success).toBe(false);
    expect(RestoreWorkspacePlansArgsSchema.safeParse({ rootPath: "/tmp/ws", moves: [{ ...move, from: "a\0.md" }] }).success).toBe(false);
    expect(RestoreWorkspacePlansArgsSchema.safeParse({ rootPath: "/tmp/ws", moves: [{ ...move, to: "a\0.md" }] }).success).toBe(false);
  });

  test("archive schema requires a clean rootPath", () => {
    expect(ArchiveWorkspacePlansArgsSchema.safeParse({ rootPath: "/tmp/ws" }).success).toBe(true);
    expect(ArchiveWorkspacePlansArgsSchema.safeParse({ rootPath: "/tmp/w\0s" }).success).toBe(false);
    expect(ArchiveWorkspacePlansArgsSchema.safeParse({ rootPath: "" }).success).toBe(false);
  });
});
