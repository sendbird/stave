import { FeatureEnableHint } from "./FeatureEnableHint";
import { i18n, useTranslation } from "@/i18n";
import { PromptInput } from "@/components/ai-elements";
import { ComposerContextDock } from "@/components/session/ComposerContextDock";
import { useComposerRunAccountPool } from "./use-run-account-pool";
import { useRunStartDraft } from "@/components/agent-runs/RunContract";
import { ComposerWorkspaceBar } from "@/components/session/composer-workspace-bar";
import { MacroControl } from "@/components/session/MacroControl";
import { MacroQuickPicks } from "@/components/session/MacroQuickPicks";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type ModelSelectorOption } from "@/components/ai-elements/model-selector";
import {
  useComposerApprovalShortcuts,
  useComposerEffortShortcut,
} from "./use-composer-window-shortcuts";
import type { LocalChangeReviewRequest } from "@/components/ai-elements/local-change-review-dialog";
import type { PromptInputProviderModeStatus } from "@/components/ai-elements/prompt-input-provider-mode";
import {
  COMPOSER_CONTROL_BUTTON,
  COMPOSER_CONTROL_GROUP,
  COMPOSER_CONTROL_GROUP_MENU,
  COMPOSER_CONTROL_GROUP_PRIMARY,
  ComposerControlLabel,
  composerControlAttributes,
} from "@/components/ai-elements/composer-control-density";
import { useComposerFrameFits } from "@/hooks/use-composer-frame-fits";
import {
  buildModelPickerAgents,
  useTaskAgentChoice,
} from "@/components/ai-elements/prompt-input-agent-control";
import type { PromptInputRuntimeStatusItem } from "@/components/ai-elements/prompt-input-runtime-bar";
import {
  CompareRunPrepareDialog,
  type CompareRunPreparation,
} from "@/components/compare/CompareRunPrepareDialog";
import { CompareRunHistoryDialog } from "@/components/compare/CompareRunHistoryDialog";
import { SecretBindingControl } from "@/components/session/SecretBindingControl";
import {
  consumeComparePreparationRequest,
  subscribeComparePreparationRequest,
} from "@/components/compare/compare-prepare-request";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  toast,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui";
import { PromptEnhancementDiffAnchor, type PromptEnhancementResult } from "@/components/session/prompt-enhancement-diff";
import {
  ChevronDown,
  History,
  SplitSquareHorizontal,
} from "lucide-react";
import { listCompareRunHistoryEntries } from "@/lib/compare-run-history";
import {
  type CommandPaletteItem,
  type CommandPaletteProviderNote,
} from "@/lib/commands";
import {
  type ProviderModePresetDefinition,
  type ProviderModePresetId,
} from "@/lib/providers/provider-mode-presets";
import type { ProviderId } from "@/lib/providers/provider.types";
import {
  providerSupportsMidTurnSteering,
} from "@/lib/providers/model-catalog";
import { type ModelShortcutEffort } from "@/lib/providers/model-shortcuts";
import { resolveProviderTurnDisplayState } from "@/lib/providers/turn-status";
import type { SkillCatalogEntry } from "@/lib/skills/types";
import {
  cx,
  sx,
} from "@/components/aui/utils/stylex";
import { chatInputStyles } from "./chat-input.styles";
import { resolveQueuePause } from "@/store/task-work-pause";
import { useTaskContextMentions } from "./use-task-context-mentions";
import { useDocumentContextMentions } from "./use-document-context-mentions";
import { useAppStore } from "@/store/app.store";
import { askAsideFromComposer } from "@/store/side-chat-store";
import { getImageAttachmentMimeType } from "@/store/prompt-draft-message-content";
import { buildUtilityInferenceContext } from "@/store/provider-runtime-options";
import { resolveActiveTurnProviderId } from "@/store/chat-state-helpers";
import {
  findPendingApprovals,
  findLatestPendingUserInput,
} from "@/store/provider-message.utils";
import {
  resolveLensAnnotationClearTargets,
  shouldIncludeImageAttachmentAsProviderContext,
} from "@/lib/lens/lens-annotation-attachment";
import { buildWorkspaceInformationReferenceOptions } from "@/lib/workspace-information-references";
import {
  reportUtilityInferenceError,
  reportUtilityInferenceOutcome,
} from "@/lib/providers/utility-inference-notice";
import { RenderProfiler } from "@/lib/render-profiler";
import type {
  Attachment,
  PromptDraft,
  PromptDraftRuntimeOverrides,
  TaskControlOwner,
  TaskSourceContext,
} from "@/types/chat";
import { useShallow } from "zustand/react/shallow";
import { buildChatInputGoalStatus } from "./chat-input.runtime";
import { ChatInputApprovalQueue } from "./chat-input-approval-queue";
import { resolveApprovalRequesterName } from "@/lib/approvals/approval-requester";
import { selectApprovalAnswersThroughHost } from "@/store/approval-delivery";
import { resolveShownApproval } from "./composer-approval.utils";
import { AgentRunSignOffSlot } from "@/components/agent-runs/SignOffCard";
import { DelegatedAgentReplySlot } from "@/components/agent-runs/DelegatedAgentReplySlot";
import { ChildRequestSlot } from "./ChildRequestSlot";
import { SecretRequestSlot } from "./SecretRequestSlot";
import { ManagedTaskTakeoverNotice } from "./ManagedTaskTakeoverNotice";
import {
  resolveManagedTaskComposerAccess,
  TaskSourceContextNotice,
} from "./TaskSourceContextNotice";
import {
  createPastedTextFileAccess,
  mergeAttachedFilePaths,
  reconcilePastedTextPaths,
  resolveComposerFileAttachments,
  warnSkippedAttachments,
} from "./chat-input.attachments";
import { ComposerShelf } from "./composer-shelf/ComposerShelf";
import { reorderQueuedTurns } from "./composer-shelf/composer-shelf.utils";
import {
  applyQueuedTurnEdit,
  offerQueuedTurnRemovalUndo,
  removeQueuedTurns,
} from "./composer-shelf/queued-turn-removal";
import type { QueuedTurnMove } from "./composer-shelf/ShelfQueue";
import { useComposerShelfQueue } from "./composer-shelf/use-composer-shelf-queue";
import {
  buildApprovalGuidancePrompt,
  canApplyPromptEnhancementResult,
  EMPTY_MESSAGES,
  EMPTY_PROMPT_DRAFT,
  getLatestPromptSuggestions,
  getLatestUserPromptMessage,
  getPromptHistoryEntries,
  isStaleActiveTurnDraft,
} from "./chat-input.utils";
import { resolveComposerApprovalRedirectMode } from "./approval-redirect-submit";
import {
  sendComposerSubmission,
  trackSubmittedDraft,
} from "./composer-submission";
import {
  buildPromptEnhancementHistory,
  buildPromptEnhancementWorkspaceSummary,
  recordPromptEnhancementExemplar,
  selectPromptEnhancementExemplars,
  type PromptEnhancementDepth,
  type PromptEnhancementExemplar,
} from "@/lib/providers/prompt-enhancement-context";

const PROMPT_DRAFT_SAVE_DELAY_MS = 1200;

/** A task's stored draft, wherever its workspace's session lives now. */
function readTaskPromptDraft(taskId: string) {
  const state = useAppStore.getState();
  const workspaceId = state.taskWorkspaceIdById[taskId] ?? state.activeWorkspaceId;
  return workspaceId && workspaceId !== state.activeWorkspaceId
    ? state.workspaceRuntimeCacheById[workspaceId]?.promptDraftByTask[taskId]
    : state.promptDraftByTask[taskId];
}
const PROMPT_DRAFT_IDLE_TIMEOUT_MS = 750;
interface ChatInputComposerProps {
  isEmpty: boolean;
  activeTaskId: string;
  windowShortcutsEnabled: boolean;
  activeProvider: ModelSelectorOption["providerId"];
  workspaceCwd?: string;
  providerSelectionTarget: string;
  isTurnActive: boolean;
  managedTaskOwner: TaskControlOwner | null;
  sourceContexts: readonly TaskSourceContext[];
  currentPrUrl: string | null;
  currentPrHeadSha: string | null;
  onRemoveSourceContext: (sourceId: string) => void;
  onClearSourceContexts: () => void;
  onRefreshPrContext: () => void;
  canTakeOverManagedTask: boolean;
  onTakeOverManagedTask: () => void;
  selectedModelOption: ModelSelectorOption;
  /** The model picker's rows: every runtime's own models and every API connection's. */
  modelOptions: ModelSelectorOption[];
  /**
   * Only the models of each runtime's selected account. Agent choice and the
   * queue resolve models here, so they never pick a row on another account.
   */
  accountModelOptions?: ModelSelectorOption[];
  modelCatalogs?: Partial<
    Record<
      ModelSelectorOption["providerId"],
      {
        status: "idle" | "loading" | "ready" | "error";
        detail?: string;
        isDynamic?: boolean;
      }
    >
  >;
  onRefreshModelCatalogs?: () => void;
  modelShortcutKeys: readonly string[];
  modelShortcutEfforts: readonly ModelShortcutEffort[];
  commandPaletteItems: readonly CommandPaletteItem[];
  commandPaletteProviderNote?: CommandPaletteProviderNote;
  skillsEnabled: boolean;
  skillsAutoSuggest: boolean;
  skillPaletteItems: readonly SkillCatalogEntry[];
  providerModeStatus?: PromptInputProviderModeStatus | null;
  providerModePresets: readonly ProviderModePresetDefinition[];
  activeProviderModePresetId: ProviderModePresetId | null;
  goalStatus: ReturnType<typeof buildChatInputGoalStatus>;
  runtimeStatusItems: readonly PromptInputRuntimeStatusItem[];
  effortLabel?: string;
  effortValue?: string;
  fastMode?: boolean;
  onFastModeChange?: (enabled: boolean) => void;
  thinkingMode?: "adaptive" | "enabled" | "disabled";
  onThinkingModeChange?: (value: "adaptive" | "enabled" | "disabled") => void;
  onProviderModeSelect?: (presetId: ProviderModePresetId) => void;
  onModelSelect: (args: {
    selection: ModelSelectorOption;
    effort?: Exclude<ModelShortcutEffort, "">;
    fastMode?: boolean;
  }) => void;
  reviewModelOptions: readonly ModelSelectorOption[];
  preferredReviewModelKey?: string;
  onLocalChangeReview: (
    request: LocalChangeReviewRequest,
  ) => boolean | Promise<boolean>;
}

export function ChatInputComposer(args: ChatInputComposerProps) {
  const runAccountPool = useComposerRunAccountPool(args.activeTaskId, args.activeProvider);
  useTranslation();
  const [focusNonce, setFocusNonce] = useState(0);
  const [guidanceFocusNonce, setGuidanceFocusNonce] = useState(0);
  const pendingSteerTaskIdsRef = useRef(new Set<string>());
  const [, setPendingSteerRevision] = useState(0);
  const [
    promptDraft,
    promptFocusNonce,
    promptCommentShortcut,
    steerQueueEnterAction,
    midTurnSteeringEnabled,
    clearPromptDraft,
    updatePromptDraft,
    sendUserMessage,
    openFileFromTree,
    abortTaskTurn,
    resolveApproval,
    resolveUserInput,
    updateSettings,
    lensVisualCommentScreenshotsAsImageContext,
    workspaceInformation,
    composerControlPlacements,
    composerLayout,
    macros,
    applyMacroToDraft,
  ] = useAppStore(
    useShallow(
      (state) =>
        [
          state.promptDraftByTask[args.providerSelectionTarget] ??
            EMPTY_PROMPT_DRAFT,
          state.promptFocusNonce,
          state.settings.promptCommentShortcut,
          state.settings.steerQueueEnterAction,
          state.settings.midTurnSteeringEnabled,
          state.clearPromptDraft,
          state.updatePromptDraft,
          state.sendUserMessage,
          state.openFileFromTree,
          state.abortTaskTurn,
          state.resolveApproval,
          state.resolveUserInput,
          state.updateSettings,
          state.settings.lensVisualCommentScreenshotsAsImageContext,
          state.workspaceInformation,
          state.settings.composerControlPlacements,
          state.settings.composerLayout,
          state.settings.macros,
          state.applyMacroToDraft,
        ] as const,
    ),
  );

  // `framed` is a preference, not a guarantee: the frame pays for its two
  // wings out of the composer measure, so a squeezed column (sidebar open,
  // information panel open, small window) renders the classic stack instead.
  const { ref: composerMeasureRef, fits: composerFrameFits } =
    useComposerFrameFits();
  const useFramedComposer = composerLayout === "framed" && composerFrameFits;
  const [pendingUserInputMessageId, pendingUserInputPart] = useAppStore(
    useShallow((state) => {
      const messages =
        state.messagesByTask[args.activeTaskId] ?? EMPTY_MESSAGES;
      // Scan every message (like pending approvals) instead of only the last
      // one, so a pending AskUserQuestion card stays visible even if another
      // part or message lands after the user_input part.
      const pending = findLatestPendingUserInput({ messages });
      return [pending?.messageId ?? null, pending?.part ?? null] as const;
    }),
  );
  const pendingUserInput = useMemo(() => {
    if (!pendingUserInputMessageId || !pendingUserInputPart) {
      return null;
    }
    return {
      messageId: pendingUserInputMessageId,
      part: pendingUserInputPart,
    };
  }, [pendingUserInputMessageId, pendingUserInputPart]);
  const activeTaskMessages = useAppStore(
    (state) => state.messagesByTask[args.activeTaskId] ?? EMPTY_MESSAGES,
  );
  const activeTurnId = useAppStore(
    (state) => state.activeTurnIdsByTask[args.activeTaskId] ?? null,
  );
  const providerTurnActivity = useAppStore(
    (state) => state.providerTurnActivityByTask[args.activeTaskId] ?? null,
  );
  function handleApplyMacro(request: {
    macroId: string;
    draftText: string;
    tokenMatch?: { start: number; end: number };
  }) {
    const result = applyMacroToDraft({
      taskId: args.providerSelectionTarget,
      macroId: request.macroId,
      draftText: request.draftText,
      tokenMatch: request.tokenMatch,
    });
    if (!result.ok || result.text == null) {
      return null;
    }
    adoptPromptDraftText({
      taskId: args.providerSelectionTarget,
      text: result.text,
    });
    if (result.instantRun) {
      void submitInstantMacro({
        text: result.text,
        providerOverride: result.providerOverride,
        runtimeOverrides: result.runtimeOverrides,
      });
    }
    return {
      text: result.text,
      caretIndex: result.caretIndex ?? result.text.length,
      instantRun: result.instantRun === true,
    };
  }

  async function submitInstantMacro(request: {
    text: string;
    providerOverride?: ProviderId;
    runtimeOverrides?: PromptDraftRuntimeOverrides;
  }) {
    const text = request.text.trim();
    if (!text) {
      return;
    }
    cancelPendingDraftSave();
    useAppStore.getState().requestTaskScrollToLatest({
      taskId: args.activeTaskId,
    });
    const sendResult = await sendUserMessage({
      taskId: args.activeTaskId,
      content: text,
      turnOrigin: "conversation",
      providerOverride: request.providerOverride,
      runtimeOverrides: request.runtimeOverrides,
    });
    if (
      sendResult.status === "started" || sendResult.status === "run-started" ||
      sendResult.status === "queued" ||
      sendResult.status === "steered"
    ) {
      adoptPromptDraftText({
        taskId: args.providerSelectionTarget,
        text: "",
      });
      return;
    }
    if (sendResult.status === "blocked") {
      toast.warning(i18n.t("session:chatInputComposer.submitInstantMacro"), {
        description:
          i18n.t("session:chatInputComposer.description"),
      });
    }
  }
  const pendingApprovals = useMemo(
    () =>
      findPendingApprovals({ messages: activeTaskMessages }).map((item) => {
        if (!item.part.ownerAgentId) return item;
        const requestedBy = resolveApprovalRequesterName({
          parts: activeTaskMessages.find((message) => message.id === item.messageId)?.parts,
          ownerAgentId: item.part.ownerAgentId,
        });
        return requestedBy ? { ...item, requestedBy } : item;
      }),
    [activeTaskMessages],
  );
  const approvalsAnswerThroughHost = useAppStore((state) =>
    selectApprovalAnswersThroughHost(state, args.activeTaskId),
  );
  // The row's step names a request, so Enter and Tab answer the one it shows.
  const [shownApprovalRequestId, setShownApprovalRequestId] = useState<string | null>(null);
  const pendingApproval = resolveShownApproval(pendingApprovals, shownApprovalRequestId)?.item ?? null;
  const queuedNextTurn = promptDraft.queuedNextTurn ?? null;
  const queuedTurns = promptDraft.queuedTurns ?? [];
  const usageLimitPause = useAppStore(
    (state) => state.usageLimitPauseByTask[args.activeTaskId],
  );
  const restoredQueueReleased = useAppStore(
    (state) => state.restoredQueueReleasedByTask[args.activeTaskId],
  );
  const resumePausedTaskWork = useAppStore(
    (state) => state.resumePausedTaskWork,
  );
  const promptBatch = promptDraft.promptBatch ?? [];
  const latestUserPromptMessage = useMemo(
    () => getLatestUserPromptMessage(activeTaskMessages),
    [activeTaskMessages],
  );
  const isInputBlocked = pendingApproval != null || (pendingUserInput != null && pendingUserInput.part.delivery !== "async");
  // The selector lists Models and Agents. A model is Chat and releases the
  // task's agent; an agent is Agent mode and picks its own model. A task that
  // runs as an agent calls other agents (its subagents) itself.
  const agentChoice = useTaskAgentChoice({
    taskId: args.activeTaskId,
    selectedModel: args.selectedModelOption,
    modelOptions: args.accountModelOptions ?? args.modelOptions,
    onModelSelect: (selectionArgs) => {
      commitCurrentDraftText();
      args.onModelSelect(selectionArgs);
    },
  });
  const modelPickerAgents = buildModelPickerAgents(agentChoice, {
    locked: isInputBlocked || args.isTurnActive,
  });
  const isSteerSubmitting = pendingSteerTaskIdsRef.current.has(
    args.providerSelectionTarget,
  );

  function setSteerSubmissionPending(taskId: string, pending: boolean) {
    if (pending) {
      pendingSteerTaskIdsRef.current.add(taskId);
    } else {
      pendingSteerTaskIdsRef.current.delete(taskId);
    }
    setPendingSteerRevision((revision) => revision + 1);
  }

  const compareRunsById = useAppStore((state) => state.compareRunsById);
  const compareRunHistoryEntries = useMemo(
    () => listCompareRunHistoryEntries({ runsById: compareRunsById }),
    [compareRunsById],
  );
  const recentCompareRuns = useMemo(
    () => compareRunHistoryEntries.slice(0, 8),
    [compareRunHistoryEntries],
  );
  const providerTurnDisplayState = useMemo(
    () =>
      resolveProviderTurnDisplayState({
        activeTurnId,
        activity: providerTurnActivity,
      }),
    [activeTurnId, providerTurnActivity],
  );
  // Whether Enter/Tab should offer the explicit steer-or-queue choice for the
  // currently active turn (Codex CLI-style dedicated keys — no fallback
  // between them, see `sendUserMessage`'s `submitIntent`). Which key does
  // which is user-configurable via `settings.steerQueueEnterAction`
  // (defaults to Enter=queue, Tab=steer). Mid-turn steering itself must be
  // turned on via `settings.midTurnSteeringEnabled` (Settings → Chat →
  // Active Turn) — otherwise the option is hidden entirely rather than offered
  // and then rejected by the main process. Requires plain text only;
  // attachments always fall back to queue-only mode.
  const canSteerActiveTurn =
    midTurnSteeringEnabled &&
    providerSupportsMidTurnSteering({ providerId: args.activeProvider }) &&
    (promptDraft.attachments?.length ?? 0) === 0 &&
    (promptDraft.attachedFilePaths?.length ?? 0) === 0;
  // Whether a staged queue item may be promoted into the turn that is already
  // running, instead of waiting for that turn to finish. Deliberately
  // independent of what is typed in the composer — only the queued item's own
  // payload gets steered, so the composer's attachments are irrelevant here.
  // Per-item attachments still block steering and are checked on each chip.
  // Capability comes from the provider serving the RUNNING turn (resolved the
  // same way the store resolves it), not from the model selector, which the
  // user may switch mid-turn without retargeting that turn.
  const canSteerRunningTurnProvider =
    args.isTurnActive &&
    providerTurnDisplayState !== "stalled" &&
    !!activeTurnId &&
    providerSupportsMidTurnSteering({
      providerId: resolveActiveTurnProviderId({
        activeTurnId,
        activity: providerTurnActivity ?? undefined,
        fallbackProviderId: args.activeProvider,
        messages: activeTaskMessages,
      }),
    });
  const approvalRedirectMode = resolveComposerApprovalRedirectMode({
    pendingApprovals,
    pendingUserInput,
    isTurnActive: args.isTurnActive,
    canSteerRunningTurnProvider,
    promptDraft,
  });
  const managedTaskComposerAccess = resolveManagedTaskComposerAccess({
    managedTaskOwner: args.managedTaskOwner,
    isTurnActive: args.isTurnActive && providerTurnDisplayState !== "stalled",
    canSteerActiveTurn,
  });
  const promptHistoryEntries = useMemo(
    () => getPromptHistoryEntries(activeTaskMessages),
    [activeTaskMessages],
  );
  const promptSuggestions = useMemo(
    () =>
      args.isTurnActive || isInputBlocked
        ? []
        : getLatestPromptSuggestions(activeTaskMessages),
    [activeTaskMessages, args.isTurnActive, isInputBlocked],
  );
  const workspaceInformationReferenceOptions = useMemo(
    () => buildWorkspaceInformationReferenceOptions(workspaceInformation),
    [workspaceInformation],
  );
  const taskMentions = useTaskContextMentions({ taskId: args.activeTaskId, attachments: promptDraft.attachments, onAttachmentsChange: (attachments) => updateNonTextPromptDraft({ attachments }) });
  const documentMentions = useDocumentContextMentions({ taskId: args.activeTaskId, attachments: promptDraft.attachments, onAttachmentsChange: (attachments) => updateNonTextPromptDraft({ attachments }) });
  const [draftText, setDraftText] = useState(promptDraft.text);
  const [comparePrepareOpen, setComparePrepareOpen] = useState(false);
  const [compareHistoryOpen, setCompareHistoryOpen] = useState(false);
  const [compareStarting, setCompareStarting] = useState(false);
  const [promptEnhancementPending, setPromptEnhancementPending] =
    useState(false);
  const [promptEnhancementRevealing, setPromptEnhancementRevealing] =
    useState(false);
  const [promptEnhancementRevealVersion, setPromptEnhancementRevealVersion] =
    useState(0);
  // The draft the rewrite replaced. The composer diffs the enhanced prompt
  // against it so the reveal can highlight what actually changed.
  const [promptEnhancementSourceText, setPromptEnhancementSourceText] =
    useState("");
  const promptEnhancementRequestRef = useRef(0);
  const promptEnhancementPendingRef = useRef(false);
  const promptEnhancementRevealingRef = useRef(false);
  const promptEnhancementResultRef = useRef<PromptEnhancementResult | null>(null);
  // The rewrite "View changes" is showing, over the composer.
  const [promptEnhancementDiff, setPromptEnhancementDiff] = useState<PromptEnhancementResult | null>(null);
  const draftTextRef = useRef(promptDraft.text);
  const syncedDraftRef = useRef({
    taskId: args.providerSelectionTarget,
    text: promptDraft.text,
  });
  const draftSaveTimerRef = useRef<number | null>(null);
  const draftSaveIdleRef = useRef<number | null>(null);
  const staleDraftResetTurnKeyRef = useRef<string | null>(null);
  // Global focus requests (e.g. app-wide "focus prompt" shortcuts) target
  // the store's ACTIVE task by design; an unfocused split panel must not
  // steal focus. The ref keeps task switches from replaying an old nonce.
  const lastHandledPromptFocusNonceRef = useRef(0);
  useEffect(() => {
    if (promptFocusNonce === lastHandledPromptFocusNonceRef.current) return;
    lastHandledPromptFocusNonceRef.current = promptFocusNonce;
    if (useAppStore.getState().activeTaskId !== args.activeTaskId) return;
    setFocusNonce((current) => current + 1);
  }, [args.activeTaskId, promptFocusNonce]);

  function cancelPendingDraftSave() {
    if (draftSaveTimerRef.current === null) {
      if (draftSaveIdleRef.current !== null && "cancelIdleCallback" in window) {
        window.cancelIdleCallback(draftSaveIdleRef.current);
        draftSaveIdleRef.current = null;
      }
      return;
    }
    window.clearTimeout(draftSaveTimerRef.current);
    draftSaveTimerRef.current = null;
    if (draftSaveIdleRef.current !== null && "cancelIdleCallback" in window) {
      window.cancelIdleCallback(draftSaveIdleRef.current);
      draftSaveIdleRef.current = null;
    }
  }

  function adoptPromptDraftText(nextDraft: { taskId: string; text: string }) {
    syncedDraftRef.current = nextDraft;
    draftTextRef.current = nextDraft.text;
    setDraftText(nextDraft.text);
  }

  function commitPromptDraftText(nextDraft: { taskId: string; text: string }) {
    cancelPendingDraftSave();
    const store = useAppStore.getState();
    const currentText = store.promptDraftByTask[nextDraft.taskId]?.text ?? "";
    if (currentText !== nextDraft.text) {
      store.updatePromptDraft({
        taskId: nextDraft.taskId,
        patch: { text: nextDraft.text },
      });
    }
    syncedDraftRef.current = nextDraft;
  }

  function commitCurrentDraftText() {
    commitPromptDraftText({
      taskId: syncedDraftRef.current.taskId,
      text: draftTextRef.current,
    });
  }

  async function handleEnhancePrompt() {
    const sourceText = draftTextRef.current;
    if (
      !sourceText.trim() ||
      promptEnhancementPendingRef.current ||
      promptEnhancementRevealingRef.current
    ) {
      return;
    }
    const enhancePrompt = window.api?.provider?.enhancePrompt;
    if (!enhancePrompt) {
      reportUtilityInferenceError({
        feature: "prompt-enhancement",
        error: i18n.t("session:chatInputComposer.extraCopy87"),
      });
      return;
    }

    const targetTaskId = args.providerSelectionTarget;
    const requestId = ++promptEnhancementRequestRef.current;
    promptEnhancementPendingRef.current = true;
    setPromptEnhancementPending(true);
    commitCurrentDraftText();

    try {
      // Reference material is attached only when it exists, so an empty
      // workspace pays for nothing beyond the draft.
      const storeState = useAppStore.getState();
      const history = buildPromptEnhancementHistory(
        storeState.messagesByTask[args.activeTaskId],
      );
      const workspaceSummary = buildPromptEnhancementWorkspaceSummary(
        storeState.workspaceInformation,
      );
      const styleProfile =
        storeState.settings.promptEnhancementStyleProfile.trim() || undefined;
      const depth = storeState.settings.promptEnhancementDepth;
      const exemplars = storeState.settings.promptEnhancementLearnFromEdits
        ? selectPromptEnhancementExemplars(
            storeState.settings.promptEnhancementExemplars,
            depth,
          )
        : undefined;
      const result = await enhancePrompt({
        ...buildUtilityInferenceContext({
          cwd: args.workspaceCwd,
          provider: args.activeProvider,
          model: args.selectedModelOption.model,
          settings: storeState.settings,
        }),
        prompt: sourceText,
        depth,
        ...(history ? { history } : {}),
        ...(workspaceSummary ? { workspaceSummary } : {}),
        ...(styleProfile ? { styleProfile } : {}),
        ...(exemplars ? { exemplars } : {}),
      });
      if (promptEnhancementRequestRef.current !== requestId) {
        return;
      }
      reportUtilityInferenceOutcome({
        feature: "prompt-enhancement",
        ok: result.ok,
        utility: result.utility,
      });
      if (!result.ok || !result.prompt) {
        return;
      }
      if (
        !canApplyPromptEnhancementResult({
          sourceTaskId: targetTaskId,
          currentTaskId: syncedDraftRef.current.taskId,
          sourceText,
          currentText: draftTextRef.current,
        })
      ) {
        toast.info(i18n.t("session:chatInputComposer.handleEnhancePrompt"), {
          description: i18n.t("session:chatInputComposer.description2"),
        });
        return;
      }

      const enhancedPrompt = result.prompt.trim();
      if (enhancedPrompt === sourceText.trim()) {
        toast.info(i18n.t("session:chatInputComposer.handleEnhancePrompt2"));
        setFocusNonce((current) => current + 1);
        return;
      }

      adoptPromptDraftText({ taskId: targetTaskId, text: enhancedPrompt });
      commitPromptDraftText({ taskId: targetTaskId, text: enhancedPrompt });
      promptEnhancementResultRef.current = {
        targetTaskId,
        sourceText,
        enhancedPrompt,
        depth,
      };
      promptEnhancementRevealingRef.current = true;
      setPromptEnhancementSourceText(sourceText);
      setPromptEnhancementRevealing(true);
      setPromptEnhancementRevealVersion((current) => current + 1);
    } catch (error) {
      if (promptEnhancementRequestRef.current === requestId) {
        reportUtilityInferenceError({
          feature: "prompt-enhancement",
          error,
        });
      }
    } finally {
      if (promptEnhancementRequestRef.current === requestId) {
        promptEnhancementPendingRef.current = false;
        setPromptEnhancementPending(false);
      }
    }
  }

  function handlePromptEnhancementRevealComplete() {
    const enhancementResult = promptEnhancementResultRef.current;
    if (!enhancementResult || !promptEnhancementRevealingRef.current) {
      return;
    }

    promptEnhancementResultRef.current = null;
    promptEnhancementRevealingRef.current = false;
    setPromptEnhancementRevealing(false);
    if (
      syncedDraftRef.current.taskId !== enhancementResult.targetTaskId ||
      draftTextRef.current !== enhancementResult.enhancedPrompt
    ) {
      return;
    }

    setFocusNonce((current) => current + 1);
    recordPromptEnhancementOutcome({
      source: enhancementResult.sourceText,
      enhanced: enhancementResult.enhancedPrompt,
      outcome: "kept",
      depth: enhancementResult.depth,
    });
    toast.success(i18n.t("session:chatInputComposer.handlePromptEnhancementRevealComplete"), {
      secondaryAction: {
        label: i18n.t("session:chatInputComposer.viewEnhancementChanges"),
        onClick: () =>
          isPromptEnhancementCurrent(enhancementResult)
            ? setPromptEnhancementDiff(enhancementResult)
            : toast.info(i18n.t("session:chatInputComposer.enhancementChangesUnavailable")),
      },
      action: {
        label: i18n.t("session:chatInputComposer.label"),
        onClick: () => revertPromptEnhancement(enhancementResult),
      },
    });
  }

  /** The draft still is this rewrite, in the task it was made for. */
  const isPromptEnhancementCurrent = (result: PromptEnhancementResult) =>
    syncedDraftRef.current.taskId === result.targetTaskId && draftTextRef.current === result.enhancedPrompt;

  /** Undo or Revert: put the draft back and remember the rewrite was refused. */
  function revertPromptEnhancement(result: PromptEnhancementResult) {
    setPromptEnhancementDiff(null);
    if (!isPromptEnhancementCurrent(result)) return;
    adoptPromptDraftText({ taskId: result.targetTaskId, text: result.sourceText });
    commitPromptDraftText({ taskId: result.targetTaskId, text: result.sourceText });
    recordPromptEnhancementOutcome({ source: result.sourceText, enhanced: result.enhancedPrompt, outcome: "undone", depth: result.depth });
    setFocusNonce((current) => current + 1);
  }

  /**
   * Taste memory for Enhance. A kept rewrite is a positive example, an undone
   * one a negative example; the same source keeps only its latest outcome.
   */
  function recordPromptEnhancementOutcome(entry: {
    source: string;
    enhanced: string;
    outcome: PromptEnhancementExemplar["outcome"];
    depth: PromptEnhancementDepth;
  }) {
    const store = useAppStore.getState();
    if (!store.settings.promptEnhancementLearnFromEdits) {
      return;
    }
    store.updateSettings({
      patch: {
        promptEnhancementExemplars: recordPromptEnhancementExemplar(
          store.settings.promptEnhancementExemplars,
          entry,
        ),
      },
    });
  }

  function handleOpenComparePreparation() {
    commitCurrentDraftText();
    setComparePrepareOpen(true);
  }

  useEffect(() => {
    const handlePrepareCompare = () => {
      const request = consumeComparePreparationRequest(args.activeTaskId);
      if (!request) {
        return;
      }
      const store = useAppStore.getState();
      if (store.activeTaskId !== args.activeTaskId) {
        return;
      }

      const taskId = args.providerSelectionTarget;
      const text = draftTextRef.current;
      if (store.promptDraftByTask[taskId]?.text !== text) {
        store.updatePromptDraft({
          taskId,
          patch: { text },
        });
      }
      syncedDraftRef.current = { taskId, text };
      setComparePrepareOpen(true);
    };

    const unsubscribe =
      subscribeComparePreparationRequest(handlePrepareCompare);
    handlePrepareCompare();
    return unsubscribe;
  }, [args.activeTaskId, args.providerSelectionTarget]);

  async function handleStartCompareRun(preparation: CompareRunPreparation) {
    setCompareStarting(true);
    try {
      const result = await useAppStore.getState().startCompareRun(preparation);
      if (!result.ok) {
        toast.error(i18n.t("session:chatInputComposer.handleStartCompareRun"), {
          description: result.message,
        });
        return;
      }
      setComparePrepareOpen(false);
      toast.success(i18n.t("session:chatInputComposer.handleStartCompareRun2"), {
        description:
          i18n.t("session:chatInputComposer.description3"),
      });
    } catch (error) {
      toast.error(i18n.t("session:chatInputComposer.handleStartCompareRun3"), {
        description:
          error instanceof Error ? error.message : i18n.t("session:chatInputComposer.description4"),
      });
    } finally {
      setCompareStarting(false);
    }
  }

  function clearLensAnnotationsOnMessageSubmit(taskId: string) {
    const store = useAppStore.getState();
    const workspaceId =
      store.taskWorkspaceIdById[taskId] ?? store.activeWorkspaceId;
    const attachments = store.promptDraftByTask[taskId]?.attachments ?? [];
    for (const target of resolveLensAnnotationClearTargets({
      attachments,
      fallbackWorkspaceId: workspaceId ?? undefined,
    })) {
      void window.api?.lens?.clearAnnotations?.(target);
    }
  }

  function stageApprovalGuidance(guidanceArgs: {
    toolName: string;
    description: string;
    guidance: string;
  }) {
    const nextText = buildApprovalGuidancePrompt({
      currentDraft: draftTextRef.current,
      toolName: guidanceArgs.toolName,
      description: guidanceArgs.description,
      guidance: guidanceArgs.guidance,
    });
    adoptPromptDraftText({
      taskId: args.providerSelectionTarget,
      text: nextText,
    });
    commitPromptDraftText({
      taskId: args.providerSelectionTarget,
      text: nextText,
    });
    setFocusNonce((current) => current + 1);
    toast.message(i18n.t("session:chatInputComposer.stageApprovalGuidance"), {
      description:
        i18n.t("session:chatInputComposer.description5"),
    });
  }

  function updateNonTextPromptDraft(patch: Partial<PromptDraft>) {
    commitCurrentDraftText();
    updatePromptDraft({
      taskId: args.providerSelectionTarget,
      patch,
    });
  }

  function createDraftItemId(prefix: string) {
    return typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function stagePromptBatchItem() {
    const content = draftTextRef.current.trim();
    if (!content) {
      return;
    }
    cancelPendingDraftSave();
    updatePromptDraft({
      taskId: args.providerSelectionTarget,
      patch: {
        text: "",
        attachedFilePaths: [],
        attachments: [],
        promptBatch: [
          ...promptBatch,
          {
            id: createDraftItemId("batch"),
            createdAt: new Date().toISOString(),
            content,
            attachedFilePaths: promptDraft.attachedFilePaths,
            attachments: promptDraft.attachments,
          },
        ],
      },
    });
    adoptPromptDraftText({
      taskId: args.providerSelectionTarget,
      text: "",
    });
  }

  function removePromptBatchItem(itemId: string) {
    updateNonTextPromptDraft({
      promptBatch: promptBatch.filter((item) => item.id !== itemId),
    });
  }

  // Save and Enter in the queue editor both land here, so an edit that would
  // leave the message empty is refused once, for both.
  function updateQueuedTurn(edit: { itemId: string; content: string }) {
    const current = readTaskPromptDraft(args.providerSelectionTarget)?.queuedTurns ?? [];
    const next = applyQueuedTurnEdit(current, edit);
    if (!next) {
      return false;
    }
    updateNonTextPromptDraft({ queuedTurns: next });
    return true;
  }

  // Removes from what is queued now, read from the store, and offers Undo for
  // what was removed. Undo writes back into the same task's queue as it is
  // then, so messages queued or sent meanwhile are kept as they are.
  function removeQueuedTurnsWithUndo(itemIds: readonly string[] | "all") {
    const taskId = args.providerSelectionTarget;
    const store = useAppStore.getState();
    const draft = readTaskPromptDraft(taskId);
    const { next, removed } = removeQueuedTurns({
      queuedTurns: draft?.queuedTurns ?? [],
      itemIds,
      isClaimed: (queuedTurnId) =>
        store.isQueuedTurnSendClaimed({ taskId, queuedTurnId }),
    });
    if (itemIds === "all") {
      cancelPendingDraftSave();
      updatePromptDraft({
        taskId,
        patch: { queuedNextTurn: undefined, queuedTurns: next.length > 0 ? next : undefined },
      });
    } else {
      updateNonTextPromptDraft({ queuedTurns: next });
    }
    offerQueuedTurnRemovalUndo({
      removed,
      read: () => readTaskPromptDraft(taskId)?.queuedTurns ?? [],
      write: (restored) =>
        useAppStore.getState().updatePromptDraft({ taskId, patch: { queuedTurns: restored } }),
    });
  }

  function removeQueuedTurn(itemId: string) {
    removeQueuedTurnsWithUndo([itemId]);
  }

  // Reorders what is queued now, read from the store, so a dispatch that
  // landed mid-drag is never written back.
  function reorderQueuedTurn(move: QueuedTurnMove) {
    const current =
      useAppStore.getState().promptDraftByTask[args.providerSelectionTarget]
        ?.queuedTurns ?? [];
    const next = reorderQueuedTurns(current, move);
    if (next !== current) {
      updateNonTextPromptDraft({ queuedTurns: [...next] });
    }
  }

  // Manually dispatch one staged queued turn while no turn is running (e.g.
  // after the user interrupted the run that would have auto-dispatched it).
  // The composer draft stays untouched; only the item leaves the queue.
  async function sendQueuedTurnNow(itemId: string) {
    const item = queuedTurns.find((queuedItem) => queuedItem.id === itemId);
    if (!item) {
      return;
    }
    useAppStore.getState().requestTaskScrollToLatest({
      taskId: args.activeTaskId,
    });
    const result = await sendUserMessage({
      taskId: args.activeTaskId,
      content: item.content,
      turnOrigin: "conversation",
      queuedTurnId: itemId,
    });
    if (result.status === "blocked") {
      toast.warning(i18n.t("session:chatInputComposer.sendQueuedTurnNow"), {
        description:
          i18n.t("session:chatInputComposer.description6"),
      });
    }
  }

  // Promote one staged queue item into the response that is already running
  // instead of waiting for it to finish. On any failure the store returns
  // before mutating, so the item simply stays queued.
  async function steerQueuedTurnNow(itemId: string) {
    const item = queuedTurns.find((queuedItem) => queuedItem.id === itemId);
    if (!item) {
      return;
    }
    const submissionTaskId = args.providerSelectionTarget;
    if (pendingSteerTaskIdsRef.current.has(submissionTaskId)) {
      return;
    }
    useAppStore.getState().requestTaskScrollToLatest({
      taskId: args.activeTaskId,
    });
    setSteerSubmissionPending(submissionTaskId, true);
    try {
      const result = await sendUserMessage({
        taskId: args.activeTaskId,
        content: item.content,
        turnOrigin: "conversation",
        queuedTurnId: itemId,
        submitIntent: "steer",
      });
      if (result.status === "steer-unavailable") {
        toast.error(i18n.t("session:chatInputComposer.steerQueuedTurnNow"), {
          description: result.message,
        });
      } else if (result.status === "steer-delivery-unknown") {
        toast.warning(i18n.t("session:chatInputComposer.steerQueuedTurnNow2"), {
          description: result.message,
        });
      } else if (result.status === "blocked") {
        toast.warning(i18n.t("session:chatInputComposer.steerQueuedTurnNow3"), {
          description:
            i18n.t("session:chatInputComposer.description7"),
        });
      }
    } finally {
      setSteerSubmissionPending(submissionTaskId, false);
    }
  }

  const composerDisabled =
    isInputBlocked || isSteerSubmitting || managedTaskComposerAccess.disabled;

  useComposerEffortShortcut({
    ...args,
    disabled: composerDisabled,
    agentChoice,
  });
  const queuePause = resolveQueuePause({
    queuedTurns,
    usageLimitPause,
    restoredQueueReleased,
  });
  const shelfQueue = useComposerShelfQueue({
    listId: args.providerSelectionTarget,
    queuedTurns,
    queuedNextTurn,
    submitMode: managedTaskComposerAccess.submitMode,
    disabled: composerDisabled,
    isTurnActive: args.isTurnActive,
    canSteerQueuedTurn: midTurnSteeringEnabled && canSteerRunningTurnProvider,
    selectedModel: args.selectedModelOption,
    modelOptions: args.accountModelOptions ?? args.modelOptions,
    onSteer: (itemId) => void steerQueuedTurnNow(itemId),
    onSend: (itemId) => void sendQueuedTurnNow(itemId),
    onUpdate: updateQueuedTurn,
    onRemove: removeQueuedTurn,
    onReorder: reorderQueuedTurn,
    // The shelf's list id is the task the queue belongs to, captured when the
    // editor opened, so a task switch mid-edit still releases the right hold.
    onEditStart: (itemId, taskId) =>
      useAppStore.getState().holdQueuedTurnForEdit({ taskId, queuedTurnId: itemId }),
    onEditEnd: (itemId, taskId) =>
      useAppStore.getState().releaseQueuedTurnEditHold({ taskId, queuedTurnId: itemId }),
    pause: queuePause,
    onResume: () => void resumePausedTaskWork({ taskId: args.activeTaskId }),
    onClearAll: () => removeQueuedTurnsWithUndo("all"),
  });
  const runStartDraft = useRunStartDraft(draftText, promptDraft);
  const composerShelf = (
    <RenderProfiler id="ComposerShelf">
      <ComposerShelf framed={useFramedComposer} approvalShown={pendingApprovals.length > 0} steering={isSteerSubmitting} queue={shelfQueue} providerId={args.activeProvider} model={args.selectedModelOption.model} autoRouting={Boolean(args.selectedModelOption.isAuto)} {...runStartDraft} />
    </RenderProfiler>
  );

  const filePicker = window.api?.fs?.pickFiles;
  const workspaceRootPath = args.workspaceCwd?.trim() || undefined;
  const attachFilePaths = (filePaths: readonly string[]) => {
    const currentFilePaths =
      useAppStore.getState().promptDraftByTask[args.providerSelectionTarget]
        ?.attachedFilePaths ?? [];
    const nextFilePaths = mergeAttachedFilePaths(currentFilePaths, filePaths);
    if (nextFilePaths.length !== currentFilePaths.length) {
      updateNonTextPromptDraft({ attachedFilePaths: nextFilePaths });
    }
  };
  const handleOpenFileSelector =
    workspaceRootPath && filePicker
      ? async () => {
          const result = await filePicker({ rootPath: workspaceRootPath });
          if (!result.ok) {
            return;
          }
          attachFilePaths(result.filePaths);
          warnSkippedAttachments(result.failures);
        }
      : undefined;
  const handlePasteFiles = workspaceRootPath
    ? async (input: { files: File[] }) => {
        const { filePaths, failures } = await resolveComposerFileAttachments({
          files: input.files,
          rootPath: workspaceRootPath,
          importAttachments: window.api?.fs?.importAttachments,
          getPathForFile: window.api?.fs?.getPathForFile,
        });
        if (filePaths.length === 0 && failures.length === 0) {
          toast.warning(i18n.t("session:chatInputComposer.copy"), { description: i18n.t("session:chatInputComposer.description8") });
          return;
        }

        attachFilePaths(filePaths);
        warnSkippedAttachments(failures);
      }
    : undefined;

  const pastedTextFiles = workspaceRootPath && createPastedTextFileAccess(workspaceRootPath, window.api?.fs);

  function schedulePromptDraftSave(nextDraft: {
    taskId: string;
    text: string;
  }) {
    cancelPendingDraftSave();
    draftSaveTimerRef.current = window.setTimeout(() => {
      draftSaveTimerRef.current = null;
      if ("requestIdleCallback" in window) {
        draftSaveIdleRef.current = window.requestIdleCallback(
          () => {
            draftSaveIdleRef.current = null;
            commitPromptDraftText(nextDraft);
          },
          { timeout: PROMPT_DRAFT_IDLE_TIMEOUT_MS },
        );
        return;
      }
      commitPromptDraftText(nextDraft);
    }, PROMPT_DRAFT_SAVE_DELAY_MS);
  }

  useEffect(() => {
    const syncedDraft = syncedDraftRef.current;
    if (args.providerSelectionTarget !== syncedDraft.taskId) {
      commitPromptDraftText({
        taskId: syncedDraft.taskId,
        text: draftTextRef.current,
      });
      adoptPromptDraftText({
        taskId: args.providerSelectionTarget,
        text: promptDraft.text,
      });
      return;
    }
    if (promptDraft.text !== syncedDraft.text) {
      adoptPromptDraftText({
        taskId: args.providerSelectionTarget,
        text: promptDraft.text,
      });
    }
  }, [args.providerSelectionTarget, promptDraft.text]);

  useEffect(() => {
    promptEnhancementRequestRef.current += 1;
    promptEnhancementPendingRef.current = false;
    promptEnhancementRevealingRef.current = false;
    promptEnhancementResultRef.current = null;
    setPromptEnhancementPending(false);
    setPromptEnhancementRevealing(false);
    setPromptEnhancementSourceText("");
  }, [args.providerSelectionTarget]);

  useLayoutEffect(() => {
    if (!activeTurnId) {
      staleDraftResetTurnKeyRef.current = null;
      return;
    }

    if (!latestUserPromptMessage) {
      return;
    }

    const resetTurnKey = `${activeTurnId}:${latestUserPromptMessage.id}`;
    if (staleDraftResetTurnKeyRef.current === resetTurnKey) {
      return;
    }
    staleDraftResetTurnKeyRef.current = resetTurnKey;

    if (
      !isStaleActiveTurnDraft({
        isTurnActive: args.isTurnActive,
        draftText: draftTextRef.current,
        latestUserPrompt: latestUserPromptMessage.content,
        queuedNextTurn:
          queuedNextTurn ??
          (queuedTurns[0] ? { queuedAt: queuedTurns[0].queuedAt } : null),
      })
    ) {
      return;
    }

    cancelPendingDraftSave();
    clearPromptDraft({ taskId: args.providerSelectionTarget });
    adoptPromptDraftText({
      taskId: args.providerSelectionTarget,
      text: "",
    });
  }, [
    activeTurnId,
    args.isTurnActive,
    args.providerSelectionTarget,
    clearPromptDraft,
    latestUserPromptMessage,
    queuedNextTurn,
    queuedTurns,
  ]);

  useEffect(
    () => () => {
      commitPromptDraftText({
        taskId: syncedDraftRef.current.taskId,
        text: draftTextRef.current,
      });
    },
    [],
  );

  useEffect(() => {
    const flushDraftText = () => {
      commitPromptDraftText({
        taskId: syncedDraftRef.current.taskId,
        text: draftTextRef.current,
      });
    };
    window.addEventListener("beforeunload", flushDraftText);
    return () => window.removeEventListener("beforeunload", flushDraftText);
  }, []);

  const handleApprovalKey = useComposerApprovalShortcuts({
    ...args,
    pendingApproval,
    resolveApproval,
    onFocusGuidance: () => setGuidanceFocusNonce((current) => current + 1),
  });

  return (
    <div
      ref={composerMeasureRef /* uncapped: the column-capped measure can never show room for the frame */}
      className={sx(chatInputStyles.root, args.isEmpty && chatInputStyles.rootEmpty)}
    >
      {comparePrepareOpen ? (
        <CompareRunPrepareDialog
          open={comparePrepareOpen}
          seedPrompt={draftText}
          submitting={compareStarting}
          onOpenChange={setComparePrepareOpen}
          onSubmit={(preparation) => void handleStartCompareRun(preparation)}
        />
      ) : null}
      {compareHistoryOpen ? (
        <CompareRunHistoryDialog
          open={compareHistoryOpen}
          runsById={compareRunsById}
          onOpenChange={setCompareHistoryOpen}
          onOpenRun={(compareRunId) =>
            useAppStore.getState().openCompareRun({ compareRunId })
          }
        />
      ) : null}
      {/* "View changes" opens the Enhance diff over the composer, anchored to this measure box. `data-toast-avoid` lifts toasts above the whole box. */}
      <PromptEnhancementDiffAnchor
        change={promptEnhancementDiff?.targetTaskId === args.providerSelectionTarget ? promptEnhancementDiff : null}
        onClose={() => setPromptEnhancementDiff(null)}
        onKeep={() => (setPromptEnhancementDiff(null), setFocusNonce((current) => current + 1))}
        onRevert={() => promptEnhancementDiff && revertPromptEnhancement(promptEnhancementDiff)}
        render={<div data-toast-avoid="" className={sx(chatInputStyles.measure, useFramedComposer && chatInputStyles.measureFramed)} />}
      >
        {/* Rows attached above the card keep the card's width: in the framed
            composer they stay clear of the wing tracks beside it. */}
        <div className={sx(useFramedComposer && chatInputStyles.attachedRowsFramed)}>
        <TaskSourceContextNotice
          sourceContexts={args.sourceContexts}
          currentPrUrl={args.currentPrUrl}
          currentPrHeadSha={args.currentPrHeadSha}
          onRemove={args.onRemoveSourceContext}
          onClear={args.onClearSourceContexts}
          onRefreshPrContext={args.onRefreshPrContext}
        />
        {args.managedTaskOwner ? (
          <ManagedTaskTakeoverNotice
            owner={args.managedTaskOwner}
            isTurnActive={args.isTurnActive}
            canTakeOver={args.canTakeOverManagedTask}
            onTakeOver={args.onTakeOverManagedTask}
          />
        ) : null}
        {pendingApprovals.length > 0 ? (
          <ChatInputApprovalQueue taskId={args.activeTaskId}
            allowAlways={!approvalsAnswerThroughHost}
            approvals={pendingApprovals}
            guidanceFocusNonce={guidanceFocusNonce}
            shownRequestId={pendingApproval?.part.requestId ?? null}
            onShownRequestChange={setShownApprovalRequestId}
            onResolveApproval={({ messageId, requestId, approved, scope }) => {
              resolveApproval({
                taskId: args.activeTaskId,
                messageId,
                requestId,
                approved,
                ...(scope ? { scope } : {}),
              });
            }}
            onDraftGuidance={({ messageId, requestId, toolName, description, guidance }) => {
              stageApprovalGuidance({ toolName, description, guidance });
              resolveApproval({
                taskId: args.activeTaskId,
                messageId,
                requestId,
                approved: false,
              });
            }}
          />
        ) : <AgentRunSignOffSlot />}
        <DelegatedAgentReplySlot />
        <ChildRequestSlot taskId={args.activeTaskId} />
        <SecretRequestSlot taskId={args.activeTaskId} />
        {args.isTurnActive && (queuedTurns.length > 0 || queuedNextTurn) && !midTurnSteeringEnabled && canSteerRunningTurnProvider ? (
          <FeatureEnableHint feature="steering" onEnable={() => useAppStore.getState().updateSettings({ patch: { midTurnSteeringEnabled: true } })} />
        ) : null}
        </div>
        {/* Steering, a stalled turn and the queue are rows and tones of the one
            shelf; classic mode stacks it on the card, the frame tucks it in. */}
        {useFramedComposer ? null : composerShelf}
        <PromptInput
          runAccountPool={runAccountPool}
          attachmentScopeId={args.providerSelectionTarget}
          framed={useFramedComposer}
          frameTop={useFramedComposer ? composerShelf : undefined}
          frameBottom={useFramedComposer ? <ComposerWorkspaceBar /> : undefined}
          focusToken={`${args.providerSelectionTarget}:${focusNonce}`}
          value={draftText}
          onEnhancePrompt={handleEnhancePrompt}
          promptEnhancementPending={promptEnhancementPending}
          promptEnhancementRevealing={promptEnhancementRevealing}
          promptEnhancementRevealVersion={promptEnhancementRevealVersion}
          promptEnhancementSourceText={promptEnhancementSourceText}
          onPromptEnhancementRevealComplete={
            handlePromptEnhancementRevealComplete
          }
          onBlur={commitCurrentDraftText}
          disabled={approvalRedirectMode ? isSteerSubmitting || managedTaskComposerAccess.disabled : composerDisabled}
          windowShortcutsEnabled={args.windowShortcutsEnabled}
          isTurnActive={args.isTurnActive}
          composerControlPlacements={composerControlPlacements}
          onComposerControlPlacementsChange={(next) =>
            updateSettings({ patch: { composerControlPlacements: next } })
          }
          secretsActive={
            (promptDraft.runtimeOverrides?.boundSecretIds?.length ?? 0) > 0
          }
          modelPickerAgents={modelPickerAgents}
          assignOnSend={agentChoice.assignOnSend}
          macroQuickPicks={
            args.isTurnActive ? null : (
              <MacroQuickPicks
                macros={macros}
                disabled={isInputBlocked}
                onSelect={(macro) => {
                  handleApplyMacro({
                    macroId: macro.id,
                    draftText: draftTextRef.current,
                  });
                }}
              />
            )
          }
          macroControl={
            args.isTurnActive ? null : (
              // No wrapper: every host lane (in-card toolbar, wing, bottom
              // shelf) sizes composer controls with a single `[&_button]`
              // rule, so a box around the button would absorb that rule and
              // leave the pill floating at its own height inside the row.
              <MacroControl
                macros={macros}
                disabled={isInputBlocked}
                onSelect={(macro) => {
                  handleApplyMacro({
                    macroId: macro.id,
                    draftText: draftTextRef.current,
                  });
                }}
              />
            )
          }
          secretsControl={
            args.isTurnActive ? null : (
              <SecretBindingControl
                boundSecretIds={promptDraft.runtimeOverrides?.boundSecretIds}
                disabled={isInputBlocked}
                onChange={(nextBoundSecretIds) => {
                  cancelPendingDraftSave();
                  updatePromptDraft({
                    taskId: args.providerSelectionTarget,
                    patch: {
                      runtimeOverrides: {
                        ...(promptDraft.runtimeOverrides ?? {}),
                        boundSecretIds:
                          nextBoundSecretIds.length > 0
                            ? nextBoundSecretIds
                            : undefined,
                      },
                    },
                  });
                }}
              />
            )
          }
          compareControl={
            args.isTurnActive ? null : (
              <div
                className={COMPOSER_CONTROL_GROUP}
                data-compare-control="true"
              >
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className={cx(
                          COMPOSER_CONTROL_BUTTON,
                          COMPOSER_CONTROL_GROUP_PRIMARY,
                        )}
                        aria-label={i18n.t("session:chatInputComposer.ariaLabel")}
                        {...composerControlAttributes}
                        disabled={
                          isInputBlocked || draftText.trim().length === 0
                        }
                        onClick={handleOpenComparePreparation}
                      />
                    }
                  >
                    <SplitSquareHorizontal size={16} />
                    <ComposerControlLabel>{i18n.t("session:chatInputComposer.compareControl")}</ComposerControlLabel>
                  </TooltipTrigger>
                  <TooltipContent side="top" className={sx(chatInputStyles.tooltipContent)}>
                    {i18n.t("session:chatInputComposer.compareControl2")}</TooltipContent>
                </Tooltip>

                <DropdownMenu>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <DropdownMenuTrigger
                          render={
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className={cx(
                                COMPOSER_CONTROL_BUTTON,
                                COMPOSER_CONTROL_GROUP_MENU,
                                sx(chatInputStyles.compareControlMenuTrigger),
                              )}
                              aria-label={i18n.t("session:chatInputComposer.ariaLabel2")}
                              {...composerControlAttributes}
                              disabled={
                                recentCompareRuns.length === 0 &&
                                (isInputBlocked || draftText.trim().length === 0)
                              }
                            >
                              <ChevronDown size={14} />
                            </Button>
                          }
                        />
                      }
                    />
                    <TooltipContent side="top" className={sx(chatInputStyles.tooltipContent)}>
                      {i18n.t("session:chatInputComposer.ariaLabel2")}
                    </TooltipContent>
                  </Tooltip>

                  <DropdownMenuContent
                    align="start"
                    sideOffset={6}
                    xstyle={chatInputStyles.menuContentWide}
                  >
                    <DropdownMenuLabel className={sx(chatInputStyles.menuLabelRow)}>
                      <SplitSquareHorizontal size={14} />
                      {i18n.t("session:chatInputComposer.compareControl3")}</DropdownMenuLabel>
                    <DropdownMenuItem
                      disabled={isInputBlocked || draftText.trim().length === 0}
                      onSelect={handleOpenComparePreparation}
                    >
                      <SplitSquareHorizontal size={16} />
                      <span className={sx(chatInputStyles.itemText)}>
                        <span className={sx(chatInputStyles.itemTitle)}>
                          {i18n.t("session:chatInputComposer.compareControl4")}</span>
                        <span className={sx(chatInputStyles.itemDescription)}>
                          {i18n.t("session:chatInputComposer.compareControl5")}</span>
                      </span>
                    </DropdownMenuItem>

                  {recentCompareRuns.length > 0 ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuLabel className={sx(chatInputStyles.menuLabelRecent)}>
                        <History size={14} />
                        {i18n.t("session:chatInputComposer.compareControl6")}</DropdownMenuLabel>
                      {recentCompareRuns.map((run) => (
                        <DropdownMenuItem
                          key={run.id}
                          className={sx(chatInputStyles.menuItemStart)}
                          onSelect={() =>
                            useAppStore
                              .getState()
                              .openCompareRun({ compareRunId: run.id })
                          }
                        >
                          <span className={sx(chatInputStyles.runDot)} />
                          <span className={sx(chatInputStyles.itemText)}>
                            <span className={sx(chatInputStyles.itemTitleTruncate)}>
                              {run.title}
                            </span>
                            <span className={sx(chatInputStyles.itemDescriptionCapitalize)}>
                              {run.stateLabel}
                            </span>
                          </span>
                        </DropdownMenuItem>
                      ))}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className={sx(chatInputStyles.menuItemGap)}
                        onSelect={() => setCompareHistoryOpen(true)}
                      >
                        <History size={16} />
                        <span className={sx(chatInputStyles.itemText)}>
                          <span className={sx(chatInputStyles.itemTitle)}>
                            {i18n.t("session:chatInputComposer.compareControl7")}</span>
                          <span className={sx(chatInputStyles.itemDescription)}>{i18n.t("session:chatInputComposer.sentence38", { value1: compareRunHistoryEntries.length, value2: " " })}</span>
                        </span>
                      </DropdownMenuItem>
                    </>
                  ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )
          }
          submitMode={approvalRedirectMode ? (`redirect-${approvalRedirectMode}` as const) : managedTaskComposerAccess.submitMode}
          promptBatch={promptBatch}
          promptCommentShortcut={promptCommentShortcut}
          steerQueueEnterAction={steerQueueEnterAction}
          selectedModel={args.selectedModelOption}
          modelOptions={args.modelOptions}
          modelCatalogs={args.modelCatalogs}
          onRefreshModelCatalogs={args.onRefreshModelCatalogs}
          modelShortcutKeys={args.modelShortcutKeys}
          modelShortcutEfforts={args.modelShortcutEfforts}
          attachedFilePaths={promptDraft.attachedFilePaths}
          promptHistoryEntries={promptHistoryEntries}
          promptSuggestions={promptSuggestions}
          commandPaletteItems={args.commandPaletteItems}
          commandPaletteProviderNote={args.commandPaletteProviderNote}
          skillsEnabled={args.skillsEnabled}
          skillsAutoSuggest={args.skillsAutoSuggest}
          skillPaletteItems={args.skillPaletteItems}
          macros={macros}
          onMacroSelect={({ macro, match, draftText }) =>
            handleApplyMacro({
              macroId: macro.id,
              draftText,
              tokenMatch: match ?? undefined,
            })
          }
          workspaceInformationReferenceOptions={
            workspaceInformationReferenceOptions
          }
          taskMentionOptions={taskMentions.options}
          onAttachTask={taskMentions.attach}
          documentMentionOptions={documentMentions.options}
          onAttachDocument={documentMentions.attach}
          onValueChange={(value) => {
            draftTextRef.current = value;
            setDraftText(value);
            schedulePromptDraftSave({
              taskId: args.providerSelectionTarget,
              text: value,
            });
          }}
          onStagePromptBatch={stagePromptBatchItem}
          onRemovePromptBatchItem={({ itemId }) =>
            removePromptBatchItem(itemId)
          }
          onSuggestionSelect={async (suggestion) => {
            cancelPendingDraftSave();
            useAppStore.getState().requestTaskScrollToLatest({
              taskId: args.activeTaskId,
            });
            clearLensAnnotationsOnMessageSubmit(args.activeTaskId);
            const result = await sendUserMessage({
              taskId: args.activeTaskId,
              content: suggestion,
              turnOrigin: "conversation",
            });
            if (
              result.status === "started" ||
              result.status === "queued" ||
              result.status === "steered"
            ) {
              adoptPromptDraftText({
                taskId: args.providerSelectionTarget,
                text: "",
              });
            }
          }}
          onModelSelect={agentChoice.selectModel}
          fastMode={args.fastMode}
          onFastModeChange={
            args.onFastModeChange
              ? (enabled) => {
                  commitCurrentDraftText();
                  args.onFastModeChange?.(enabled);
                }
              : undefined
          }
          thinkingMode={args.thinkingMode}
          onThinkingModeChange={
            args.onThinkingModeChange
              ? (value) => {
                  commitCurrentDraftText();
                  args.onThinkingModeChange?.(value);
                }
              : undefined
          }
          pendingUserInput={pendingUserInput}
          onUserInputSubmit={
            pendingUserInput
              ? ({ messageId, requestId, answers }) => {
                  resolveUserInput({
                    taskId: args.activeTaskId,
                    messageId,
                    requestId,
                    answers,
                  });
                }
              : undefined
          }
          onUserInputDeny={
            pendingUserInput
              ? ({ messageId, requestId }) => {
                  resolveUserInput({
                    taskId: args.activeTaskId,
                    messageId,
                    requestId,
                    denied: true,
                  });
                }
              : undefined
          }
          providerModeStatus={args.providerModeStatus}
          providerModePresets={args.providerModePresets}
          activeProviderModePresetId={args.activeProviderModePresetId}
          goalStatus={args.goalStatus}
          contextMeter={<ComposerContextDock />}
          onProviderModeSelect={
            args.onProviderModeSelect
              ? (presetId) => {
                  commitCurrentDraftText();
                  args.onProviderModeSelect?.(presetId);
                }
              : undefined
          }
          runtimeStatusItems={args.runtimeStatusItems}
          effortLabel={args.effortLabel}
          effortValue={args.effortValue}
          attachments={promptDraft.attachments}
          onAttachFilesChange={({ filePaths }) =>
            updateNonTextPromptDraft({ attachedFilePaths: filePaths })
          }
          onOpenAttachedFile={({ filePath }) =>
            openFileFromTree({ filePath })
          }
          onOpenFileSelector={handleOpenFileSelector}
          onPasteFiles={handlePasteFiles}
          pastedTextFiles={pastedTextFiles || undefined}
          onAttachmentsChange={({ attachments }) => {
            const current = useAppStore.getState().promptDraftByTask[args.providerSelectionTarget];
            const before = current?.attachments ?? [];
            const after = typeof attachments === "function" ? attachments(before) : attachments;
            updateNonTextPromptDraft({
              attachments: after,
              attachedFilePaths: reconcilePastedTextPaths(current?.attachedFilePaths ?? [], before, after),
            });
          }}
          workspaceCwd={args.workspaceCwd}
          reviewModelOptions={args.reviewModelOptions}
          preferredReviewModelKey={args.preferredReviewModelKey}
          onLocalChangeReview={(request) => {
            commitCurrentDraftText();
            return args.onLocalChangeReview(request);
          }}
          onSubmit={async ({ text, intent }) => {
            // A redirect keeps the draft until delivered, like a steer.
            const steerSubmission =
              intent === "steer" || approvalRedirectMode !== null;
            const submissionTaskId = args.providerSelectionTarget;
            // `/aside`: a side question goes to its panel; nothing is sent, queued or steered.
            if (askAsideFromComposer({ taskId: args.activeTaskId, text })) {
              adoptPromptDraftText({ taskId: submissionTaskId, text: "" });
              return commitPromptDraftText({ taskId: submissionTaskId, text: "" });
            }
            if (
              steerSubmission &&
              pendingSteerTaskIdsRef.current.has(submissionTaskId)
            ) {
              return;
            }
            useAppStore.getState().requestTaskScrollToLatest({
              taskId: args.activeTaskId,
            });
            cancelPendingDraftSave();
            const submittedDraft = trackSubmittedDraft({
              submitted: { taskId: submissionTaskId, text: draftTextRef.current },
              readCurrent: () => ({
                taskId: syncedDraftRef.current.taskId,
                text: draftTextRef.current,
              }),
              replace: (draft) => {
                adoptPromptDraftText(draft);
                commitPromptDraftText(draft);
              },
            });
            if (steerSubmission) {
              setSteerSubmissionPending(submissionTaskId, true);
            } else {
              adoptPromptDraftText({ taskId: submissionTaskId, text: "" });
            }
            try {
              const currentAttachments =
                useAppStore.getState().promptDraftByTask[
                  args.providerSelectionTarget
                ]?.attachments ?? [];
              const imageContexts = currentAttachments
                .filter((a): a is Extract<Attachment, { kind: "image" }> =>
                  shouldIncludeImageAttachmentAsProviderContext(
                    a,
                    lensVisualCommentScreenshotsAsImageContext,
                  ),
                )
                .map((a) => ({
                  dataUrl: a.dataUrl,
                  label: a.label,
                  mimeType: getImageAttachmentMimeType(a),
                }));
              await sendComposerSubmission({
                taskId: args.activeTaskId,
                text,
                intent,
                imageContexts,
                approvalRedirectMode,
                draft: submittedDraft,
                clearLensAnnotations: () =>
                  clearLensAnnotationsOnMessageSubmit(args.activeTaskId),
              });
            } catch (error) {
              submittedDraft.restore();
              throw error;
            } finally {
              if (steerSubmission) {
                setSteerSubmissionPending(submissionTaskId, false);
              }
            }
          }}
          onAbort={() => abortTaskTurn({ taskId: args.activeTaskId, cascade: true })}
          // The approval card's Enter/Tab keep working from an empty composer.
          onEmptyEditorKey={
            approvalRedirectMode ? (handleApprovalKey ?? undefined) : undefined
          }
        />
      </PromptEnhancementDiffAnchor>
    </div>
  );
}
