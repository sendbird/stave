import { i18n, useTranslation } from "@/i18n";
import {
  type FormEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ImageLightbox,
  Popover,
  PopoverAnchor,
  PopoverContent,
  toast,
} from "@/components/ui";
import { useAppStore } from "@/store/app.store";
import { UserInputCard } from "./user-input-card";
import {
  collectActiveComposerControls,
  resolveComposerControlLayout,
  type ComposerControlId,
} from "@/lib/composer-controls";
import { sx, cx } from "../aui/utils/stylex";
import { composerTray } from "../aui/recipes/composer-tray";
import { promptInputStyles } from "./prompt-input.styles";
import {
  isShortcutEchoInsertion,
  NO_PROMPT_HISTORY_SELECTION,
  resolvePromptPlaceholder,
} from "./prompt-input.utils";
import { DEFAULT_PROMPT_COMMENT_SHORTCUT } from "@/lib/prompt-comment-shortcuts";
import {
  DEFAULT_STEER_QUEUE_ENTER_ACTION,
  formatSteerQueueEnterActionLabel,
} from "@/lib/steer-queue-shortcuts";
import { PromptInputGoalStatusStrip } from "./prompt-input-goal-status";
import { getPromptInputRuntimeProfile } from "./prompt-input-runtime-bar";
import { Suggestion, Suggestions } from "./suggestion";
import {
  PromptLexicalEditor,
  type PromptLexicalEditorHandle,
} from "./prompt-lexical-editor";
import { hasPromptSubmitPayload } from "./prompt-input-submit";
import { PromptInputFileDropOverlay, usePromptInputDrop } from "./prompt-input-file-drop";
import { isReviewTaskDelegationAvailable } from "@/store/review-task-runtime";
import { useIsMobile } from "@/hooks/use-mobile";
import { ComposerFrame } from "./composer-frame";
import type { PromptInputProps } from "./prompt-input.types";
import {
  PROMPT_EDITOR_TYPOGRAPHY_DEFAULT,
  PROMPT_EDITOR_TYPOGRAPHY_MINIMAL,
  PROMPT_ENHANCEMENT_EDITOR_INSET,
  PromptEnhancementControl,
  PromptEnhancementRevealOverlay,
  usePromptEnhancementReveal,
  usePromptEnhancementScrollReset,
} from "./prompt-input-enhancement";
import { usePastedTextBlocks, usePromptInputClipboardPaste } from "./prompt-input-paste";
import { usePromptInputAttachmentGroups } from "./prompt-input-attachment-groups";
import { usePromptInputCaret } from "./prompt-input-caret";
import { usePromptInputWindowShortcuts } from "./prompt-input-shortcuts";
import { usePromptInputHistory } from "./prompt-input-history";
import { usePromptInputPaletteState } from "./prompt-input-palette-state";
import { usePromptInputPaletteSelection } from "./prompt-input-palette-selection";
import { usePromptInputLensAnnotationActions } from "./prompt-input-lens-actions";
import { handlePromptEditorKeyDown } from "./prompt-input-keyboard";
import { renderComposerControlNodes } from "./prompt-input-composer-controls";
import { PromptInputPaletteMenu } from "./prompt-input-palette";
import { PromptInputCommentBatch } from "./prompt-input-comment-batch";
import { PromptInputAttachmentsRow } from "./prompt-input-attachments";
import { PromptInputActions } from "./prompt-input-actions";
import { buildComposerFrameChrome } from "./prompt-input-frame-chrome";
import { PromptInputControlLane } from "./prompt-input-control-lane";
import { useComposerTextSize } from "./use-composer-text-size";
import { useComposerToolbarFit } from "./use-composer-toolbar-fit";

export function PromptInput(args: PromptInputProps) {
  useTranslation();
  const {
    disabled,
    minimal = false,
    chrome = "terminal",
    invalid = false,
    errorMessageId,
    isTurnActive,
    submitMode = "send",
    promptBatch = [],
    promptCommentShortcut = DEFAULT_PROMPT_COMMENT_SHORTCUT,
    steerQueueEnterAction = DEFAULT_STEER_QUEUE_ENTER_ACTION,
    focusToken,
    value,
    selectedModel,
    modelOptions,
    modelCatalogs,
    onRefreshModelCatalogs,
    modelShortcutKeys,
    modelShortcutEfforts,
    windowShortcutsEnabled: requestedWindowShortcutsEnabled = true,
    attachedFilePaths, attachmentsRow,
    plainText = false,
    attachments,
    promptHistoryEntries,
    promptSuggestions,
    providerModeStatus,
    providerModePresets,
    activeProviderModePresetId,
    goalStatus,
    contextMeter,
    runAccountPool,
    framed = false,
    frameTop,
    frameBottom,
    runtimeStatusItems,
    commandPaletteItems,
    commandPaletteProviderNote,
    skillsEnabled,
    skillsAutoSuggest,
    skillPaletteItems,
    macros,
    onMacroSelect,
    workspaceInformationReferenceOptions,
    taskMentionOptions,
    selectionMentions,
    onAttachTask,
    documentMentionOptions,
    onAttachDocument,
    onValueChange,
    onEnhancePrompt,
    promptEnhancementPending = false,
    promptEnhancementRevealing = false,
    promptEnhancementRevealVersion = 0,
    promptEnhancementSourceText = "",
    onPromptEnhancementRevealComplete,
    onSuggestionSelect,
    onFocus,
    onBlur,
    onModelSelect,
    onAttachFilesChange,
    onOpenAttachedFile,
    onOpenFileSelector: requestedOpenFileSelector,
    onAttachmentsChange,
    onPasteFiles,
    onProviderModeSelect,
    effortLabel,
    effortValue,
    fastMode,
    onFastModeChange,
    thinkingMode,
    onThinkingModeChange,
    pendingUserInput,
    onUserInputSubmit,
    onUserInputDeny,
    modelPickerAgents,
    assignOnSend,
    secretsControl,
    secretsActive,
    macroControl,
    macroQuickPicks,
    compareControl,
    sendAccessory,
    composerControlPlacements,
    onComposerControlPlacementsChange,
    workspaceCwd,
    reviewModelOptions,
    preferredReviewModelKey,
    onLocalChangeReview,
    onSubmit,
    onStagePromptBatch,
    onRemovePromptBatchItem,
    onAbort,
    onEmptyEditorKey,
  } = args;
  const attachmentsEnabled = !plainText || Boolean(args.allowPlainTextAttachments);
  const windowShortcutsEnabled = !plainText && requestedWindowShortcutsEnabled;
  const onOpenFileSelector = attachmentsEnabled ? requestedOpenFileSelector : undefined;
  const isMobile = useIsMobile();
  const useComposerFrame = Boolean(framed && !minimal);
  const trayChrome = minimal && chrome === "tray";
  const useComposerWings = useComposerFrame && !isMobile;
  // Match the desktop model and effort controls while keeping mobile targets larger.
  const composerIconButtonSize = isMobile ? "icon" : "icon-sm";
  const promptEnhancementReveal = usePromptEnhancementReveal({
    active: promptEnhancementRevealing,
    revealVersion: promptEnhancementRevealVersion,
    sourceText: promptEnhancementSourceText,
    value,
    onComplete: onPromptEnhancementRevealComplete,
  });
  const {
    imageAttachments,
    standaloneImageAttachments,
    imageAttachmentsById,
    lensAnnotationAttachments,
    workspaceInformationAttachments,
    taskContextAttachments,
    documentContextAttachments,
    referenceAttachments,
    currentAttachmentCount,
    commentItemCount,
  } = usePromptInputAttachmentGroups({
    attachments,
    attachedFilePaths,
    promptBatch,
  });

  const [imagePreviewSrc, setImagePreviewSrc] = useState<{
    dataUrl: string;
    label: string;
  } | null>(null);
  const promptEditorRef = useRef<PromptLexicalEditorHandle | null>(null);
  usePromptEnhancementScrollReset({
    editorRef: promptEditorRef,
    revealing: promptEnhancementRevealing,
  });
  const valueRef = useRef(value);
  const [editorSyncNonce, setEditorSyncNonce] = useState(0);
  valueRef.current = value;
  const modelVisibility = useAppStore(
    (state) => state.settings.modelVisibility,
  );
  const composerTextStyle = useComposerTextSize(minimal && !trayChrome);
  const interactionsDisabled = Boolean(disabled);
  const promptEnhancementBusy =
    promptEnhancementPending || promptEnhancementRevealing;
  const promptEnhancementState = promptEnhancementPending
    ? "enhancing"
    : promptEnhancementRevealing
      ? "applying"
      : "idle";
  const promptEnhancementLabel = promptEnhancementPending
    ? i18n.t("composer:promptInput.promptEnhancementLabel")
    : promptEnhancementRevealing
      ? i18n.t("composer:promptInput.promptEnhancementLabel2")
      : i18n.t("composer:promptInput.promptEnhancementLabel3");
  const isSteerOrQueueMode = submitMode === "steer-or-queue";
  const hasRuntimeContent = Boolean((runtimeStatusItems?.length ?? 0) > 0);
  const runtimeProfile = useMemo(
    () => getPromptInputRuntimeProfile(runtimeStatusItems ?? []),
    [runtimeStatusItems, i18n.language],
  );
  const [composerTrayOpen, setComposerTrayOpen] = useState(false);
  const [composerCustomizeOpen, setComposerCustomizeOpen] = useState(false);
  const shouldShowPromptEnhancement =
    !minimal &&
    Boolean(onEnhancePrompt) &&
    (promptEnhancementBusy || value.trim().length > 0);

  // Effects run in the order these hooks are called. Each hook keeps its
  // effects in the order the component declared them: focus, then window
  // shortcuts, then prompt history, then the palettes.
  const {
    caretIndex,
    promptEditorSelectionRange,
    isPromptInputFocused,
    focusComposer,
    syncComposerFocus,
    syncCaretPosition,
    restoreComposerSelection,
    getLiveCaretIndex,
  } = usePromptInputCaret({
    value,
    promptEditorRef,
    promptEnhancementRevealing,
    focusToken,
    interactionsDisabled,
    isTurnActive,
  });
  // Long pastes show as one chip in the task composer; plain-text inputs keep raw text.
  const pastedTextBlockScope = plainText ? undefined : args.attachmentScopeId ?? workspaceCwd ?? "composer";
  const pastedTextBlocks = usePastedTextBlocks(pastedTextBlockScope);
  const clipboard = usePromptInputClipboardPaste({
    transferScope: args.transferScope,
    attachmentScopeId: args.attachmentScopeId, workspaceCwd, valueRef, editorRef: promptEditorRef, pastedTextBlockScope,
    onValueChange, restoreSelection: restoreComposerSelection,
    onAttachmentsChange: attachmentsEnabled ? onAttachmentsChange : undefined,
    onPasteFiles: attachmentsEnabled ? onPasteFiles : undefined,
    pastedTextFiles: attachmentsEnabled ? args.pastedTextFiles : undefined,
  });
  const drop = usePromptInputDrop({ onAttachTask: plainText ? undefined : onAttachTask, acceptsFiles: clipboard.acceptsFiles && !interactionsDisabled, attachTransfer: clipboard.attachTransfer });
  const hasDraftPayload = hasPromptSubmitPayload({
    text: value.trim(), attachedFilePaths, imageAttachments, lensAnnotationAttachments,
    workspaceInformationAttachments: referenceAttachments, promptBatch,
  });
  const primaryActionDisabled = Boolean(disabled || (!hasDraftPayload && !clipboard.pending));
  const placeholder = resolvePromptPlaceholder({
    minimal,
    focused: isPromptInputFocused,
    steerOrQueue: isSteerOrQueueMode,
    queueNext: submitMode === "queue-next",
    approvalRedirect: submitMode === "redirect-steer" ? "steer" : submitMode === "redirect-queue" ? "queue" : null,
  });

  const {
    modelSelectorOpenNonce,
    modelSelectorOpenRequest,
    agentsOpenToken,
    shortcutEchoGuardRef,
    handleModelShortcut,
  } = usePromptInputWindowShortcuts({
    interactionsDisabled,
    windowShortcutsEnabled,
    modelOptions,
    modelShortcutKeys,
    modelShortcutEfforts,
    onModelSelect,
    focusComposer,
    valueRef,
    promptEditorRef,
  });

  const {
    setSelectedPromptHistoryIndex,
    setDraftBeforeHistory,
    applyPromptHistoryNavigation,
  } = usePromptInputHistory({
    promptHistoryEntries,
    focusToken,
    value,
    valueRef,
    promptEditorRef,
    onValueChange,
    restoreComposerSelection,
  });

  const palette = usePromptInputPaletteState({
    enabled: !interactionsDisabled && (!plainText || Boolean(selectionMentions)),
    mentionsOnly: plainText,
    selectionOptions: selectionMentions?.options,
    value,
    caretIndex,
    selectedModel,
    commandPaletteItems,
    commandPaletteProviderNote,
    skillsEnabled,
    skillsAutoSuggest,
    skillPaletteItems,
    macros,
    workspaceInformationReferenceOptions,
    taskMentionOptions,
    documentMentionOptions,
  });
  const {
    setDismissedCommandToken,
    setDismissedSkillToken,
    setDismissedMacroToken,
    setDismissedWorkspaceInformationToken,
    activeCommandToken,
    activeSkillToken,
    activeMacroToken,
    activeWorkspaceInformationToken,
    activePalette,
  } = palette;
  const paletteSelection = usePromptInputPaletteSelection({
    palette,
    valueRef,
    onValueChange,
    onMacroSelect,
    onAttachTask,
    selectionMentions,
    onAttachDocument,
    getLiveCaretIndex,
    restoreComposerSelection,
  });

  const {
    applyLensAnnotationFeedback,
    removeLensAnnotation,
    applyLensAnnotationStyle,
  } = usePromptInputLensAnnotationActions({
    attachments,
    onAttachmentsChange,
  });

  async function submitCurrentMessage(intent?: "steer" | "queue") {
    if (clipboard.blockWhileReading()) return;
    if (!hasDraftPayload) return;
    await onSubmit({ text: value.trim(), filePaths: attachedFilePaths, intent });
    setSelectedPromptHistoryIndex(NO_PROMPT_HISTORY_SELECTION);
    setDraftBeforeHistory("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // The submit button mirrors Enter's configured action; the secondary
    // in-composer action mirrors Tab.
    await submitCurrentMessage(
      isSteerOrQueueMode ? steerQueueEnterAction : undefined,
    );
  }

  // A review that runs as its own task can start while this one is busy.
  const hasReviewControl = Boolean(
    reviewModelOptions?.length &&
      onLocalChangeReview &&
      (!isTurnActive || isReviewTaskDelegationAvailable()),
  );

  // A control with nothing to render this frame is excluded from every bucket,
  // so the tray never offers a row that would come up blank.
  const unavailableComposerControls: ComposerControlId[] = [];
  if (!providerModeStatus) unavailableComposerControls.push("providerMode");
  if (!onThinkingModeChange) unavailableComposerControls.push("thinking");
  if (!runAccountPool) unavailableComposerControls.push("runAccountPool");
  if (!hasReviewControl) unavailableComposerControls.push("review");
  if (!secretsControl) unavailableComposerControls.push("secrets");
  if (!macroControl) unavailableComposerControls.push("macro");
  if (!compareControl) unavailableComposerControls.push("compare");
  if (!hasRuntimeContent) unavailableComposerControls.push("runtime");

  const activeComposerControls = collectActiveComposerControls({
    thinkingMode,
    fastMode,
    runAccountPoolEnabled: runAccountPool?.enabled,
    runtimeTone: runtimeProfile.tone,
    boundSecretCount: secretsActive ? 1 : 0,
  });
  const composerControlLayout = resolveComposerControlLayout({
    placements: composerControlPlacements ?? {},
    activeIds: activeComposerControls,
    unavailableIds: unavailableComposerControls,
  });

  const composerControlNodes = renderComposerControlNodes({
    runAccountPool,
    providerModeStatus,
    providerModePresets,
    activeProviderModePresetId,
    onProviderModeSelect,
    interactionsDisabled,
    thinkingMode,
    onThinkingModeChange,
    hasReviewControl,
    workspaceCwd,
    reviewModelOptions,
    preferredReviewModelKey,
    onLocalChangeReview,
    secretsControl,
    macroControl,
    compareControl,
    hasRuntimeContent,
    isMobile,
    composerIconButtonSize,
    runtimeProfile,
    runtimeStatusItems,
  });
  const toolbarFit = useComposerToolbarFit({ enabled: !minimal && !useComposerWings, toolbarIds: composerControlLayout.toolbar, nodes: composerControlNodes,
    demotedCount: composerControlLayout.overflow.filter((id) => composerControlNodes[id]).length, activeIds: activeComposerControls });
  if (pendingUserInput && onUserInputSubmit && onUserInputDeny) {
    const question = (
      <div
        className={cx("prompt-input-shell", sx(promptInputStyles.pendingShell))}
        data-testid="user-input-composer"
        data-turn-active={isTurnActive ? "true" : undefined}
        data-pending-interaction="true"
        data-pending-interaction-request-id={pendingUserInput.part.requestId}
        tabIndex={-1}
      >
        <UserInputCard key={pendingUserInput.part.requestId}
          toolName={pendingUserInput.part.toolName}
          questions={pendingUserInput.part.questions}
          state={pendingUserInput.part.state}
          presentation="composer"
          onSubmit={(answers) =>
            onUserInputSubmit({
              messageId: pendingUserInput.messageId,
              requestId: pendingUserInput.part.requestId,
              answers,
            })
          }
          onDeny={() =>
            onUserInputDeny({
              messageId: pendingUserInput.messageId,
              requestId: pendingUserInput.part.requestId,
            })
          }
        />
      </div>
    );
    // The question replaces the input, not the shelf. Keep the same frame
    // and top slot mounted so the plan retains the reader's fold choice.
    return useComposerFrame && frameTop ? <ComposerFrame top={frameTop}>{question}</ComposerFrame> : question;
  }
  const {
    canCustomizeComposerControls,
    leftWing,
    rightWing,
    toolbarControlIds,
    toolbarTrayIndex,
    composerOverflowTray,
    frameStatusBar,
  } = buildComposerFrameChrome({
    toolbarFit,
    composerControlLayout,
    composerControlNodes,
    onComposerControlPlacementsChange,
    useComposerFrame,
    useComposerWings,
    macroQuickPicks,
    frameBottom,
    composerTrayOpen,
    setComposerTrayOpen,
    setComposerCustomizeOpen,
    composerIconButtonSize,
    interactionsDisabled,
  });

  const composerCard = (
    <>
      {/*
        The shell wrapper owns the focus ring and the turn-active styling so
        the inner form keeps its own border radius.
      */}
      <div
        data-turn-active={!minimal && isTurnActive ? "true" : undefined}
        className={cx(
          // `relative z-10` is load-bearing: the turn activity shelf overlaps
          // the composer from above with a negative bottom margin, and this
          // keeps the composer painting on top of that tucked-under edge.
          !minimal && "prompt-input-shell",
          !minimal ? sx(promptInputStyles.composerShell) : undefined,
        )}
      >
        <form
          data-prompt-input-root
          data-task-drop={drop.taskDropActive ? "" : undefined}
          data-file-drop={drop.fileDropActive ? "" : undefined}
          onSubmit={handleSubmit}
          {...drop.formProps}
          onFocusCapture={syncComposerFocus}
          onBlurCapture={() => {
            window.requestAnimationFrame(syncComposerFocus);
          }}
          className={sx(
            promptInputStyles.formBase,
            minimal ? promptInputStyles.formMinimal : promptInputStyles.formDefault,
            trayChrome && promptInputStyles.formTray,
            trayChrome && composerTray.field,
            trayChrome && invalid && composerTray.fieldError,
            (drop.taskDropActive || drop.fileDropActive) && promptInputStyles.formTaskDrop,
          )}
        >
          {drop.fileDropActive ? <PromptInputFileDropOverlay /> : null}
          {goalStatus ? (
            <PromptInputGoalStatusStrip status={goalStatus} compact={minimal} />
          ) : null}
          {!minimal && promptSuggestions && promptSuggestions.length > 0 ? (
            <Suggestions aria-label={i18n.t("composer:promptInput.ariaLabel11")} className={sx(promptInputStyles.suggestions)}>
              {promptSuggestions.map((suggestion) => (
                <Suggestion
                  key={suggestion}
                  suggestion={suggestion}
                  onClick={onSuggestionSelect}
                  title={suggestion}
                  variant="ghost"
                  className={sx(promptInputStyles.suggestionChip)}
                />
              ))}
            </Suggestions>
          ) : null}
          <Popover
            open={activePalette !== null}
            modal={false}
            onOpenChange={(nextOpen, eventDetails) => {
              if (nextOpen) {
                return;
              }
              if (eventDetails.reason === "focus-out") {
                eventDetails.cancel();
                return;
              }
              if (eventDetails.reason !== "outside-press") {
                return;
              }
              if (activePalette === "info") {
                setDismissedWorkspaceInformationToken(
                  activeWorkspaceInformationToken?.token ?? null,
                );
                return;
              }
              if (activePalette === "skill") {
                setDismissedSkillToken(activeSkillToken?.token ?? null);
                return;
              }
              if (activePalette === "macro") {
                setDismissedMacroToken(activeMacroToken?.token ?? null);
                return;
              }
              setDismissedCommandToken(activeCommandToken?.token ?? null);
            }}
          >
            <PopoverAnchor
              render={
                <div
                  className={sx(
                    minimal ? promptInputStyles.stackMd : promptInputStyles.stackSm,
                  )}
                />
              }
            >
              <div
                className={
                  minimal ? sx(promptInputStyles.minimalBox, trayChrome && promptInputStyles.minimalBoxTray) : undefined
                }
              >
                <div
                  className={sx(
                    minimal ? promptInputStyles.minimalRow : promptInputStyles.stackSm,
                  )}
                  style={composerTextStyle}
                >
                  {minimal && !trayChrome ? (
                    <span className={sx(promptInputStyles.promptCaretGlyph)}>
                      {i18n.t("composer:promptInput.composerCard")}</span>
                  ) : null}
                  <div
                    className={sx(promptInputStyles.editorArea)}
                    style={composerTextStyle}
                    data-prompt-enhancement-surface={promptEnhancementState}
                  >
                    {shouldShowPromptEnhancement ? (
                      <PromptEnhancementControl
                        promptEnhancementState={promptEnhancementState}
                        promptEnhancementBusy={promptEnhancementBusy}
                        promptEnhancementPending={promptEnhancementPending}
                        promptEnhancementRevealing={promptEnhancementRevealing}
                        promptEnhancementLabel={promptEnhancementLabel}
                        minimal={minimal}
                        interactionsDisabled={interactionsDisabled}
                        onEnhancePrompt={onEnhancePrompt}
                      />
                    ) : null}
                    <PromptLexicalEditor
                      key={args.editorHistoryScope}
                      historyScope={args.editorHistoryScope}
                      ref={promptEditorRef}
                      plainText={plainText}
                      invalid={invalid} errorMessageId={invalid ? errorMessageId : undefined}
                      value={value}
                      selectionRange={promptEditorSelectionRange}
                      disabled={interactionsDisabled || promptEnhancementBusy}
                      minimal={minimal && !trayChrome}
                      commandPaletteItems={commandPaletteItems}
                      skillPaletteItems={skillPaletteItems}
                      workspaceInformationReferenceOptions={
                        workspaceInformationReferenceOptions
                      }
                      syncNonce={editorSyncNonce}
                      pastedTextBlocks={pastedTextBlocks}
                      onAttachPastedText={clipboard.attachPastedText}
                      onChange={(nextValue) => {
                        const guard = shortcutEchoGuardRef.current;
                        if (guard) {
                          shortcutEchoGuardRef.current = null;
                          if (
                            Date.now() <= guard.expiresAt &&
                            isShortcutEchoInsertion({
                              previous: guard.value,
                              next: nextValue,
                            })
                          ) {
                            // Drop the echo and roll the editor back to `value`.
                            setEditorSyncNonce((current) => current + 1);
                            return;
                          }
                        }
                        onValueChange(nextValue);
                      }}
                      onSelectionChange={syncCaretPosition}
                      onFocus={() => {
                        syncCaretPosition(
                          promptEditorRef.current?.getSelectionRange(),
                        );
                        onFocus?.();
                      }}
                      // Leaving a plain-text editor closes host-owned `@` candidates until the next mention.
                      onBlur={() => { if (plainText && selectionMentions) setDismissedWorkspaceInformationToken(activeWorkspaceInformationToken?.token ?? null); onBlur?.(); }}
                      onPaste={interactionsDisabled ? undefined : clipboard.handlePaste}
                      onKeyDown={(event) =>
                        handlePromptEditorKeyDown(event, {
                          palette,
                          selection: paletteSelection,
                          handleModelShortcut: plainText ? () => false : handleModelShortcut,
                          applyPromptHistoryNavigation,
                          submitCurrentMessage,
                          isTurnActive,
                          isSteerOrQueueMode,
                          steerQueueEnterAction,
                          promptCommentShortcut,
                          onAbort,
                          onStagePromptBatch: plainText || !onStagePromptBatch ? undefined : () => {
                            if (!clipboard.blockWhileReading()) onStagePromptBatch();
                          },
                          onEmptyEditorKey: hasDraftPayload ? undefined : onEmptyEditorKey,
                        })
                      }
                      placeholder={
                        plainText ? i18n.t("composer:promptInput.plainTextPlaceholder") : placeholder.kind === "none"
                          ? ""
                          : placeholder.kind === "steer-queue"
                            ? formatSteerQueueEnterActionLabel(
                                steerQueueEnterAction,
                              )
                            : i18n.t(placeholder.key)
                      }
                      className={sx(
                        // Height and overflow belong to these classes alone.
                        // The editor is a `contenteditable` div, not a
                        // `<textarea>`, so it grows with its content natively.
                        promptInputStyles.editorReset,
                        minimal
                          ? promptInputStyles.editorSizeMinimal
                          : promptInputStyles.editorSizeDefault,
                        minimal && !trayChrome
                          ? PROMPT_EDITOR_TYPOGRAPHY_MINIMAL
                          : PROMPT_EDITOR_TYPOGRAPHY_DEFAULT,
                        shouldShowPromptEnhancement &&
                          PROMPT_ENHANCEMENT_EDITOR_INSET,
                        // The editable is held non-editable for the whole
                        // enhancement, so it has to *look* non-editable too.
                        promptEnhancementPending && promptInputStyles.editorProgress,
                        promptEnhancementPending && promptInputStyles.pulseAnimation,
                        promptEnhancementRevealing &&
                          promptInputStyles.editorRevealing,
                        // The reveal overlay stands in for the editor while the
                        // diff animates, so the editor itself has to get out of
                        // the way.
                        promptEnhancementReveal !== null &&
                          promptInputStyles.editorHidden,
                      )}
                    />
                    {promptEnhancementReveal ? (
                      <PromptEnhancementRevealOverlay
                        segments={promptEnhancementReveal.segments}
                        stepMs={promptEnhancementReveal.stepMs}
                        className={sx(
                          minimal && !trayChrome
                            ? PROMPT_EDITOR_TYPOGRAPHY_MINIMAL
                            : PROMPT_EDITOR_TYPOGRAPHY_DEFAULT,
                          shouldShowPromptEnhancement &&
                            PROMPT_ENHANCEMENT_EDITOR_INSET,
                        )}
                      />
                    ) : null}
                    {minimal && !trayChrome && isPromptInputFocused && value.length === 0 ? (
                      <span
                        aria-hidden="true"
                        className={sx(promptInputStyles.terminalCaret)}
                      />
                    ) : null}
                  </div>
                </div>
              </div>
            </PopoverAnchor>
            <PopoverContent
              align="start"
              side="top"
              sideOffset={8}
              initialFocus={false}
              xstyle={promptInputStyles.commandPopover}
            >
              <PromptInputPaletteMenu
                palette={palette}
                selection={paletteSelection}
                selectedModel={selectedModel}
                taskMentionOptions={taskMentionOptions}
                selectionMentions={selectionMentions}
                commandPaletteProviderNote={commandPaletteProviderNote}
              />
            </PopoverContent>
          </Popover>
          {commentItemCount > 0 ? (
            <PromptInputCommentBatch
              promptBatch={promptBatch}
              commentItemCount={commentItemCount}
              lensAnnotationAttachments={lensAnnotationAttachments}
              imageAttachmentsById={imageAttachmentsById}
              attachments={attachments}
              interactionsDisabled={interactionsDisabled}
              onRemovePromptBatchItem={onRemovePromptBatchItem}
              onAttachmentsChange={onAttachmentsChange}
              setImagePreviewSrc={setImagePreviewSrc}
              applyLensAnnotationFeedback={applyLensAnnotationFeedback}
              applyLensAnnotationStyle={applyLensAnnotationStyle}
              removeLensAnnotation={removeLensAnnotation}
            />
          ) : null}
          {attachmentsRow ?? (attachedFilePaths.length > 0 ||
          standaloneImageAttachments.length > 0 ||
          referenceAttachments.length > 0 ? (
            <PromptInputAttachmentsRow
              currentAttachmentCount={currentAttachmentCount}
              workspaceInformationAttachments={workspaceInformationAttachments}
              taskContextAttachments={taskContextAttachments}
              documentContextAttachments={documentContextAttachments}
              attachedFilePaths={attachedFilePaths}
              standaloneImageAttachments={standaloneImageAttachments}
              attachments={attachments}
              interactionsDisabled={interactionsDisabled}
              minimal={minimal}
              onAttachmentsChange={onAttachmentsChange}
              onAttachFilesChange={onAttachFilesChange}
              onOpenAttachedFile={onOpenAttachedFile}
              setImagePreviewSrc={setImagePreviewSrc}
              onKeepPastedText={args.pastedTextFiles ? clipboard.keepAsText : undefined}
              pastedTextBusy={clipboard.pending}
            />
          ) : null)}
          {clipboard.pending ? (
            <div role="status" className={sx(promptInputStyles.attachmentsCount)}>
              {i18n.t("composer:pastedText.saving")}
            </div>
          ) : null}
          <div
            ref={toolbarFit.rowRef}
            className={sx(
              promptInputStyles.toolbarRow,
              minimal && promptInputStyles.toolbarRowEnd,
            )}
          >
            {!minimal ? (
              <PromptInputControlLane
                canCustomizeComposerControls={canCustomizeComposerControls}
                composerCustomizeOpen={composerCustomizeOpen}
                setComposerCustomizeOpen={setComposerCustomizeOpen}
                composerControlPlacements={composerControlPlacements}
                onComposerControlPlacementsChange={onComposerControlPlacementsChange}
                composerControlLayout={composerControlLayout}
                composerControlNodes={composerControlNodes}
                toolbarControlIds={toolbarControlIds}
                toolbarTrayIndex={toolbarTrayIndex}
                useComposerWings={useComposerWings}
                composerOverflowTray={composerOverflowTray}
                selectedModel={selectedModel}
                modelOptions={modelOptions}
                modelCatalogs={modelCatalogs}
                modelVisibility={modelVisibility}
                onRefreshModelCatalogs={onRefreshModelCatalogs}
                modelPickerAgents={modelPickerAgents}
                effortValue={effortValue}
                effortLabel={effortLabel}
                fastMode={fastMode}
                onFastModeChange={onFastModeChange}
                onModelSelect={onModelSelect}
                interactionsDisabled={interactionsDisabled}
                modelSelectorOpenNonce={modelSelectorOpenNonce}
                modelSelectorOpenRequest={modelSelectorOpenRequest}
                agentsOpenToken={agentsOpenToken}
              />
            ) : null}
            <PromptInputActions
              draftActions={args.draftActions}
              attachmentsEnabled={attachmentsEnabled}
              sideQuestionControl={toolbarFit.sideQuestion}
              contextMeter={contextMeter}
              minimal={minimal}
              hasReviewControl={hasReviewControl}
              workspaceCwd={workspaceCwd}
              reviewModelOptions={reviewModelOptions}
              preferredReviewModelKey={preferredReviewModelKey}
              onLocalChangeReview={onLocalChangeReview}
              interactionsDisabled={interactionsDisabled}
              secretsControl={secretsControl}
              compareControl={compareControl}
              sendAccessory={sendAccessory}
              onOpenFileSelector={onOpenFileSelector}
              isTurnActive={isTurnActive}
              hasDraftPayload={hasDraftPayload}
              onAbort={onAbort}
              primaryActionDisabled={primaryActionDisabled}
              submitMode={submitMode}
              steerQueueEnterAction={steerQueueEnterAction}
              assignOnSend={assignOnSend}
            />
          </div>
        </form>
      </div>
      <ImageLightbox
        open={Boolean(imagePreviewSrc)}
        imageSrc={imagePreviewSrc?.dataUrl ?? ""}
        alt={imagePreviewSrc?.label ?? i18n.t("composer:promptInput.alt")}
        imageTitle={i18n.t("composer:promptInput.imageTitle")}
        onClose={() => setImagePreviewSrc(null)}
      />
    </>
  );

  if (!useComposerFrame) {
    return composerCard;
  }

  return (
    <ComposerFrame
      top={frameTop}
      bottom={frameStatusBar}
      left={leftWing}
      right={rightWing}
    >
      {composerCard}
    </ComposerFrame>
  );
}
