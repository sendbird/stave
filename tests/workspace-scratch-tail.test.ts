import { afterEach, describe, expect, mock, test } from "bun:test";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { WORKSPACE_SCRATCH_TAIL_BYTES } from "../src/lib/workspace-scratch";
import type { ScratchWatchPort } from "../electron/main/utils/workspace-scratch-watch";

const handlers = new Map<string, (event: unknown, args: unknown) => Promise<unknown>>();
mock.module("electron", () => ({
  app: {}, BrowserWindow: {}, dialog: {},
  ipcMain: { handle: (channel: string, handler: (event: unknown, args: unknown) => Promise<unknown>) => handlers.set(channel, handler) },
  webContents: { fromId: () => null },
}));

const {
  readWorkspaceScratchTail,
  scratchRelativeParts,
  tailTextStart,
  WorkspaceScratchFileMissingError,
} = await import("../electron/main/utils/workspace-scratch-tail");
const { WorkspaceScratchRefusedError } = await import("../electron/main/utils/workspace-scratch");
const { registerWorkspaceScratchHandlers } = await import("../electron/main/ipc/workspace-scratch");

const knownRoots = new Set<string>();
const watchers: { directory: string; closed: boolean }[] = [];
const port: ScratchWatchPort = {
  watch(directory) {
    const watcher = { directory, closed: false };
    watchers.push(watcher);
    return { close: () => { watcher.closed = true; } };
  },
  isDirectory: async () => true,
};
const destroyedCallbacks = new Map<number, () => void>();
let chooseDestination: (name: string) => Promise<string | undefined>;
const hub = registerWorkspaceScratchHandlers({
  chooseDestination: (name) => chooseDestination(name),
  isKnownWorkspaceRoot: async (rootPath) => knownRoots.has(rootPath),
  watchPort: port,
  send: () => true,
  onWindowDestroyed: (contentsId, onDestroyed) => {
    destroyedCallbacks.set(contentsId, onDestroyed);
    return true;
  },
});

const roots: string[] = [];
afterEach(async () => {
  knownRoots.clear();
  watchers.splice(0);
  hub.dispose();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function workspace() {
  const root = await mkdtemp(path.join(tmpdir(), "stave-scratch-tail-"));
  roots.push(root);
  await mkdir(path.join(root, ".stave", "scratch", "agents", "a1"), { recursive: true });
  return root;
}

describe("readWorkspaceScratchTail", () => {
  test("pages forward without splitting UTF-8 and reads complete HTML on demand", async () => {
    const rootPath = await workspace();
    const filePath = ".stave/scratch/page.html";
    const content = "abc한" + "a".repeat(WORKSPACE_SCRATCH_TAIL_BYTES);
    await writeFile(path.join(rootPath, filePath), content);
    const first = await readWorkspaceScratchTail({ rootPath, filePath, offset: 0, maxBytes: 5 });
    expect(first.content).toBe("abc");
    const next = await readWorkspaceScratchTail({ rootPath, filePath, offset: first.nextOffset, maxBytes: 5 });
    expect(next.content).toBe("한aa");
    expect((await readWorkspaceScratchTail({ rootPath, filePath, wholeHtml: true })).content).toBe(content);
  });

  test("returns a small file whole", async () => {
    const root = await workspace();
    await writeFile(path.join(root, ".stave/scratch/tests.log"), "ok 1\nok 2\n");
    expect(await readWorkspaceScratchTail({ rootPath: root, filePath: ".stave/scratch/tests.log" })).toEqual({
      content: "ok 1\nok 2\n",
      sizeBytes: 10,
      truncated: false,
    });
  });

  test("returns only the last bytes of a big file, from a line start", async () => {
    const root = await workspace();
    const lines = Array.from({ length: 40_000 }, (_, index) => `line ${index + 1}`);
    const content = `${lines.join("\n")}\n`;
    await writeFile(path.join(root, ".stave/scratch/agents/a1/build.log"), content);
    const tail = await readWorkspaceScratchTail({ rootPath: root, filePath: ".stave/scratch/agents/a1/build.log" });
    expect(tail.truncated).toBe(true);
    expect(tail.sizeBytes).toBe(Buffer.byteLength(content));
    expect(Buffer.byteLength(tail.content)).toBeLessThanOrEqual(WORKSPACE_SCRATCH_TAIL_BYTES);
    expect(tail.content.endsWith("line 40000\n")).toBe(true);
    expect(tail.content.startsWith("line ")).toBe(true);
    // Only whole lines, never the end of a cut one.
    expect(lines).toContain(tail.content.split("\n")[0]!);
  });

  test("honours a smaller byte limit and never splits a UTF-8 character", async () => {
    const root = await workspace();
    await writeFile(path.join(root, ".stave/scratch/ko.txt"), "가나다라마바사");
    const tail = await readWorkspaceScratchTail({ rootPath: root, filePath: ".stave/scratch/ko.txt", maxBytes: 7 });
    expect(tail.truncated).toBe(true);
    expect(tail.content).toBe("바사");
    expect(tailTextStart(new Uint8Array([0x80, 0x80, 0x41]))).toBe(2);
  });

  test("refuses paths that leave the scratch folder or go through links", async () => {
    const root = await workspace();
    await writeFile(path.join(root, "secret.txt"), "secret");
    await writeFile(path.join(root, ".stave", "notes.txt"), "notes");
    await symlink(path.join(root, "secret.txt"), path.join(root, ".stave/scratch/link.txt"));
    await symlink(root, path.join(root, ".stave/scratch/agents/escape"));
    for (const filePath of [
      "secret.txt",
      ".stave/notes.txt",
      ".stave/scratch/../notes.txt",
      ".stave/scratch/../../secret.txt",
      ".stave/scratch/./tests.log",
      ".stave/scratch//tests.log",
      ".stave/scratch/link.txt",
      ".stave/scratch/agents/escape/secret.txt",
      ".stave/scratch/agents",
    ]) {
      await expect(readWorkspaceScratchTail({ rootPath: root, filePath })).rejects.toBeInstanceOf(WorkspaceScratchRefusedError);
    }
    expect(() => scratchRelativeParts(".stave/scratch/a\\..\\b")).toThrow(WorkspaceScratchRefusedError);
  });

  test("a scratch folder reached through a link reads nothing", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "stave-scratch-tail-"));
    roots.push(root);
    const elsewhere = await mkdtemp(path.join(tmpdir(), "stave-scratch-elsewhere-"));
    roots.push(elsewhere);
    await mkdir(path.join(elsewhere, "scratch"));
    await writeFile(path.join(elsewhere, "scratch", "tests.log"), "outside");
    await symlink(elsewhere, path.join(root, ".stave"));
    await expect(readWorkspaceScratchTail({ rootPath: root, filePath: ".stave/scratch/tests.log" })).rejects.toBeInstanceOf(
      WorkspaceScratchFileMissingError,
    );
  });

  test("a missing file is reported as missing", async () => {
    const root = await workspace();
    await expect(readWorkspaceScratchTail({ rootPath: root, filePath: ".stave/scratch/gone.log" })).rejects.toBeInstanceOf(
      WorkspaceScratchFileMissingError,
    );
  });
});

describe("scratch IPC", () => {
  const tail = (args: unknown) => handlers.get("fs:read-scratch-tail")!(null, args);
  const watch = (contentsId: number, args: unknown) => handlers.get("fs:watch-scratch")!({ sender: { id: contentsId } }, args);
  const unwatch = (contentsId: number, args: unknown) => handlers.get("fs:unwatch-scratch")!({ sender: { id: contentsId } }, args);

  test("fs:read-scratch-tail reads a registered workspace's scratch file and refuses everything else", async () => {
    const root = await workspace();
    await writeFile(path.join(root, ".stave/scratch/tests.log"), "ok\n");
    await writeFile(path.join(root, "secret.txt"), "secret");
    expect(await tail({ rootPath: root, filePath: ".stave/scratch/tests.log" })).toMatchObject({ ok: false, reason: "invalid" });
    knownRoots.add(root);
    expect(await tail({ rootPath: root, filePath: ".stave/scratch/tests.log" })).toEqual({
      ok: true,
      content: "ok\n",
      sizeBytes: 3,
      truncated: false,
    });
    expect(await tail({ rootPath: root, filePath: ".stave/scratch/../../secret.txt" })).toMatchObject({ ok: false, reason: "invalid" });
    expect(await tail({ rootPath: root, filePath: "secret.txt" })).toMatchObject({ ok: false, reason: "invalid" });
    expect(await tail({ rootPath: root, filePath: ".stave/scratch/gone.log" })).toMatchObject({ ok: false, reason: "missing" });
    expect(await tail({ rootPath: root, filePath: ".stave/scratch/tests.log", maxBytes: WORKSPACE_SCRATCH_TAIL_BYTES + 1 })).toMatchObject({ ok: false });
    expect(await tail({ rootPath: "relative", filePath: ".stave/scratch/tests.log" })).toMatchObject({ ok: false });
  });

  test("fs:watch-scratch subscribes a window, and closing the window closes the watcher", async () => {
    const root = await workspace();
    expect(await watch(4, { rootPath: root })).toEqual({ ok: false, stderr: "Not a known workspace folder." });
    expect(watchers).toHaveLength(0);
    knownRoots.add(root);
    expect(await watch(4, { rootPath: root })).toEqual({ ok: true, watching: true });
    expect(await watch(5, { rootPath: root })).toEqual({ ok: true, watching: true });
    expect(watchers).toHaveLength(1);
    await unwatch(5, { rootPath: root });
    expect(watchers[0]!.closed).toBe(false);
    destroyedCallbacks.get(4)!();
    expect(watchers[0]!.closed).toBe(true);
    expect(hub.watchedRoots()).toEqual([]);
  });
});

describe("fs:save-scratch-copy", () => {
  const save = (args: unknown) => handlers.get("fs:save-scratch-copy")!(null, args);
  async function setup() {
    const rootPath = await workspace();
    const outside = await workspace();
    const filePath = ".stave/scratch/output.bin";
    const source = path.join(rootPath, filePath);
    const destination = path.join(outside, "result.bin");
    const bytes = Buffer.alloc(2 * WORKSPACE_SCRATCH_TAIL_BYTES + 17, 0xfa);
    bytes[0] = 1;
    bytes[bytes.length - 1] = 0;
    await writeFile(source, bytes);
    const args = { rootPath, filePath, sizeBytes: bytes.length, mtimeMs: Math.floor((await stat(source)).mtimeMs) };
    knownRoots.add(rootPath);
    chooseDestination = async () => destination;
    return { args, source, destination, bytes };
  }

  test("verifies the full binary file and never overwrites an existing file", async () => {
    const { args, destination, bytes } = await setup();
    expect(await save(args)).toEqual({ ok: true, path: await realpath(destination) });
    expect((await readFile(destination)).equals(bytes)).toBe(true);
    await writeFile(destination, "existing");
    expect(await save(args)).toEqual({ ok: false, reason: "exists" });
    expect(await readFile(destination, "utf8")).toBe("existing");
  });

  test("rejects unregistered roots, links, traversal and renderer-provided destinations before asking", async () => {
    const { args, source, destination } = await setup();
    let prompted = false;
    chooseDestination = async () => { prompted = true; return destination; };
    expect(await save({ ...args, destination })).toMatchObject({ ok: false });
    expect(await save({ ...args, filePath: ".stave/scratch/../output.bin" })).toMatchObject({ ok: false });
    await symlink(source, path.join(args.rootPath, ".stave/scratch/link"));
    expect(await save({ ...args, filePath: ".stave/scratch/link" })).toMatchObject({ ok: false });
    knownRoots.clear();
    expect(await save(args)).toMatchObject({ ok: false });
    expect(prompted).toBe(false);
  });

  test("rejects workspace destinations even through symlinked folders", async () => {
    const { args, destination } = await setup();
    const alias = path.join(path.dirname(destination), "alias");
    await symlink(args.rootPath, alias, "dir");
    for (const dir of [args.rootPath, alias]) {
      chooseDestination = async () => path.join(dir, "result.bin");
      expect(await save(args)).toEqual({ ok: false, reason: "inside" });
    }
  });

  test("cancellation and changing the source while choosing leave no copy", async () => {
    const { args, source, destination } = await setup();
    chooseDestination = async () => undefined;
    expect(await save(args)).toEqual({ ok: false, reason: "cancelled" });
    chooseDestination = async (name) => {
      expect(name).toBe("output.bin");
      await writeFile(source, "changed");
      return destination;
    };
    expect(await save(args)).toEqual({ ok: false, reason: "changed" });
    await expect(stat(destination)).rejects.toMatchObject({ code: "ENOENT" });
  });
});
