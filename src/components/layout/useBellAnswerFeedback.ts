import { useEffect, useRef, useState } from "react";
import {
  beginApprovalDelivery,
  settleApprovalDelivery,
  type ApprovalDeliveryPhase,
} from "@/components/session/approval-delivery-guard";
import type { BridgeInboxEntry } from "@/lib/bridge/inbox-model";
import type { AppState, InteractionAnswerOutcome } from "@/store/app-store.types";
import { useAppStore } from "@/store/app.store";
import {
  answerFromBell,
  readBellRequest,
  readBellRequestTarget,
  settleBellRequest,
  type BellAnswer,
} from "@/store/bell-quick-answer";

export const BELL_ANSWER_FEEDBACK_MS = 2_000;
/** `deliveredEarlier`: an earlier answer to the question was delivered instead of this one. */
export type BellAnswerStatus = "sending" | "settling" | "delivered" | "deliveredEarlier" | "skipped" | "failed";

type AnswerFeedback = {
  entry: BridgeInboxEntry;
  index: number;
  status: BellAnswerStatus;
};

/**
 * Answer from the bell through the approval delivery guard the composer uses,
 * so one approval request gets at most one decision on its way. Null when a
 * decision for the request is already on its way (or unconfirmed within the
 * guard): nothing is sent. A failed delivery keeps the guard, since the
 * provider may still have the decision; it lets go once the request settles.
 */
export async function deliverBellAnswer(
  getState: () => AppState,
  entry: BridgeInboxEntry,
  answer: BellAnswer,
): Promise<InteractionAnswerOutcome | null> {
  const target = "approved" in answer ? readBellRequestTarget(entry) : null;
  if (target && !beginApprovalDelivery(target.taskId, target.requestId)) return null;
  const outcome = await answerFromBell(getState, entry, answer);
  if (target && outcome.status !== "failed") settleApprovalDelivery(target.taskId, target.requestId);
  return outcome;
}

/**
 * How a bell approval row stands with its delivery:
 * - `waiting`: a decision for the request is within the guard; no choices.
 * - `unconfirmed`: the bell's delivery failed or went unconfirmed and the same
 *   request is still pending; the choices come back with a note.
 * - `closed`: the bell's delivery failed and the request is no longer pending.
 */
export function resolveBellApprovalDelivery(args: {
  feedback?: BellAnswerStatus;
  requestPending: boolean;
  deliveryPhase: ApprovalDeliveryPhase | null;
}): "none" | "waiting" | "unconfirmed" | "closed" {
  if (!args.requestPending) return args.feedback === "failed" ? "closed" : "none";
  if (args.deliveryPhase === "sending") return "waiting";
  return args.deliveryPhase === "unconfirmed" || args.feedback === "failed" ? "unconfirmed" : "none";
}

export function useBellAnswerFeedback() {
  const [feedback, setFeedback] = useState<ReadonlyMap<string, AnswerFeedback>>(() => new Map());
  const pending = useRef(new Set<string>());
  const timers = useRef(new Map<string, number>());

  useEffect(() => {
    const current = timers.current;
    return () => current.forEach(window.clearTimeout);
  }, []);

  async function submitAnswer(entry: BridgeInboxEntry, index: number, answer?: BellAnswer) {
    if (pending.current.has(entry.id)) return;
    const state = useAppStore.getState();
    if (!answer && readBellRequest(state, entry).status !== "stale") return;
    pending.current.add(entry.id);
    const show = (status: BellAnswerStatus) =>
      setFeedback((previous) => new Map(previous).set(entry.id, { entry, index, status }));
    const remove = () => {
      timers.current.delete(entry.id);
      setFeedback((previous) => {
        const next = new Map(previous);
        next.delete(entry.id);
        return next;
      });
    };
    show(answer ? "sending" : "settling");
    try {
      if (!answer) {
        if (await settleBellRequest(state, entry)) remove();
        else show("failed");
        return;
      }
      const outcome = await deliverBellAnswer(useAppStore.getState, entry, answer);
      if (!outcome) {
        // Another decision for this request is on its way; the row shows it.
        remove();
        return;
      }
      const status = outcome.status === "delivered" && outcome.earlierAnswer ? "deliveredEarlier" : outcome.status;
      show(status);
      if (status !== "failed") {
        timers.current.set(entry.id, window.setTimeout(remove, BELL_ANSWER_FEEDBACK_MS));
      }
    } catch {
      show("failed");
    } finally {
      pending.current.delete(entry.id);
    }
  }

  return { feedback, submitAnswer };
}
