import { WorktreeCreationError } from "../../src/lib/git-worktree-creation";
import { NotificationTaskStatusArgsSchema } from "../../src/lib/notifications/native-notification-contract";
import { webContents } from "electron";
import type { CanonicalRetrievedContextPart } from "../../src/lib/providers/provider.types";
import type { ApprovalRuleDecider } from "../../src/lib/approvals/approval-resolution";
import type {
  HostCraneReleaseTaskControlArgs,
  HostCraneReleaseTaskControlResult,
  HostCraneRunTaskArgs,
  HostCraneRunTaskResult,
  HostLocalMcpAction,
} from "../host-service/protocol";
import { invokeHostService, onHostServiceEvent } from "./host-service-client";

export type {
  CreatedWorkspaceInfo,
  RegisteredRepositoryInfo as RegisteredProjectInfo,
  RegisteredWorkspaceInfo,
  TaskRunResult,
  TaskStatusResult,
  WorkspaceInformationMutationResult,
} from "../host-service/local-mcp-runtime";

let localMcpEventBridgeRegistered = false;

function ensureLocalMcpEventBridge() {
  if (localMcpEventBridgeRegistered) {
    return;
  }
  localMcpEventBridgeRegistered = true;
  onHostServiceEvent("local-mcp.workspace-information-updated", (payload) => {
    for (const contents of webContents.getAllWebContents()) {
      if (contents.isDestroyed()) {
        continue;
      }
      contents.send("local-mcp:workspace-information-updated", payload);
    }
  });
  onHostServiceEvent("local-mcp.task-turn-updated", (payload) => {
    for (const contents of webContents.getAllWebContents()) {
      if (contents.isDestroyed()) {
        continue;
      }
      contents.send("local-mcp:task-turn-updated", payload);
    }
  });
  onHostServiceEvent("local-mcp.workspace-changed", (payload) => {
    for (const contents of webContents.getAllWebContents()) {
      if (contents.isDestroyed()) {
        continue;
      }
      contents.send("local-mcp:workspace-changed", payload);
    }
  });
}

/**
 * Actions with no meaningful upper bound: creating a workspace clones, fetches
 * and runs the repository's init command, and running a task hands control to a
 * provider turn. Everything else keeps the default host-service backstop so a
 * dropped response surfaces as an error instead of an endless await.
 */
const UNBOUNDED_LOCAL_MCP_ACTIONS = new Set<HostLocalMcpAction>([
  "create-workspace",
  "run-task",
]);

async function invokeLocalMcp<TResult>(
  action: HostLocalMcpAction,
  args: unknown,
) {
  ensureLocalMcpEventBridge();
  return invokeHostService(
    "local-mcp.invoke",
    {
      action,
      args,
    },
    UNBOUNDED_LOCAL_MCP_ACTIONS.has(action) ? { timeoutMs: null } : undefined,
  ) as Promise<TResult>;
}

ensureLocalMcpEventBridge();

export async function getWorkspaceInformation(args: { workspaceId: string }) {
  return invokeLocalMcp<{
    workspaceId: string;
    workspaceInformation: import("../../src/lib/workspace-information").WorkspaceInformationState;
  }>("get-workspace-information", args);
}

export async function replaceWorkspaceNotes(args: {
  workspaceId: string;
  notes: string;
}) {
  return invokeLocalMcp<{
    workspaceId: string;
    workspaceInformation: import("../../src/lib/workspace-information").WorkspaceInformationState;
  }>("replace-workspace-notes", args);
}

export async function appendWorkspaceNotes(args: {
  workspaceId: string;
  text: string;
}) {
  return invokeLocalMcp<{
    workspaceId: string;
    workspaceInformation: import("../../src/lib/workspace-information").WorkspaceInformationState;
  }>("append-workspace-notes", args);
}

export async function writeWorkspacePlanFile(args: {
  workspaceId: string;
  fileName: string;
  content: string;
}) {
  return invokeLocalMcp<import("../host-service/local-mcp-plan-files").WriteWorkspacePlanFileResult>(
    "write-workspace-plan-file",
    args,
  );
}

export async function rememberRepositoryMemory(args: {
  workspaceId: string;
  kind: import("../../src/lib/repository-memory").RepositoryMemoryKind;
  content: string;
  memoryId?: string;
  recallMode?: "contextual" | "core";
  taskId?: string;
}) {
  return invokeLocalMcp<import("../host-service/local-mcp-runtime").RepositoryMemoryRememberToolResult>(
    "remember-repository-memory",
    args,
  );
}

export async function listRepositoryMemories(args: { workspaceId: string } & import("../../src/lib/repository-memory").RepositoryMemorySearchOptions) {
  return invokeLocalMcp<
    Awaited<
      ReturnType<
        typeof import("../host-service/local-mcp-runtime").listRepositoryMemories
      >
    >
  >("list-repository-memories", args);
}

export async function forgetRepositoryMemory(args: {
  workspaceId: string;
  memoryId: string;
}) {
  return invokeLocalMcp<import("../host-service/local-mcp-runtime").RepositoryMemoryForgetToolResult>(
    "forget-repository-memory",
    args,
  );
}

export async function clearWorkspaceNotes(args: { workspaceId: string }) {
  return invokeLocalMcp<{
    workspaceId: string;
    workspaceInformation: import("../../src/lib/workspace-information").WorkspaceInformationState;
  }>("clear-workspace-notes", args);
}

export async function resetWorkspaceInformation(args: {
  workspaceId: string;
  sections?: Array<
    | import("../../src/lib/workspace-information-reset").WorkspaceInformationResetSection
    | "plans"
  >;
}) {
  return invokeLocalMcp<
    import("../host-service/local-mcp-workspace-information").WorkspaceInformationResetToolResult
  >("reset-workspace-information", args);
}

export async function addWorkspaceTodo(args: {
  workspaceId: string;
  text: string;
}) {
  return invokeLocalMcp<{
    workspaceId: string;
    workspaceInformation: import("../../src/lib/workspace-information").WorkspaceInformationState;
  }>("add-workspace-todo", args);
}

export async function updateWorkspaceTodo(args: {
  workspaceId: string;
  todoId: string;
  text?: string;
  completed?: boolean;
  status?: "pending" | "in_progress" | "completed";
}) {
  return invokeLocalMcp<{
    workspaceId: string;
    workspaceInformation: import("../../src/lib/workspace-information").WorkspaceInformationState;
  }>("update-workspace-todo", args);
}

export async function removeWorkspaceTodo(args: {
  workspaceId: string;
  todoId: string;
}) {
  return invokeLocalMcp<{
    workspaceId: string;
    workspaceInformation: import("../../src/lib/workspace-information").WorkspaceInformationState;
  }>("remove-workspace-todo", args);
}

export async function addWorkspaceResource(args: {
  workspaceId: string;
  kind: string;
  url: string;
  title?: string;
  issueKey?: string;
  status?: string;
  note?: string;
  nodeId?: string;
  channelName?: string;
  spaceKey?: string;
  storybookAccessKind?: string;
  storybookExternalRepo?: string;
  storybookReadableVia?: string;
  storybookSourceHint?: string;
}) {
  return invokeLocalMcp<{
    workspaceId: string;
    resource: import("../../src/lib/workspace-information").WorkspaceResourceItem;
    deduplicated: boolean;
    workspaceInformation: import("../../src/lib/workspace-information").WorkspaceInformationState;
  }>("add-workspace-resource", args);
}

export async function removeWorkspaceResource(args: {
  workspaceId: string;
  kind: string;
  itemId: string;
}) {
  return invokeLocalMcp<{
    workspaceId: string;
    workspaceInformation: import("../../src/lib/workspace-information").WorkspaceInformationState;
  }>("remove-workspace-resource", args);
}

export async function addWorkspaceCustomField(args: {
  workspaceId: string;
  fieldType: string;
  label: string;
  value?: string | number | boolean | null;
  options?: string[];
}) {
  return invokeLocalMcp<{
    workspaceId: string;
    workspaceInformation: import("../../src/lib/workspace-information").WorkspaceInformationState;
  }>("add-workspace-custom-field", args);
}

export async function setWorkspaceCustomField(args: {
  workspaceId: string;
  fieldId: string;
  value?: string | number | boolean | null;
  label?: string;
  options?: string[];
}) {
  return invokeLocalMcp<{
    workspaceId: string;
    workspaceInformation: import("../../src/lib/workspace-information").WorkspaceInformationState;
  }>("set-workspace-custom-field", args);
}

export async function removeWorkspaceCustomField(args: {
  workspaceId: string;
  fieldId: string;
}) {
  return invokeLocalMcp<{
    workspaceId: string;
    workspaceInformation: import("../../src/lib/workspace-information").WorkspaceInformationState;
  }>("remove-workspace-custom-field", args);
}

export async function addWorkspaceCraneIssue(args: {
  workspaceId: string;
  url: string;
  issueKey?: string;
  title?: string;
  status?: string;
  note?: string;
}) {
  return invokeLocalMcp<{
    workspaceId: string;
    added: import("../../src/lib/workspace-information").WorkspaceCraneIssue;
    deduplicated: boolean;
    workspaceInformation: import("../../src/lib/workspace-information").WorkspaceInformationState;
  }>("add-workspace-crane-issue", args);
}

export async function addWorkspaceJiraIssue(args: {
  workspaceId: string;
  url: string;
  issueKey?: string;
  title?: string;
  status?: string;
  note?: string;
}) {
  return invokeLocalMcp<{
    workspaceId: string;
    added: import("../../src/lib/workspace-information").WorkspaceJiraIssue;
    deduplicated: boolean;
    workspaceInformation: import("../../src/lib/workspace-information").WorkspaceInformationState;
  }>("add-workspace-jira-issue", args);
}

export async function updateWorkspaceStorybookResourceAccess(args: {
  workspaceId: string;
  resourceId?: string;
  url?: string;
  accessKind?: string;
  externalRepo?: string;
  readableVia?: string;
  sourceHint?: string;
}) {
  return invokeLocalMcp<{
    workspaceId: string;
    workspaceInformation: import("../../src/lib/workspace-information").WorkspaceInformationState;
  }>("update-workspace-storybook-resource-access", args);
}

export async function registerRepository(args: {
  repositoryPath: string;
  repositoryName?: string;
  defaultBranch?: string;
}) {
  return invokeLocalMcp<
    import("../host-service/local-mcp-runtime").RegisteredRepositoryInfo
  >("register-repository", args);
}

export async function createWorkspace(args: {
  origin?: import("../persistence/task-workspace-origins").WorkspaceOrigin;
  repositoryPath: string;
  name: string;
  label?: string;
  mode: "branch" | "clean";
  fromBranch?: string;
  fromBranchKind?: "local" | "remote";
  initCommand?: string;
  useRootNodeModulesSymlink?: boolean;
  selectWorkspace?: boolean;
}) {
  const result = await invokeLocalMcp<Awaited<ReturnType<
    typeof import("../host-service/local-mcp-runtime").createWorkspaceForLocalMcp
  >>>("create-workspace", args);
  if ("failure" in result) throw new WorktreeCreationError(result.failure);
  return result;
}

export async function runTask(args: {
  workspaceId: string;
  prompt: string;
  taskId?: string;
  title?: string;
  /** Delegation link stamped on a delegated task row at creation. */
  parentTaskId?: string;
  provider?: import("../../src/lib/providers/provider.types").ProviderId;
  runtimeOptions?: import("../../src/lib/providers/provider.types").ProviderRuntimeOptions;
  /** The Stave turn that asked for this one, from its caller grant. */
  spawnedBy?: { taskId: string; autonomy: import("../../src/lib/policy/turn-policy").Autonomy | null; agentMode?: boolean };
}) {
  return invokeLocalMcp<
    import("../host-service/local-mcp-runtime").TaskRunResult
  >("run-task", args);
}

/**
 * Trusted main-process entry point for a locally approved Crane kickoff.
 * Public Local MCP callers cannot select Stave-owned interactive control.
 */
export async function runLocallyApprovedCraneTask(args: HostCraneRunTaskArgs) {
  return invokeHostService(
    "crane.run-task",
    args,
  ) as Promise<HostCraneRunTaskResult>;
}

export async function releaseLocallyManagedCraneTask(
  args: HostCraneReleaseTaskControlArgs,
) {
  return invokeHostService(
    "crane.release-task-control",
    args,
  ) as Promise<HostCraneReleaseTaskControlResult>;
}

export async function takeOverManagedTask(args: {
  workspaceId: string;
  taskId: string;
  sourceContexts?: CanonicalRetrievedContextPart[];
}) {
  return invokeHostService("task.take-over", args) as Promise<{
    workspaceId: string;
    taskId: string;
    released: boolean;
  }>;
}

export async function stopManagedTask(args: {
  workspaceId: string;
  taskId: string;
}) {
  return invokeHostService("task.stop", args) as Promise<{
    workspaceId: string;
    taskId: string;
    stopped: boolean;
    turnId?: string;
  }>;
}

export async function getTaskStatus(args: {
  workspaceId: string;
  taskId: string;
  turnId?: string;
  refresh?: boolean;
}) {
  return invokeLocalMcp<
    import("../host-service/local-mcp-runtime").TaskStatusResult
  >("get-task-status", NotificationTaskStatusArgsSchema.parse(args));
}

export async function listWorkspaceTasks(args: {
  workspaceId: string;
  includeArchived?: boolean;
  includeSubagents?: boolean;
  limit?: number;
}) {
  return invokeLocalMcp<Awaited<ReturnType<
    typeof import("../host-service/local-mcp-runtime").listWorkspaceTasks
  >>>("list-workspace-tasks", args);
}

/** Local MCP stop: only a task an external client drives, never a delegated one. */
export async function stopExternalTask(args: { workspaceId: string; taskId: string }) {
  return invokeLocalMcp<import("../host-service/protocol").HostTaskStopResult>(
    "stop-external-task",
    args,
  );
}

/**
 * Clears the delegation link on a detached delegated task so it reappears in
 * ordinary workspace task listings instead of staying hidden forever.
 */
export async function releaseTaskParent(args: {
  workspaceId: string;
  taskId: string;
}) {
  return invokeLocalMcp<{ released: boolean }>("release-task-parent", args);
}

export async function respondApproval(args: {
  workspaceId: string;
  taskId: string;
  requestId: string;
  approved: boolean;
  expectedMessageId?: string;
  expectedTurnId?: string;
  decidedBy?: ApprovalRuleDecider;
}) {
  return invokeLocalMcp<{
    ok: boolean;
    workspaceId: string;
    taskId: string;
    requestId: string;
    approved: boolean;
  }>("respond-approval", args);
}

export async function respondUserInput(args: {
  workspaceId: string;
  taskId: string;
  requestId: string;
  answers?: Record<string, string>;
  expectedMessageId?: string;
  expectedTurnId?: string;
  denied?: boolean;
  /** Renderer IPC only: the async answer was already sent as a user message. */
  answerDelivered?: boolean;
}) {
  return invokeLocalMcp<{
    ok: boolean;
    workspaceId: string;
    taskId: string;
    requestId: string;
    denied: boolean;
  }>("respond-user-input", args);
}

export async function listKnownRepositories() {
  return invokeLocalMcp<
    import("../host-service/local-mcp-runtime").RegisteredRepositoryInfo[]
  >("list-known-repositories", undefined);
}
