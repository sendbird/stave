import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isGeneratedOutputFolder, selectArchiveKeepFiles } from "../electron/host-service/workspace-archive-keep-files";
import { listWorkspaceArchiveIgnoredDirectories, listWorkspaceArchiveIgnoredFiles } from "../electron/host-service/workspace-archive-snapshot";
import { ARCHIVE_COPY_MAX_BYTES, ARCHIVE_COPY_MAX_FILES, archiveSensitiveFilesPath, countUnsavedArchiveFiles, saveArchiveSensitiveFiles } from "../electron/host-service/workspace-archive-sensitive-files";

describe("which ignored files an unconfirmed archive keeps", () => {
  const many = (directory: string, count: number) => Array.from({ length: count }, (_, index) => `${directory}/file-${index}.js`);

  test("a file ignored on its own is kept; a folder named as build, cache or test output is not", () => {
    const files = ["notes.md", "src/config.local.json", ...many("dist", 300), ...many(".pages-dist", 143), ...many("test-results", 4), "site/src/generated/pages.json", ".cache/x"];
    expect(selectArchiveKeepFiles(files, ["dist/", ".pages-dist/", "test-results/", "site/src/generated/", ".cache/"])).toEqual(["notes.md", "src/config.local.json"]);
  });

  test("any other ignored folder is kept whole, however many files it has and however large they are", () => {
    // How a folder looks says nothing about whose it is: a folder of notes with one large PDF is not a build.
    const notes = ["notes/todo.md", "notes/spec.pdf"];
    expect(selectArchiveKeepFiles(notes, ["notes/"])).toEqual(notes);
    const ideas = many("ideas", 300);
    expect(selectArchiveKeepFiles(ideas, ["ideas"])).toEqual(ideas);
    // A name that only resembles an output name is not one.
    for (const directory of ["output-notes", "distribution", "builds", "my-cache-notes", "release", "artifacts", "logs"]) {
      expect(selectArchiveKeepFiles([`${directory}/a.txt`], [`${directory}/`])).toEqual([`${directory}/a.txt`]);
    }
  });

  test("the folder's own name decides, compared without case and with or without a trailing slash", () => {
    for (const directory of ["dist", "DIST/", "packages/app/build/", ".next", "web-build", ".eslint-cache/", "__pycache__/", "target/"]) expect(isGeneratedOutputFolder(directory)).toBe(true);
    for (const directory of ["dist/notes/", "notes", "build.md/", "next", "", "/"]) expect(isGeneratedOutputFolder(directory)).toBe(false);
  });

  test("the outermost ignored directory decides for everything inside it", () => {
    // A build folder inside the user's own ignored folder is the user's; Git lists only the outer one.
    const files = [...many("scratch/dist", 30), "scratch/readme.txt"];
    expect(selectArchiveKeepFiles(files, ["scratch/"])).toEqual(files);
    expect(selectArchiveKeepFiles([...many("out/app", 30), "out/readme.txt"], ["out/"])).toEqual([]);
  });

  test("of Stave's own folder only the documents are kept", () => {
    const files = [".stave/context/plans/plan.md", ".stave/context/notes.md", ...many(".stave/scratch", 3), ".stave/other.json"];
    expect(selectArchiveKeepFiles(files, [".stave/"])).toEqual([".stave/context/plans/plan.md", ".stave/context/notes.md"]);
    // The same when `.stave/` is not ignored as a whole but its files are.
    expect(selectArchiveKeepFiles(files, [".stave/scratch/"])).toEqual([".stave/context/plans/plan.md", ".stave/context/notes.md"]);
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

  test("an ignored folder of the user's with a file over the copy limit makes the archive refuse, and nothing is copied or lost", async () => {
    // The case a size rule got wrong: a small note and a large PDF in an ignored `notes/` folder.
    write("notes/todo.md", "mine"); write("notes/spec.pdf", large); write("dist/app.js", "built");
    const ignored = ["notes/todo.md", "notes/spec.pdf", "dist/app.js"];
    const keep = selectArchiveKeepFiles(ignored, ["notes/", "dist/"]);
    expect(keep).toEqual(["notes/todo.md", "notes/spec.pdf"]);
    // The plan leaves the workspace, and the archive itself refuses.
    expect(await countUnsavedArchiveFiles(cwd, store, ignored, keep)).toBe(1);
    await expect(saveArchiveSensitiveFiles(cwd, store, ignored, { keep, requireAll: true })).rejects.toThrow("ignoredFilesNotSaved");
    // The refused archive keeps no new copy, and the checkout still has both files.
    expect(existsSync(join(store, "notes/todo.md"))).toBe(false);
    expect(existsSync(join(store, "notes/spec.pdf"))).toBe(false);
    expect(readFileSync(join(cwd, "notes/todo.md"), "utf8")).toBe("mine");
    expect(existsSync(join(cwd, "notes/spec.pdf"))).toBe(true);
    // Without the large file the folder fits, and both the plan and the archive accept it.
    rmSync(join(cwd, "notes/spec.pdf"));
    const fits = selectArchiveKeepFiles(["notes/todo.md", "dist/app.js"], ["notes/", "dist/"]);
    expect(await countUnsavedArchiveFiles(cwd, store, ["notes/todo.md", "dist/app.js"], fits)).toBe(0);
    expect(await saveArchiveSensitiveFiles(cwd, store, ["notes/todo.md", "dist/app.js"], { keep: fits, requireAll: true })).toBe(0);
    expect(readFileSync(join(store, "notes/todo.md"), "utf8")).toBe("mine");
    expect(existsSync(join(store, "dist"))).toBe(false);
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
    expect(selectArchiveKeepFiles(ignored, directories).sort()).toEqual([...notes].sort());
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
