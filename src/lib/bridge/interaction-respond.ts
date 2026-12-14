import { i18n } from "@/i18n/runtime";
import {
  resolveBridgeCurrentTaskControlState,
  validateBridgeInteractionAction,
  type BridgeControlValidation,
  type BridgeInteractionControlIdentity,
} from "@/lib/bridge/control-plane";
import { findPendingUserInputMessageByRequestId } from "@/store/provider-message.utils";
import { canAnswerUserInputWithoutTurn } from "@/lib/notifications/interaction-policy";
import { useAppStore } from "@/store/app.store";
import type { InteractionAnswerOutcome } from "@/store/app-store.types";
import type { ApprovalPart, UserInputPart } from "@/types/chat";

/**
 * A question that did not pause its turn: it can still be answered after the
 * turn ends, so every Bridge surface matches it without the turn.
 */
export function bridgeInteractionOutlivesTurn(
  part: ApprovalPart | UserInputPart | null | undefined,
) {
  return part?.type === "user_input" && canAnswerUserInputWithoutTurn(part);
}

export type BridgeInteractionResponse =
  | { kind: "approval"; approved: boolean; scope?: "once" | "always" }
  | { kind: "user-input"; answers?: Record<string, string>; denied?: boolean };

/**
 * Answers a pending request from outside its task — a Bridge row, a parent's
 * slot for a delegated child — through the store's normal respond actions, so
 * the task records the answer exactly as if it had been given there.
 *
 * The response goes out only while the task still shows that exact request:
 * same repository, workspace, task, turn, request and message, read from the
 * state at the moment of sending. An asynchronous question did not pause its
 * turn and may outlive it, so it is matched without the turn.
 */
export function respondToBridgeInteraction(
  expected: BridgeInteractionControlIdentity,
  response: BridgeInteractionResponse,
): Extract<BridgeControlValidation, { ok: false }> | {
  ok: true;
  messageId: string;
  delivery: Promise<InteractionAnswerOutcome>;
} {
  const state = useAppStore.getState();
  const current = resolveBridgeCurrentTaskControlState({ state, expected });
  const asyncQuestion =
    expected.kind === "user-input" &&
    bridgeInteractionOutlivesTurn(
      findPendingUserInputMessageByRequestId({
        messages: current.messages,
        requestId: expected.requestId,
      })?.part,
    );
  const validation = validateBridgeInteractionAction({
    expected: asyncQuestion ? { ...expected, turnId: null } : expected,
    current,
  });
  if (!validation.ok || response.kind !== expected.kind) {
    return validation.ok
      ? { ok: false, reason: i18n.t("app:errors.childMismatch") }
      : validation;
  }
  if (!validation.messageId) {
    return { ok: false, reason: i18n.t("app:errors.childMissingTarget") };
  }
  const target = { taskId: expected.taskId, messageId: validation.messageId, requestId: expected.requestId };
  const delivery = response.kind === "approval"
    ? state.resolveApproval({
      ...target,
      approved: response.approved,
      ...(response.approved && response.scope === "always"
        ? { scope: "always" as const }
        : {}),
      onUnanswerable: "close",
    })
    : state.resolveUserInput({
      ...target,
      answers: response.answers,
      denied: response.denied,
      onUnanswerable: "close",
    });
  return { ok: true, messageId: validation.messageId, delivery };
}
