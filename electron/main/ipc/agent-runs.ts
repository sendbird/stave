import { ipcMain, shell } from "electron";
import { z } from "zod";
import type { AgentRunInsights } from "../../../src/lib/agent-runs/insights";
import {
  AGENT_RUN_IPC,
  type AgentRunCommandResponse,
  type AgentRunDetail,
  type AgentRunInsightsResponse,
  type AgentRunShareReportResponse,
  type AgentRunListResponse,
  type AgentRunReportPublishResponse,
} from "../../../src/lib/agent-runs/api";
import type { AgentRun } from "../../../src/lib/agent-runs/domain";
import type { HostAgentRunAction } from "../../host-service/protocol";
import { ensureAgentRunEventBridge, invokeAgentRun } from "../agent-runs-service";
import { resolveArchivedReportFile, resolveReportFileArchiveRoot } from "../../host-service/supervision/report-file-artifacts";
import {
  AgentRunIdArgsSchema,
  AgentRunListArgsSchema,
  AgentRunNoteUserTurnArgsSchema,
  AgentRunRequestChangesArgsSchema,
  AgentRunStageRefSchema,
  AgentRunStartArgsSchema,
} from "./agent-run-schemas";

/**
 * When this main process started, before it spawned the host. Every stop the
 * host records in this app session, boot-time ones included, is later; Bridge
 * restores older stops at launch without announcing them again.
 */
const APP_STARTED_AT = new Date(Date.now() - process.uptime() * 1000).toISOString();

function describeInvalidArgs(error: z.ZodError) {
  const issue = error.issues[0];
  const path = issue?.path.join(".");
  return issue
    ? `Invalid run request${path ? ` (${path})` : ""}: ${issue.message}`
    : "Invalid run request.";
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * Every agent run command answers with the agent run as it is after the command,
 * or with the refusal's code and sentence. A refused stage command
 * (`stale-identity`) tells the surface to refresh rather than to report a
 * failure.
 */
function handleCommand(
  channel: string,
  action: HostAgentRunAction,
  schema: z.ZodType,
) {
  ipcMain.handle(channel, async (_event, args: unknown): Promise<AgentRunCommandResponse> => {
    const parsed = schema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        agentRun: null,
        code: "invalid-args",
        message: describeInvalidArgs(parsed.error),
      };
    }
    try {
      const result = await invokeAgentRun<AgentRunDetail>(action, parsed.data);
      return result.ok
        ? { ok: true, agentRun: result.value }
        : { ok: false, agentRun: null, code: result.code, message: result.message };
    } catch (error) {
      return {
        ok: false,
        agentRun: null,
        code: "failed",
        message: errorMessage(error, "The run request failed."),
      };
    }
  });
}

export function registerAgentRunHandlers() {
  ensureAgentRunEventBridge();

  handleCommand(AGENT_RUN_IPC.start, "start", AgentRunStartArgsSchema);
  handleCommand(AGENT_RUN_IPC.get, "get", AgentRunIdArgsSchema);
  handleCommand(AGENT_RUN_IPC.signOff, "sign-off", AgentRunStageRefSchema);
  handleCommand(AGENT_RUN_IPC.requestChanges, "request-changes", AgentRunRequestChangesArgsSchema);
  handleCommand(AGENT_RUN_IPC.reply, "reply", AgentRunRequestChangesArgsSchema);
  handleCommand(AGENT_RUN_IPC.skipStage, "skip-stage", AgentRunStageRefSchema);
  handleCommand(AGENT_RUN_IPC.retryStage, "retry-stage", AgentRunStageRefSchema);
  handleCommand(AGENT_RUN_IPC.pause, "pause", AgentRunIdArgsSchema);
  handleCommand(AGENT_RUN_IPC.resume, "resume", AgentRunIdArgsSchema);
  handleCommand(AGENT_RUN_IPC.takeOver, "take-over", AgentRunIdArgsSchema);
  handleCommand(AGENT_RUN_IPC.acceptRuntime, "accept-runtime", AgentRunIdArgsSchema);
  handleCommand(AGENT_RUN_IPC.noteUserTurn, "note-user-turn", AgentRunNoteUserTurnArgsSchema);
  handleCommand(AGENT_RUN_IPC.cancel, "cancel", AgentRunIdArgsSchema);

  // Only a copy inside the report file archive opens; any other path is refused.
  ipcMain.handle(AGENT_RUN_IPC.openSavedFile, async (_event, args: unknown) => {
    const parsed = z.object({ url: z.string().min(1).max(4_096) }).strict().safeParse(args);
    if (!parsed.success) return { ok: false as const, message: "Invalid saved file request." };
    const filePath = await resolveArchivedReportFile(parsed.data.url, resolveReportFileArchiveRoot());
    if (!filePath) return { ok: false as const, message: "The saved file is unavailable." };
    const failure = await shell.openPath(filePath);
    return failure ? { ok: false as const, message: failure } : { ok: true as const };
  });

  ipcMain.handle(AGENT_RUN_IPC.shareReport, async (_event, args: unknown): Promise<AgentRunShareReportResponse> => {
    const parsed = z
      .object({ agentRunId: z.string().trim().min(1).max(200), threadUrl: z.url().max(2_048) })
      .strict()
      .safeParse(args);
    if (!parsed.success) return { ok: false, code: "invalid-args", message: describeInvalidArgs(parsed.error) };
    try {
      const result = await invokeAgentRun<{ shared: true }>("share-report", parsed.data);
      return result.ok ? { ok: true } : { ok: false, code: result.code, message: result.message };
    } catch (error) {
      return { ok: false, code: "failed", message: errorMessage(error, "Failed to share the report.") };
    }
  });

  ipcMain.handle(
    AGENT_RUN_IPC.addReportToPullRequest,
    async (_event, args: unknown): Promise<AgentRunReportPublishResponse> => {
      const parsed = AgentRunIdArgsSchema.safeParse(args);
      if (!parsed.success) {
        return { ok: false, code: "invalid-args", message: describeInvalidArgs(parsed.error) };
      }
      try {
        const result = await invokeAgentRun<{ prUrl: string }>("add-report-to-pr", parsed.data);
        return result.ok
          ? { ok: true, prUrl: result.value.prUrl }
          : { ok: false, code: result.code, message: result.message };
      } catch (error) {
        return { ok: false, code: "failed", message: errorMessage(error, "Failed to update the pull request.") };
      }
    },
  );

  ipcMain.handle(AGENT_RUN_IPC.insights, async (_event, args: unknown): Promise<AgentRunInsightsResponse> => {
    const parsed = z.object({ days: z.number().int().min(1).max(365).optional() }).strict().safeParse(args ?? {});
    if (!parsed.success) return { ok: false, insights: null, message: describeInvalidArgs(parsed.error) };
    try {
      const result = await invokeAgentRun<AgentRunInsights>("insights", parsed.data);
      return result.ok ? { ok: true, insights: result.value } : { ok: false, insights: null, message: result.message };
    } catch (error) {
      return { ok: false, insights: null, message: errorMessage(error, "Failed to load run insights.") };
    }
  });

  ipcMain.handle(AGENT_RUN_IPC.list, async (_event, args: unknown): Promise<AgentRunListResponse> => {
    const parsed = AgentRunListArgsSchema.safeParse(args ?? {});
    if (!parsed.success) {
      return {
        ok: false,
        agentRuns: [],
        code: "invalid-args",
        message: describeInvalidArgs(parsed.error),
      };
    }
    try {
      const result = await invokeAgentRun<{ agentRuns: AgentRun[]; nextOffset?: number | null }>("list", parsed.data);
      return result.ok
        ? { ok: true, ...result.value, appStartedAt: APP_STARTED_AT }
        : { ok: false, agentRuns: [], code: result.code, message: result.message };
    } catch (error) {
      return {
        ok: false,
        agentRuns: [],
        code: "failed",
        message: errorMessage(error, "Failed to load runs."),
      };
    }
  });
}
