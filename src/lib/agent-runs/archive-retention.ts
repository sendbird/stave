import { isLocalPreviewUrl, savedHtmlReference, type ReportArtifact } from "./artifacts";
import type { AgentRunDetail } from "./api";
import { isActiveAgentRunState } from "./domain";
import { isSavedReportFileArtifact } from "./report-file-artifacts";

export type ArchiveRetentionKind = "report" | "saved-page" | "saved-file" | "live-preview";

export interface ArchiveRetentionItem {
  kind: ArchiveRetentionKind;
  /** The run's workflow name for a report, else the artifact's label. */
  label: string;
  /** Distinct per entry: the run id for a report, else the artifact or live URL. */
  key: string;
}

/**
 * What a workspace's agent runs leave behind when it is archived, split by
 * what Stave can prove. `kept` holds what Stave stores in app data: the
 * report of every run that ended, each saved HTML page and each report file
 * copied into app data. `needsServer` holds results that only open while a
 * server runs: a localhost link, or the real app a saved page points at.
 * Anything else (an ordinary web link, a file left in the workspace) is in
 * neither list, because neither can be promised.
 */
export interface ArchiveRetention {
  kept: ArchiveRetentionItem[];
  needsServer: ArchiveRetentionItem[];
}

type RetentionSource = Pick<AgentRunDetail, "agentRun" | "stages">;

export function classifyArchiveRetention(details: readonly RetentionSource[]): ArchiveRetention {
  const kept = new Map<string, ArchiveRetentionItem>();
  const needsServer = new Map<string, ArchiveRetentionItem>();
  for (const { agentRun, stages } of details) {
    if (!isActiveAgentRunState(agentRun.state)) {
      kept.set(`report:${agentRun.id}`, { kind: "report", label: agentRun.workflow.name, key: `report:${agentRun.id}` });
    }
    const artifacts: ReportArtifact[] = stages.flatMap((stage) => stage.report?.outcome === "complete" ? stage.report.artifacts : []);
    for (const artifact of artifacts) {
      if (savedHtmlReference(artifact.url)) {
        kept.set(artifact.url, { kind: "saved-page", label: artifact.label, key: artifact.url });
      } else if (isSavedReportFileArtifact(artifact)) {
        kept.set(artifact.url, { kind: "saved-file", label: artifact.label, key: artifact.url });
      }
      const liveUrl = artifact.livePreview?.url ?? (isLocalPreviewUrl(artifact.url) ? artifact.url : null);
      if (liveUrl) {
        needsServer.set(liveUrl, { kind: "live-preview", label: artifact.label, key: liveUrl });
      }
    }
  }
  return { kept: [...kept.values()], needsServer: [...needsServer.values()] };
}

/**
 * Reads the retention of the runs in `workspaceIds` through the agent-run
 * bridge. Null when the bridge is missing or a read fails: the dialog then
 * says nothing rather than an incomplete list.
 */
export async function readArchiveRetention(workspaceIds: readonly string[]): Promise<ArchiveRetention | null> {
  const bridge = typeof window === "undefined" ? undefined : window.api?.agentRuns;
  if (!bridge?.list || !bridge.get) {
    return null;
  }
  try {
    const listed = await Promise.all(workspaceIds.map((workspaceId) => bridge.list({ workspaceId, includeActive: true })));
    if (listed.some((response) => !response.ok)) {
      return null;
    }
    const runs = listed.flatMap((response) => response.agentRuns);
    const details = await Promise.all(runs.map((run) => bridge.get({ agentRunId: run.id })));
    if (details.some((response) => !response.ok || !response.agentRun)) {
      return null;
    }
    return classifyArchiveRetention(details.map((response) => response.agentRun!));
  } catch {
    return null;
  }
}
