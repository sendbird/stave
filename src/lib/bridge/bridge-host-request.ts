import { getNotificationInteractionMessageId, getNotificationInteractionRequestId } from "@/lib/notifications/attention-reconcile";
import { loadTaskMessagesPage } from "@/lib/db/workspaces.db";
import { resolveBridgeCurrentTaskControlState, type BridgeInteractionControlIdentity } from "@/lib/bridge/control-plane";
import type { BridgeInteractionResponse } from "@/lib/bridge/interaction-respond";
import { readProviderLiveTurns } from "@/lib/providers/live-turns";
import { useAppStore } from "@/store/app.store";
import { findPendingApprovalMessageByRequestId, findPendingUserInputMessageByRequestId } from "@/store/provider-message.utils";
import type { ApprovalPart, UserInputPart } from "@/types/chat";

type RequestPart = ApprovalPart | UserInputPart;

/**
 * Never hydrate a different repository into the active store. A blocking
 * request can be answered by the host if we can show its exact message and
 * prove the host still owns its waiting turn. Async answers require a new
 * message in the owning task and therefore stay there.
 */
export async function readBridgeHostRequest(expected: BridgeInteractionControlIdentity, includeResolved = false): Promise<RequestPart | null> {
  const { workspaceId, taskId, turnId, messageId, requestId, kind } = expected;
  const host = window.api?.localMcp;
  const state = useAppStore.getState();
  if (!turnId || !messageId || state.repositoryPath === expected.repositoryPath ||
      !(kind === "approval" ? host?.respondApproval : host?.respondUserInput) ||
      resolveBridgeCurrentTaskControlState({ expected, state }).workspaceId !== workspaceId) return null;
  const [live, page] = await Promise.all([
    readProviderLiveTurns(window.api?.provider?.listLiveTurns),
    loadTaskMessagesPage({ workspaceId, taskId, messageId, preserveStreaming: true, limit: 1 }),
  ]);
  const messages = page.messages.filter(message => message.id === messageId && message.turnId === turnId);
  if (includeResolved) {
    const recorded = messages.flatMap(message => message.parts).find((part): part is RequestPart =>
      (kind === "approval" ? part.type === "approval" : part.type === "user_input") &&
      "requestId" in part && part.requestId === requestId);
    if (recorded && recorded.state !== "input-requested" && recorded.state !== "approval-requested") {
      resolveHostNotice(expected);
      return recorded;
    }
  }
  if (!live?.turns.some(turn => turn.turnId === turnId && turn.taskId === taskId && turn.awaitingUser)) return null;
  const pending = kind === "approval"
    ? findPendingApprovalMessageByRequestId({ messages, requestId })
    : findPendingUserInputMessageByRequestId({ messages, requestId });
  if (!pending || (pending.part.type === "user_input" && pending.part.delivery === "async")) return null;
  return pending.part;
}

export async function answerBridgeHostRequest(
  expected: BridgeInteractionControlIdentity,
  shown: RequestPart,
  response: BridgeInteractionResponse,
): Promise<"delivered" | "closed" | "unknown"> {
  const { workspaceId, taskId, requestId, messageId, turnId } = expected;
  if (response.kind !== expected.kind || !turnId || !messageId ||
      (response.kind === "approval" && response.scope === "always")) return "unknown";
  const current = await readBridgeHostRequest(expected);
  if (!current || JSON.stringify(current) !== JSON.stringify(shown)) return "unknown";
  const target = { workspaceId, taskId, requestId, expectedMessageId: messageId, expectedTurnId: turnId };
  const host = window.api?.localMcp;
  const reply = response.kind === "approval"
    ? await host?.respondApproval?.({ ...target, approved: response.approved })
    : await host?.respondUserInput?.({ ...target, answers: response.answers, denied: response.denied });
  if (reply?.reason === "already-answered" || reply?.reason === "request-interrupted") {
    resolveHostNotice(expected);
    return "closed";
  }
  if (!reply?.ok || !reply.result?.ok || reply.result.workspaceId !== workspaceId ||
      reply.result.taskId !== taskId || reply.result.requestId !== requestId) return "unknown";
  resolveHostNotice(expected);
  return "delivered";
}

function resolveHostNotice(expected: BridgeInteractionControlIdentity) {
  const { workspaceId, taskId, requestId, messageId, turnId } = expected;
  // The active project's message reconciler never sees this host-only update.
  // A notification write failure must not lead to replaying a delivered decision.
  const state = useAppStore.getState();
  const kind = expected.kind === "approval" ? "task.approval_requested" : "task.user_input_requested";
  const resolvedAt = new Date().toISOString();
  for (const notice of state.notifications) {
    if (!notice.resolvedAt && notice.kind === kind && notice.repositoryPath === expected.repositoryPath &&
        notice.workspaceId === workspaceId && notice.taskId === taskId && notice.turnId === turnId &&
        getNotificationInteractionMessageId(notice) === messageId && getNotificationInteractionRequestId(notice) === requestId) {
      void state.markNotificationRead({ id: notice.id, resolvedAt }).catch(() => false);
    }
  }
}
