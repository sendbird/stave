import { expect, test } from "bun:test";
import { link, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { archiveSensitiveFilesPath, deleteArchiveSensitiveFiles, putBackArchiveSensitiveFiles, restoreArchiveSensitiveFiles, saveArchiveSensitiveFiles } from "../electron/host-service/workspace-archive-sensitive-files";

test("saves only eligible bounded files privately and restores without replacing files or following directory links", async () => {
  const root = await mkdtemp(join(tmpdir(), "archive-sensitive-"));
  try {
    const cwd = join(root, "checkout");
    const destination = join(root, "restored");
    const store = archiveSensitiveFilesPath(root, "../workspace");
    await mkdir(join(cwd, "credentials"), { recursive: true });
    await mkdir(join(cwd, "node_modules"));
    await mkdir(destination);
    await writeFile(join(cwd, ".env"), "sample");
    await writeFile(join(cwd, ".envlarge"), new Uint8Array(1024 * 1024 + 1));
    await writeFile(join(cwd, "credentials", "config"), "nested");
    await writeFile(join(cwd, "node_modules", ".env"), "dependency");
    await writeFile(join(cwd, "cache"), "cache");
    await writeFile(join(root, "outside"), "outside");
    await symlink(join(root, "outside"), join(cwd, "external.key"));
    await symlink(".env", join(cwd, "internal.key"));
    const ignored = [".env", ".envlarge", "credentials/config", "node_modules/.env", "cache", "external.key", "internal.key"];
    expect(await saveArchiveSensitiveFiles(cwd, store, ignored)).toBe(2);
    for (const path of [dirname(store), store, join(store, "credentials")]) {
      if (process.platform !== "win32") expect((await lstat(path)).mode & 0o777).toBe(0o700);
    }
    for (const path of [".env", "credentials/config", "internal.key"]) {
      if (process.platform !== "win32") expect((await lstat(join(store, path))).mode & 0o777).toBe(0o600);
    }
    for (const path of [".envlarge", "node_modules", "cache", "external.key"]) await expect(lstat(join(store, path))).rejects.toMatchObject({ code: "ENOENT" });
    await writeFile(join(destination, ".env"), "existing");
    await symlink(root, join(destination, "credentials"));
    expect(await restoreArchiveSensitiveFiles(destination, store)).toMatchObject({ conflict: true, failed: false, restored: ["internal.key"], root: { path: await realpath(destination) } });
    expect(await readFile(join(destination, ".env"), "utf8")).toBe("existing");
    expect(await readFile(join(destination, "internal.key"), "utf8")).toBe("sample");
    expect(await readFile(join(store, ".env"), "utf8")).toBe("sample");
    await expect(lstat(join(root, "config"))).rejects.toMatchObject({ code: "ENOENT" });

    await deleteArchiveSensitiveFiles(store);
    await expect(lstat(store)).rejects.toMatchObject({ code: "ENOENT" });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("caps the backup at 50 files and retains a previously saved copy if a new version conflicts", async () => {
  const root = await mkdtemp(join(tmpdir(), "archive-sensitive-"));
  try {
    const cwd = join(root, "checkout");
    const store = archiveSensitiveFilesPath(root, "workspace");
    await mkdir(cwd);
    const files = Array.from({ length: 51 }, (_, index) => `.env.${index}`);
    await Promise.all(files.map(file => writeFile(join(cwd, file), "sample")));
    expect(await saveArchiveSensitiveFiles(cwd, store, files)).toBe(1);
    await expect(lstat(join(store, files[50]!))).rejects.toMatchObject({ code: "ENOENT" });
    await writeFile(join(cwd, files[0]!), "change");
    await expect(saveArchiveSensitiveFiles(cwd, store, files)).rejects.toThrow("sensitiveFilesBackupConflict");
    expect(await readFile(join(store, files[0]!), "utf8")).toBe("sample");
    expect(await readFile(join(cwd, files[0]!), "utf8")).toBe("change");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("puts back a restored file that changed afterwards and leaves anything that is not a regular file", async () => {
  const root = await mkdtemp(join(tmpdir(), "archive-put-back-"));
  try {
    const cwd = join(root, "checkout");
    const destination = join(root, "restored");
    const store = archiveSensitiveFilesPath(root, "workspace");
    await mkdir(join(cwd, "config"), { recursive: true });
    await mkdir(join(cwd, "moved"));
    await mkdir(destination);
    // A name at the 255-byte limit of a path component: replacing it must not need a longer name beside it.
    const longest = `.env.${"x".repeat(250)}`;
    const files = [".env", ".env.removed", ".env.same", ".env.link", ".env.folder", ".env.hard", longest, "config/.env", "moved/.env"];
    for (const file of files) await writeFile(join(cwd, file), `mine ${file}`);
    await saveArchiveSensitiveFiles(cwd, store, files);
    const restored = await restoreArchiveSensitiveFiles(destination, store);
    expect([...restored.restored].sort()).toEqual([...files].sort());
    const { root: restoredRoot } = restored;
    expect(restoredRoot?.path).toBe(await realpath(destination));

    // What a setup command might do after the copies are back.
    await writeFile(join(destination, ".env"), "generated");
    await rm(join(destination, ".env.removed"));
    const same = await lstat(join(destination, ".env.same"));
    await writeFile(join(root, "outside"), "outside");
    await rm(join(destination, ".env.link"));
    await symlink(join(root, "outside"), join(destination, ".env.link"));
    await rm(join(destination, ".env.folder"));
    await mkdir(join(destination, ".env.folder"));
    await writeFile(join(destination, "config", ".env"), new Uint8Array(1024 * 1024 + 1));
    await writeFile(join(destination, longest), "generated");
    // `ln .env.example .env.hard`: writing in place would change the other name's file too.
    await writeFile(join(destination, "example"), "example");
    await rm(join(destination, ".env.hard"));
    await link(join(destination, "example"), join(destination, ".env.hard"));
    await rm(join(destination, "moved"), { recursive: true });
    await mkdir(join(root, "elsewhere"));
    await symlink(join(root, "elsewhere"), join(destination, "moved"));

    expect(await putBackArchiveSensitiveFiles(destination, store, restored.restored, restoredRoot)).toEqual({ conflict: true, failed: false });
    expect(await readFile(join(destination, ".env"), "utf8")).toBe("mine .env");
    expect(await readFile(join(destination, longest), "utf8")).toBe(`mine ${longest}`);
    expect(await readFile(join(destination, ".env.hard"), "utf8")).toBe("mine .env.hard");
    expect(await readFile(join(destination, "example"), "utf8")).toBe("example");
    expect(await readFile(join(destination, ".env.removed"), "utf8")).toBe("mine .env.removed");
    expect(await readFile(join(destination, "config", ".env"), "utf8")).toBe("mine config/.env");
    if (process.platform !== "win32") expect((await lstat(join(destination, ".env"))).mode & 0o777).toBe(0o600);
    // An unchanged file is not rewritten.
    expect((await lstat(join(destination, ".env.same"))).ino).toBe(same.ino);
    // A link, a folder and a path under a folder that became a link are left, and nothing is written through them.
    expect((await lstat(join(destination, ".env.link"))).isSymbolicLink()).toBe(true);
    expect(await readFile(join(root, "outside"), "utf8")).toBe("outside");
    expect((await lstat(join(destination, ".env.folder"))).isDirectory()).toBe(true);
    await expect(lstat(join(root, "elsewhere", ".env"))).rejects.toMatchObject({ code: "ENOENT" });
    // Nothing with another name is written into the workspace.
    expect((await readdir(destination)).sort()).toEqual([...files.filter(file => !file.includes("/")), "config", "example", "moved"].sort());
    // The copies are still there: the caller deletes them only after a clean result.
    expect(await readFile(join(store, ".env"), "utf8")).toBe("mine .env");

    // With every file a regular file again, the result is clean.
    await rm(join(destination, ".env.link"));
    await rm(join(destination, ".env.folder"), { recursive: true });
    await rm(join(destination, "moved"));
    expect(await putBackArchiveSensitiveFiles(destination, store, restored.restored, restoredRoot)).toEqual({ conflict: false, failed: false });
    for (const file of files) expect(await readFile(join(destination, file), "utf8")).toBe(`mine ${file}`);

    // The workspace folder itself became a link to another folder: the files there are not the workspace's.
    await rename(destination, join(root, "moved-away"));
    await mkdir(join(root, "other"));
    await writeFile(join(root, "other", ".env"), "someone else's");
    await symlink(join(root, "other"), destination);
    expect(await putBackArchiveSensitiveFiles(destination, store, restored.restored, restoredRoot)).toEqual({ conflict: true, failed: false });
    expect(await readFile(join(root, "other", ".env"), "utf8")).toBe("someone else's");
    expect(await readdir(join(root, "other"))).toEqual([".env"]);
    await rm(destination);
    // The folder was moved away and a new one made at the same path: the same path, another folder.
    await mkdir(destination);
    await writeFile(join(destination, ".env"), "a new folder's own");
    expect(await putBackArchiveSensitiveFiles(destination, store, restored.restored, restoredRoot)).toEqual({ conflict: true, failed: false });
    expect(await readFile(join(destination, ".env"), "utf8")).toBe("a new folder's own");
    expect(await readdir(destination)).toEqual([".env"]);
    await rm(destination, { recursive: true });
    await rename(join(root, "moved-away"), destination);
    // Back at its path, the folder the restore wrote in is accepted again.
    expect(await putBackArchiveSensitiveFiles(destination, store, restored.restored, restoredRoot)).toEqual({ conflict: false, failed: false });
    // A restore that wrote nothing has no folder to compare with.
    expect(await putBackArchiveSensitiveFiles(destination, store, [".env"], null)).toEqual({ conflict: true, failed: false });

    // Nothing to check is clean; copies that are gone are a failure, never a clean result.
    expect(await putBackArchiveSensitiveFiles(destination, store, [], restoredRoot)).toEqual({ conflict: false, failed: false });
    await deleteArchiveSensitiveFiles(store);
    expect(await putBackArchiveSensitiveFiles(destination, store, [".env"], restoredRoot)).toEqual({ conflict: false, failed: true });
  } finally { await rm(root, { recursive: true, force: true }); }
});
