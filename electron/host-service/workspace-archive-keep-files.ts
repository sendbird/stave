/**
 * Which ignored files an archive nobody confirms keeps a copy of.
 *
 * An archive removes the checkout, and with it every file Git ignores. A
 * person who confirms an archive accepts that. Tidy finished workspaces asks
 * nobody, so it keeps a copy of the ignored files that look like someone's own
 * (`workspace-archive-sensitive-files.ts` stores and restores them) and leaves
 * the workspace alone when they do not fit the copy limits.
 *
 * Git says which ignored paths are directories an ignore rule names and which
 * are single files, and that is the signal used here:
 *
 * - a file that is ignored on its own (`notes.md`, `config.local.json`, every
 *   `*.local.md` in a `notes/` folder) is kept, however many share a folder;
 * - an ignored directory with a few small files is kept: it looks like notes;
 * - an ignored directory with many files, or with a large one, is build
 *   output or a cache (`dist/`, `.cache/`) and goes with the checkout;
 * - `node_modules` is never listed, and of Stave's own `.stave/` folder only
 *   the documents under `.stave/context/` are kept; its scratch files are not.
 *
 * Used by: `workspace-cleanup-runtime.ts`.
 */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { ARCHIVE_COPY_MAX_BYTES } from "./workspace-archive-sensitive-files";

/** An ignored directory with more files than this is taken for generated output. */
export const KEEP_DIRECTORY_MAX_FILES = 20;

const STAVE_FOLDER = ".stave/";
const STAVE_DOCUMENTS = ".stave/context/";

/**
 * `files`: every ignored file (`listWorkspaceArchiveIgnoredFiles`).
 * `directories`: the directories an ignore rule matches, with or without a
 * trailing slash (`listWorkspaceArchiveIgnoredDirectories`).
 * `size` reads a file's size in bytes, null when it is gone or not a regular file.
 */
export async function selectArchiveKeepFiles(files: readonly string[], directories: readonly string[], size: (file: string) => Promise<number | null>): Promise<string[]> {
  const roots = directories.map(directory => directory.endsWith("/") ? directory : `${directory}/`).filter(directory => directory !== STAVE_FOLDER && !directory.startsWith(STAVE_FOLDER));
  const keep: string[] = [];
  const grouped = new Map<string, string[]>();
  for (const file of files) {
    if (file.startsWith(STAVE_FOLDER)) {
      if (file.startsWith(STAVE_DOCUMENTS)) keep.push(file);
      continue;
    }
    // The outermost ignored directory decides; Git lists a nested one only when its parent is not ignored.
    const root = roots.filter(directory => file.startsWith(directory)).sort((a, b) => a.length - b.length)[0];
    if (!root) { keep.push(file); continue; }
    grouped.set(root, [...(grouped.get(root) ?? []), file]);
  }
  for (const group of grouped.values()) {
    if (group.length > KEEP_DIRECTORY_MAX_FILES) continue;
    let small = true;
    for (const file of group) {
      const bytes = await size(file);
      if (bytes !== null && bytes > ARCHIVE_COPY_MAX_BYTES) { small = false; break; }
    }
    if (small) keep.push(...group);
  }
  return keep;
}

/** `selectArchiveKeepFiles` for a checkout on disk. */
export function listArchiveKeepFiles(cwd: string, files: readonly string[], directories: readonly string[]) {
  return selectArchiveKeepFiles(files, directories, async file => {
    const stat = await lstat(join(cwd, file)).catch(() => null);
    return stat?.isFile() ? stat.size : null;
  });
}
