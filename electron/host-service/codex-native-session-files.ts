/**
 * Locates the Codex CLI rollout file that belongs to a freshly spawned native
 * CLI session, so Stave can adopt its native session id.
 */
import { closeSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import path from "node:path";
import { resolveCommandCwd } from "../main/utils/command";

// Polling needs only the header. Decode across chunk boundaries because the
// session metadata can contain long instructions and multibyte paths.
function readHeader(filePath: string): string {
  const fd = openSync(filePath, "r");
  try {
    const buffer = Buffer.allocUnsafe(16 * 1024);
    const decoder = new StringDecoder("utf8");
    let header = "";
    for (;;) {
      const count = readSync(fd, buffer, 0, buffer.length, null);
      if (!count) return header + decoder.end();
      const chunk = buffer.subarray(0, count);
      const newline = chunk.indexOf(10);
      if (newline >= 0) return header + decoder.end(chunk.subarray(0, newline));
      header += decoder.write(chunk);
    }
  } finally {
    closeSync(fd);
  }
}

export function readCodexSessionMeta(args: { filePath: string }) {
  try {
    const firstLine = readHeader(args.filePath).trim();
    if (!firstLine) {
      return null;
    }
    const parsed = JSON.parse(firstLine) as {
      type?: string;
      payload?: { id?: string; cwd?: string; timestamp?: string };
    };
    if (parsed.type !== "session_meta") {
      return null;
    }
    const nativeSessionId = parsed.payload?.id?.trim();
    const cwd = parsed.payload?.cwd?.trim();
    const timestamp = parsed.payload?.timestamp?.trim();
    if (!nativeSessionId || !cwd || !timestamp) {
      return null;
    }
    const timestampMs = Date.parse(timestamp);
    if (!Number.isFinite(timestampMs)) {
      return null;
    }
    return {
      nativeSessionId,
      cwd: resolveCommandCwd({ cwd }),
      timestampMs,
    };
  } catch {
    return null;
  }
}

export function collectRecentCodexSessionFiles(args: {
  rootPath: string;
  earliestMtimeMs: number;
}) {
  const recentFiles: { filePath: string; mtimeMs: number }[] = [];
  const stack = [args.rootPath];

  while (stack.length > 0) {
    const currentDir = stack.pop();
    if (!currentDir) {
      continue;
    }
    let entries;
    try {
      entries = readdirSync(currentDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) {
        continue;
      }
      let stats;
      try {
        stats = statSync(fullPath);
      } catch {
        continue;
      }
      if (stats.mtimeMs >= args.earliestMtimeMs) {
        recentFiles.push({ filePath: fullPath, mtimeMs: stats.mtimeMs });
      }
    }
  }

  recentFiles.sort((left, right) => right.mtimeMs - left.mtimeMs);
  return recentFiles.map(({ filePath }) => filePath);
}
