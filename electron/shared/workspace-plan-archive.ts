/**
 * Archives and restores a workspace's plan files for the Information panel reset.
 *
 * Plan files (`.md` directly under the current or legacy plan directory) are moved
 * to `.stave/context/plans/archive/<timestamp>/` instead of being deleted, so a reset
 * can be undone. Pure `node:fs`; no electron imports, so both the main process and
 * the host-service can use it.
 */
import { lstat, mkdir, readdir, realpath, rename, rmdir } from "node:fs/promises";
import path from "node:path";
import { LEGACY_WORKSPACE_PLANS_DIRECTORY, WORKSPACE_PLANS_DIRECTORY } from "../../src/lib/plans";

export interface WorkspacePlanFileMove {
  /** Relative to the workspace root, `/` separated. */
  from: string;
  to: string;
}

const ARCHIVE_ROOT = `${WORKSPACE_PLANS_DIRECTORY}/archive`;

async function lstatOrNull(target: string) {
  try {
    return await lstat(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Throws when `directory` (absolute) resolves anywhere but where it is written. */
async function assertNotRedirected(directory: string) {
  const resolved = await realpath(directory);
  if (resolved !== directory) {
    throw new Error("A workspace plan directory resolves outside the workspace.");
  }
}

/** Returns false when the directory does not exist; throws when it is redirected. */
async function plansDirectoryExists(root: string, relativeDirectory: string) {
  const absolute = path.join(root, relativeDirectory);
  if (!(await lstatOrNull(absolute))) return false;
  await assertNotRedirected(absolute);
  return true;
}

async function listPlanFiles(absoluteDirectory: string) {
  const names = await readdir(absoluteDirectory);
  const files: string[] = [];
  for (const name of names.sort()) {
    // Case-sensitive, like the Plans list, so the archive moves exactly the
    // files the panel shows. Symlinks are skipped for safety even though the
    // list (which follows them) shows them.
    if (!name.endsWith(".md")) continue;
    const stat = await lstat(path.join(absoluteDirectory, name));
    if (stat.isFile()) files.push(name);
  }
  return files;
}

function timestampFolderName(now: Date) {
  // 2026-12-10T01:02:03.000Z -> 2026-12-10T01-02-03
  return now.toISOString().slice(0, 19).replace(/:/g, "-");
}

export async function archiveWorkspacePlanFiles(args: {
  workspaceRoot: string;
  now?: Date;
}): Promise<{ archiveDirectory: string | null; moves: WorkspacePlanFileMove[] }> {
  const root = await realpath(args.workspaceRoot);
  const sources: Array<{ directory: string; legacy: boolean; files: string[] }> = [];
  for (const [directory, legacy] of [
    [WORKSPACE_PLANS_DIRECTORY, false],
    [LEGACY_WORKSPACE_PLANS_DIRECTORY, true],
  ] as const) {
    if (!(await plansDirectoryExists(root, directory))) continue;
    const files = await listPlanFiles(path.join(root, directory));
    if (files.length > 0) sources.push({ directory, legacy, files });
  }
  if (sources.length === 0) return { archiveDirectory: null, moves: [] };

  const archiveDirectory = `${ARCHIVE_ROOT}/${timestampFolderName(args.now ?? new Date())}`;
  const absoluteArchive = path.join(root, archiveDirectory);
  await mkdir(absoluteArchive, { recursive: true });
  await assertNotRedirected(absoluteArchive);

  const moves: WorkspacePlanFileMove[] = [];
  for (const source of sources) {
    for (const name of source.files) {
      let targetName = name;
      if ((await lstatOrNull(path.join(absoluteArchive, targetName))) && source.legacy) {
        targetName = `legacy-${name}`;
      }
      for (let counter = 1; await lstatOrNull(path.join(absoluteArchive, targetName)); counter += 1) {
        targetName = `${source.legacy ? "legacy-" : ""}${counter}-${name}`;
      }
      await rename(path.join(root, source.directory, name), path.join(absoluteArchive, targetName));
      moves.push({
        from: `${source.directory}/${name}`,
        to: `${archiveDirectory}/${targetName}`,
      });
    }
  }
  return { archiveDirectory, moves };
}

function splitSafe(relativePath: string): string[] {
  if (!relativePath || path.isAbsolute(relativePath) || relativePath.includes("\\")) {
    throw new Error(`Invalid plan file path: ${relativePath}`);
  }
  const segments = relativePath.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new Error(`Invalid plan file path: ${relativePath}`);
  }
  return segments;
}

function assertWithin(relativePath: string, prefix: string, depth: number) {
  const segments = splitSafe(relativePath);
  const prefixSegments = prefix.split("/");
  const inside = prefixSegments.every((segment, index) => segments[index] === segment);
  if (!inside || segments.length !== prefixSegments.length + depth) {
    throw new Error(`Plan file path is outside the plan store: ${relativePath}`);
  }
}

function validateMove(move: WorkspacePlanFileMove) {
  const fromDirectory = move.from.startsWith(`${LEGACY_WORKSPACE_PLANS_DIRECTORY}/`)
    ? LEGACY_WORKSPACE_PLANS_DIRECTORY
    : WORKSPACE_PLANS_DIRECTORY;
  assertWithin(move.from, fromDirectory, 1);
  // <archive root>/<timestamp>/<file>
  assertWithin(move.to, ARCHIVE_ROOT, 2);
}

export async function restoreArchivedWorkspacePlanFiles(args: {
  workspaceRoot: string;
  moves: WorkspacePlanFileMove[];
}): Promise<{ restored: WorkspacePlanFileMove[]; skipped: WorkspacePlanFileMove[] }> {
  for (const move of args.moves) validateMove(move);
  const root = await realpath(args.workspaceRoot);
  const restored: WorkspacePlanFileMove[] = [];
  const skipped: WorkspacePlanFileMove[] = [];
  const archiveDirectories = new Set<string>();

  for (const move of args.moves) {
    archiveDirectories.add(path.posix.dirname(move.to));
    const source = path.join(root, move.to);
    const target = path.join(root, move.from);
    const archived = await lstatOrNull(source);
    if (!archived?.isFile() || (await lstatOrNull(target))) {
      skipped.push(move);
      continue;
    }
    await assertNotRedirected(path.dirname(source));
    const targetDirectory = path.dirname(target);
    await mkdir(targetDirectory, { recursive: true });
    await assertNotRedirected(targetDirectory);
    await rename(source, target);
    restored.push(move);
  }

  for (const directory of archiveDirectories) {
    const absolute = path.join(root, directory);
    if (!(await lstatOrNull(absolute))) continue;
    try {
      await assertNotRedirected(absolute);
      if ((await readdir(absolute)).length === 0) await rmdir(absolute);
    } catch {
      // Cleanup is best effort; leaving an empty folder behind is harmless.
    }
  }
  return { restored, skipped };
}
