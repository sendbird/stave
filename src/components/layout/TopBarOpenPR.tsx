import { askTarsAboutPrCi } from "@/components/tars/ask-tars";
import { i18n, useTranslation } from "@/i18n";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { sx } from "@/components/aui/utils/stylex";
import * as stylex from "@stylexjs/stylex";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { useShallow } from "zustand/react/shallow";
import {
  ArrowRight,
  ExternalLink,
  GitBranch,
  GitPullRequest,
  MessageSquare,
  RefreshCw,
} from "lucide-react";
import { ContinueWorkspaceDialog } from "@/components/layout/ContinueWorkspaceDialog";
import { PullRequestWatchMenuItem } from "./pull-request/PullRequestWatchMenuItem";
import { PullRequestFixMenuItem } from "./pull-request/PullRequestFixMenuItem";
import { PrContextDialog } from "@/components/layout/PrContextDialog";
import { CreatePullRequestDialog } from "@/components/layout/pull-request/CreatePullRequestDialog";
import { PullRequestStackNotice } from "./pull-request/PullRequestStackNotice";
import { PullRequestStackRetargetDialog } from "./pull-request/PullRequestStackRetargetDialog";
import { pullRequestStackRevision, usePullRequestStack } from "./pull-request/use-pull-request-stack";
import { watchCreatedPullRequest } from "@/components/layout/pull-request/auto-pull-request-watch";
import { PullRequestManageDialogs, PullRequestManageMenuItems } from "./pull-request/PullRequestManageMenuItems";
import { usePullRequestManage } from "./pull-request/use-pull-request-manage";
import { usePullRequestMergedArchiveToast } from "./pull-request/use-pull-request-merged-archive-toast";
import {
  FIELD_LABEL_CLASS,
  InlineNoticeBanner,
  type InlineNotice,
} from "@/components/layout/pull-request/create-pr-dialog-panels";
import type { SourceControlStatusItem } from "@/lib/source-control-status";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  Loader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@/components/ui";
import { Tooltip } from "@/components/aui/components/Tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  buildPullRequestWorkspaceContext,
  generateFallbackPullRequestDraft,
  isReasonablePullRequestTitle,
} from "@/lib/source-control-pr";
import {
  canSubmitCreatePr,
  buildDriftSelectedFilePaths,
  haveSameCreatePrFileScope,
  generateFallbackCommitMessage,
  isConventionalCommitMessage,
  type CreatePrDialogStep,
  buildCreatePrTargetBranchOptions,
  resolveCreatePrMergeState,
  type ConcretePrMergeMethod,
  type RepoMergeSettings,
} from "@/components/layout/TopBarOpenPR.utils";
import {
  TOP_BAR_PR_ACTION_EVENT,
  type TopBarPrActionDetail,
} from "@/components/layout/top-bar-pr-events";
import { TopBarPrStatusTrigger } from "@/components/layout/TopBarPrStatusTrigger";
import { useAppStore } from "@/store/app.store";
import { createPrRecovery, latestPrDraftByPath, mergeRecovery, pendingMerges, pendingPrCreations } from "./pull-request/create-pr-operation";
import { dialogRecoveryTarget, startBackgroundDialogOperation } from "./background-dialog-operation";
import { selectedScmCommitPaths, type ScmPrSource } from "@/lib/scm-pr-source";
import { effectiveSetting } from "@/store/project-settings-overrides";
import { isAccountUsageBlockingFromState } from "@/store/account-usage-guard";
import {
  type WorkspacePrStatus,
  PR_STATUS_ACTIONS,
  describePrStatusHint,
} from "@/lib/pr-status";
import { prCreateButtonStyles } from "./pr-status.styles";
import { layoutShellStyles } from "./layout-shell.styles";
import { topBarControlStyles } from "./top-bar.styles";
import { openPrStyles } from "./top-bar-open-pr.styles";
import { isTaskArchived } from "@/lib/tasks";
import {
  collectIntentContext,
  type PrePrReviewFinding,
} from "@/lib/source-control-review";
import { buildIntentGuardContextInput } from "@/lib/workspace-information";
import { deriveTurnVerificationStatus } from "@/lib/workspace-scripts";
import { getProviderLabel } from "@/lib/providers/model-catalog";
import {
  reportUtilityInferenceError,
  reportUtilityInferenceOutcome,
} from "@/lib/providers/utility-inference-notice";
import { buildUtilityInferenceContext } from "@/store/provider-runtime-options";
import {
  buildReadOnlyAuxRuntimeOptions,
  resolveAuxLaneRuntime,
} from "@/lib/providers/auxiliary-inference-policy";
// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const PRE_COMMIT_HOOK_PATTERNS = [
  /pre-commit/i,
  /husky/i,
  /lint-staged/i,
  /hook failed/i,
  /eslint.*error/i,
  /prettier.*error/i,
];

/**
 * Heuristic: does the stderr from a failed `git commit` look like a
 * pre-commit hook (husky, lint-staged, eslint, prettier) rejection?
 */
function looksLikePreCommitHookFailure(stderr: string | undefined): boolean {
  if (!stderr) return false;
  return PRE_COMMIT_HOOK_PATTERNS.some((re) => re.test(stderr));
}

function describeGitHubAuthFailure(result: {
  stdout?: string;
  stderr: string;
}) {
  const detail = `${result.stderr}\n${result.stdout ?? ""}`.trim();
  if (
    /command not found|not recognized|spawn gh ENOENT|no such file/i.test(
      detail,
    )
  ) {
    return i18n.t("sourceControl:topBarOpenPR.gitHubCLIIsNotInstalledInstallGh");
  }
  return i18n.t("sourceControl:topBarOpenPR.gitHubCLIIsNotAuthenticatedRunGh");
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Step = CreatePrDialogStep;

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function TopBarOpenPR(props: { noDragStyle: CSSProperties }) {
  useTranslation();
  const [step, setStep] = useState<Step>("idle");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [continueDialogOpen, setContinueDialogOpen] = useState(false);
  const [prContextDialogOpen, setPrContextDialogOpen] = useState(false);
  const [continuingWorkspace, setContinuingWorkspace] = useState(false);
  const [targetBranch, setTargetBranch] = useState("");
  const [createStackedPr, setCreateStackedPr] = useState(false);
  const [targetBranchOptions, setTargetBranchOptions] = useState<string[]>([]);
  const [loadingTargetBranches, setLoadingTargetBranches] = useState(false);

  // PR fields
  const [prTitle, setPrTitle] = useState("");
  const [prBody, setPrBody] = useState("");
  const [inlineNotice, setInlineNotice] = useState<InlineNotice | null>(null);
  const [reviewFindings, setReviewFindings] = useState<PrePrReviewFinding[]>(
    [],
  );
  const [reviewDiffTruncated, setReviewDiffTruncated] = useState(false);
  const [verificationFailures, setVerificationFailures] = useState<
    Array<{ scriptId: string; message: string; blocking: boolean }>
  >([]);
  const [verificationBlocking, setVerificationBlocking] = useState(false);

  // Uncommitted changes section
  const [changedFiles, setChangedFiles] = useState<SourceControlStatusItem[]>([]);
  const [selectedFilePaths, setSelectedFilePaths] = useState<string[]>([]);
  const [commitMessage, setCommitMessage] = useState("");
  const [didCommitSelection, setDidCommitSelection] = useState(false);
  const [changesExpanded, setChangesExpanded] = useState(true);
  const [repoMergeSettings, setRepoMergeSettings] =
    useState<RepoMergeSettings>();
  const [dialogMergeMethod, setDialogMergeMethod] =
    useState<ConcretePrMergeMethod>("squash");
  const [dialogAutoMerge, setDialogAutoMerge] = useState(false);
  // A draft is never queued for auto-merge; turning Draft off restores the auto-merge choice.
  const [dialogDraft, setDialogDraft] = useState(false);
  // Read when the dialog opens, from the project the PR is created in.
  const readDraftDefault = useCallback(() => {
    const state = useAppStore.getState();
    return effectiveSetting("createPrDraftDefault", state.repositoryPath, state);
  }, []);
  // Merge PR confirmation
  const [mergeDialogOpen, setMergeDialogOpen] = useState(false);
  const [mergeDialogLoading, setMergeDialogLoading] = useState(false);
  const [mergeDialogMethod, setMergeDialogMethod] =
    useState<ConcretePrMergeMethod>("squash");
  const [mergeDialogRepoSettings, setMergeDialogRepoSettings] =
    useState<RepoMergeSettings>();
  const [mergeDialogError, setMergeDialogError] = useState<string | null>(
    null,
  );
  const prActionOperationIdRef = useRef(0);
  const suggestionRequestIdRef = useRef(0);
  const decisionSource = useRef<ScmPrSource | undefined>(undefined);
  const userDeselectedPathsRef = useRef(new Set<string>());

  const [
    activeWorkspaceId,
    workspaceDefaultById,
    workspaceBranchById,
    workspacePathById,
    repositoryPath,
    defaultBranch,
    activeTaskId,
    promptDraftByTask,
    workspaceInformation,
    tasks,
    activeTurnIdsByTask,
    workspacePrInfoById,
    prePrReviewClaudeModel,
    prePrReviewCodexModel,
    prePrReviewCodexBinaryPath,
    prePrReviewCodexReasoningEffort,
    createPrAutoMergeEnabled,
    createPrMergeMethod,
    auxiliaryInferencePolicy,
    fetchWorkspacePrStatus,
    continueWorkspaceFromSummary,
  ] = useAppStore(
    useShallow(
      (state) =>
        [
          state.activeWorkspaceId,
          state.workspaceDefaultById,
          state.workspaceBranchById,
          state.workspacePathById,
          state.repositoryPath,
          state.defaultBranch,
          state.activeTaskId,
          state.promptDraftByTask,
          state.workspaceInformation,
          state.tasks,
          state.activeTurnIdsByTask,
          state.workspacePrInfoById,
          state.settings.modelClaude,
          state.settings.modelCodex,
          state.settings.codexBinaryPath,
          state.settings.codexReasoningEffort,
          state.settings.createPrAutoMergeEnabled,
          state.settings.createPrMergeMethod,
          state.settings.auxiliaryInferencePolicy,
          state.fetchWorkspacePrStatus,
          state.continueWorkspaceFromSummary,
        ] as const,
    ),
  );

  const isDefaultWorkspace = Boolean(workspaceDefaultById[activeWorkspaceId]);
  const workspaceCwd =
    workspacePathById[activeWorkspaceId] ?? repositoryPath ?? "";
  const hasWorkspaceContext = Boolean(activeWorkspaceId && workspaceCwd);
  const currentBranch = workspaceBranchById[activeWorkspaceId];
  const defaultBaseBranch = defaultBranch.trim() || "main";
  const continueBaseBranch = `origin/${defaultBaseBranch}`;
  const activeTask =
    tasks.find((task) => task.id === activeTaskId && !isTaskArchived(task)) ??
    null;
  const activeTaskDraft = activeTask?.id
    ? (promptDraftByTask[activeTask.id] ?? null)
    : null;

  const activeWorkspaceIdRef = useRef(activeWorkspaceId);
  const isCreatingPrHere = pendingPrCreations.usePending(workspaceCwd || null);
  const workspaceCwdRef = useRef(workspaceCwd);
  activeWorkspaceIdRef.current = activeWorkspaceId;
  workspaceCwdRef.current = workspaceCwd;

  const prInfo = workspacePrInfoById[activeWorkspaceId];
  const prStatus: WorkspacePrStatus = prInfo?.derived ?? "no_pr";
  const actions = PR_STATUS_ACTIONS[prStatus];
  const prHead = prInfo?.pr?.headRefName || currentBranch;
  const actionPrUrl = prHead !== currentBranch ? prInfo?.pr?.url : undefined;
  // Re-read the stack only when the PR changed (number, state, base), not on every status poll.
  const prStack = usePullRequestStack({ cwd: workspaceCwd, prUrl: prInfo?.pr?.url, enabled: Boolean(prInfo?.pr), revision: pullRequestStackRevision(prInfo?.pr) });
  const [stackRetargetOpen, setStackRetargetOpen] = useState(false);
  const prManage = usePullRequestManage({ prUrl: prInfo?.pr?.url, cwd: workspaceCwd, workspaceId: activeWorkspaceId, status: prStatus });
  usePullRequestMergedArchiveToast({ workspaceId: isDefaultWorkspace ? "" : activeWorkspaceId, status: prStatus, prNumber: prInfo?.pr?.number });
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const stackedParent = usePullRequestStack({ cwd: workspaceCwd, branch: targetBranch, enabled: dialogOpen && createStackedPr && Boolean(targetBranch) && targetBranch !== defaultBaseBranch });
  const stackedParentPr = stackedParent.stack?.members.find((pr) => pr.number === stackedParent.stack?.current && pr.state === "OPEN");

  // -------------------------------------------------------------------------
  // Polling – fetch PR status for active workspace
  // -------------------------------------------------------------------------

  const fetchStatus = useCallback(() => {
    if (activeWorkspaceId && !isDefaultWorkspace) {
      void fetchWorkspacePrStatus({ workspaceId: activeWorkspaceId });
    }
  }, [activeWorkspaceId, isDefaultWorkspace, fetchWorkspacePrStatus]);

  useEffect(() => {
    fetchStatus();
    const interval = setInterval(fetchStatus, 60_000);
    return () => clearInterval(interval);
  }, [fetchStatus]);

  const resetCreatePrDialogState = useCallback(
    (args?: { closeDialog?: boolean }) => {
      suggestionRequestIdRef.current += 1;
      if (args?.closeDialog) {
        setDialogOpen(false);
      }
      setStep("idle");
      setTargetBranch(defaultBaseBranch);
      setCreateStackedPr(false);
      setTargetBranchOptions([]);
      setLoadingTargetBranches(false);
      setPrTitle("");
      setPrBody("");
      setInlineNotice(null);
      setReviewFindings([]);
      setReviewDiffTruncated(false);
      setVerificationFailures([]);
      setVerificationBlocking(false);
      setChangedFiles([]);
      setSelectedFilePaths([]);
      userDeselectedPathsRef.current.clear();
      setDidCommitSelection(false);
      setCommitMessage("");
      setChangesExpanded(true);
      setRepoMergeSettings(undefined);
      const nextMergeState = resolveCreatePrMergeState({
        preferredMethod: createPrMergeMethod,
        autoMergeEnabled: createPrAutoMergeEnabled,
      });
      setDialogMergeMethod(nextMergeState.mergeMethod);
      setDialogAutoMerge(nextMergeState.autoMergeEnabled);
      setDialogDraft(readDraftDefault());
    },
    [createPrAutoMergeEnabled, createPrMergeMethod, defaultBaseBranch, readDraftDefault],
  );

  async function buildWorkspaceContextForPrDraft() {
    const readFile = window.api?.fs?.readFile;
    const attachedContextSnippets: Array<{ label: string; content: string }> =
      [];

    if (readFile && workspaceCwd && activeTaskDraft?.attachedFilePaths.length) {
      const snippetResults = await Promise.all(
        activeTaskDraft.attachedFilePaths.slice(0, 2).map(async (filePath) => {
          try {
            const result = await readFile({ rootPath: workspaceCwd, filePath });
            if (!result.ok || !result.content.trim()) {
              return null;
            }
            return { label: filePath, content: result.content };
          } catch {
            return null;
          }
        }),
      );

      for (const snippet of snippetResults) {
        if (snippet) {
          attachedContextSnippets.push(snippet);
        }
      }
    }

    return buildPullRequestWorkspaceContext({
      activeTaskTitle: activeTask?.title,
      taskPrompt: activeTaskDraft?.text,
      attachedContextSnippets,
      notes: workspaceInformation.notes,
      openTodos: workspaceInformation.todos
        .filter((todo) => !todo.completed && todo.text.trim().length > 0)
        .map((todo) => todo.text.trim()),
    });
  }

  // -------------------------------------------------------------------------
  // PR Creation flow
  // -------------------------------------------------------------------------

  const previousWorkspaceIdRef = useRef(activeWorkspaceId);

  useEffect(() => {
    if (previousWorkspaceIdRef.current === activeWorkspaceId) {
      return;
    }
    previousWorkspaceIdRef.current = activeWorkspaceId;
    setMergeDialogOpen(false);
    setStackRetargetOpen(false);
    resetCreatePrDialogState({ closeDialog: true });
  }, [activeWorkspaceId, resetCreatePrDialogState]);

  async function handleCreateClick() {
    if (pendingPrCreations.isPending(workspaceCwd)) return;
    latestPrDraftByPath.delete(workspaceCwd);
    const getStatus = window.api?.sourceControl?.getStatus;
    const listBranches = window.api?.sourceControl?.listBranches;
    const getRepoMergeSettings =
      window.api?.sourceControl?.getRepoMergeSettings;
    const suggestPRDescription = window.api?.provider?.suggestPRDescription;
    if (!getStatus) {
      toast.error(i18n.t("sourceControl:topBarOpenPR.unableToCreatePR"), {
        description: i18n.t("sourceControl:topBarOpenPR.sourceControlBridgeUnavailable"),
      });
      return;
    }

    // Guard: ensure the cwd comes from the workspace's own worktree path,
    // not a fallback to the project root.  Using the project root for a
    // non-default workspace would cause git commands to return data from
    // the wrong branch, producing stale or cross-workspace PR drafts.
    if (!workspacePathById[activeWorkspaceId]) {
      toast.error(i18n.t("sourceControl:topBarOpenPR.unableToCreatePR"), {
        description:
          i18n.t("sourceControl:topBarOpenPR.workspacePathIsNotAvailableYetTry"),
      });
      return;
    }

    const requestId = suggestionRequestIdRef.current + 1;
    suggestionRequestIdRef.current = requestId;

    setStep("loading");
    setDialogOpen(true);
    setPrTitle("");
    setPrBody("");
    setTargetBranch(defaultBaseBranch);
    setCreateStackedPr(false);
    setTargetBranchOptions([defaultBaseBranch]);
    setLoadingTargetBranches(Boolean(listBranches));
    setCommitMessage("");
    setChangedFiles([]);
    setSelectedFilePaths([]);
    userDeselectedPathsRef.current.clear();
    setDidCommitSelection(false);
    setRepoMergeSettings(undefined);
    const configuredMergeState = resolveCreatePrMergeState({
      preferredMethod: createPrMergeMethod,
      autoMergeEnabled: createPrAutoMergeEnabled,
    });
    setDialogMergeMethod(configuredMergeState.mergeMethod);
    setDialogAutoMerge(configuredMergeState.autoMergeEnabled);
    setDialogDraft(readDraftDefault());
    setChangesExpanded(true);
    setReviewFindings([]);
    setReviewDiffTruncated(false);
    setInlineNotice({
      tone: "info",
      title: i18n.t("sourceControl:topBarOpenPR.preparingPRDraft"),
      description:
        i18n.t("sourceControl:topBarOpenPR.reviewingTheBranchDiffRecentCommitsAnd"),
    });

    const statusPromise = getStatus({ cwd: workspaceCwd });
    const branchPromise = listBranches
      ? listBranches({ cwd: workspaceCwd }).catch(() => undefined)
      : Promise.resolve(undefined);
    const mergeSettingsPromise = getRepoMergeSettings
      ? getRepoMergeSettings({ cwd: workspaceCwd }).catch(() => undefined)
      : Promise.resolve(undefined);
    const promptPrDescription = useAppStore
      .getState()
      .settings.promptPrDescription.trim();
    const prDescriptionLane = resolveAuxLaneRuntime({
      lane: "prDescription",
      policy: auxiliaryInferencePolicy,
      shared: useAppStore.getState().settings.auxiliaryInferenceDefault,
      activeProviderId: activeTask?.provider ?? null,
    });
    // Off keeps the deterministic fallback draft, which is why the lane can be
    // disabled without breaking PR creation.
    const shouldSuggestPrDescription = Boolean(
      suggestPRDescription &&
        promptPrDescription &&
        prDescriptionLane.enabled &&
        !isAccountUsageBlockingFromState({
          providerId: prDescriptionLane.providerId,
          model: prDescriptionLane.model,
          state: useAppStore.getState(),
        }),
    );
    const workspaceContextPromise = shouldSuggestPrDescription
      ? buildWorkspaceContextForPrDraft()
      : Promise.resolve("");
    const descPromise =
      shouldSuggestPrDescription && suggestPRDescription
        ? workspaceContextPromise
            .then((workspaceContext) =>
              suggestPRDescription({
                cwd: workspaceCwd,
                baseBranch: defaultBaseBranch,
                headBranch: currentBranch || undefined,
                // The lane owns the provider *and* the model. Routing to the
                // task's provider while passing the lane's model would send an
                // unknown model id whenever the two differ, and the caller's
                // catch would swallow it into a silent fallback draft.
                providerId: prDescriptionLane.providerId,
                promptTemplate: promptPrDescription,
                workspaceContext: workspaceContext || undefined,
                runtimeOptions: {
                  ...buildReadOnlyAuxRuntimeOptions({ accountSelection: useAppStore.getState().settings,
                    providerId: prDescriptionLane.providerId,
                    model: prDescriptionLane.model,
                    effortOverrides: prDescriptionLane.effortOverrides,
                  }),
                  ...(prDescriptionLane.providerId === "codex"
                    ? {
                        codexBinaryPath:
                          prePrReviewCodexBinaryPath.trim() || undefined,
                      }
                    : {}),
                },
              }),
            )
            .catch(() => undefined)
        : undefined;

    const [status, descResult, branchResult, mergeSettingsResult] =
      await Promise.all([
        statusPromise,
        descPromise ?? Promise.resolve(undefined),
        branchPromise,
        mergeSettingsPromise,
      ]);
    if (suggestionRequestIdRef.current !== requestId) {
      return;
    }

    if (!status.ok) {
      toast.error(i18n.t("sourceControl:topBarOpenPR.unableToCheckStatus"), {
        description: status.stderr || i18n.t("sourceControl:topBarOpenPR.gitStatusFailed"),
      });
      resetCreatePrDialogState({ closeDialog: true });
      return;
    }

    const nextTargetBranchOptions = branchResult?.ok
      ? buildCreatePrTargetBranchOptions({
          defaultBranch: defaultBaseBranch,
          headBranch: currentBranch,
          remoteBranches: branchResult.remoteBranches ?? [],
        })
      : [defaultBaseBranch];
    const nextTargetBranch = nextTargetBranchOptions.includes(defaultBaseBranch)
      ? defaultBaseBranch
      : (nextTargetBranchOptions[0] ?? defaultBaseBranch);
    setTargetBranchOptions(nextTargetBranchOptions);
    setTargetBranch(nextTargetBranch);
    setLoadingTargetBranches(false);

    setChangedFiles(status.items);
    setSelectedFilePaths(status.items.map((file) => file.path));
    setChangesExpanded(status.items.length > 0);
    const nextRepoMergeSettings = mergeSettingsResult?.ok
      ? {
          squashMergeAllowed: mergeSettingsResult.squashMergeAllowed === true,
          mergeCommitAllowed: mergeSettingsResult.mergeCommitAllowed === true,
          rebaseMergeAllowed: mergeSettingsResult.rebaseMergeAllowed === true,
          autoMergeAllowed: mergeSettingsResult.autoMergeAllowed === true,
        }
      : undefined;
    setRepoMergeSettings(nextRepoMergeSettings);
    const nextMergeState = resolveCreatePrMergeState({
      preferredMethod: createPrMergeMethod,
      autoMergeEnabled: createPrAutoMergeEnabled,
      repoSettings: nextRepoMergeSettings,
    });
    setDialogMergeMethod(nextMergeState.mergeMethod);
    setDialogAutoMerge(nextMergeState.autoMergeEnabled);
    const fallbackDraft = generateFallbackPullRequestDraft({
      baseBranch: nextTargetBranch,
      headBranch: currentBranch,
      fileList: status.items
        .map((file) => `${file.code} ${file.path}`)
        .join("\n"),
    });
    const nextTitle =
      descResult?.ok && descResult.title?.trim()
        ? descResult.title.trim()
        : fallbackDraft.title;
    const nextBody =
      descResult?.ok && descResult.body?.trim()
        ? descResult.body.trim()
        : fallbackDraft.body;

    setPrTitle(nextTitle);
    setPrBody(nextBody);
    setStep("ready");
    const mergeSettingsAuthFailure =
      mergeSettingsResult &&
      !mergeSettingsResult.ok &&
      /not authenticated|gh auth login|not installed|spawn gh enoent/i.test(
        mergeSettingsResult.stderr,
      );
    setInlineNotice(
      mergeSettingsAuthFailure
        ? {
            tone: "danger",
            title: i18n.t("sourceControl:topBarOpenPR.gitHubAuthenticationIsRequired"),
            description: describeGitHubAuthFailure(mergeSettingsResult),
          }
        : shouldSuggestPrDescription && !descResult?.ok
          ? {
              tone: "warning",
              title: i18n.t("sourceControl:topBarOpenPR.usingFallbackPRDraft"),
              description:
                i18n.t("sourceControl:topBarOpenPR.couldNotGenerateATailoredTitleAnd"),
            }
          : null,
    );
  }

  createPrRecovery.useTarget(workspaceCwd || null, (result) => {
    if (currentBranch !== result.branch || pendingPrCreations.isPending(workspaceCwd) ||
        latestPrDraftByPath.get(workspaceCwd) !== result.generation) return false;
    const { draft } = result;
    suggestionRequestIdRef.current++;
    decisionSource.current = result.source;
    setTargetBranch(result.selectedTargetBranch);
    setCreateStackedPr(result.createStackedPr);
    setTargetBranchOptions(result.targetBranchOptions);
    setLoadingTargetBranches(false);
    setRepoMergeSettings(result.repoMergeSettings);
    setDialogMergeMethod(result.dialogMergeMethod);
    setDialogAutoMerge(result.dialogAutoMerge);
    setDialogDraft(result.dialogDraft);
    setPrTitle(result.prTitle);
    setPrBody(result.prBody);
    setChangedFiles(draft.files);
    setSelectedFilePaths(draft.selected);
    userDeselectedPathsRef.current = result.deselectedPaths;
    setCommitMessage(draft.commit);
    setDidCommitSelection(draft.didCommit);
    setChangesExpanded(draft.expanded);
    setReviewFindings(draft.findings);
    setReviewDiffTruncated(draft.truncated);
    setVerificationFailures(draft.verification);
    setVerificationBlocking(draft.blocking);
    setInlineNotice(result.notice);
    setStep("ready");
    setDialogOpen(true);
    return true;
  });

  async function handleSubmit(options: {
    skipReview?: boolean;
    skipVerification?: boolean;
  }) {
    const getStatus = window.api?.sourceControl?.getStatus;
    const runCommand = window.api?.terminal?.runCommand;
    const createPR = window.api?.sourceControl?.createPR;
    const reviewDiff = window.api?.provider?.reviewDiff;
    const openExternal = window.api?.shell?.openExternal;
    const runScriptHook = window.api?.scripts?.runHook;
    const selectedTargetBranch = targetBranch.trim() || defaultBaseBranch;
    if (createStackedPr && (!stackedParentPr || stackedParentPr.headRefName !== selectedTargetBranch)) return;
    const submitWorkspaceId = activeWorkspaceId;
    const submitWorkspaceCwd = workspaceCwd;
    const submitWorkspaceInformation = workspaceInformation;
    const submitTask = activeTask;
    const watchSubmittedPullRequest = () => watchCreatedPullRequest({
      state: { ...useAppStore.getState(), tasks: submitTask ? [submitTask] : [] },
      repositoryPath,
      workspaceId: submitWorkspaceId,
      taskId: submitTask?.id ?? null,
    });
    if (!submitWorkspaceCwd || !pendingPrCreations.start(submitWorkspaceCwd)) return;
    const generation = Symbol();
    latestPrDraftByPath.set(submitWorkspaceCwd, generation);
    const deselectedPaths = new Set(userDeselectedPathsRef.current);
    const draft = {
      files: changedFiles, selected: selectedFilePaths, commit: commitMessage,
      didCommit: didCommitSelection, expanded: changesExpanded,
      findings: reviewFindings, truncated: reviewDiffTruncated,
      verification: verificationFailures, blocking: verificationBlocking,
    };
    const operation = startBackgroundDialogOperation(i18n.t("sourceControl:topBarOpenPR.creating"));
    let notice: InlineNotice | null = null;
    let sourceForRecovery: ScmPrSource | undefined;
    let complete = false;
    setDialogOpen(false);
    setStep("idle");
    const reportNotice = (next: InlineNotice) => {
      notice = next;
      operation.progress(next.title, next.description);
    };
    function confirmSourceAgain(result?: Awaited<ReturnType<NonNullable<typeof getStatus>>>, afterLintFix = false) {
      if (result?.ok && result.branch === currentBranch) {
        draft.files = result.items;
        draft.selected = result.items.filter((file) => draft.selected.includes(file.path)).map((file) => file.path);
        draft.expanded = draft.files.length > 0;
      }
      draft.findings = [];
      draft.truncated = false;
      draft.verification = [];
      draft.blocking = false;
      reportNotice({
        tone: "warning",
        title: i18n.t(afterLintFix
          ? "sourceControl:topBarOpenPR.prAutoFixNeedsConfirmation"
          : result?.ok && result.branch !== currentBranch
          ? "sourceControl:topBarOpenPR.prSourceBranchChanged"
          : "sourceControl:topBarOpenPR.prSourceChangedDuringPublish"),
        description: result?.ok ? undefined : result?.stderr,
      });
    }
    async function sourceStillMatches(headOid: string, paths: string[] = [], filesDigest?: string, afterLintFix = false) {
      const result = await getStatus?.({ cwd: submitWorkspaceCwd, sourcePaths: paths });
      const matchedHead = result?.ok && result.branch === currentBranch && result.source?.headOid === headOid;
      if (matchedHead && (filesDigest === undefined || result.source?.filesDigest === filesDigest)) return true;
      confirmSourceAgain(result, afterLintFix && matchedHead);
      return false;
    }
    const refreshSubmittedWorkspace = () => {
      if (submitWorkspaceId) void fetchWorkspacePrStatus({ workspaceId: submitWorkspaceId });
    };
    async function submit() {
      draft.findings = [];
      draft.truncated = false;
      draft.verification = [];
      draft.blocking = false;

      if (!runCommand || !createPR || !getStatus || !currentBranch) {
        reportNotice({
          tone: "danger",
          title: i18n.t("sourceControl:topBarOpenPR.unableToCreatePR"),
          description:
            i18n.t("sourceControl:topBarOpenPR.theSourceControlBridgeIsUnavailableIn"),
        });
        return;
      }

      const paths = selectedScmCommitPaths(changedFiles.filter((file) => selectedFilePaths.includes(file.path)));
      const statusResult = await getStatus({ cwd: submitWorkspaceCwd, sourcePaths: paths });
      if (!statusResult.ok) {
        reportNotice({
          tone: "danger",
          title: i18n.t("sourceControl:topBarOpenPR.unableToRefreshWorkspaceChanges"),
          description: statusResult.stderr || i18n.t("sourceControl:topBarOpenPR.gitStatusFailed"),
        });
        return;
      }
      if (statusResult.branch !== currentBranch) {
        reportNotice({ tone: "danger", title: i18n.t("sourceControl:topBarOpenPR.prSourceBranchChanged") });
        return;
      }
      if (statusResult.hasConflicts) {
        reportNotice({
          tone: "danger",
          title: i18n.t("sourceControl:topBarOpenPR.cannotCreatePRWithUnresolvedConflicts"),
          description:
            i18n.t("sourceControl:topBarOpenPR.resolveTheMergeConflictsInThisWorkspace"),
        });
        return;
      }

      const initialPaths = changedFiles.map((file) => file.path);
      const currentPaths = statusResult.items.map((file) => file.path);
      if (!haveSameCreatePrFileScope({ left: initialPaths, right: currentPaths })) {
        draft.files = statusResult.items;
        draft.selected = buildDriftSelectedFilePaths({
          currentPaths,
          userDeselectedPaths: deselectedPaths,
        });
        draft.expanded = statusResult.items.length > 0;
        reportNotice({
          tone: "warning",
          title: i18n.t("sourceControl:topBarOpenPR.workspaceChangesChanged"),
          description:
            i18n.t("sourceControl:topBarOpenPR.theFileListChangedWhileTheDialog"),
        });
        return;
      }

      const pendingFiles = statusResult.items.filter((file) =>
        selectedFilePaths.includes(file.path),
      );
      draft.files = statusResult.items;
      draft.expanded = statusResult.items.length > 0;
      if (!didCommitSelection && statusResult.items.length > 0 && pendingFiles.length === 0) {
        reportNotice({
          tone: "warning",
          title: i18n.t("sourceControl:topBarOpenPR.selectFilesToCommit"),
          description:
            i18n.t("sourceControl:topBarOpenPR.chooseAtLeastOneCurrentWorkspaceFile"),
        });
        return;
      }
      if (!statusResult.source || !haveSameCreatePrFileScope({ left: paths, right: selectedScmCommitPaths(pendingFiles) })) {
        confirmSourceAgain(statusResult);
        return;
      }
      const expectedSource = statusResult.source;
      let headOid = expectedSource.headOid;
      if ((options.skipReview || options.skipVerification) &&
          (headOid !== decisionSource.current?.headOid || expectedSource.filesDigest !== decisionSource.current.filesDigest)) {
        confirmSourceAgain(statusResult);
        return;
      }
      sourceForRecovery = expectedSource;

      const fallbackDraft = generateFallbackPullRequestDraft({
        baseBranch: selectedTargetBranch,
        headBranch: currentBranch,
        fileList: pendingFiles
          .map((file) => `${file.code} ${file.path}`)
          .join("\n"),
      });
      const title = prTitle.trim() || fallbackDraft.title;
      if (!isReasonablePullRequestTitle(title)) {
        reportNotice({
          tone: "danger",
          title: i18n.t("sourceControl:topBarOpenPR.pRTitleMustUseTheRepositoryConvention"),
          description:
            i18n.t("sourceControl:topBarOpenPR.useALowercaseConventionalCommitTitleSuch"),
        });
        return;
      }

      const suggestCommitMessage = window.api?.provider?.suggestCommitMessage;
      const utilitySettings = useAppStore.getState().settings;
      const utilityActiveProvider = activeTask?.provider ?? "claude-code";
      const commitMessageSuggestionPromise =
        pendingFiles.length > 0 && !commitMessage.trim() && suggestCommitMessage
          ? suggestCommitMessage({
              ...buildUtilityInferenceContext({
                cwd: submitWorkspaceCwd,
                provider: utilityActiveProvider,
                model:
                  utilityActiveProvider === "codex"
                    ? utilitySettings.modelCodex
                    : utilitySettings.modelClaude,
                settings: utilitySettings,
              }),
            })
              .then((result) => {
                reportUtilityInferenceOutcome({
                  feature: "commit-message",
                  ok: result.ok,
                  utility: result.utility,
                });
                return result;
              })
              .catch((error) => {
                reportUtilityInferenceError({
                  feature: "commit-message",
                  error,
                });
                return undefined;
              })
          : undefined;

      const prePrReviewLane = resolveAuxLaneRuntime({
        lane: "prePrReview",
        policy: auxiliaryInferencePolicy,
        shared: useAppStore.getState().settings.auxiliaryInferenceDefault,
      });
      if (
        prePrReviewLane.enabled &&
        reviewDiff &&
        !options.skipReview &&
        !isAccountUsageBlockingFromState({
          providerId: prePrReviewLane.providerId,
          model: prePrReviewLane.model,
          state: useAppStore.getState(),
        })
      ) {
        const reviewProviderLabel = getProviderLabel({
          providerId: prePrReviewLane.providerId,
        });
        // The lane owns the model. Without it this fell back to the user's
        // primary model, so a background review silently cost a real turn.
        const reviewModel =
          prePrReviewLane.model ??
          (prePrReviewLane.providerId === "codex"
            ? prePrReviewCodexModel
            : prePrReviewClaudeModel);
        const reviewRuntimeOptions = {
          ...buildReadOnlyAuxRuntimeOptions({ accountSelection: useAppStore.getState().settings,
            providerId: prePrReviewLane.providerId,
            model: reviewModel,
            effortOverrides: prePrReviewLane.effortOverrides,
          }),
          ...(prePrReviewLane.providerId === "codex"
            ? {
                codexBinaryPath: prePrReviewCodexBinaryPath.trim() || undefined,
                ...(prePrReviewLane.config.effort
                  ? {}
                  : { codexReasoningEffort: prePrReviewCodexReasoningEffort }),
              }
            : {}),
        };
        reportNotice({
          tone: "info",
          title: i18n.t("sourceControl:topBarOpenPR.runningAIPrePRReview"),
          description: i18n.t("sourceControl:topBarOpenPR.isCheckingTheBranchDiffFor", { value1: reviewProviderLabel }),
        });

        try {
          const reviewArgs = {
            cwd: submitWorkspaceCwd,
            baseBranch: selectedTargetBranch,
            headBranch: currentBranch || undefined,
            providerId: prePrReviewLane.providerId,
            model: reviewModel,
            runtimeOptions: reviewRuntimeOptions,
          };
          const reviewResult = await reviewDiff(reviewArgs);

          const findings: PrePrReviewFinding[] = reviewResult.ok
            ? [...reviewResult.findings]
            : [];
          let truncated = Boolean(reviewResult.truncated);

          // Intent guard: a second single-turn check that compares the diff
          // against the pinned product intent (PRD / spec / design). Only runs
          // when the workspace has intent pinned, so it is a no-op otherwise.
          const intentContext = collectIntentContext(
            buildIntentGuardContextInput(submitWorkspaceInformation),
          );
          if (intentContext) {
            reportNotice({
              tone: "info",
              title: i18n.t("sourceControl:topBarOpenPR.runningAIIntentGuard"),
              description: i18n.t("sourceControl:topBarOpenPR.isCheckingTheChangeAgainstThe", { value1: reviewProviderLabel }),
            });
            try {
              const intentResult = await reviewDiff({
                ...reviewArgs,
                mode: "intent",
                intentContext,
              });
              if (intentResult.ok) {
                findings.push(...intentResult.findings);
                truncated = truncated || Boolean(intentResult.truncated);
              }
            } catch {
              // Intent guard is best-effort; ignore failures.
            }
          }

          if (findings.length > 0) {
            const resultProviderLabel = getProviderLabel({
              providerId: reviewResult.providerId ?? prePrReviewLane.providerId,
            });
            draft.findings = findings;
            draft.truncated = truncated;
            reportNotice({
              tone: "warning",
              title: i18n.t("sourceControl:topBarOpenPR.reviewFindingsNeedADecision"),
              description: i18n.t("sourceControl:topBarOpenPR.foundIssuesStopToFixThem", { value1: resultProviderLabel }),
            });
            return;
          }

          draft.findings = [];
          draft.truncated = false;
          if (!reviewResult.ok) {
            reportNotice({
              tone: "warning",
              title: i18n.t("sourceControl:topBarOpenPR.aIPrePRReviewWasSkipped"),
              description: i18n.t("sourceControl:topBarOpenPR.reviewFailedSoStaveWillContinue", { value1: reviewProviderLabel }),
            });
          }
        } catch {
          reportNotice({
            tone: "warning",
            title: i18n.t("sourceControl:topBarOpenPR.aIPrePRReviewWasSkipped"),
            description: i18n.t("sourceControl:topBarOpenPR.reviewFailedSoStaveWillContinue", { value1: reviewProviderLabel }),
          });
        }
      }

      if (
        runScriptHook &&
        submitWorkspaceId &&
        repositoryPath &&
        !options.skipVerification
      ) {
        reportNotice({
          tone: "info",
          title: i18n.t("sourceControl:topBarOpenPR.runningPRPreflight"),
          description:
            i18n.t("sourceControl:topBarOpenPR.executingConfiguredPrBeforeOpenVerificationBeforeAnyFiles"),
        });
        const hookResult = await runScriptHook({
          workspaceId: submitWorkspaceId,
          trigger: "pr.beforeOpen",
          repositoryPath,
          workspacePath: submitWorkspaceCwd,
          workspaceName: currentBranch ?? "workspace",
          branch: currentBranch ?? selectedTargetBranch,
        });
        if (!hookResult.summary) {
          // Infra error (invalid config / spawn failure) — hard stop.
          if (hookResult.error) {
            reportNotice({
              tone: "danger",
              title: i18n.t("sourceControl:topBarOpenPR.pRPreflightFailed"),
              description: hookResult.error,
            });
            return;
          }
        } else if (hookResult.summary.failures.length > 0) {
          // Gate on verification: blocking failures stop hard, non-blocking
          // failures warn and allow an explicit "Proceed anyway".
          const blocking =
            deriveTurnVerificationStatus(hookResult.summary) === "fail";
          draft.verification = hookResult.summary.failures;
          draft.blocking = blocking;
          reportNotice({
            tone: blocking ? "danger" : "warning",
            title: blocking
              ? i18n.t("sourceControl:topBarOpenPR.verificationFailed")
              : i18n.t("sourceControl:topBarOpenPR.verificationReportedWarnings"),
            description: blocking
              ? i18n.t("sourceControl:topBarOpenPR.blockingPrBeforeOpenChecksFailedFixThemBefore")
              : i18n.t("sourceControl:topBarOpenPR.nonBlockingPrBeforeOpenChecksFailedReviewThemThen"),
          });
          return;
        }
      }

      // Commit only after all preflight checks have passed. This keeps a
      // stop-and-fix result from leaving an automatic commit behind.
      if (pendingFiles.length > 0) {
        const commit = window.api?.sourceControl?.commit;
        if (!commit) {
          reportNotice({
            tone: "danger",
            title: i18n.t("sourceControl:topBarOpenPR.automaticCommitIsUnavailable"),
            description:
              i18n.t("sourceControl:topBarOpenPR.selectedFilesCommitUnavailable"),
          });
          return;
        }

        reportNotice({
          tone: "info",
          title: i18n.t("sourceControl:topBarOpenPR.preparingAutomaticCommit"),
          description:
            i18n.t("sourceControl:topBarOpenPR.onlySelectedFilesWillBeCommitted"),
        });

        let message = commitMessage.trim();
        if (!message) {
          reportNotice({
            tone: "info",
            title: i18n.t("sourceControl:topBarOpenPR.generatingCommitMessage"),
            description:
              i18n.t("sourceControl:topBarOpenPR.creatingAConventionalCommitMessageFromThe"),
          });
          if (commitMessageSuggestionPromise) {
            try {
              const result = await commitMessageSuggestionPromise;
              if (result?.ok && result.message) {
                message = result.message.trim();
              }
            } catch {
              // fall through
            }
          }
          if (!isConventionalCommitMessage(message)) {
            message = generateFallbackCommitMessage(pendingFiles);
          }
        }
        if (!isConventionalCommitMessage(message)) {
          reportNotice({
            tone: "danger",
            title: i18n.t("sourceControl:topBarOpenPR.commitMessageMustUseConventionalCommits"),
            description:
              i18n.t("sourceControl:topBarOpenPR.useAMessageSuchAsFixTopbarStabilize"),
          });
          return;
        }
        draft.commit = message;

        const commitArgs = { message, cwd: submitWorkspaceCwd, paths, expectedSource };
        reportNotice({
          tone: "info",
          title: i18n.t("sourceControl:topBarOpenPR.creatingCommit"),
          description: message,
        });
        if (!await sourceStillMatches(headOid, paths, expectedSource.filesDigest)) return;
        let commitResult = await commit(commitArgs);

        // When a pre-commit hook (husky/lint-staged/eslint) fails, try to
        // auto-fix lint errors and retry the commit once before giving up.
        if (
          !commitResult.ok &&
          looksLikePreCommitHookFailure(commitResult.stderr)
        ) {
          const tryAutoFixLint = window.api?.sourceControl?.tryAutoFixLint;
          if (tryAutoFixLint) {
            if (!await sourceStillMatches(headOid, paths, expectedSource.filesDigest)) return;
            reportNotice({
              tone: "info",
              title: i18n.t("sourceControl:topBarOpenPR.preCommitHookFailedAttemptingAutoFix"),
              description:
                i18n.t("sourceControl:topBarOpenPR.runningEslintFixAndPrettierWriteOn"),
            });
            const fixResult = await tryAutoFixLint({
              cwd: submitWorkspaceCwd,
              paths: pendingFiles.map((file) => file.path),
            });
            if (fixResult.fixAttempted) {
              if (!await sourceStillMatches(headOid, paths, expectedSource.filesDigest, true)) return;
              reportNotice({
                tone: "info",
                title: i18n.t("sourceControl:topBarOpenPR.retryingCommitAfterAutoFix"),
                description: message,
              });
              commitResult = await commit(commitArgs);
            }
          }
        }

        const committedHead = commitResult.commitOid;
        if (!commitResult.ok && !commitResult.sourceChanged) {
          reportNotice({
            tone: "danger",
            title: i18n.t("sourceControl:topBarOpenPR.commitFailed"),
            description: commitResult.stderr || i18n.t("sourceControl:topBarOpenPR.gitCommitFailed"),
          });
          return;
        }
        if (commitResult.sourceChanged || !committedHead) {
          if (commitResult.ok) draft.didCommit = true;
          confirmSourceAgain(await getStatus({ cwd: submitWorkspaceCwd }));
          return;
        }
        headOid = committedHead;

        // Keep unchecked rows available if pushing or creating the PR fails.
        draft.didCommit = true;
        draft.files = draft.files.filter((file) => !paths.includes(file.path));
        draft.selected = [];
        draft.expanded = false;
        reportNotice({
          tone: "success",
          title: i18n.t("sourceControl:topBarOpenPR.changesCommittedAutomatically"),
          description: message,
        });
      }

      // Step 2: Push
      reportNotice({
        tone: "info",
        title: i18n.t("sourceControl:topBarOpenPR.pushingBranch"),
        description: i18n.t("sourceControl:topBarOpenPR.updatingOnOriginBeforeCreatingThePull", { value1: currentBranch ?? "HEAD" }),
      });
      if (!await sourceStillMatches(headOid)) return;
      const pushResult = await runCommand({
        command: "git",
        commandArgs: ["push", "origin", `${headOid}:refs/heads/${currentBranch}`],
        cwd: submitWorkspaceCwd,
      });
      if (!pushResult.ok) {
        reportNotice({
          tone: "danger",
          title: i18n.t("sourceControl:topBarOpenPR.pushFailed"),
          description: pushResult.stderr || i18n.t("sourceControl:topBarOpenPR.gitPushFailed"),
        });
        return;
      }
      // Git cannot set the local upstream when the source refspec is an OID.
      await runCommand({
        command: "git",
        commandArgs: ["branch", `--set-upstream-to=origin/${currentBranch}`, "--", currentBranch],
        cwd: submitWorkspaceCwd,
      });

      // Step 3: Create PR
      const mergeMethodLabel =
        dialogMergeMethod.charAt(0).toUpperCase() + dialogMergeMethod.slice(1);
      const queueAutoMerge = dialogAutoMerge && !dialogDraft;
      reportNotice({
        tone: "info",
        title: dialogDraft
          ? i18n.t("sourceControl:topBarOpenPR.creatingDraftPullRequest")
          : i18n.t("sourceControl:topBarOpenPR.creatingReadyPullRequest"),
        description: dialogDraft
          ? i18n.t("sourceControl:topBarOpenPR.submittingThePreparedDraft", { value1: selectedTargetBranch })
          : queueAutoMerge
            ? i18n.t("sourceControl:topBarOpenPR.submittingThePreparedTitleAndDescriptionTo", { value1: mergeMethodLabel.toLowerCase(), value2: selectedTargetBranch })
            : i18n.t("sourceControl:topBarOpenPR.submittingThePreparedTitleAndDescriptionTo2", { value1: selectedTargetBranch }),
      });
      if (!await sourceStillMatches(headOid)) return;
      const prResult = await createPR({
        source: { branch: currentBranch, headOid },
        title,
        body: prBody.trim() || undefined,
        baseBranch: selectedTargetBranch,
        draft: dialogDraft,
        autoMerge: queueAutoMerge,
        mergeMethod: dialogMergeMethod,
        cwd: submitWorkspaceCwd,
      });

      if (!prResult.ok && prResult.existingPrUrl) {
        // The cached status was stale: GitHub already has a PR for this branch.
        complete = true;
        operation.finish();
        toast.info(i18n.t("sourceControl:topBarOpenPR.aPullRequestAlreadyExistsForThis"), {
          description: prResult.existingPrUrl,
          action: openPrAction(prResult.existingPrUrl),
        });
        refreshSubmittedWorkspace();
        return;
      }

      if (!prResult.ok) {
        const description = prResult.stderr || i18n.t("sourceControl:topBarOpenPR.ghPrCreateFailed");
        if (prResult.prUrl) {
          complete = true;
          operation.finish();
          toast.warning(i18n.t("sourceControl:topBarOpenPR.pRCreatedButAutoMergeFailed"), {
            duration: 0,
            description: `${description} ${prResult.prUrl}`,
            action: openPrAction(prResult.prUrl),
          });
          void watchSubmittedPullRequest();
          refreshSubmittedWorkspace();
        } else if (prResult.sourceChanged) {
          confirmSourceAgain();
        } else {
          reportNotice({ tone: "danger", title: i18n.t("sourceControl:topBarOpenPR.pRCreationFailed"), description });
        }
        return;
      }

      complete = true;
      operation.finish();

      const autoMergeDescription = dialogDraft
        ? i18n.t("sourceControl:topBarOpenPR.draftPRCreated")
        : prResult.merged
          ? i18n.t("sourceControl:topBarOpenPR.readyPRCreatedAndMergedWith", { value1: mergeMethodLabel.toLowerCase() })
          : queueAutoMerge
            ? i18n.t("sourceControl:topBarOpenPR.readyPRCreatedAndAutoMergeQueued", { value1: mergeMethodLabel.toLowerCase() })
            : i18n.t("sourceControl:topBarOpenPR.readyPRCreated");
      const autoMergeNotConfirmed = queueAutoMerge && !prResult.merged && prResult.autoMergeEnabled !== true;
      const warning = prResult.autoMergeUnsupported
        ? i18n.t("sourceControl:topBarOpenPR.autoMergeIsUnavailableForThisRepositorySo")
        : prResult.stderr || (autoMergeNotConfirmed
          ? i18n.t("sourceControl:topBarOpenPR.staveCouldNotConfirmThatAutoMergeWas") : undefined);
      if (warning) {
        toast.warning(i18n.t(prResult.merged
          ? "sourceControl:topBarOpenPR.pRMergedWithWarnings"
          : "sourceControl:topBarOpenPR.pRCreatedButAutoMergeIsNotEnabled"), {
          duration: 0,
          action: openPrAction(prResult.prUrl),
          description: [warning, prResult.prUrl].filter(Boolean).join(" "),
        });
      } else {
        toast.success(i18n.t("sourceControl:topBarOpenPR.pRCreated"), {
          action: openPrAction(prResult.prUrl),
          description: prResult.prUrl
            ? `${autoMergeDescription} ${prResult.prUrl}`
            : autoMergeDescription,
        });
      }

      if (prResult.prUrl) void watchSubmittedPullRequest();

      // Refresh PR status to pick up the new PR
      refreshSubmittedWorkspace();

      if (runScriptHook && submitWorkspaceId && repositoryPath) {
        const hookResult = await runScriptHook({
          workspaceId: submitWorkspaceId,
          trigger: "pr.afterOpen",
          repositoryPath,
          workspacePath: submitWorkspaceCwd,
          workspaceName: currentBranch ?? "workspace",
          branch: currentBranch ?? selectedTargetBranch,
        });
        if (!hookResult.ok) {
          toast.warning(i18n.t("sourceControl:topBarOpenPR.postPRScriptsReportedFailures"), {
            description:
              hookResult.error ??
              hookResult.summary?.failures
                .map((failure) => `${failure.scriptId}: ${failure.message}`)
                .join(" ") ??
              i18n.t("sourceControl:topBarOpenPR.configuredPrAfterOpenScriptsFailed"),
          });
        }
      }
    }

    function openPrAction(url?: string) {
      if (!url || !openExternal) return;
      return {
        label: i18n.t("common:actions.open"),
        onClick: () => { void openExternal({ url }).catch(() => {}); },
      };
    }

    try {
      await submit();
    } catch (error) {
      const description = error instanceof Error ? error.message : String(error);
      if (complete) {
        toast.warning(i18n.t("sourceControl:topBarOpenPR.postPRScriptsReportedFailures"), { description });
      } else {
        reportNotice({ tone: "danger", title: i18n.t("sourceControl:topBarOpenPR.pRCreationFailed"), description });
      }
    } finally {
      pendingPrCreations.finish(submitWorkspaceCwd);
      if (complete) latestPrDraftByPath.delete(submitWorkspaceCwd);
    }
    if (!complete) {
      const resultNotice = notice as InlineNotice | null;
      operation.attention({
        title: resultNotice?.title ?? i18n.t("sourceControl:topBarOpenPR.pRCreationFailed"),
        description: resultNotice?.description,
        tone: resultNotice?.tone === "warning" ? "warning" : "error",
        recover: () => createPrRecovery.recover(submitWorkspaceCwd, {
          generation, branch: currentBranch, source: sourceForRecovery, notice: resultNotice,
          selectedTargetBranch, createStackedPr, targetBranchOptions, repoMergeSettings, dialogMergeMethod,
          dialogAutoMerge, dialogDraft, prTitle, prBody, deselectedPaths, draft,
        }),
      });
    }
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step !== "ready") return;
    void handleSubmit({});
  }

  function handleProceedAfterReview() {
    setReviewFindings([]);
    setReviewDiffTruncated(false);
    void handleSubmit({
      skipReview: true,
    });
  }

  function handleStopAfterReview() {
    setReviewFindings([]);
    setReviewDiffTruncated(false);
    setStep("ready");
    setInlineNotice({
      tone: "warning",
      title: i18n.t("sourceControl:topBarOpenPR.pRCreationPaused"),
      description:
        i18n.t("sourceControl:topBarOpenPR.fixTheReviewFindingsThenCreateThe"),
    });
  }

  function handleProceedAfterVerification() {
    setVerificationFailures([]);
    setVerificationBlocking(false);
    void handleSubmit({
      skipReview: true,
      skipVerification: true,
    });
  }

  function handleStopAfterVerification() {
    setVerificationFailures([]);
    setVerificationBlocking(false);
    setStep("ready");
    setInlineNotice({
      tone: "warning",
      title: i18n.t("sourceControl:topBarOpenPR.pRCreationPaused"),
      description:
        i18n.t("sourceControl:topBarOpenPR.fixTheVerificationFailuresThenCreateThe"),
    });
  }

  function handleCreatePrFileChecked(path: string, checked: boolean) {
    if (checked) {
      userDeselectedPathsRef.current.delete(path);
    } else {
      userDeselectedPathsRef.current.add(path);
    }
    setSelectedFilePaths((paths) =>
      checked
        ? [...new Set([...paths, path])]
        : paths.filter((selectedPath) => selectedPath !== path),
    );
  }

  // -------------------------------------------------------------------------
  // PR Action handlers
  // -------------------------------------------------------------------------

  /**
   * Pins a PR action to the workspace it started in. Switching workspaces
   * while `gh` runs must not paint the other workspace's badge or refresh
   * the wrong PR.
   */
  function beginPrAction() {
    const operationId = prActionOperationIdRef.current + 1;
    prActionOperationIdRef.current = operationId;
    const workspaceId = activeWorkspaceId;
    const cwd = workspaceCwd;
    return {
      cwd,
      isCurrent: () =>
        prActionOperationIdRef.current === operationId &&
        activeWorkspaceIdRef.current === workspaceId &&
        workspaceCwdRef.current === cwd,
      refresh: () => {
        if (workspaceId) {
          void fetchWorkspacePrStatus({ workspaceId });
        }
      },
    };
  }

  async function handleMarkReady() {
    const setPrReady = window.api?.sourceControl?.setPrReady;
    if (!setPrReady) {
      toast.error(i18n.t("sourceControl:topBarOpenPR.bridgeUnavailable"));
      return;
    }

    const action = beginPrAction();
    setStep("action");
    let result: Awaited<ReturnType<typeof setPrReady>>;
    try {
      result = await setPrReady({ cwd: action.cwd, prUrl: actionPrUrl });
    } finally {
      // The PR may have changed either way; never leave the badge stale.
      action.refresh();
      if (action.isCurrent()) setStep("idle");
    }
    if (!action.isCurrent()) return;

    if (!result.ok) {
      toast.error(i18n.t("sourceControl:topBarOpenPR.failedToMarkPRAsReady"), { description: result.stderr });
      return;
    }
    toast.success(i18n.t("sourceControl:topBarOpenPR.pRMarkedAsReadyForReview"));
  }

  async function openMergeDialog() {
    if (pendingMerges.isPending(dialogRecoveryTarget(workspaceCwd, prInfo?.pr?.url ?? ""))) return;
    const mergePr = window.api?.sourceControl?.mergePr;
    if (!mergePr) {
      toast.error(i18n.t("sourceControl:topBarOpenPR.bridgeUnavailable"));
      return;
    }
    const action = beginPrAction();
    const configured = resolveCreatePrMergeState({
      preferredMethod: createPrMergeMethod,
      autoMergeEnabled: false,
    });
    setMergeDialogMethod(configured.mergeMethod);
    setMergeDialogRepoSettings(undefined);
    setMergeDialogError(null);
    setMergeDialogLoading(true);
    setMergeDialogOpen(true);

    const getRepoMergeSettings =
      window.api?.sourceControl?.getRepoMergeSettings;
    const settingsResult = getRepoMergeSettings
      ? await getRepoMergeSettings({ cwd: action.cwd, prUrl: actionPrUrl }).catch(() => undefined)
      : undefined;
    if (!action.isCurrent()) return;
    const repoSettings = settingsResult?.ok
      ? {
          squashMergeAllowed: settingsResult.squashMergeAllowed === true,
          mergeCommitAllowed: settingsResult.mergeCommitAllowed === true,
          rebaseMergeAllowed: settingsResult.rebaseMergeAllowed === true,
          autoMergeAllowed: settingsResult.autoMergeAllowed === true,
        }
      : undefined;
    setMergeDialogRepoSettings(repoSettings);
    setMergeDialogMethod(
      resolveCreatePrMergeState({
        preferredMethod: createPrMergeMethod,
        autoMergeEnabled: false,
        repoSettings,
      }).mergeMethod,
    );
    setMergeDialogLoading(false);
  }

  mergeRecovery.useTarget(dialogRecoveryTarget(workspaceCwd, prInfo?.pr?.url ?? ""), (result) => {
    setMergeDialogLoading(false);
    setMergeDialogMethod(result.method);
    setMergeDialogRepoSettings(result.repoSettings);
    setMergeDialogError(result.error);
    setMergeDialogOpen(true);
    return true;
  });

  async function handleConfirmMerge() {
    const mergePr = window.api?.sourceControl?.mergePr;
    if (!mergePr) {
      toast.error(i18n.t("sourceControl:topBarOpenPR.bridgeUnavailable"));
      return;
    }

    const action = beginPrAction();
    const expectedHeadOid = prInfo?.pr?.headRefOid ?? null;
    const mergeTarget = prInfo?.pr?.url;
    const key = dialogRecoveryTarget(action.cwd, mergeTarget ?? "");
    if (!pendingMerges.start(key)) return;
    const operation = startBackgroundDialogOperation(i18n.t("sourceControl:topBarOpenPR.mergingPullRequest"));
    setMergeDialogError(null);
    setMergeDialogOpen(false);

    const fail = (description: string) => operation.attention({
      title: i18n.t("sourceControl:topBarOpenPR.mergeFailed"),
      description,
      recover: () => mergeRecovery.recover(key, { method: mergeDialogMethod, repoSettings: mergeDialogRepoSettings, error: description }),
    });

    try {
      const result = await mergePr({
        method: mergeDialogMethod,
        expectedHeadOid,
        prUrl: mergeTarget,
        cwd: action.cwd,
      });
      if (!result.ok) {
        fail(result.stderr || i18n.t("sourceControl:topBarOpenPR.ghPrMergeFailed"));
      } else if (result.warning) {
        operation.finish();
        toast.warning(i18n.t("sourceControl:topBarOpenPR.pRMergedWithWarnings"), { description: result.warning });
      } else {
        operation.success(
          i18n.t("sourceControl:topBarOpenPR.pRMergedSuccessfully"),
          result.remoteBranchDeleted
            ? i18n.t("sourceControl:topBarOpenPR.mergedWithRemoteBranchDeleted", { value1: result.mergeMethod ?? mergeDialogMethod })
            : i18n.t("sourceControl:topBarOpenPR.mergedWith", { value1: result.mergeMethod ?? mergeDialogMethod }),
        );
      }
    } catch (error) {
      fail(error instanceof Error ? error.message : i18n.t("sourceControl:topBarOpenPR.mergeRequestFailed"));
    } finally {
      pendingMerges.finish(key);
      action.refresh();
    }
  }

  async function handleUpdateBranch() {
    const updatePrBranch = window.api?.sourceControl?.updatePrBranch;
    if (!updatePrBranch) {
      toast.error(i18n.t("sourceControl:topBarOpenPR.bridgeUnavailable"));
      return;
    }

    const action = beginPrAction();
    setStep("action");
    let result: Awaited<ReturnType<typeof updatePrBranch>>;
    try {
      result = await updatePrBranch({ cwd: action.cwd, prUrl: actionPrUrl });
    } finally {
      action.refresh();
      if (action.isCurrent()) setStep("idle");
    }
    if (!action.isCurrent()) return;

    if (!result.ok) {
      toast.error(i18n.t("sourceControl:topBarOpenPR.branchUpdateFailed"), { description: result.stderr });
      return;
    }
    if (result.warning) {
      toast.warning(i18n.t("sourceControl:topBarOpenPR.branchUpdatedOnGitHub"), {
        description: result.warning,
      });
      return;
    }
    toast.success(
      result.remoteUpdated
        ? i18n.t("sourceControl:topBarOpenPR.branchUpdated")
        : i18n.t("sourceControl:topBarOpenPR.branchAlreadyUpToDate"),
      {
        description: result.localSynced
          ? i18n.t("sourceControl:topBarOpenPR.thePRBranchAndThisWorktreeNow")
          : undefined,
      },
    );
  }

  async function handleContinueWorkspace(args: {
    name: string;
    baseBranch?: string;
    target: "here" | "new-workspace";
  }) {
    setContinuingWorkspace(true);
    try {
      const result = await continueWorkspaceFromSummary(args);
      if (!result.ok) {
        toast.error(args.target === "here" ? i18n.t("sourceControl:topBarOpenPR.unableToContinueHere") : i18n.t("sourceControl:topBarOpenPR.unableToContinueInANewWorkspace"), {
          description:
            result.message ?? i18n.t("sourceControl:topBarOpenPR.theContinuationBriefCouldNotBePrepared"),
        });
        return result;
      }

      if (result.noticeLevel === "warning") {
        toast.warning(i18n.t("sourceControl:topBarOpenPR.workspaceContinuedWithWarning"), {
          description:
            result.message ??
            i18n.t("sourceControl:topBarOpenPR.theWorkspaceWasCreatedButPartOf"),
        });
      } else {
        toast.success(i18n.t("sourceControl:topBarOpenPR.workspaceContinued"), {
          description:
            result.message ??
            i18n.t("sourceControl:topBarOpenPR.theNewWorkspaceIsReadyWithA"),
        });
      }
      return result;
    } finally {
      setContinuingWorkspace(false);
    }
  }

  function handleOpenGitHub() {
    const url = prInfo?.pr?.url;
    if (url) {
      void window.api?.shell?.openExternal?.({ url });
    }
  }

  function handleAction(key: string) {
    switch (key) {
      case "create_pr":
        void handleCreateClick();
        break;
      case "mark_ready":
        void handleMarkReady();
        break;
      case "merge":
        void openMergeDialog();
        break;
      case "update_branch":
        void handleUpdateBranch();
        break;
      case "open_github":
        handleOpenGitHub();
        break;
      case "refresh":
        fetchStatus();
        break;
    }
  }

  // -------------------------------------------------------------------------
  // Derived UI state
  // -------------------------------------------------------------------------

  const isBusy = step !== "idle" && step !== "ready";
  const isDialogBusy = step === "action";
  const effectiveTitle =
    prTitle.trim() || generateFallbackPullRequestDraft({
      baseBranch: targetBranch.trim() || defaultBaseBranch, headBranch: currentBranch,
      fileList: changedFiles.map((file) => `${file.code} ${file.path}`).join("\n"),
    }).title;
  const isTitleInvalid =
    prTitle.trim().length > 0 && !isReasonablePullRequestTitle(prTitle);
  const isCommitMessageInvalid =
    commitMessage.trim().length > 0 &&
    !isConventionalCommitMessage(commitMessage);
  const canSubmitPr = canSubmitCreatePr({
    step,
    title: effectiveTitle,
    hasUncommittedChanges: !didCommitSelection && changedFiles.length > 0,
    selectedFileCount: selectedFilePaths.length,
    commitMessage,
  });
  const fallbackCommitMessage = generateFallbackCommitMessage(
    selectedFilePaths.length > 0
      ? changedFiles.filter((file) => selectedFilePaths.includes(file.path))
      : changedFiles,
  );
  const statusLabel = step === "loading"
    ? i18n.t("sourceControl:topBarOpenPR.loading")
    : step === "action" ? i18n.t("sourceControl:topBarOpenPR.working") : null;
  const hasRespondingTask = tasks.some((task) =>
    Boolean(activeTurnIdsByTask[task.id]),
  );
  const isCreateDisabled = isBusy || isCreatingPrHere || hasRespondingTask;
  const canContinueWorkspace =
    prStatus === "merged" || prStatus === "closed_unmerged";
  const isContinueDisabled = isBusy || continuingWorkspace || hasRespondingTask;
  const effectiveTargetBranch = targetBranch.trim() || defaultBaseBranch;
  const prStatusError = prInfo?.lastError ?? null;
  const prStatusHint = prInfo?.pr ? describePrStatusHint(prInfo.pr) : null;
  const createPrTooltip = isCreatingPrHere
    ? i18n.t("sourceControl:topBarOpenPR.creating")
    : hasRespondingTask
      ? i18n.t("sourceControl:topBarOpenPR.pauseOrFinishTheRunningTaskBefore")
      : prStatusError
        ? i18n.t("sourceControl:topBarOpenPR.pRStatusCouldNotBeRefreshed", { value1: prStatusError })
        : i18n.t("sourceControl:topBarOpenPR.createAPullRequestOnGitHub");
  const mergeDialogAllowedMethods = resolveCreatePrMergeState({
    preferredMethod: mergeDialogMethod,
    autoMergeEnabled: false,
    repoSettings: mergeDialogRepoSettings,
  }).allowedMethods;
  const mergeDialogHeadOid = prInfo?.pr?.headRefOid ?? null;
  const continueTooltip = hasRespondingTask
    ? i18n.t("sourceControl:topBarOpenPR.pauseOrFinishTheRunningTaskBefore2")
    : i18n.t("sourceControl:topBarOpenPR.createANewWorkspaceAndAttachA");

  useEffect(() => {
    const onTopBarPrAction = (event: Event) => {
      const detail = (event as CustomEvent<TopBarPrActionDetail>).detail;
      if (!detail || !hasWorkspaceContext || isDefaultWorkspace) {
        return;
      }

      if (detail.action === "attach-context") {
        if (!prInfo?.pr?.url) {
          toast.warning(i18n.t("sourceControl:topBarOpenPR.noPullRequestToAttachContextFrom"), {
            description: i18n.t("sourceControl:topBarOpenPR.createAPullRequestForThisBranch"),
          });
          return;
        }
        setPrContextDialogOpen(true);
        return;
      }

      if (detail.action === "create-pr") {
        if (isCreateDisabled) {
          toast.warning(i18n.t("sourceControl:topBarOpenPR.createPRIsUnavailable"), {
            description: createPrTooltip,
          });
          return;
        }
        void handleCreateClick();
        return;
      }

      if (!canContinueWorkspace) {
        return;
      }

      if (isContinueDisabled) {
        toast.warning(i18n.t("sourceControl:topBarOpenPR.continueIsUnavailable"), {
          description: continueTooltip,
        });
        return;
      }

      setContinueDialogOpen(true);
    };

    window.addEventListener(TOP_BAR_PR_ACTION_EVENT, onTopBarPrAction);
    return () =>
      window.removeEventListener(TOP_BAR_PR_ACTION_EVENT, onTopBarPrAction);
  }, [
    canContinueWorkspace,
    continueTooltip,
    createPrTooltip,
    handleCreateClick,
    hasWorkspaceContext,
    prInfo?.pr?.url,
    isContinueDisabled,
    isCreateDisabled,
    isDefaultWorkspace,
  ]);

  // -------------------------------------------------------------------------
  // Hide on default workspace
  // -------------------------------------------------------------------------

  if (!hasWorkspaceContext || isDefaultWorkspace) return null;

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  return (
    <>
      {/* --- Trigger button: "Create PR" or PR status dropdown --- */}
      {prStatus === "no_pr" ? (
        /* No PR – show "Create PR" button */
        <Tooltip content={createPrTooltip} side="bottom">
          <span {...stylex.props(layoutShellStyles.inlineFlex)}>
            <AuiButton
              layout="host"
              size="sm"
              type="button"
              xstyle={[
                topBarControlStyles.control,
                openPrStyles.trigger,
                prCreateButtonStyles.trigger,
              ]}
              style={props.noDragStyle}
              onClick={() => void handleCreateClick()}
              disabled={isCreateDisabled}
            >
              {isBusy ? (
                <Loader
                  aria-hidden
                  className={sx(openPrStyles.flexNone)}
                  size="xs"
                  variant="persist"
                />
              ) : (
                <GitPullRequest
                  aria-hidden
                  className={sx(openPrStyles.triggerIcon)}
                />
              )}
              {statusLabel ?? i18n.t("sourceControl:topBarOpenPR.createPR")}
            </AuiButton>
          </span>
        </Tooltip>
      ) : (
        /* Has PR – show status dropdown */
        <div className={sx(openPrStyles.triggerGroup)}>
          {prStack.stack && prStack.stack.total > 1 ? <span className={sx(openPrStyles.statusMenuSubtitle)}>{i18n.t("sourceControl:prStack.position", { position: prStack.stack.position, total: prStack.stack.total })}</span> : null}
          <DropdownMenu open={statusMenuOpen} onOpenChange={setStatusMenuOpen}>
            <TopBarPrStatusTrigger
              pr={prInfo?.pr}
              status={prStatus}
              busyLabel={statusLabel}
              disabled={isBusy || continuingWorkspace}
              hint={prStatusHint}
              error={prStatusError}
              noDragStyle={props.noDragStyle}
            />

            <DropdownMenuContent
              align="end"
              xstyle={openPrStyles.statusMenu}
            >
              {/* PR info header */}
              <DropdownMenuLabel
                className={sx(openPrStyles.statusMenuLabel)}
              >
                <span className={sx(openPrStyles.statusMenuTitle)}>
                  #{prInfo?.pr?.number} {prInfo?.pr?.title}
                </span>
                <span className={sx(openPrStyles.statusMenuSubtitle)}>
                  {i18n.t("sourceControl:topBarOpenPR.branchDirection", { head: prHead, base: prInfo?.pr?.baseRefName ?? defaultBaseBranch })}
                </span>
              </DropdownMenuLabel>

              <PullRequestStackNotice stack={prStack.stack} showPosition={false} onRetarget={() => { setStatusMenuOpen(false); setStackRetargetOpen(true); }} />
              <DropdownMenuSeparator />

              {/* Primary action */}
              {actions.primary ? (
                <DropdownMenuItem
                  className={sx(openPrStyles.menuItemStrong)}
                  onSelect={() => handleAction(actions.primary!.key)}
                >
                  {actions.primary.label}
                </DropdownMenuItem>
              ) : null}

              {/* Secondary actions */}
              {actions.secondary.map((action) => (
                <DropdownMenuItem
                  key={action.key}
                  onSelect={() => handleAction(action.key)}
                >
                  {action.key === "open_github" || action.key === "refresh" ? (
                    <span className={sx(openPrStyles.menuItemRow)}>
                      {action.key === "open_github" ? (
                        <ExternalLink
                          {...stylex.props(openPrStyles.menuItemIcon)}
                        />
                      ) : (
                        <RefreshCw
                          {...stylex.props(openPrStyles.menuItemIcon)}
                        />
                      )}
                      {action.label}
                    </span>
                  ) : (
                    action.label
                  )}
                </DropdownMenuItem>
              ))}

              {/* Edit, draft, auto-merge, close/reopen, archive after merge. */}
              <PullRequestManageMenuItems manage={prManage} separated />
              {prInfo?.pr?.url ? (
                <DropdownMenuItem onSelect={() => void askTarsAboutPrCi(prInfo.pr!.url)}>
                  {i18n.t("sourceControl:tarsCI.menu")}
                </DropdownMenuItem>
              ) : null}
              {prInfo?.pr?.state === "OPEN" && <PullRequestWatchMenuItem prUrl={prInfo.pr.url} />}
              {prInfo?.pr && <PullRequestFixMenuItem pr={prInfo.pr} cwd={workspaceCwd} />}
              {/* Attach review threads / failed-check evidence to the task. */}
              {prInfo?.pr?.url && activeTask ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => setPrContextDialogOpen(true)}
                  >
                    <span className={sx(openPrStyles.menuItemRow)}>
                      <MessageSquare
                        {...stylex.props(openPrStyles.menuItemIcon)}
                      />
                      {i18n.t("sourceControl:topBarOpenPR.attachPRContext")}
                    </span>
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
          <PullRequestManageDialogs manage={prManage} />

          {canContinueWorkspace ? (
            <Tooltip content={continueTooltip} side="bottom">
              <span {...stylex.props(layoutShellStyles.inlineFlex)}>
                <AuiButton
                  layout="host"
                  size="sm"
                  type="button"
                  xstyle={[
                    topBarControlStyles.control,
                    openPrStyles.trigger,
                    openPrStyles.continueTrigger,
                  ]}
                  style={props.noDragStyle}
                  onClick={() => setContinueDialogOpen(true)}
                  disabled={isContinueDisabled}
                >
                  {continuingWorkspace ? (
                    <Loader
                      aria-hidden
                      className={sx(openPrStyles.flexNone)}
                      size="xs"
                      variant="sync"
                    />
                  ) : (
                    <GitBranch />
                  )}
                  {i18n.t("sourceControl:topBarOpenPR.continue")}
                </AuiButton>
              </span>
            </Tooltip>
          ) : null}
        </div>
      )}

      {/* Outside the status menu: closing the menu keeps the confirmation and its results. */}
      <PullRequestStackRetargetDialog
        key={workspaceCwd}
        open={stackRetargetOpen}
        onOpenChange={setStackRetargetOpen}
        cwd={workspaceCwd}
        targetPrUrl={prInfo?.pr?.url}
        plan={prStack.stack?.retarget ?? null}
        longLivedBranchPatterns={prStack.patterns}
        onSettled={() => { prStack.refresh(); fetchStatus(); }}
      />
      <CreatePullRequestDialog
        dialog={{
          open: dialogOpen,
          step,
          busy: isDialogBusy,
          onOpen: () => setDialogOpen(true),
          onClose: () => resetCreatePrDialogState({ closeDialog: true }),
        }}
        branch={{
          currentBranch,
          defaultBranch: defaultBaseBranch,
          targetBranch: effectiveTargetBranch,
          options: targetBranchOptions,
          loading: loadingTargetBranches,
          onTargetBranchChange: setTargetBranch,
          stacked: createStackedPr,
          onStackedChange: setCreateStackedPr,
          parentNumber: stackedParentPr?.number,
          parentLoading: stackedParent.loading,
        }}
        merge={{
          method: dialogMergeMethod,
          autoMerge: dialogAutoMerge,
          draft: dialogDraft,
          repoSettings: repoMergeSettings,
          onMethodChange: setDialogMergeMethod,
          onAutoMergeChange: setDialogAutoMerge,
          onDraftChange: setDialogDraft,
        }}
        draft={{
          title: prTitle,
          body: prBody,
          notice: inlineNotice,
          titleInvalid: isTitleInvalid,
          onTitleChange: setPrTitle,
          onBodyChange: setPrBody,
        }}
        changes={{
          files: changedFiles,
          selectedFilePaths,
          expanded: changesExpanded,
          commitMessage,
          commitMessageInvalid: isCommitMessageInvalid,
          fallbackCommitMessage,
          onExpandedChange: setChangesExpanded,
          onFileCheckedChange: handleCreatePrFileChecked,
          onCommitMessageChange: setCommitMessage,
        }}
        review={{
          findings: reviewFindings,
          diffTruncated: reviewDiffTruncated,
          verificationFailures,
          verificationBlocking,
          onStopAfterReview: handleStopAfterReview,
          onProceedAfterReview: handleProceedAfterReview,
          onStopAfterVerification: handleStopAfterVerification,
          onProceedAfterVerification: handleProceedAfterVerification,
        }}
        submit={{
          canSubmit: canSubmitPr && (!createStackedPr || Boolean(stackedParentPr && stackedParentPr.headRefName === effectiveTargetBranch)),
          onSubmit: handleFormSubmit,
        }}
      />

      {/* --- Merge PR confirmation --- */}
      <Dialog
        open={mergeDialogOpen}
        onOpenChange={setMergeDialogOpen}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{i18n.t("sourceControl:topBarOpenPR.mergePullRequest")}</DialogTitle>
            <DialogDescription>
              #{prInfo?.pr?.number} {prInfo?.pr?.title}
            </DialogDescription>
          </DialogHeader>

          <div className={sx(openPrStyles.formBody)}>
            <div className={sx(openPrStyles.branchCard)}>
              <div className={sx(openPrStyles.branchGrid)}>
                <div className={sx(openPrStyles.branchField)}>
                  <p className={FIELD_LABEL_CLASS}>{i18n.t("sourceControl:topBarOpenPR.from")}</p>
                  <div className={sx(openPrStyles.branchReadout)}>
                    <GitBranch
                      {...stylex.props(openPrStyles.branchReadoutIcon)}
                    />
                    <span className={sx(openPrStyles.truncate)}>
                      {prInfo?.pr?.headRefName || currentBranch || i18n.t("sourceControl:topBarOpenPR.hEAD")}
                    </span>
                  </div>
                </div>
                <ArrowRight
                  {...stylex.props(openPrStyles.branchArrow)}
                  aria-hidden="true"
                />
                <div className={sx(openPrStyles.branchField)}>
                  <p className={FIELD_LABEL_CLASS}>{i18n.t("sourceControl:topBarOpenPR.into")}</p>
                  <div className={sx(openPrStyles.branchReadout)}>
                    <GitBranch
                      {...stylex.props(openPrStyles.branchReadoutIcon)}
                    />
                    <span className={sx(openPrStyles.truncate)}>
                      {prInfo?.pr?.baseRefName || defaultBaseBranch}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className={sx(openPrStyles.mergeCard)}>
              <p className={FIELD_LABEL_CLASS}>{i18n.t("sourceControl:topBarOpenPR.mergeBehavior")}</p>
              <div className={sx(openPrStyles.settingRow)}>
                <div className={sx(openPrStyles.minWidthZero)}>
                  <label
                    className={sx(openPrStyles.settingLabel)}
                    htmlFor="merge-pr-method"
                  >
                    {i18n.t("sourceControl:topBarOpenPR.mergeMethod")}
                  </label>
                  <p className={sx(openPrStyles.settingHint)}>
                    {mergeDialogLoading
                      ? i18n.t("sourceControl:topBarOpenPR.checkingWhichMethodsTheRepositoryAllows")
                      : mergeDialogRepoSettings
                        ? i18n.t("sourceControl:topBarOpenPR.limitedToMethodsTheRepositoryAllows")
                        : i18n.t("sourceControl:topBarOpenPR.repositorySettingsUnavailableGitHubDecides")}
                  </p>
                </div>
                <Select
                  value={mergeDialogMethod}
                  onValueChange={(value) =>
                    setMergeDialogMethod(value as ConcretePrMergeMethod)
                  }
                  disabled={mergeDialogLoading || step === "action"}
                >
                  <SelectTrigger
                    id="merge-pr-method"
                    className={sx(openPrStyles.mergeMethodTrigger)}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem
                      value="squash"
                      disabled={!mergeDialogAllowedMethods.squash}
                    >
                      {i18n.t("sourceControl:topBarOpenPR.squash")}
                      {mergeDialogAllowedMethods.squash ? "" : i18n.t("sourceControl:topBarOpenPR.notAllowed")}
                    </SelectItem>
                    <SelectItem
                      value="merge"
                      disabled={!mergeDialogAllowedMethods.merge}
                    >
                      {i18n.t("sourceControl:topBarOpenPR.mergeCommit")}
                      {mergeDialogAllowedMethods.merge ? "" : i18n.t("sourceControl:topBarOpenPR.notAllowed")}
                    </SelectItem>
                    <SelectItem
                      value="rebase"
                      disabled={!mergeDialogAllowedMethods.rebase}
                    >
                      {i18n.t("sourceControl:topBarOpenPR.rebase")}
                      {mergeDialogAllowedMethods.rebase ? "" : i18n.t("sourceControl:topBarOpenPR.notAllowed")}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div
                {...stylex.props(openPrStyles.divider)}
                aria-hidden="true"
              />
              <p className={sx(openPrStyles.settingHint)}>
                {mergeDialogHeadOid
                  ? i18n.t("sourceControl:topBarOpenPR.mergesOnlyIfThePRHeadIs", { value1: mergeDialogHeadOid.slice(0, 7) })
                  : i18n.t("sourceControl:topBarOpenPR.headCommitUnknownTheMergeWillNot")}
              </p>
            </div>

            {mergeDialogError ? (
              <InlineNoticeBanner
                notice={{
                  tone: "danger",
                  title: i18n.t("sourceControl:topBarOpenPR.mergeFailed"),
                  description: mergeDialogError,
                }}
              />
            ) : null}
          </div>

          <DialogFooter className={sx(openPrStyles.dialogFooter)}>
            <Button
              type="button"
              variant="outline"
              onClick={() => setMergeDialogOpen(false)}
            >
              {i18n.t("sourceControl:topBarOpenPR.cancel")}
            </Button>
            <Button
              type="button"
              onClick={() => void handleConfirmMerge()}
              disabled={mergeDialogLoading}
            >
              {i18n.t("sourceControl:topBarOpenPR.mergePR")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ContinueWorkspaceDialog
        open={continueDialogOpen}
        sourceBranch={currentBranch}
        sourceWorkspaceName={currentBranch}
        baseBranch={continueBaseBranch}
        cwd={workspaceCwd}
        defaultBranch={defaultBaseBranch}
        prTitle={prInfo?.pr?.title}
        onOpenChange={setContinueDialogOpen}
        onContinue={handleContinueWorkspace}
      />

      <PrContextDialog
        open={prContextDialogOpen}
        onOpenChange={setPrContextDialogOpen}
        prUrl={prInfo?.pr?.url ?? null}
        cwd={workspaceCwd}
        taskId={activeTask?.id ?? null}
      />
    </>
  );
}
