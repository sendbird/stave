import { createHash } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import type { AgentRunInitialContext } from "../../src/lib/agent-runs/initial-context";
import type { TarsSavedMarkdown } from "../../src/lib/tars/saved-markdown";
import type { TarsResponsibility } from "../../src/lib/tars/types";
import { TarsControlRejection } from "./tars-control";
import { reportFileArchiveRunKey, resolveReportFileArchiveRoot } from "./supervision/report-file-artifacts";

const MAX_BYTES = 32_000;

/** The continuation receipt and the run use the same turn identity across restarts. */
export function tarsPinnedContinuationTurnId(requestId: string): string {
  return `tars-pinned-${createHash("sha256").update(requestId).digest("hex")}`;
}

function unavailable() {
  // i18n-ignore: the delivery record shows the localized reason
  return new TarsControlRejection("savedMarkdownUnavailable", "The pinned Markdown revision is unavailable in the target task's report archive.");
}

/** Resolve only a report copy belonging to this responsibility's execution history. */
export async function readTarsSavedMarkdown(row: TarsResponsibility, refs: readonly TarsSavedMarkdown[],
  archiveRoot = resolveReportFileArchiveRoot()): Promise<NonNullable<AgentRunInitialContext["fileContexts"]>> {
  const runKeys = new Set([row.agentRunId, ...(row.previousRunIds ?? [])].flatMap((id) => id ? [reportFileArchiveRunKey(id)] : []));
  const files: NonNullable<AgentRunInitialContext["fileContexts"]> = [];
  let remaining = MAX_BYTES;
  try {
    const root = await fs.realpath(archiveRoot);
    for (const { artifactId, revision, name } of refs) {
      const runKey = artifactId.slice(0, 16);
      if (!runKeys.has(runKey)) throw unavailable();
      const candidate = path.join(root, runKey, revision, artifactId.slice(17));
      const relative = path.relative(root, candidate);
      if (!relative.startsWith(`${runKey}${path.sep}${revision}${path.sep}`) || await fs.realpath(candidate) !== candidate) throw unavailable();
      const handle = await fs.open(candidate, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        if (!(await handle.stat()).isFile()) throw unavailable();
        const buffer = Buffer.alloc(remaining + 1);
        const { bytesRead } = await handle.read(buffer);
        const bytes = buffer.subarray(0, bytesRead);
        if (bytesRead > remaining || createHash("sha256").update(bytes).digest("hex").slice(0, 24) !== revision) throw unavailable();
        const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
        if (content.includes("\0")) throw unavailable();
        remaining -= bytesRead;
        files.push({ filePath: name, language: "markdown", content });
      } finally { await handle.close(); }
    }
    return files;
  } catch { throw unavailable(); }
}
