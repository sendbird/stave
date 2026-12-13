import { constants, promises as fs, type Stats } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import type { ScratchCopyRequest, ScratchCopyResult } from "../../../src/lib/workspace-scratch";
import { resolveWorkspaceScratchFile } from "./workspace-scratch-tail";

function sameFile(a: Stats, b: Stats) {
  return a.dev === b.dev && a.ino === b.ino;
}

function unchanged(a: Stats, b: Stats) {
  return sameFile(a, b) && b.isFile() && a.size === b.size &&
    a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

// Resolve the directory before creating anything. Checking the ancestors by
// identity covers symlinks, case-insensitive spellings and aliased mount points.
async function outsideWorkspace(rootPath: string, directory: string) {
  const root = await fs.stat(rootPath);
  for (let dir = directory; ; dir = path.dirname(dir)) {
    if (sameFile(root, await fs.stat(dir))) return false;
    if (path.dirname(dir) === dir) return true;
  }
}

async function transfer(source: FileHandle, output: FileHandle, size: number) {
  const buffer = Buffer.alloc(256 * 1024);
  const copy = Buffer.alloc(buffer.length);
  for (const verify of [false, true]) {
    let offset = 0;
    while (offset < size) {
      const length = Math.min(buffer.length, size - offset);
      const { bytesRead } = await source.read(buffer, 0, length, offset);
      if (!bytesRead) return false;
      const chunk = buffer.subarray(0, bytesRead);
      if (verify) {
        const read = await output.read(copy, 0, bytesRead, offset);
        if (read.bytesRead !== bytesRead || !chunk.equals(copy.subarray(0, bytesRead))) return false;
      } else {
        await output.writeFile(chunk);
      }
      offset += bytesRead;
    }
    if (!verify) await output.sync();
  }
  return true;
}

/** Only the native chooser supplies a destination, never the renderer. */
export async function saveScratchCopy(
  args: ScratchCopyRequest,
  choose: (name: string) => Promise<string | undefined>,
): Promise<ScratchCopyResult> {
  const { rootPath, filePath } = args;
  const sourcePath = await resolveWorkspaceScratchFile(rootPath, filePath);
  const expected = await fs.lstat(sourcePath);
  if (!expected.isFile() || expected.size !== args.sizeBytes || Math.floor(expected.mtimeMs) !== args.mtimeMs) {
    return { ok: false, reason: "changed" };
  }
  const chosen = await choose(path.basename(sourcePath));
  if (!chosen) return { ok: false, reason: "cancelled" };
  const directory = await fs.realpath(path.dirname(chosen));
  if (!await outsideWorkspace(rootPath, directory)) return { ok: false, reason: "inside" };
  const destination = path.join(directory, path.basename(chosen));
  const source = await fs.open(await resolveWorkspaceScratchFile(rootPath, filePath),
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!unchanged(expected, await source.stat())) return { ok: false, reason: "changed" };
    let output: FileHandle;
    try {
      output = await fs.open(destination, "wx+", 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return { ok: false, reason: "exists" };
      throw error;
    }
    let verified = false;
    try {
      const matches = await transfer(source, output, expected.size);
      const saved = await fs.lstat(destination);
      if (!unchanged(expected, await fs.lstat(sourcePath))) return { ok: false, reason: "changed" };
      if (!matches || saved.size !== expected.size || !sameFile(saved, await output.stat())) {
        return { ok: false, reason: "failed" };
      }
      verified = true;
      return { ok: true, path: destination };
    } finally {
      try {
        // On failure, clean up only the new file we created.
        if (!verified && sameFile(await output.stat(), await fs.lstat(destination))) await fs.unlink(destination);
      } finally {
        await output.close();
      }
    }
  } finally {
    await source.close();
  }
}
