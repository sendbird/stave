import { expect, test } from "bun:test";
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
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
    expect(await restoreArchiveSensitiveFiles(destination, store)).toEqual({ conflict: true, failed: false, restored: ["internal.key"] });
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
    const files = [".env", ".env.removed", ".env.same", ".env.link", ".env.folder", "config/.env", "moved/.env"];
    for (const file of files) await writeFile(join(cwd, file), `mine ${file}`);
    await saveArchiveSensitiveFiles(cwd, store, files);
    const restored = await restoreArchiveSensitiveFiles(destination, store);
    expect([...restored.restored].sort()).toEqual([...files].sort());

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
    await rm(join(destination, "moved"), { recursive: true });
    await mkdir(join(root, "elsewhere"));
    await symlink(join(root, "elsewhere"), join(destination, "moved"));

    expect(await putBackArchiveSensitiveFiles(destination, store, restored.restored)).toEqual({ conflict: true, failed: false });
    expect(await readFile(join(destination, ".env"), "utf8")).toBe("mine .env");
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
    // No temporary file is left beside the replaced ones.
    expect((await readdir(destination)).filter(name => name.endsWith(".stave-restore"))).toEqual([]);
    // The copies are still there: the caller deletes them only after a clean result.
    expect(await readFile(join(store, ".env"), "utf8")).toBe("mine .env");

    // With every file a regular file again, the result is clean.
    await rm(join(destination, ".env.link"));
    await rm(join(destination, ".env.folder"), { recursive: true });
    await rm(join(destination, "moved"));
    expect(await putBackArchiveSensitiveFiles(destination, store, restored.restored)).toEqual({ conflict: false, failed: false });
    for (const file of files) expect(await readFile(join(destination, file), "utf8")).toBe(`mine ${file}`);

    // Nothing to check is clean; copies that are gone are a failure, never a clean result.
    expect(await putBackArchiveSensitiveFiles(destination, store, [])).toEqual({ conflict: false, failed: false });
    await deleteArchiveSensitiveFiles(store);
    expect(await putBackArchiveSensitiveFiles(destination, store, [".env"])).toEqual({ conflict: false, failed: true });
  } finally { await rm(root, { recursive: true, force: true }); }
});
