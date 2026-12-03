import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFile, lstat, mkdtemp, rm, stat, unlink, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function git(cwd: string, args: string[], index?: string): Promise<Buffer> {
  return new Promise((resolve, reject) => execFile("git", args, {
    cwd, env: { ...process.env, ...(index ? { GIT_INDEX_FILE: index } : {}) },
    encoding: "buffer", maxBuffer: 256 * 1024 * 1024,
  }, (error, stdout) => error ? reject(new Error("savedChangesGitFailed")) : resolve(stdout)));
}
const text = async (cwd: string, args: string[], index?: string) => (await git(cwd, args, index)).toString().trim();
const entries = async (cwd: string, args: string[], index?: string) => (await git(cwd, args, index)).toString().split("\0").filter(Boolean);
const identity = ["-c", "user.name=Archive", "-c", "user.email=archive@localhost", "-c", "commit.gpgsign=false"];
const validRef = (ref: string) => /^refs\/stave\/archives\/[a-f0-9-]{36}$/.test(ref);

/**
 * Check for work the snapshot cannot restore before Git removes the checkout.
 * Sensitive ignored files are backed up separately from the Git snapshot.
 */
export async function assertWorkspaceArchiveFilesSafe(cwd: string) {
  const gitDir = (await git(cwd, ["rev-parse", "--absolute-git-dir"]).catch(() => {
    throw new Error("checksUnavailable");
  })).toString().replace(/\n$/, "");
  const operationMarkers = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "sequencer", "rebase-merge", "rebase-apply", "BISECT_START"];
  const entryExists = async (path: string) => {
    try { await lstat(path); return true; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw new Error("checksUnavailable");
    }
  };
  const inProgress = await Promise.all(operationMarkers.map(marker => entryExists(join(gitDir, marker))));
  if (inProgress.some(Boolean)) throw new Error("gitOperationInProgress");
  const indexEntries = await entries(cwd, ["ls-files", "-v", "-z"]).catch(() => { throw new Error("checksUnavailable"); });
  for (const entry of indexEntries) {
    if (/^[Sa-z] /.test(entry) && (entry.includes("\uFFFD") || await entryExists(join(cwd, entry.slice(2))))) throw new Error("hiddenChanges");
  }
}

/** A saved ref plus the temporary index that captured it; dispose on every path. */
export interface SavedWorkspaceChanges {
  ref: string;
  index: string;
  dispose: () => Promise<void>;
}

/** Copy the worktree index so its stat cache spares unchanged files from rehashing. */
async function temporaryIndex(cwd: string, directory: string) {
  const index = join(directory, "index");
  const source = await text(cwd, ["rev-parse", "--path-format=absolute", "--git-path", "index"]);
  let modified: Date;
  try { modified = (await stat(source)).mtime; }
  catch {
    await git(cwd, ["read-tree", "HEAD"], index);
    return index;
  }
  await copyFile(source, index);
  // Git re-checks entries not older than the index file; an earlier copy time keeps racy entries racy.
  const earlier = new Date(modified.getTime() - 1000);
  await utimes(index, earlier, earlier);
  return index;
}

/** Git applies clean filters and records symlinks and modes; only stat-changed files are rehashed. */
async function workingTree(cwd: string, index: string) {
  await git(cwd, ["add", "-A", "--", "."], index);
  if ((await entries(cwd, ["ls-files", "--stage", "-z"], index)).some(entry => entry.startsWith("160000 "))) throw new Error("savedChangesSubmoduleUnsupported");
  return text(cwd, ["write-tree"], index);
}

/** Two parents retain the original HEAD and the exact staged tree; the tip retains the working tree. */
export async function saveWorkspaceChanges(cwd: string): Promise<SavedWorkspaceChanges> {
  const directory = await mkdtemp(join(tmpdir(), "archive-index-"));
  const dispose = () => rm(directory, { recursive: true, force: true });
  try {
    const index = await temporaryIndex(cwd, directory);
    const base = await text(cwd, ["rev-parse", "HEAD"]);
    const staged = await text(cwd, ["write-tree"]);
    const working = await workingTree(cwd, index);
    const stagedCommit = await text(cwd, [...identity, "commit-tree", staged, "-p", base, "-m", "chore: archive staged changes"]);
    const commit = await text(cwd, [...identity, "commit-tree", working, "-p", base, "-p", stagedCommit, "-m", "chore: archive working changes"]);
    const ref = `refs/stave/archives/${randomUUID()}`;
    await git(cwd, ["update-ref", ref, commit, "0000000000000000000000000000000000000000"]);
    if (await text(cwd, ["rev-parse", "--verify", `${ref}^{tree}`]) !== working || await text(cwd, ["rev-parse", "--verify", `${ref}^2^{tree}`]) !== staged) {
      await git(cwd, ["update-ref", "-d", ref, commit]).catch(() => {});
      throw new Error("savedChangesVerificationFailed");
    }
    return { ref, index, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}

export async function clearSavedWorkspaceChanges(cwd: string, saved: SavedWorkspaceChanges, beforeClear: () => void) {
  const { ref, index } = saved;
  if (!validRef(ref)) throw new Error("savedChangesInvalidRef");
  // The capture index is reused, so only files whose stat changed since capture are rehashed.
  if (await text(cwd, ["rev-parse", "HEAD"]) !== await text(cwd, ["rev-parse", `${ref}^1`]) ||
    await text(cwd, ["write-tree"]) !== await text(cwd, ["rev-parse", `${ref}^2^{tree}`]) ||
    await workingTree(cwd, index) !== await text(cwd, ["rev-parse", `${ref}^{tree}`])) throw new Error("savedChangesChangedDuringSave");
  beforeClear();
  await git(cwd, ["read-tree", "--reset", ref]);
  await git(cwd, ["read-tree", "--reset", "-u", `${ref}^1`]);
}

/** Called only for a newly created checkout or to roll back our own failed removal. */
export async function applySavedWorkspaceChanges(cwd: string, ref: string) {
  if (!validRef(ref)) throw new Error("savedChangesInvalidRef");
  try {
    if (await text(cwd, ["rev-parse", "HEAD"]) !== await text(cwd, ["rev-parse", `${ref}^1`])) throw new Error("savedChangesRestoreBranchMoved");
    const tracked = new Set(await entries(cwd, ["ls-files", "-z"]));
    for (const path of await entries(cwd, ["ls-tree", "-r", "-z", "--name-only", ref])) {
      if (tracked.has(path)) continue;
      try { await lstat(join(cwd, path)); } catch { continue; }
      throw new Error("savedChangesRestoreFilesExist");
    }
    // Checkout applies smudge filters, symlinks and modes; the second read restores the exact staged index.
    await git(cwd, ["read-tree", "--reset", "-u", ref]);
    await git(cwd, ["read-tree", "--reset", `${ref}^2`]);
  } catch (error) {
    throw error instanceof Error && error.message === "savedChangesGitFailed" ? new Error("savedChangesRestoreGitFailed") : error;
  }
}

/**
 * Return a checkout created by a failed restore to clean HEAD so Git can remove
 * it without force. Every changed path must belong to the snapshot or its base.
 */
export async function discardPartialSavedWorkspaceChanges(cwd: string, ref: string) {
  if (!validRef(ref)) throw new Error("savedChangesInvalidRef");
  try {
    if (await text(cwd, ["rev-parse", "HEAD"]) !== await text(cwd, ["rev-parse", `${ref}^1`])) throw new Error("savedChangesRestorePartial");
    const owned = new Set<string>();
    for (const tree of [ref, `${ref}^1`, `${ref}^2`]) for (const path of await entries(cwd, ["ls-tree", "-r", "-z", "--name-only", tree])) owned.add(path);
    const changes = async () => (await entries(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--ignore-submodules=none"]))
      .map(entry => ({ untracked: entry.startsWith("?? "), path: entry.slice(3) }));
    if ((await changes()).some(change => !owned.has(change.path))) throw new Error("savedChangesRestorePartial");
    await git(cwd, ["read-tree", "--reset", "-u", "HEAD"]);
    const leftovers = await changes();
    if (leftovers.some(change => !change.untracked || !owned.has(change.path))) throw new Error("savedChangesRestorePartial");
    for (const change of leftovers) {
      const file = join(cwd, change.path);
      if ((await lstat(file)).isDirectory()) throw new Error("savedChangesRestorePartial");
      await unlink(file);
    }
    if ((await changes()).length) throw new Error("savedChangesRestorePartial");
  } catch { throw new Error("savedChangesRestorePartial"); }
}

export async function deleteSavedWorkspaceChanges(cwd: string, ref: string) {
  if (!validRef(ref)) throw new Error("savedChangesInvalidRef");
  await git(cwd, ["update-ref", "-d", ref]);
}

/**
 * The directories an ignore rule matches, with a trailing slash. `--ignored=matching` lists a
 * directory only when a rule names the directory itself (`dist/`); a folder whose files are each
 * ignored by a file rule (`*.local.md`) is not one, so its files stay files ignored on their own.
 * Dependency trees are excluded.
 */
export async function listWorkspaceArchiveIgnoredDirectories(cwd: string) {
  return (await entries(cwd, ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--ignored=matching", "--untracked-files=all", "--", ".",
    ":(exclude,glob)**/node_modules", ":(exclude,glob)**/node_modules/**"])).filter(entry => entry.startsWith("!! ") && entry.endsWith("/")).map(entry => entry.slice(3));
}

/** Git supplies only ignored, untracked paths. Exclude dependency trees at every depth. */
export function listWorkspaceArchiveIgnoredFiles(cwd: string) {
  return entries(cwd, ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--", ".",
    ":(exclude,glob)**/node_modules", ":(exclude,glob)**/node_modules/**"]);
}
