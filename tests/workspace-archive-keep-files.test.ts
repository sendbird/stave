import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { KEEP_DIRECTORY_MAX_FILES, listArchiveKeepFiles, selectArchiveKeepFiles } from "../electron/host-service/workspace-archive-keep-files";
import { listWorkspaceArchiveIgnoredDirectories, listWorkspaceArchiveIgnoredFiles } from "../electron/host-service/workspace-archive-snapshot";
import { ARCHIVE_COPY_MAX_BYTES, ARCHIVE_COPY_MAX_FILES, archiveSensitiveFilesPath, countUnsavedArchiveFiles, saveArchiveSensitiveFiles } from "../electron/host-service/workspace-archive-sensitive-files";

describe("which ignored files an unconfirmed archive keeps", () => {
  const size = (sizes: Record<string, number> = {}) => async (file: string) => sizes[file] ?? 10;
  const many = (directory: string, count: number) => Array.from({ length: count }, (_, index) => `${directory}/file-${index}.js`);

  test("a file ignored on its own is kept; a large ignored directory is build output", async () => {
    const files = ["notes.md", "src/config.local.json", ...many("dist", 300), ...many(".pages-dist", 143)];
    expect(await selectArchiveKeepFiles(files, ["dist/", ".pages-dist/"], size())).toEqual(["notes.md", "src/config.local.json"]);
  });

  test("an ignored directory with a few small files is kept, one with many files or a large file is not", async () => {
    const few = many("notes", KEEP_DIRECTORY_MAX_FILES);
    expect(await selectArchiveKeepFiles(few, ["notes/"], size())).toEqual(few);
    expect(await selectArchiveKeepFiles(many("notes", KEEP_DIRECTORY_MAX_FILES + 1), ["notes/"], size())).toEqual([]);
    expect(await selectArchiveKeepFiles(["test-results/trace.zip", "test-results/a.png"], ["test-results"], size({ "test-results/trace.zip": ARCHIVE_COPY_MAX_BYTES + 1 }))).toEqual([]);
    // A file that is gone or is not a regular file does not make its directory large.
    expect(await selectArchiveKeepFiles(["logs/a.log"], ["logs/"], async () => null)).toEqual(["logs/a.log"]);
  });

  test("the outermost ignored directory decides for everything inside it", async () => {
    const files = [...many("out/app", 30), "out/readme.txt"];
    expect(await selectArchiveKeepFiles(files, ["out/"], size())).toEqual([]);
  });

  test("of Stave's own folder only the documents are kept", async () => {
    const files = [".stave/context/plans/plan.md", ".stave/context/notes.md", ...many(".stave/scratch", 3), ".stave/other.json"];
    expect(await selectArchiveKeepFiles(files, [".stave/"], size())).toEqual([".stave/context/plans/plan.md", ".stave/context/notes.md"]);
    // The same when `.stave/` is not ignored as a whole but its files are.
    expect(await selectArchiveKeepFiles(files, [".stave/scratch/"], size())).toEqual([".stave/context/plans/plan.md", ".stave/context/notes.md"]);
  });
});

describe("the archive's copies", () => {
  let root: string;
  let cwd: string;
  let store: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "archive-keep-"));
    cwd = join(root, "checkout");
    store = archiveSensitiveFilesPath(root, "workspace");
    mkdirSync(cwd);
  });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });
  const write = (file: string, content: string | Uint8Array = "x") => { mkdirSync(dirname(join(cwd, file)), { recursive: true }); writeFileSync(join(cwd, file), content); };
  const large = new Uint8Array(ARCHIVE_COPY_MAX_BYTES + 1);

  test("reads sizes from the checkout when choosing what to keep", async () => {
    write("notes/a.md"); write("notes/b.md"); write("results/trace.zip", large); write("results/shot.png"); write("todo.local.md");
    expect((await listArchiveKeepFiles(cwd, ["notes/a.md", "notes/b.md", "results/trace.zip", "results/shot.png", "todo.local.md"], ["notes/", "results/"])).sort())
      .toEqual(["notes/a.md", "notes/b.md", "todo.local.md"]);
  });

  test("a folder of files that are each ignored by a file rule is not a folder an ignore rule names", async () => {
    const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    git("init", "-q", "-b", "main", ".");
    write(".gitignore", "dist/\n*.local.md\n");
    // Twenty-one notes in a folder of their own, and a build folder a rule names.
    const notes = Array.from({ length: 21 }, (_, index) => `journal/day-${index}.local.md`);
    for (const file of notes) write(file);
    const built = Array.from({ length: 30 }, (_, index) => `dist/chunk-${index}.js`);
    for (const file of built) write(file);
    write("src/app.ts");
    git("add", ".gitignore", "src/app.ts");
    const directories = await listWorkspaceArchiveIgnoredDirectories(cwd);
    expect(directories).toEqual(["dist/"]);
    const ignored = await listWorkspaceArchiveIgnoredFiles(cwd);
    expect(ignored.length).toBe(51);
    expect((await listArchiveKeepFiles(cwd, ignored, directories)).sort()).toEqual([...notes].sort());
  });

  test("counts what would be removed without a copy: over the size limit or past the file limit", async () => {
    write(".env", "TOKEN=1"); write(".env.local", large); write("notes.md", large); write("node_modules/pkg/.env", large);
    symlinkSync("/tmp/shared-secrets", join(cwd, "secrets.json"));
    // A small secret is copied; one over the size limit is not. A file that is not secret-like and not
    // asked to be kept, a dependency tree, a link and a file that is gone are not the archive's to keep.
    expect(await countUnsavedArchiveFiles(cwd, store, [".env"])).toBe(0);
    const ignored = [".env", ".env.local", "notes.md", "node_modules/pkg/.env", "secrets.json", "gone/.env"];
    expect(await countUnsavedArchiveFiles(cwd, store, ignored)).toBe(1);
    // Asked to keep the large note as well: two files would be lost.
    expect(await countUnsavedArchiveFiles(cwd, store, ignored, ["notes.md"])).toBe(2);
    const many = Array.from({ length: ARCHIVE_COPY_MAX_FILES + 3 }, (_, index) => `config-${index}/.env`);
    for (const file of many) write(file);
    expect(await countUnsavedArchiveFiles(cwd, store, many)).toBe(3);
  });

  test("an archive that must keep everything refuses, and keeps no new copy, when the store is already full", async () => {
    // An earlier attempt left its copies behind.
    const earlier = Array.from({ length: ARCHIVE_COPY_MAX_FILES }, (_, index) => `old-${index}/.env`);
    for (const file of earlier) write(file);
    expect(await saveArchiveSensitiveFiles(cwd, store, earlier, { requireAll: true })).toBe(0);
    write(".env", "TOKEN=new"); write("notes.md", "mine");
    // The plan sees the full store, and so does the archive itself.
    expect(await countUnsavedArchiveFiles(cwd, store, [".env"], ["notes.md"])).toBe(2);
    await expect(saveArchiveSensitiveFiles(cwd, store, [".env"], { keep: ["notes.md"], requireAll: true })).rejects.toThrow("ignoredFilesNotSaved");
    expect(existsSync(join(store, ".env"))).toBe(false);
    expect(existsSync(join(store, "notes.md"))).toBe(false);
    // A confirmed archive keeps what fits and reports the rest, as before.
    expect(await saveArchiveSensitiveFiles(cwd, store, [".env"])).toBe(1);
  });

  test("keeps a copy of the files it was asked to keep, next to the secret-like ones", async () => {
    write(".env", "TOKEN=1"); write("notes.md", "mine"); write("dist/app.js", "built"); write("big.local", large);
    expect(await saveArchiveSensitiveFiles(cwd, store, [".env", "notes.md", "dist/app.js"], { keep: ["notes.md"], requireAll: true })).toBe(0);
    expect(readFileSync(join(store, "notes.md"), "utf8")).toBe("mine");
    expect(readFileSync(join(store, ".env"), "utf8")).toBe("TOKEN=1");
    expect(existsSync(join(store, "dist"))).toBe(false);
    // A kept file over the size limit: an unconfirmed archive refuses instead of dropping it.
    await expect(saveArchiveSensitiveFiles(cwd, store, ["big.local"], { keep: ["big.local"], requireAll: true })).rejects.toThrow("ignoredFilesNotSaved");
  });
});
