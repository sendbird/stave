import { savedHtmlReference } from "./artifacts";
import type { AgentRunDetail } from "./api";
import type { AgentRunReportLink } from "./report";

/**
 * The saved pages the accepted report of one answer's turn submitted, found
 * in the run's retained artifacts. Pages the answer already shows inline are
 * left out so each appears once. `missing` counts recorded pages the run no
 * longer holds.
 */
export function submittedArtifactsForTurn(args: {
  detail: Pick<AgentRunDetail, "agentRun" | "stages"> | undefined;
  turnId: string | undefined;
  inlineRenderIds?: ReadonlySet<string>;
}): { links: AgentRunReportLink[]; missing: number } {
  const empty = { links: [], missing: 0 };
  if (!args.detail || !args.turnId) return empty;
  let latest: { reportRevision: number; htmlIds: string[] } | null = null;
  for (const stage of args.detail.stages) {
    for (const entry of stage.report?.submissions ?? []) {
      if (entry.turnId === args.turnId && (!latest || entry.reportRevision >= latest.reportRevision)) latest = entry;
    }
  }
  if (!latest) return empty;
  // A blocked report carries the saved pages the reports before it kept.
  const retained = new Map(args.detail.stages.flatMap((stage) => stage.report?.artifacts ?? [])
    .flatMap((artifact) => {
      const id = savedHtmlReference(artifact.url);
      return id ? [[id, artifact] as const] : [];
    }));
  const links: AgentRunReportLink[] = [];
  let missing = 0;
  for (const id of latest.htmlIds) {
    const artifact = retained.get(id);
    if (!artifact) { missing += 1; continue; }
    const source = artifact.sourceUrl ? savedHtmlReference(artifact.sourceUrl) : null;
    if (args.inlineRenderIds?.has(id) || (source && args.inlineRenderIds?.has(source))) continue;
    links.push({ ...artifact, workspaceId: args.detail.agentRun.workspaceId, source: "agent" });
  }
  return { links, missing };
}
