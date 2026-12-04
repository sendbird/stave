/**
 * Which ignored files an archive nobody confirms keeps a copy of.
 *
 * An archive removes the checkout, and with it every file Git ignores. A
 * person who confirms an archive accepts that. Tidy finished workspaces asks
 * nobody, so it keeps a copy of every ignored file that is not known to be
 * generated (`workspace-archive-sensitive-files.ts` stores and restores them)
 * and leaves the workspace alone when one of them does not fit the copy limits.
 *
 * Only a folder whose name marks generated output goes with the checkout:
 *
 * - a folder an ignore rule names and whose own name is a build, cache or
 *   test output name (`dist/`, `.cache/`, `test-results/`, `.pages-dist/`);
 * - `node_modules`, which is never listed;
 * - Stave's own `.stave/` folder except the documents under `.stave/context/`.
 *
 * Everything else is kept: a file that is ignored on its own (`notes.md`,
 * `config.local.json`) and every file of any other ignored folder (`notes/`,
 * `ideas/`), whatever its size and however many there are. How many files and
 * how large a folder is says nothing about whose it is: a folder of notes with
 * one large PDF is not a build. When such a file is over the copy limits, the
 * archive refuses and the workspace stays, with its files.
 *
 * Used by: `workspace-cleanup-runtime.ts`.
 */

const STAVE_FOLDER = ".stave/";
const STAVE_DOCUMENTS = ".stave/context/";

/**
 * Folder names that tools write build output, caches, test results and
 * environments into. Compared with the folder's own name, lowercased. A name
 * that is not here is not generated output, however the folder looks.
 */
const GENERATED_FOLDER_NAMES = new Set([
  "dist", "build", "out", "target", "coverage", "generated", "cache", "tmp", "temp",
  ".dist", ".build", ".out", ".cache", ".tmp", ".temp",
  "test-results", "playwright-report", "storybook-static",
  ".next", ".nuxt", ".output", ".turbo", ".vite", ".parcel-cache", ".angular", ".svelte-kit", ".vercel", ".wrangler",
  "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".tox", "venv", ".venv",
  ".gradle", ".dart_tool", "deriveddata", "pods",
]);
/** `.pages-dist/`, `web-build/`, `.eslint-cache/`: a build or cache folder named after what it holds. */
const GENERATED_FOLDER_SUFFIXES = ["-dist", "-build", "-cache", "_cache"];

/** Whether an ignored folder's own name marks it as generated output. `directory` may end in a slash. */
export function isGeneratedOutputFolder(directory: string): boolean {
  const name = directory.replace(/\/+$/, "").split("/").pop()?.toLowerCase() ?? "";
  return GENERATED_FOLDER_NAMES.has(name) || GENERATED_FOLDER_SUFFIXES.some(suffix => name.endsWith(suffix));
}

/**
 * `files`: every ignored file (`listWorkspaceArchiveIgnoredFiles`).
 * `directories`: the directories an ignore rule matches, with or without a
 * trailing slash (`listWorkspaceArchiveIgnoredDirectories`).
 */
export function selectArchiveKeepFiles(files: readonly string[], directories: readonly string[]): string[] {
  const roots = directories.map(directory => directory.endsWith("/") ? directory : `${directory}/`).filter(directory => directory !== STAVE_FOLDER && !directory.startsWith(STAVE_FOLDER));
  const keep: string[] = [];
  for (const file of files) {
    if (file.startsWith(STAVE_FOLDER)) {
      if (file.startsWith(STAVE_DOCUMENTS)) keep.push(file);
      continue;
    }
    // The outermost ignored directory decides; Git lists a nested one only when its parent is not ignored.
    const root = roots.filter(directory => file.startsWith(directory)).sort((a, b) => a.length - b.length)[0];
    if (!root || !isGeneratedOutputFolder(root)) keep.push(file);
  }
  return keep;
}
