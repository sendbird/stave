import { i18n, useTranslation } from "@/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/aui/components/Button";
import { UserInputCard } from "@/components/ai-elements/user-input-card";
import { AgentIdentity } from "@/components/delegation/AgentIdentity";
import { sx } from "@/components/aui/utils/stylex";
import {
  isBridgeRequestShown,
  loadBridgeInteraction,
  loadBridgeRequestFromOlderMessages,
} from "@/lib/bridge/interaction-load";
import {
  bridgeInteractionOutlivesTurn,
  respondToBridgeInteraction,
  type BridgeInteractionResponse,
} from "@/lib/bridge/interaction-respond";
import { toast } from "@/lib/notifications/toast";
import {
  selectDelegatedInteractionRequests,
  type DelegatedInteractionRequest,
} from "@/lib/notifications/delegated-attention";
import type { ProviderId } from "@/lib/providers/provider.types";
import { useAppStore } from "@/store/app.store";
import { retainWorkspaceRuntimeCache } from "@/store/workspace-runtime-state";
import {
  findPendingApprovalMessageByRequestId,
  findPendingUserInputMessageByRequestId,
} from "@/store/provider-message.utils";
import type { ApprovalPart, ChatMessage, UserInputPart } from "@/types/chat";
import { childRequestSlotStyles as styles } from "./child-request-slot.styles";
import { ToolApprovalCard } from "./ToolApprovalCard";

const EMPTY_MESSAGES: ChatMessage[] = [];

type ChildRequestIdentity = DelegatedInteractionRequest["identity"];

export interface ChildPendingRequest {
  messageId: string;
  part: ApprovalPart | UserInputPart;
  model: string | null;
}

/**
 * The child's request exactly as the notification recorded it: same message,
 * still waiting, and in the same turn. An asynchronous question did not pause
 * its turn and can still be answered after it ends, so it is matched without
 * the turn, as sending it is (`respondToBridgeInteraction`). Anything else is
 * answered, expired, or belongs to another turn, and gets no controls.
 */
export function findChildPendingRequest(args: {
  expected: ChildRequestIdentity;
  messages: ChatMessage[];
  activeTurnId: string | null;
}): ChildPendingRequest | null {
  const { expected, messages } = args;
  const found =
    expected.kind === "approval"
      ? findPendingApprovalMessageByRequestId({ messages, requestId: expected.requestId })
      : findPendingUserInputMessageByRequestId({ messages, requestId: expected.requestId });
  if (
    !found ||
    (expected.messageId && found.messageId !== expected.messageId) ||
    (!bridgeInteractionOutlivesTurn(found.part) && args.activeTurnId !== expected.turnId)
  ) {
    return null;
  }
  const model = messages.find((message) => message.id === found.messageId)?.model;
  return { ...found, model: model?.trim() || null };
}

/** The request's own part in the loaded messages, in whatever state, or null. */
function findChildRequestPart(messages: readonly ChatMessage[], expected: ChildRequestIdentity) {
  const type = expected.kind === "approval" ? "approval" : "user_input";
  for (const message of messages) {
    if (expected.messageId && message.id !== expected.messageId) continue;
    const part = message.parts.find(
      (candidate): candidate is ApprovalPart | UserInputPart =>
        candidate.type === type && "requestId" in candidate && candidate.requestId === expected.requestId,
    );
    if (part) return part;
  }
  return null;
}

/**
 * Whether the loaded state proves the request is over, so the card may say
 * "answered or expired" and offer Close. Closing resolves the request for this
 * composer and for Bridge, so only evidence counts:
 *
 * - The request's own part is loaded and no longer waiting. A request only
 *   moves forward, so a stale copy can show it waiting but never answered.
 * - It is still waiting in a turn that is no longer running, or it is in none
 *   of the messages and every message is loaded: true only after this card's
 *   own fresh read (`freshlyRead`), since a stale cache shows both.
 *
 * Its message loaded without the request is a copy from before the request
 * was added, and a request older than the loaded page is unknown: neither is
 * over.
 */
export function isChildRequestSettled(args: {
  expected: ChildRequestIdentity;
  taskLoaded: boolean;
  messages: ChatMessage[] | undefined;
  messageCount: number | undefined;
  activeTurnId: string | null;
  freshlyRead: boolean;
}) {
  const { expected, messages } = args;
  if (!args.taskLoaded || !messages) return false;
  if (findChildPendingRequest({ expected, messages, activeTurnId: args.activeTurnId })) return false;
  const part = findChildRequestPart(messages, expected);
  if (part) {
    const waiting = part.type === "approval" ? part.state === "approval-requested" : part.state === "input-requested";
    return !waiting || args.freshlyRead;
  }
  if (isBridgeRequestShown(messages, expected)) return false;
  return args.freshlyRead && messages.length >= (args.messageCount ?? 0);
}

/**
 * Whether the card should read the child now: the request is neither waiting
 * nor proven over, and the child is not loaded or this card has not read it
 * fresh yet. A request that was waiting at mount and whose turn then ended
 * lands here too, since only a fresh read proves it expired. A failed read
 * waits instead of retrying in a loop.
 */
export function shouldReadChildRequest(args: {
  pending: boolean;
  settled: boolean;
  cold: boolean;
  freshlyRead: boolean;
  loadError: string | null;
}) {
  return !args.pending && !args.settled && (args.cold || !args.freshlyRead) && !args.loadError;
}

/**
 * Approvals and questions raised by tasks this one delegated, at any depth,
 * answered from this task's composer. Nothing here selects the child or
 * switches workspaces; the child's request is loaded on demand and answered
 * only while it still matches the identity the notification recorded.
 */
export function ChildRequestSlot(props: { taskId: string }) {
  useTranslation();
  const notifications = useAppStore((state) => state.notifications);
  const repositoryPath = useAppStore((state) => state.repositoryPath);
  const requests = useMemo(
    () =>
      selectDelegatedInteractionRequests({
        notifications,
        taskId: props.taskId,
        repositoryPath,
        now: Date.now(),
      }),
    [notifications, props.taskId, repositoryPath],
  );
  const focus = useAppStore((state) => {
    const request = state.focusPendingInteractionRequest;
    return request?.taskId === props.taskId && request.exact?.kind === "delegated" ? request : null;
  });
  const target = focus?.exact;
  const exact = target?.kind === "delegated"
    ? requests.find((request) => request.notificationId === target.notificationId && request.identity.requestId === target.requestId)
    : undefined;
  const current = exact ?? requests[0];
  if (!current) {
    return null;
  }
  return (
    <ChildRequestCard
      key={current.notificationId}
      request={current}
      focusNonce={exact ? focus?.nonce : undefined}
      queuedCount={requests.length - 1}
    />
  );
}

/**
 * Closes a child request that has nothing left to answer by settling the
 * notification its card is keyed by, the same way the task window settles a
 * request that can no longer be answered. The write persists, so the card does
 * not return on the next render or app start, and the next queued request
 * takes its place. When the write fails the store puts the notification back,
 * so the card returns at once and can be closed again.
 */
export async function dismissChildRequest(notificationId: string) {
  const saved = await useAppStore
    .getState()
    .markNotificationRead({ id: notificationId, resolvedAt: new Date().toISOString() });
  if (!saved) {
    toast.error(i18n.t("session:childRequestSlot.dismissFailed"));
  }
  return saved;
}

function ChildRequestCard(props: {
  request: DelegatedInteractionRequest;
  focusNonce?: number;
  queuedCount: number;
}) {
  useTranslation();
  // The card is keyed by notification, so its identity is fixed for its life.
  const [expected] = useState(props.request.identity);
  const [busy, setBusy] = useState(false);
  const [respondError, setRespondError] = useState<string | null>(null);
  // The last answer failed because nothing can deliver one any more.
  const [unanswerable, setUnanswerable] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [freshlyRead, setFreshlyRead] = useState(false);
  const { childTask, messages, messageCount, activeTurnId } = useChildRequestState(expected);
  const pending = useMemo(
    () => findChildPendingRequest({ expected, messages: messages ?? EMPTY_MESSAGES, activeTurnId }),
    [activeTurnId, expected, messages],
  );
  const settled = useMemo(
    () => isChildRequestSettled({ expected, taskLoaded: Boolean(childTask), messages, messageCount, activeTurnId, freshlyRead }),
    [activeTurnId, childTask, expected, freshlyRead, messageCount, messages],
  );
  // Like a Bridge row, a request that is neither waiting nor proven over is
  // read: the child loads (or re-reads), then older pages until the request
  // shows. That covers a stale cache at mount, a request whose turn ended
  // while it waited (only a fresh read proves it expired), and a child dropped
  // from the cache. A read in flight is never cancelled by the state it
  // writes; only unmounting drops its result.
  const cold = !childTask || !messages;
  const needsRead = shouldReadChildRequest({ pending: Boolean(pending), settled, cold, freshlyRead, loadError });
  // The card shows this child's request: keep its workspace cached while it
  // is on screen, or a load for another workspace could evict it and leave the
  // card re-reading it.
  useEffect(() => retainWorkspaceRuntimeCache(expected.workspaceId), [expected.workspaceId]);
  const mounted = useRef(false);
  const reading = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!needsRead || reading.current) return;
    reading.current = true;
    loadBridgeInteraction(expected)
      .then(() => loadBridgeRequestFromOlderMessages(expected))
      .then(
        () => {
          reading.current = false;
          if (!mounted.current) return;
          setLoadError(null);
          setFreshlyRead(true);
        },
        (cause: unknown) => {
          reading.current = false;
          if (!mounted.current) return;
          setLoadError(cause instanceof Error ? cause.message : i18n.t("session:childRequestSlot.extraCopy88"));
        },
      );
  }, [expected, needsRead]);

  function respond(response: BridgeInteractionResponse) {
    if (busy) return;
    const result = respondToBridgeInteraction(expected, response);
    if (!result.ok) {
      setRespondError(result.reason);
      return;
    }
    setRespondError(null);
    setUnanswerable(false);
    setBusy(true);
    const showDeliveryError = (detail: string) => {
      if (mounted.current) setRespondError(i18n.t("session:childRequestSlot.deliveryFailed", { detail }));
    };
    void result.delivery.then((outcome) => {
      // The slot closes either way; say which answer the child got.
      if (outcome.status === "delivered" && outcome.earlierAnswer) {
        toast.info(i18n.t("notifications:asyncQuestionAnswer.earlierAnswerDelivered"));
      }
      if (outcome.status !== "failed") return;
      showDeliveryError(outcome.message);
      if (outcome.unanswerable && mounted.current) setUnanswerable(true);
    }, (error: unknown) => {
      showDeliveryError(error instanceof Error ? error.message : String(error));
    }).finally(() => {
      if (mounted.current) setBusy(false);
    });
  }

  return (
    <ChildRequestView
      requestId={expected.requestId}
      focusNonce={props.focusNonce}
      childTitle={childTask?.title.trim() || props.request.childTaskTitle}
      providerId={childTask?.provider ?? props.request.providerId}
      pending={pending}
      queuedCount={props.queuedCount}
      busy={busy}
      // A response error belongs to a request still waiting; a read error, or
      // a read that never found the request, to one not yet known. Once the
      // state proves the request over, neither is current.
      error={
        pending
          ? respondError
          : settled
            ? null
            : (loadError ?? (freshlyRead && !cold && !busy ? i18n.t("session:childRequestSlot.extraCopy88") : null))
      }
      settled={settled}
      unanswerable={Boolean(pending) && unanswerable}
      onRespond={respond}
      onDismiss={() => void dismissChildRequest(props.request.notificationId)}
    />
  );
}

/** Presentation only, so the attribution and controls can be rendered from plain data. */
export function ChildRequestView(props: {
  requestId: string;
  focusNonce?: number;
  childTitle: string;
  providerId: ProviderId | null;
  pending: ChildPendingRequest | null;
  queuedCount: number;
  busy: boolean;
  error: string | null;
  /** The loaded state proves the request is over (`isChildRequestSettled`). */
  settled: boolean;
  /**
   * Still waiting, but the last answer failed because nothing can deliver one
   * any more (`InteractionAnswerOutcome.unanswerable`): retrying cannot help.
   */
  unanswerable?: boolean;
  onRespond: (response: BridgeInteractionResponse) => void;
  /** Hides a request that has nothing left to answer. */
  onDismiss?: () => void;
}) {
  useTranslation();
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (props.focusNonce) sectionRef.current?.focus({ preventScroll: true });
  }, [props.focusNonce]);
  const { pending, busy, error } = props;
  const disabledReason = busy ? i18n.t("session:childRequestSlot.extraCopy89") : undefined;
  const statusText = error
    ? error
    : busy
      ? i18n.t("session:childRequestSlot.statusText")
      : pending
        ? null
        : props.settled
          ? i18n.t("session:childRequestSlot.statusText2")
          : i18n.t("session:childRequestSlot.statusText3");
  // Only a request the loaded state proves over, or one an answer proved can
  // no longer be delivered, can be closed. Any other pending one is answered or
  // denied, one being delivered settles on its own, and one that could not be
  // read may still be waiting, so closing it would hide a live request from
  // this composer and from Bridge.
  const dismissible = Boolean(props.onDismiss) && !busy &&
    (props.unanswerable === true || (props.settled && !pending && !error));

  return (
    <section
      aria-label={i18n.t("session:childRequestSlot.ariaLabel")}
      className={sx(styles.section, pending?.part.type === "user_input" ? styles.sectionCapped : null)}
      data-delegated-request-id={props.requestId}
      ref={sectionRef}
      tabIndex={-1}
    >
      <div className={sx(styles.header)}>
        <p className={sx(styles.attribution)}>
          <span className={sx(styles.eyebrow)}>{i18n.t("session:childRequestSlot.childRequestView")}</span>
          <span className={sx(styles.childTitle)} title={props.childTitle}>
            {props.childTitle}
          </span>
          <AgentIdentity compact providerId={props.providerId} model={pending?.model} />
        </p>
        {props.queuedCount > 0 ? (
          <span className={sx(styles.queued)}>+{props.queuedCount} {i18n.t("session:childRequestSlot.childRequestView2")}</span>
        ) : null}
        {dismissible ? (
          <Button
            variant="quiet"
            size="xs"
            iconOnly
            aria-label={i18n.t("session:childRequestSlot.dismiss")}
            title={i18n.t("session:childRequestSlot.dismiss")}
            xstyle={[styles.dismiss, props.queuedCount > 0 ? null : styles.dismissEnd]}
            onClick={props.onDismiss}
          >
            <X aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      {pending?.part.type === "approval" ? (
        // A child's approval is delivered through the delegating host, which
        // does not carry a standing grant, so "Always allow" is not offered.
        <ToolApprovalCard
          allowAlways={false}
          busy={busy}
          density="compact"
          onDecide={(decision) =>
            props.onRespond({ kind: "approval", approved: decision.approved })
          }
          part={pending.part}
        />
      ) : null}
      {pending?.part.type === "user_input" ? (
        <UserInputCard key={pending.part.requestId}
          toolName={pending.part.toolName}
          questions={pending.part.questions}
          state={pending.part.state}
          answers={pending.part.answers}
          presentation="embedded"
          disabled={busy}
          disabledReason={disabledReason}
          onSubmit={(answers) => props.onRespond({ kind: "user-input", answers })}
          onDeny={() => props.onRespond({ kind: "user-input", denied: true })}
        />
      ) : null}
      {statusText ? (
        <p
          role={error ? "alert" : "status"}
          aria-live="polite"
          className={sx(styles.status, error ? styles.error : null)}
        >
          {statusText}
        </p>
      ) : null}
    </section>
  );
}

/** Row-local reads of the child's live state; each selector returns a stored reference. */
function useChildRequestState(expected: ChildRequestIdentity) {
  const isActive = (state: ReturnType<typeof useAppStore.getState>) =>
    state.repositoryPath === expected.repositoryPath &&
    state.activeWorkspaceId === expected.workspaceId;
  const session = (state: ReturnType<typeof useAppStore.getState>) =>
    isActive(state) ? state : state.workspaceRuntimeCacheById[expected.workspaceId];
  const childTask = useAppStore((state) =>
    session(state)?.tasks.find((task) => task.id === expected.taskId),
  );
  const messages = useAppStore((state) => session(state)?.messagesByTask[expected.taskId]);
  const messageCount = useAppStore((state) => session(state)?.messageCountByTask[expected.taskId]);
  const activeTurnId = useAppStore((state) => session(state)?.activeTurnIdsByTask[expected.taskId]);
  return { childTask, messages, messageCount, activeTurnId: activeTurnId ?? null };
}
