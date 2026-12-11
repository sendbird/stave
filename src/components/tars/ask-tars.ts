import { i18n } from "@/i18n";
import { toast } from "@/components/ui";
import { fetchTrackerIssueDetail } from "@/lib/tracker-issues/client-state";
import { findTrackerIssueMappedRepositoryPath } from "@/lib/tracker-issues/kickoff-target";
import type { TrackerIssue } from "@/lib/tracker-issues/types";
import type { ChatMessage } from "@/types/chat";
import { buildTarsDocumentDraft, buildTarsIssueDraft, buildTarsTaskMessageDraft, type TarsIntakeDraft } from "@/lib/tars/intake";
import { useAppStore } from "@/store/app.store";
import { hydrateTarsDraft, setTarsDraftTarget } from "@/store/tars-draft-store";
import { stageTarsIntake, stageTarsTaskMessageIntake } from "@/store/tars-intake";
import { shownTarsProfileBridge } from "@/store/tars-profiles-store";
import { tarsProjectName } from "./TarsIntakeSource";

/** The draft these entries fill is the one of the profile the Tars panel shows. */
function hydrateShownTarsDraft(): Promise<void> {
  const { bridge, profileId } = shownTarsProfileBridge(window.api?.tars);
  return hydrateTarsDraft(bridge, profileId);
}

/** Opens a reviewable draft; this path never calls sendMessage or admits work. */
export async function openTarsIntake(draft: TarsIntakeDraft): Promise<void> {
  await hydrateShownTarsDraft();
  stageTarsIntake(draft);
  useAppStore.getState().openTars();
}

/** A finished user or assistant message with text, the only kind a Tars draft can quote. */
export function canAskTarsAboutMessage(message: ChatMessage | undefined): message is ChatMessage {
  return Boolean(message && message.content.trim() && !message.isStreaming && (message.role === "user" || message.role === "assistant"));
}

/**
 * Opens the Tars draft with one Task message as context. The draft's selected
 * work stays as it was; the draft shows the source and that work apart, and
 * nothing is sent from here.
 */
export async function askTarsAboutTaskMessage(args: { taskId: string; messageId: string }): Promise<void> {
  try {
    const state = useAppStore.getState();
    const message = state.messagesByTask[args.taskId]?.find((entry) => entry.id === args.messageId);
    const task = state.tasks.find((entry) => entry.id === args.taskId);
    if (!task || !canAskTarsAboutMessage(message)) {
      toast.error(i18n.t("shell:tars.intake.taskMessageFailed"));
      return;
    }
    const workspaceId = state.taskWorkspaceIdById[args.taskId] ?? state.activeWorkspaceId;
    const repository = state.recentRepositories.find((entry) => entry.workspaces.some((workspace) => workspace.id === workspaceId));
    const source = { kind: "task" as const, taskId: task.id, taskTitle: task.title, workspaceId, project: tarsProjectName(repository?.repositoryPath) };
    await hydrateShownTarsDraft();
    stageTarsTaskMessageIntake(buildTarsTaskMessageDraft({ source, role: message.role, content: message.content,
      request: i18n.t("shell:tars.intake.taskMessageRequest") }), source);
    useAppStore.getState().openTars();
  } catch { toast.error(i18n.t("shell:tars.intake.taskMessageFailed")); }
}

const pendingIssues = new Set<string>();
export async function askTarsAboutIssue(task: TrackerIssue): Promise<void> {
  const key = `${task.source}:${task.ref}`;
  if (pendingIssues.has(key)) return;
  pendingIssues.add(key);
  try {
    const detail = await fetchTrackerIssueDetail(task.source, task.ref);
    const state = useAppStore.getState();
    const repositoryPath = findTrackerIssueMappedRepositoryPath({ task,
      settings: { craneMappings: state.settings.craneConnector.repositoryMappings,
        jiraMappings: state.settings.jiraConnector.repositoryMappings, githubMappings: state.settings.trackerIssues.githubMappings },
      registeredRepositoryPaths: state.recentRepositories.map((repository) => repository.repositoryPath),
    });
    const repository = state.recentRepositories.find((entry) => entry.repositoryPath === repositoryPath);
    await openTarsIntake(buildTarsIssueDraft({ task, detail,
      request: i18n.t("shell:tars.intake.issueRequest"), repositoryPath,
      workspaceId: repository?.workspaces.some((workspace) => workspace.id === repository.activeWorkspaceId)
        ? repository.activeWorkspaceId : null }));
    if (!detail) toast.info(i18n.t("shell:tars.intake.issueBodyUnavailable"));
  } catch { toast.error(i18n.t("shell:tars.intake.failed")); }
  finally { pendingIssues.delete(key); }
}

export async function askTarsAboutDocument(filePath: string, content: string): Promise<void> {
  try {
    await openTarsIntake(buildTarsDocumentDraft({ filePath, content,
      request: i18n.t("shell:tars.intake.documentRequest") }));
  } catch { toast.error(i18n.t("shell:tars.intake.failed")); }
}

export async function askTarsAboutPrCi(url: string): Promise<void> {
  try {
    await openTarsIntake({ text: i18n.t("sourceControl:tarsCI.request", { url }), attachments: [] });
  } catch { toast.error(i18n.t("shell:tars.intake.failed")); }
}

export async function openTarsPrCiFixDraft(url: string): Promise<void> {
  try {
    await hydrateShownTarsDraft();
    if (stageTarsPrCiFix(url)) useAppStore.getState().openTars();
  } catch { toast.error(i18n.t("shell:tars.intake.failed")); }
}

/** Uses the clicked result's source, never its model-authored reply or CI logs. */
export function stageTarsPrCiFix(url: string): boolean {
  try {
    stageTarsIntake({ text: i18n.t("sourceControl:tarsCI.fixRequest", { url }), attachments: [] });
    setTarsDraftTarget(undefined);
    return true;
  } catch { toast.error(i18n.t("shell:tars.intake.failed")); return false; }
}
