import { formatSystemEventDisplay } from "@/lib/session/system-event-display";
import { formatProviderErrorDisplay } from "@/lib/providers/error-display";
import { i18n, useTranslation, type AppTFunction } from "@/i18n";
import type { ReactNode } from "react";
import { memo, useEffect, useId, useMemo, useState } from "react";
import { sameAssistantTraceEntry } from "./assistant-trace-entry-equality";
import { FileCode2 } from "lucide-react";
import type { AgentStepState } from "@/components/aui/components/agent-state";
import { StepRail } from "@/components/aui/components/StepRail";
import { Button } from "@/components/aui/components/Button";
import { ToolRun } from "@/components/aui/components/ToolRun";
import { MessageResponse } from "@/components/ai-elements";
import { TranscriptWideScope } from "@/components/ai-elements/transcript-wide";
import { AttachmentDeliveryProvider } from "@/components/session/attachment-delivery-badge";
import {
  ChangedFilesBlock,
  FileChangeSummaryBlock,
  ImageAttachmentBlock,
  ReferencedFilesBlock,
} from "@/components/session/chat-panel-file-blocks";
import { MessagePartRenderer } from "@/components/session/chat-panel-message-parts";
import {
  parseFileChangeToolInput,
  summarizeDiffLineChanges,
} from "@/components/session/chat-panel.utils";
import { sx } from "@/components/aui/utils/stylex";
import { assistantTraceStyles as styles } from "./assistant-trace.styles";
import { collectTurnOutputs, TurnOutputs } from "./turn-outputs";
import { MessageSubagents } from "./message-subagents";
import { SubmittedReportArtifacts } from "./submitted-report-artifacts";
import { ReplyImageNumbersContext, ReplyToolImages } from "./tool-output-images";
import {
  collectReplyToolImages,
  firstReplyImageNumberByToolUseId,
} from "@/lib/tool-images/tool-images";
import {
  isProviderFailureRecoveryEligible,
  parseProviderErrorNotice,
} from "@/lib/providers/provider-error-recovery";
import type {
  ChatMessage,
  CodeDiffPart,
  MessagePart,
  ThinkingPart,
} from "@/types/chat";
import {
  buildAssistantTrace,
  getTraceToolStep,
  joinReasoningText,
  traceHasDecision,
  traceHasToolStep,
  type AssistantTraceEntry,
} from "./assistant-trace-builder";
import { AssistantTraceHeader } from "./assistant-trace-header";
import {
  foldAssistantTrace,
  holdTraceReveal,
  isTraceHistoryOpen,
  selectInterimNotes,
  toggleTraceFailures,
  toggleTraceHistory,
  type TraceDisclosure,
} from "./assistant-trace-folding";
import { TraceScrollAnchor } from "./trace-scroll-anchor";
import { TraceApproval, TraceClarification } from "./turn-event-decisions";
import { TraceSystemNotice } from "./turn-event-notice";
import { resolveTraceSignal } from "./trace-activity";
import { ReasoningRow, TurnSources } from "./turn-event-rows";
import { collectTurnWebSources, toMeasuredDurationMs } from "./turn-event-state";
import {
  TRACE_GLYPH_SIZE,
  TraceSubagentRun,
  TraceTodoRun,
  TraceToolRun,
} from "./turn-event-tool-runs";

/**
 * The `+N −M` roll-up a changed-file row carries in its machine register.
 *
 * Diff-only by construction. Every other kind on the rail is an AUI row that
 * owns its own summary slot — a tool call puts its target in `tool` and its
 * result count in `count`, a plan puts `done / total` in `count` — so a host
 * chip beside those was a second summary competing with the one the component
 * already draws.
 */
function getDiffSummary(parts: readonly CodeDiffPart[]): ReactNode {
  /* `+N / -N` uses the semantic success / destructive tokens so the counts
     stay legible in every built-in theme (no new colour tokens). */
  const totals = parts.reduce(
    (accumulator, part) => {
      const changes = summarizeDiffLineChanges({
        oldContent: part.oldContent,
        newContent: part.newContent,
      });
      return {
        added: accumulator.added + changes.added,
        removed: accumulator.removed + changes.removed,
      };
    },
    { added: 0, removed: 0 },
  );
  if (parts.length <= 1 && totals.added === 0 && totals.removed === 0) {
    return null;
  }
  return (
    <span className={sx(styles.diffSummary)}>
      {parts.length > 1 ? (
        <span className={sx(styles.diffFiles)}>{i18n.t("session:assistantTrace.diffFiles", { count: parts.length })}</span>
      ) : null}
      {totals.added > 0 ? (
        <span className={sx(styles.diffAdded)}>+{totals.added}</span>
      ) : null}
      {totals.removed > 0 ? (
        <span className={sx(styles.diffRemoved)}>-{totals.removed}</span>
      ) : null}
    </span>
  );
}

function toEpochMilliseconds(value?: string): number | null {
  if (!value) {
    return null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * How long a reasoning pass took, as measured: first start to last completion,
 * unrounded, so the shared duration words floor it as everywhere else. A pass
 * that arrived whole carries one timestamp for both ends; it was not timed,
 * and reads as such rather than as an invented second.
 */
function getReasoningDurationSeconds(parts: ThinkingPart[]): number | null {
  const startedAt = parts.reduce<number | null>((firstTimestamp, part) => {
    if (firstTimestamp !== null) {
      return firstTimestamp;
    }
    return toEpochMilliseconds(part.startedAt);
  }, null);
  const completedAt = [...parts]
    .reverse()
    .reduce<number | null>((latestTimestamp, part) => {
      if (latestTimestamp !== null) {
        return latestTimestamp;
      }
      return toEpochMilliseconds(part.completedAt);
    }, null);
  if (startedAt === null || completedAt === null || completedAt <= startedAt) {
    return null;
  }
  return (completedAt - startedAt) / 1000;
}

/**
 * System-event rows use the first non-empty line as their accordion title.
 * Keep the title out of the expanded body so a multi-line notice does not
 * render its heading twice. Checkpoint events are handled separately because
 * their body needs the original content to recover the compact boundary.
 */
export function splitSystemEventContent(content: string): {
  title: string;
  detail: string;
} {
  const lines = content.trim().split(/\r?\n/);
  const titleIndex = lines.findIndex((line) => line.trim());
  if (titleIndex === -1) {
    return { title: i18n.t("session:assistantTrace.title"), detail: "" };
  }

  return {
    title: lines[titleIndex]?.trim() || i18n.t("session:assistantTrace.title2"),
    detail: lines
      .slice(titleIndex + 1)
      .join("\n")
      .trim(),
  };
}

/* ─── Entry renderer ──────────────────────────────────────────────── */

const AssistantTraceEntryView = memo(function AssistantTraceEntryView(args: {
  entry: AssistantTraceEntry;
  isStreaming: boolean;
  isLast: boolean;
  previousApproval?: boolean;
  nextApproval?: boolean;
  taskId: string;
  messageId: string;
  terminalStopReason?: string;
  readOnly?: boolean;
}) {
  useTranslation();
  const {
    entry,
    isLast,
    taskId,
    messageId,
    terminalStopReason,
    readOnly,
  } = args;

  switch (entry.kind) {
    case "reasoning":
      return (
        <StepRail.Step
          data-trace-anchor={entry.id}
          connector={!isLast}
          xstyle={[styles.railStep, styles.rowMotion]}
        >
          <ReasoningRow
            durationMs={toMeasuredDurationMs(
              getReasoningDurationSeconds(entry.parts) ?? undefined,
            )}
            isStreaming={entry.isStreaming}
            startedAt={toEpochMilliseconds(entry.parts[0]?.startedAt) ?? undefined}
            text={joinReasoningText(entry.parts)}
          />
        </StepRail.Step>
      );

    /* Interim prose shares the trace row text column. */
    case "assistant_text":
      return (
        <StepRail.Step
          data-trace-anchor={entry.id}
          tabIndex={-1}
          connector={!isLast}
          xstyle={[styles.railStep, styles.rowMotion]}
        >
          <div className={sx(styles.assistantTextBody)}>
            {entry.parts.map((part, index) => (
              <MessageResponse key={`${entry.id}-${index}`}>
                {part.text}
              </MessageResponse>
            ))}
          </div>
        </StepRail.Step>
      );

    /* The one tool-call renderer, shared with the display list. */
    case "tool":
      return (
        <StepRail.Step
          data-trace-anchor={entry.id}
          connector={!isLast}
          /* Anchor for Turn Activity's "show in conversation" jump. */
          data-tool-use-id={entry.part.toolUseId}
          tabIndex={entry.part.toolUseId ? -1 : undefined}
          xstyle={[styles.railStep, styles.rowMotion]}
        >
          <TraceToolRun part={entry.part} taskId={taskId} />
        </StepRail.Step>
      );

    case "subagent":
      return (
        <StepRail.Step
          data-trace-anchor={entry.id}
          connector={!isLast}
          /* Anchor for Turn Activity's "show in conversation" jump. */
          data-tool-use-id={entry.part.toolUseId}
          tabIndex={entry.part.toolUseId ? -1 : undefined}
          xstyle={[styles.railStep, styles.rowMotion]}
        >
          <TraceSubagentRun part={entry.part} />
        </StepRail.Step>
      );

    case "todo":
      return (
        <StepRail.Step
          data-trace-anchor={entry.id}
          connector={!isLast}
          /* Anchor for Turn Activity's "show in conversation" jump. */
          data-tool-use-id={entry.part.toolUseId}
          tabIndex={entry.part.toolUseId ? -1 : undefined}
          xstyle={[styles.railStep, styles.rowMotion]}
        >
          <TraceTodoRun part={entry.part} title={entry.title} />
        </StepRail.Step>
      );

    /*
     * A file edit is a tool call's result, so the row is `ToolRun` — the same
     * primitive as every other call on the rail. It used to be the host
     * `ChainOfThoughtStep`, which is the one row anatomy on this surface that
     * puts its chevron on the trailing edge and sizes its glyph in `em`, so the
     * one kind of row a reader scans for most sat 8px left of its neighbours,
     * pointed its chevron the other way, and grew with the message font while
     * they did not. Nothing about a diff asked for that; it was just the row it
     * was built on.
     *
     * The pending/rejected states are reported through `AgentStepState` rather
     * than a local `defaultOpen`: `approval` is what "waiting for accept or
     * reject" is called everywhere else in this family, and `isAttentionState`
     * then keeps exactly those rows open without this call site re-deriving the
     * rule.
     */
    case "diff": {
      const diffStatus: AgentStepState = entry.parts.some(
        (part) => part.status === "pending",
      )
        ? "approval"
        : entry.parts.every((part) => part.status === "rejected")
          ? "denied"
          : "completed";

      return (
        <StepRail.Step
          data-trace-anchor={entry.id}
          connector={!isLast}
          xstyle={[styles.railStep, styles.rowMotion]}
        >
          <ToolRun
            /* `+N −M`, already in the diff's own semantic ink. It reads in the
               machine register beside a tool call's "12 matches". */
            count={getDiffSummary(entry.parts)}
            icon={<FileCode2 size={TRACE_GLYPH_SIZE} />}
            status={diffStatus}
            title={
              entry.parts.length === 1
                ? i18n.t("session:assistantTrace.title3")
                : i18n.t("session:assistantTrace.title4", { value1: entry.parts.length })
            }
          >
            <ChangedFilesBlock
              parts={entry.parts}
              taskId={taskId}
              messageId={messageId}
              readOnly={readOnly}
            />
          </ToolRun>
        </StepRail.Step>
      );
    }

    /*
     * A human decision, not a tool call: AUI `Approval` owns the status word,
     * the focus hand-off when the pressed button unmounts, and the rule that
     * the decision is preserved in the transcript rather than replaced by it.
     * There is no disclosure — the gate is the payload.
     */
    case "approval":
      return (
        <StepRail.Step
          flushEnd={args.nextApproval}
          data-trace-anchor={entry.id}
          connector={!isLast}
          xstyle={[styles.railStep, styles.rowMotion]}
        >
          <TraceApproval
            grouped={args.previousApproval || args.nextApproval}
            messageId={messageId}
            part={entry.part}
            requestedBy={entry.requestedBy}
            taskId={taskId}
          />
        </StepRail.Step>
      );

    case "user_input":
      return (
        <StepRail.Step
          data-trace-anchor={entry.id}
          connector={!isLast}
          xstyle={[styles.railStep, styles.rowMotion]}
        >
          <TraceClarification
            readOnly={readOnly}
            messageId={messageId}
            part={entry.part}
            taskId={taskId}
          />
        </StepRail.Step>
      );

    case "system": {
      const { title: systemTitle, detail: systemDetail } =
        splitSystemEventContent(entry.part.content);
      const systemContent = entry.part.content.trim();
      const providerErrorNotice = parseProviderErrorNotice(systemContent);
      const isCapacityError = providerErrorNotice?.capacityFailure === true;
      const hasDistinctSystemContent =
        entry.part.compactBoundary != null ||
        systemDetail.length > 0 ||
        isCapacityError;
      const isCompactionCheckpoint = systemContent
        .toLowerCase()
        // i18n-ignore: canonical provider or lifecycle text used for parsing
        .startsWith("context compacted");
      const systemBodyPart =
        entry.part.compactBoundary != null ||
        isCompactionCheckpoint ||
        isCapacityError
          ? entry.part
          : { ...entry.part, content: systemDetail };

      return (
        <StepRail.Step
          data-trace-anchor={entry.id}
          connector={!isLast}
          xstyle={[styles.railStep, styles.rowMotion]}
        >
          <TraceSystemNotice
            attention={
              entry.part.compactBoundary != null ||
              isCapacityError ||
              providerErrorNotice != null
            }
            status={providerErrorNotice != null ? "failed" : undefined}
            title={providerErrorNotice ? formatProviderErrorDisplay(providerErrorNotice.message) : formatSystemEventDisplay(systemTitle)}
          >
            {hasDistinctSystemContent ? (
              <MessagePartRenderer
                isStreaming={args.isStreaming}
                part={systemBodyPart}
                taskId={taskId}
                messageId={messageId}
                terminalStopReason={terminalStopReason}
                systemEventPresentation={isCapacityError ? "detail" : "full"}
              />
            ) : null}
          </TraceSystemNotice>
        </StepRail.Step>
      );
    }
  }
}, (previous, next) =>
  previous.taskId === next.taskId &&
  previous.messageId === next.messageId &&
  previous.isLast === next.isLast &&
  previous.isStreaming === next.isStreaming &&
  previous.terminalStopReason === next.terminalStopReason &&
  previous.readOnly === next.readOnly &&
  sameAssistantTraceEntry(previous.entry, next.entry),
);

function DisplayPartList(args: {
  parts: MessagePart[];
  taskId: string;
  messageId: string;
  isStreaming: boolean;
  terminalStopReason?: string;
  tokenizePromptTokens?: boolean;
}) {
  useTranslation();
  return (
    <div className={sx(styles.block)}>
      {args.parts.map((part, index) => {
        if (part.type === "text") {
          return (
            <MessageResponse
              key={`${args.messageId}-display-${index}`}
              isStreaming={args.isStreaming && index === args.parts.length - 1}
              tokenizePromptTokens={args.tokenizePromptTokens}
            >
              {part.text}
            </MessageResponse>
          );
        }
        if (part.type === "image_context") {
          return (
            <ImageAttachmentBlock
              key={`${args.messageId}-display-${index}`}
              parts={[part]}
            />
          );
        }
        return (
          <MessagePartRenderer
            key={`${args.messageId}-display-${index}`}
            part={part}
            isStreaming={args.isStreaming}
            taskId={args.taskId}
            messageId={args.messageId}
            terminalStopReason={args.terminalStopReason}
          />
        );
      })}
    </div>
  );
}

/* ─── Main export ─────────────────────────────────────────────────── */

export function AssistantMessageBody(args: {
  message: Pick<
    ChatMessage,
    | "content"
    | "parts"
    | "displayContent"
    | "displayParts"
    | "isStreaming"
    | "terminalStopReason"
    | "role"
    | "startedAt"
    | "completedAt"
    | "turnId"
    | "terminalReceipt"
  > & Partial<Pick<ChatMessage, "providerId" | "attachmentDelivery">>;
  taskId: string;
  messageId: string;
  streamingEnabled: boolean;
  traceExpansionMode?: "auto" | "manual";
  showInterimMessages?: boolean;
  /**
   * A past turn shown outside the live transcript: changed files keep their
   * diff and Open in Editor, without Accept or Reject.
   */
  readOnly?: boolean;
  /** The tool step the transcript is jumping to: its trace opens to show it. */
  revealToolUseId?: string;
  /** A decision linked from the return summary, including an answered approval. */
  revealRequestId?: string;
  findTrace?: boolean;
  /** An indexed prose or tool-name match inside the trace. */
  revealTraceEntryId?: string;
}) {
  const { i18n: { language } } = useTranslation();
  const {
    message,
    taskId,
    messageId,
    streamingEnabled,
    traceExpansionMode = "manual",
    showInterimMessages = false,
    readOnly = false,
    revealToolUseId,
    revealRequestId,
    revealTraceEntryId,
  } = args;
  const isActivelyStreaming = Boolean(message.isStreaming);
  const isStreaming = streamingEnabled && isActivelyStreaming;
  const historyId = useId();
  const [disclosure, setDisclosure] = useState<TraceDisclosure>({});
  const hasActionableCapacityFailure = useMemo(() => {
    const candidateParts =
      message.displayParts && message.displayParts.length > 0
        ? message.displayParts
        : message.parts;
    return candidateParts.some((part) => {
      if (part.type !== "system_event") return false;
      const notice = parseProviderErrorNotice(part.content);
      return notice
        ? isProviderFailureRecoveryEligible({
            notice,
            terminalStopReason: message.terminalStopReason,
          })
        : false;
    });
  }, [message.displayParts, message.parts, message.terminalStopReason]);
  const t = useMemo(() => i18n.getFixedT(language) as AppTFunction, [language]);
  const trace = useMemo(
    () => buildAssistantTrace({ message, translate: t }),
    [message, t],
  );
  const { history, visible: pinned, writeWarnings, stepCount } = useMemo(
    () => foldAssistantTrace(trace.entries, {
      isRunning: isActivelyStreaming,
      hasTrailingResponse: trace.responseParts.length > 0,
    }),
    [isActivelyStreaming, trace.entries, trace.responseParts.length],
  );
  const revealsHistory =
    (revealRequestId !== undefined && traceHasDecision(history, revealRequestId)) ||
    (revealToolUseId !== undefined && traceHasToolStep(history, revealToolUseId)) ||
    (revealTraceEntryId !== undefined && history.some((entry) => entry.id === revealTraceEntryId));
  const revealing = revealRequestId !== undefined || revealToolUseId !== undefined || revealTraceEntryId !== undefined;
  // Only a live trace opens by preference. A finished turn stays folded
  // whatever the interim-message setting says, until the reader opens it.
  const openByPreference = isStreaming && traceExpansionMode === "auto";
  const historyOpen = isTraceHistoryOpen(disclosure, {
    preference: openByPreference,
    revealing: revealsHistory,
  });
  const failures = useMemo(() => history.filter((entry) =>
    getTraceToolStep(entry)?.state === "output-error"), [history]);
  // The short view keeps decisions and live work in place. A failed step
  // remains inspectable even if a later attempt succeeded.
  const failuresOpen = !historyOpen && Boolean(disclosure.failures) && failures.length > 0;
  /*
   * Progress notes kept between the folded history and the reply once the
   * turn has really finished. A turn shown without streaming UI is not
   * finished until the provider says so, and open history already shows each
   * note in place, so they never appear twice.
   */
  const interimNotes = useMemo(() => selectInterimNotes(history), [history]);
  const showInterimNotes = showInterimMessages && !isActivelyStreaming &&
    !historyOpen && interimNotes.length > 0;
  const visible = useMemo(() => {
    if (!failuresOpen) return pinned;
    const shown = new Set([...pinned, ...failures]);
    return history.filter((entry) => shown.has(entry));
  }, [failuresOpen, failures, history, pinned]);
  useEffect(() => {
    // A focus request lasts only a few frames. Find owns the reveal until
    // the match changes or Find closes, preserving any manual toggles.
    if (revealsHistory && !args.findTrace) setDisclosure(holdTraceReveal);
  }, [revealsHistory, args.findTrace]);
  useEffect(() => {
    if (!args.findTrace) return;
    setDisclosure(holdTraceReveal);
    return () => setDisclosure((state) => state.revealHold ? { choice: state.choice } : state);
  }, [args.findTrace]);
  const hasPendingOrAnsweredQuestions = trace.entries.some((entry) => entry.kind === "user_input");
  const turnSources = useMemo(
    () => (isActivelyStreaming ? [] : collectTurnWebSources(message.parts)),
    [isActivelyStreaming, message.parts],
  );
  const streamingActivity = useMemo(
    () => isStreaming ? resolveTraceSignal(trace.entries, t) : null,
    [isStreaming, trace.entries, t],
  );
  const allDiffParts = useMemo<CodeDiffPart[]>(
    () =>
      trace.entries.flatMap((entry) =>
        entry.kind === "diff" ? entry.parts : [],
      ),
    [trace.entries],
  );
  const fileChangeSummaryRows = useMemo(
    () =>
      trace.entries.flatMap((entry) =>
        entry.kind === "tool" &&
        entry.part.toolName.trim().toLowerCase() === "file_change"
          ? parseFileChangeToolInput(entry.part.input)
          : [],
      ),
    [trace.entries],
  );
  const unresolvedFileChangeRows = useMemo(() => {
    const diffPaths = new Set(allDiffParts.map((part) => part.filePath));
    return fileChangeSummaryRows.filter(
      (row) => row.status !== "applied" || !diffPaths.has(row.filePath),
    );
  }, [allDiffParts, fileChangeSummaryRows]);
  const outputs = useMemo(() => collectTurnOutputs(trace.entries), [trace.entries]);
  /*
   * Screenshots the assistant took, attached under the reply in the order
   * taken. The reply calls them "Image 1", "Image 2", and the tool steps in
   * the trace use the same numbers.
   */
  const replyImages = useMemo(() => collectReplyToolImages(message.parts), [message.parts]);
  const replyImageNumbers = useMemo(
    () => replyImages.length > 0 ? firstReplyImageNumberByToolUseId(replyImages) : null,
    [replyImages],
  );
  const showDiffResults = allDiffParts.length > 0 && !isStreaming;
  const showFileChangeSummary =
    unresolvedFileChangeRows.length > 0 && !isStreaming;

  const hasExcludedAttachment = Boolean(
    message.attachmentDelivery?.some((record) => record.delivery === "excluded"),
  );
  if (message.displayParts && message.displayParts.length > 0) {
    return (
      <AttachmentDeliveryProvider records={message.attachmentDelivery}>
        <DisplayPartList
          parts={message.displayParts}
          taskId={taskId}
          messageId={messageId}
          isStreaming={isStreaming}
          terminalStopReason={message.terminalStopReason}
          tokenizePromptTokens={message.role === "user"}
        />
        {hasExcludedAttachment ? (
          <div className={sx(styles.spacedTop)}>
            <ReferencedFilesBlock parts={[]} showExcluded />
          </div>
        ) : null}
      </AttachmentDeliveryProvider>
    );
  }

  if (
    !trace.showStreamingPlaceholder &&
    trace.entries.length === 0 &&
    trace.responseParts.length === 0 &&
    trace.fileContextParts.length === 0 &&
    trace.imageContextParts.length === 0 &&
    !hasExcludedAttachment
  ) {
    return <p className={sx(styles.noResponse)}>{i18n.t("session:assistantTrace.assistantMessageBody")}</p>;
  }

  /*
   * Which text is the reply stays provisional while the turn runs: the next
   * tool call or question turns the trailing text into interim text, and that
   * lives in the trace. Below the pinned rows (subagents, questions) such text
   * would be drawn under them and then jump above them into
   * the trace, so a running turn keeps it right under the trace instead. The
   * finished reply follows the pinned rows and precedes separate outputs.
   */
  const responseFollowsPinned = !isActivelyStreaming;
  const showTrace = trace.showStreamingPlaceholder || visible.length > 0 || history.length > 0;
  const renderRows = (entries: AssistantTraceEntry[]) => (
    <TranscriptWideScope enabled={false}>
      <StepRail rail={false} density="compact">
        {entries.map((entry, index) => (
          <AssistantTraceEntryView
            key={entry.id}
            entry={entry}
            isStreaming={isStreaming}
            isLast={index === entries.length - 1}
            previousApproval={entry.kind === "approval" && entries[index - 1]?.kind === "approval"}
            nextApproval={entry.kind === "approval" && entries[index + 1]?.kind === "approval"}
            taskId={taskId}
            messageId={messageId}
            terminalStopReason={message.terminalStopReason}
            readOnly={readOnly}
          />
        ))}
      </StepRail>
    </TranscriptWideScope>
  );
  // Keep the newest interim paragraph at the response size until it joins history.
  const liveNote = !historyOpen && isActivelyStreaming
    ? visible.find((entry) => entry.kind === "assistant_text")
    : undefined;
  const noteIndex = liveNote ? visible.indexOf(liveNote) : visible.length;
  const responseText = liveNote?.parts ?? trace.responseParts;
  const approvalPending = trace.entries.some((entry) =>
    entry.kind === "approval" && entry.part.state === "approval-requested");
  const waiting = trace.entries.some((entry) => entry.kind === "user_input" &&
    entry.part.state === "input-requested" && entry.part.delivery !== "async")
    ? t("session:returnSummary.stopQuestion") : undefined;
  const responseBlock =
    responseText.length > 0 ? (
      <div
        data-trace-anchor="response"
        className={sx(
          styles.block,
          responseFollowsPinned && showTrace && styles.spacedTop,
          !responseFollowsPinned && hasPendingOrAnsweredQuestions && styles.spacedBottom,
        )}
      >
        {responseText.map((part, index) => (
          <MessageResponse
            key={`${messageId}-response-${index}`}
            isStreaming={
              !liveNote && isStreaming && index === trace.responseParts.length - 1
            }
            tokenizePromptTokens={message.role === "user"}
          >
            {part.text}
          </MessageResponse>
        ))}
      </div>
    ) : null;

  const body = (
    <ReplyImageNumbersContext.Provider value={replyImageNumbers}>
      {showTrace ? (
        <div className={sx(styles.trace)}>
          <div className={sx(failures.length > 0 && !revealsHistory && styles.traceControls)}>
            <AssistantTraceHeader
              approvalPending={approvalPending}
              activity={streamingActivity}
              waiting={waiting}
              isRunning={isStreaming}
              runFailed={hasActionableCapacityFailure}
              timing={message}
              history={history.length > 0 ? {
                id: historyId,
                open: historyOpen,
                toggle: () => setDisclosure((state) => toggleTraceHistory(state, {
                  open: historyOpen,
                  preference: openByPreference,
                })),
                stepCount,
              } : undefined}
            />
            {failures.length > 0 && !revealsHistory ? (
              <Button
                variant="quiet"
                size="sm"
                data-failed-tools=""
                aria-pressed={failuresOpen}
                onClick={() => setDisclosure(toggleTraceFailures)}
              >
                {t("session:assistantTrace.failedTools", { count: failures.length })}
              </Button>
            ) : null}
          </div>
          {!historyOpen && noteIndex > 0 ? renderRows(liveNote ? visible.slice(0, noteIndex) : visible) : null}
          {!responseFollowsPinned && !historyOpen ? responseBlock : null}
          {liveNote && visible.length > noteIndex + 1 ? renderRows(visible.slice(noteIndex + 1)) : null}
          {history.length > 0 ? (
            <div
              id={historyId}
              hidden={!historyOpen}
              className={sx(styles.history)}
              data-folded-trace-history=""
            >
              {historyOpen ? renderRows(history) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {!responseFollowsPinned && (!showTrace || historyOpen) ? responseBlock : null}
      <MessageSubagents
        message={message}
        taskId={taskId}
        readOnly={readOnly}
        parentRunning={isActivelyStreaming}
      />
      {trace.entries.filter((entry) => entry.kind === "user_input").map((entry) => (
        <TraceClarification readOnly={readOnly} key={entry.id} part={entry.part} taskId={taskId} messageId={messageId} />
      ))}

      {showInterimNotes ? (
        <div
          role="group"
          aria-label={t("session:traceInterimNotes.label")}
          className={sx(styles.interimNotes, styles.spacedTop)}
          data-trace-interim-notes=""
        >
          {interimNotes.map((entry) => (
            <div key={entry.id} className={sx(styles.block)} data-trace-interim-note={entry.id}>
              {entry.parts.map((part, index) => (
                <MessageResponse key={`${entry.id}-${index}`}>{part.text}</MessageResponse>
              ))}
            </div>
          ))}
        </div>
      ) : null}

      {responseFollowsPinned ? responseBlock : null}
      {writeWarnings.map(({ id, part }) => (
        <div key={id} className={sx(styles.spacedTop)}>
          <MessagePartRenderer part={part} taskId={taskId} messageId={messageId} isStreaming={isStreaming} />
        </div>
      ))}
      <TurnOutputs
        outputs={outputs}
        taskId={taskId}
        turnId={message.turnId ?? messageId}
        readOnly={readOnly}
        xstyle={(showTrace || responseBlock != null) && styles.spacedTop}
      />

      {!isStreaming && message.turnId ? (
        <SubmittedReportArtifacts
          taskId={taskId}
          turnId={message.turnId}
          inlineRenderIds={outputs.inlineRenderIds}
          xstyle={styles.spacedTop}
        />
      ) : null}

      {!isStreaming && replyImages.length > 0 ? (
        <div className={sx(styles.spacedTop)}>
          <ReplyToolImages images={replyImages} />
        </div>
      ) : null}

      {turnSources.length > 0 ? <TurnSources urls={turnSources} /> : null}

      {showDiffResults ? (
        <div className={sx(styles.spacedTop)}>
          <ChangedFilesBlock
            parts={allDiffParts}
            taskId={taskId}
            messageId={messageId}
            readOnly={readOnly}
            offerTurnReview
          />
        </div>
      ) : null}

      {showFileChangeSummary ? (
        <div className={sx(styles.spacedTop)}>
          <FileChangeSummaryBlock rows={unresolvedFileChangeRows} />
        </div>
      ) : null}

      {trace.fileContextParts.length > 0 || hasExcludedAttachment ? (
        <div className={sx(styles.spacedTop)}>
          <ReferencedFilesBlock parts={trace.fileContextParts} showExcluded />
        </div>
      ) : null}

      {trace.imageContextParts.length > 0 ? (
        <div className={sx(styles.spacedTop)}>
          <ImageAttachmentBlock parts={trace.imageContextParts} />
        </div>
      ) : null}
    </ReplyImageNumbersContext.Provider>
  );
  const anchored = message.role === "assistant" ? (
    <TraceScrollAnchor
      layoutKey={`${visible.map((entry) => entry.id).join(",")}|${historyOpen ? history.map((entry) => entry.id).join(",") : ""}|${showInterimNotes ? interimNotes.length : ""}`}
      revealing={revealing}
    >
      {body}
    </TraceScrollAnchor>
  ) : body;
  return (
    <AttachmentDeliveryProvider records={message.attachmentDelivery}>
      {anchored}
    </AttachmentDeliveryProvider>
  );
}
