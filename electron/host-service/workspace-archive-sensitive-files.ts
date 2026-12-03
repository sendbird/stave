import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rm, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { sensitive } from "./worktree-dependencies";

const MAX_FILES = 50;
const MAX_BYTES = 1024 * 1024;
/** The largest file an archive keeps a copy of. */
export const ARCHIVE_COPY_MAX_BYTES = MAX_BYTES;
/** The most files an archive keeps copies of. */
export const ARCHIVE_COPY_MAX_FILES = MAX_FILES;

export function archiveSensitiveFilesPath(appDataPath: string, workspaceId: string) {
  return join(appDataPath, "workspace-archive-sensitive-files", createHash("sha256").update(workspaceId).digest("hex"));
}

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

async function directory(path: string, create: boolean, privateMode: boolean): Promise<boolean> {
  if (create) await mkdir(path, { mode: 0o700 }).catch(error => {
    if (error.code !== "EEXIST") throw error;
  });
  const stat = await lstat(path).catch(error => { if (missing(error)) return null; throw error; });
  if (!stat) return false;
  return stat.isDirectory() && (!privateMode || process.platform === "win32" || (stat.mode & 0o777) === 0o700);
}

async function parents(root: string, file: string, privateMode: boolean) {
  for (const part of file.split("/").slice(0, -1)) {
    root = join(root, part);
    if (!await directory(root, true, privateMode)) return false;
  }
  return true;
}

async function storedFiles(root: string, prefix = ""): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const file = prefix + entry.name;
    if (entry.isDirectory()) {
      if (!await directory(join(root, file), false, true)) throw new Error("sensitiveFilesAccess");
      files.push(...await storedFiles(root, file + "/"));
    } else if (entry.isFile()) files.push(file);
    else throw new Error("sensitiveFilesAccess");
  }
  return files;
}

/** Read at most one byte over the limit, even when a file grows after inspection. */
async function readBounded(path: string): Promise<Buffer | null> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_BYTES) return null;
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, null);
      if (bytesRead === 0) {
        const after = await handle.stat();
        if (after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs || after.size !== length) {
          throw new Error("sensitiveFilesAccess");
        }
        return buffer.subarray(0, length);
      }
      length += bytesRead;
    }
    return null;
  } finally { await handle.close(); }
}

/** Exclusive creation protects an existing file, including a dangling symlink. */
async function writeNew(path: string, bytes: Buffer) {
  const handle = await open(path, "wx", 0o600).catch(error => {
    if (error.code === "EEXIST") return null;
    throw error;
  });
  if (!handle) return false;
  try {
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { await handle.close(); }
  } catch (error) {
    await unlink(path);
    throw error;
  }
  return true;
}

async function checkStore(path: string, create: boolean) {
  for (const dir of [dirname(path), path]) {
    if (await directory(dir, create, true)) continue;
    if (!create && !await lstat(dir).catch(error => { if (missing(error)) return null; throw error; })) return false;
    throw new Error("sensitiveFilesAccess");
  }
  return true;
}

/** The ignored files every archive keeps a copy of: secret-like names outside dependency trees. */
const sensitiveCandidates = (ignored: readonly string[]) => ignored.filter(file => {
  const parts = file.split("/");
  return !parts.some(part => part.toLowerCase() === "node_modules") && parts.some(sensitive);
});

export interface ArchiveCopyOptions {
  /** More ignored files to keep a copy of, besides the secret-like ones (`workspace-archive-keep-files.ts`). */
  keep?: readonly string[];
  /**
   * For a Tidy archive: refuse with `ignoredFilesNotSaved`, keeping no new copy, when a
   * file that should be copied is over the size limit or past the file limit.
   */
  requireAll?: boolean;
}

const copyCandidates = (ignored: readonly string[], keep: readonly string[] = []) => [...new Set([...sensitiveCandidates(ignored), ...keep])];

/**
 * How many files an archive would remove without keeping a copy: files past the
 * file limit, counting the copies an earlier attempt left in the store, and
 * files over the size limit. A plan uses this to leave a workspace alone before
 * anything is touched; the archive itself decides again with `requireAll`. A
 * link is not counted: what it points to outside the checkout stays.
 */
export async function countUnsavedArchiveFiles(cwd: string, store: string, ignored: readonly string[], keep: readonly string[] = []) {
  const stored = new Set(await checkStore(store, false) ? await storedFiles(store) : []);
  let unsaved = 0;
  for (const file of copyCandidates(ignored, keep)) {
    const stat = await lstat(join(cwd, file)).catch(error => { if (missing(error)) return null; throw error; });
    if (!stat?.isFile()) continue;
    if (stat.size > MAX_BYTES || (stored.size >= MAX_FILES && !stored.has(file))) unsaved++;
    else stored.add(file);
  }
  return unsaved;
}

export async function saveArchiveSensitiveFiles(cwd: string, store: string, ignored: readonly string[], options: ArchiveCopyOptions = {}) {
  const candidates = copyCandidates(ignored, options.keep);
  if (!candidates.length) return 0;
  const root = await realpath(cwd);
  let skipped = 0;
  /** Regular files that were not copied because of a limit: these are lost with the checkout. */
  let unsaved = 0;
  const added: string[] = [];
  const files = new Set(await checkStore(store, false) ? await storedFiles(store) : []);
  try {
    for (const file of candidates) {
      const parts = file.split("/");
      if (file.includes("\uFFFD") || parts.some(part => !part || part === "." || part === ".." || part.toLowerCase() === ".git") ||
        (sep === "\\" && file.includes(sep))) throw new Error("sensitiveFilesAccess");
      if (files.size >= MAX_FILES && !files.has(file)) { skipped++; unsaved++; continue; }
      const source = join(root, file);
      // Regular paths are rechecked against the worktree after resolving links.
      const resolved = await realpath(source).catch(error => {
        if (missing(error) || error.code === "ELOOP") return null;
        throw error;
      });
      if (resolved === null) {
        if ((await lstat(source)).isSymbolicLink()) { skipped++; continue; }
        throw new Error("sensitiveFilesAccess");
      }
      const target = relative(root, resolved);
      if (!target || isAbsolute(target) || target === ".." || target.startsWith(`..${sep}`) ||
        target.split(sep).some(part => [".git", "node_modules"].includes(part.toLowerCase()))) { skipped++; continue; }
      const bytes = await readBounded(resolved);
      if (bytes === null) { skipped++; unsaved++; continue; }
      await checkStore(store, true);
      if (!await parents(store, file, true)) throw new Error("sensitiveFilesAccess");
      const destination = join(store, file);
      if (!await writeNew(destination, bytes)) {
        // A failed removal or unresolved restore may have left an earlier copy.
        if (!(await readBounded(destination))?.equals(bytes)) throw new Error("sensitiveFilesBackupConflict");
        continue;
      }
      added.push(destination);
      files.add(file);
    }
    if (options.requireAll && unsaved) throw new Error("ignoredFilesNotSaved");
    return skipped;
  } catch (error) {
    // Previous recoverable files remain available when another archive attempt fails.
    await Promise.allSettled(added.map(file => unlink(file)));
    throw error;
  }
}

/**
 * The folder a restore wrote in: its resolved path and which folder that was
 * (device and inode). The path alone would also match another folder that was
 * put at the same path afterwards.
 */
export interface ArchiveRestoreRoot { path: string; id: string }

async function folderId(path: string) {
  const stat = await lstat(path, { bigint: true });
  return stat.isDirectory() ? `${stat.dev}:${stat.ino}` : null;
}

/** `restored`: the files this call wrote, and `root`: the folder it wrote them in, for `putBackArchiveSensitiveFiles`. */
export async function restoreArchiveSensitiveFiles(cwd: string, store: string): Promise<{ conflict: boolean; failed: boolean; restored: string[]; root: ArchiveRestoreRoot | null }> {
  let conflict = false;
  let failed = false;
  const restored: string[] = [];
  if (!await checkStore(store, false)) return { conflict, failed, restored, root: null };
  const root = await realpath(cwd);
  const id = await folderId(root);
  for (const file of await storedFiles(store)) {
    try {
      const bytes = await readBounded(join(store, file));
      if (bytes === null) { failed = true; continue; }
      if (!await parents(root, file, false) || !await writeNew(join(root, file), bytes)) conflict = true;
      else restored.push(file);
    } catch { failed = true; }
  }
  return { conflict, failed, restored, root: id ? { path: root, id } : null };
}

/**
 * Checks the files a restore wrote against their copies again, and puts back
 * the ones that changed since. A restore runs the workspace's setup command
 * after the copies are in place, so that the command can read them, and such a
 * command may rewrite one (`cp .env.example .env`) or remove it. The copy is the
 * user's file; what replaced it was generated a moment ago and can be generated
 * again. The caller deletes the copies only when this reports neither a
 * conflict nor a failure, so the user's bytes are always in one of the two
 * places.
 *
 * `root` is the folder the restore wrote in. When the workspace path no longer
 * leads to that very folder, nothing is written: the files there are not the
 * workspace's. That covers a setup command that replaced the folder, or one
 * above it, with a link, and one that moved the folder away and made a new
 * one at the same path.
 *
 * Only a regular file or a missing one is replaced. A link or a folder at the
 * path, or a folder above it that became a link, is a conflict and is left. A
 * changed file is removed and created again rather than written in place or
 * through a temporary file: an exclusive creation cannot follow a link, a file
 * the setup command hard-linked to another keeps the other intact, and nothing
 * with another name is left in the workspace if the host stops in between.
 */
export async function putBackArchiveSensitiveFiles(cwd: string, store: string, files: readonly string[], restoredRoot: ArchiveRestoreRoot | null) {
  let conflict = false;
  let failed = false;
  if (!files.length) return { conflict, failed };
  // Without the copies there is nothing to compare with: the caller must not report a clean restore.
  if (!await checkStore(store, false)) return { conflict, failed: true };
  if (!restoredRoot) return { conflict: true, failed };
  const root = restoredRoot.path;
  const same = await realpath(cwd).then(async current => current === root && await folderId(current) === restoredRoot.id, () => false);
  if (!same) return { conflict: true, failed };
  for (const file of files) {
    try {
      const bytes = await readBounded(join(store, file));
      if (bytes === null) { failed = true; continue; }
      if (!await parents(root, file, false)) { conflict = true; continue; }
      const target = join(root, file);
      const stat = await lstat(target).catch(error => { if (missing(error)) return null; throw error; });
      if (stat && !stat.isFile()) { conflict = true; continue; }
      if (stat) {
        if ((await readBounded(target))?.equals(bytes)) continue;
        await unlink(target);
      }
      if (!await writeNew(target, bytes)) conflict = true;
    } catch { failed = true; }
  }
  return { conflict, failed };
}

export async function deleteArchiveSensitiveFiles(store: string) {
  if (await checkStore(store, false)) await rm(store, { recursive: true, force: true });
}
