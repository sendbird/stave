import { i18n } from "@/i18n";
import { useCallback, useRef, useState } from "react";
import {
  applyBridgeBulkPlan,
  countBridgeBulkOutcome,
  countBridgeBulkPlan,
  revertBridgeBulkOutcome,
  type BridgeBulkOperations,
  type BridgeBulkOutcome,
  type BridgeBulkPlan,
} from "@/lib/bridge/attention-bulk";
import {
  BRIDGE_ATTENTION_CLEAR_SNOOZE_MS,
  resolveSnoozeDeadline,
} from "@/lib/bridge/attention-snooze";
import {
  clearBridgeAttentionSnoozes,
  snoozeBridgeAttention,
} from "@/lib/bridge/attention-snooze-client";
import { offerUndoToast } from "@/lib/notifications/pending-undo";
import { toast } from "@/lib/notifications/toast";
import {
  listResultReviews,
  setResultMarkedReviewed,
  setResultsReviewed,
} from "@/lib/reviews/result-review-client";
import { resultReviewKey, type ResultReviewScope } from "@/lib/reviews/result-review";
import { useAppStore } from "@/store/app.store";

/** Which of `scopes` still wait for review, from the durable store itself. */
async function listPendingResults(scopes: ResultReviewScope[], markedReviewed = false) {
  const workspaceIds = [...new Set(scopes.map((scope) => scope.workspaceId))];
  const pendingKeys = new Set<string>();
  for (let offset = 0; ; offset += 200) {
    const page = await listResultReviews({
      workspaceIds,
      latestPerTask: true,
      pendingOnly: !markedReviewed,
      includeEvidence: false,
      limit: 200,
      offset,
    });
    for (const result of page.results) {
      if (!markedReviewed || !result.markedReviewedAt) pendingKeys.add(resultReviewKey(result));
    }
    if (!page.hasMore || page.results.length === 0) break;
  }
  return scopes.filter((scope) => pendingKeys.has(resultReviewKey(scope)));
}

/** The store-backed writers a Bridge bulk plan runs with. */
export function bridgeBulkOperations(): BridgeBulkOperations {
  return {
    listPendingResults,
    setResultsReviewed,
    setResultMarkedReviewed,
    markNotificationRead: async (args) => {
      const notification = useAppStore
        .getState()
        .notifications.find((item) => item.id === args.id);
      // Read elsewhere since Bridge listed it: nothing to change or count.
      if (!notification || notification.readAt) return false;
      // A failed write is rolled back: count it as failed, not as done.
      if (!(await useAppStore.getState().markNotificationRead(args))) {
        throw new Error(`Could not mark notification ${args.id} read`);
      }
      return true;
    },
    snoozeBridgeAttention,
    clearBridgeAttentionSnoozes,
  };
}

/**
 * Applies a bulk clear plan and says what happened. The toast counts only what
 * saved and offers guarded Undo for snoozes. Result and notification reads
 * cannot be safely taken back across writers; the toast says so. Failures are
 * reported separately, never as cleared.
 */
export function useBridgeBulkActions() {
  const [applying, setApplying] = useState(false);
  const applyingRef = useRef(false);

  const apply = useCallback(async (plan: BridgeBulkPlan): Promise<BridgeBulkOutcome | null> => {
    if (countBridgeBulkPlan(plan) === 0 || applyingRef.current) {
      return null;
    }
    applyingRef.current = true;
    setApplying(true);
    const operations = bridgeBulkOperations();
    const outcome = await applyBridgeBulkPlan({
      plan,
      operations,
      resolvedAt: new Date().toISOString(),
      snoozedUntil: resolveSnoozeDeadline({ durationMs: plan.snoozeDurationMs ?? BRIDGE_ATTENTION_CLEAR_SNOOZE_MS }),
    }).finally(() => {
      applyingRef.current = false;
      setApplying(false);
    });

    const cleared = countBridgeBulkOutcome(outcome);
    if (cleared > 0) {
      const title = plan.markedReviewed
        ? i18n.t("bridge:bulkAttention.markedReviewed", { count: cleared })
        : plan.snoozeDurationMs !== undefined
        ? i18n.t("bridge:bulkAttention.snoozed", { count: cleared })
        : i18n.t("bridge:bulk.cleared", { count: cleared });
      const description =
        [
          outcome.read.length > 0 || outcome.readResults > 0 ? i18n.t("bridge:bulk.readsCannotBeUndone") : null,
          outcome.markedReviewed
            ? i18n.t("bridge:bulkAttention.reviewMarksUndoInTask")
            : null,
        ]
          .filter(Boolean)
          .join(" ") || undefined;
      if (outcome.snoozed.length > 0) {
        offerUndoToast(title, {
          undoLabel: i18n.t("bridge:bulk.undo"),
          onUndo: () => {
            void revertBridgeBulkOutcome(outcome, operations).then((ok) => {
              if (!ok) toast.error(i18n.t("bridge:bulk.undoFailed"));
            });
          },
          description,
        });
      } else {
        toast.success(title, description ? { description } : undefined);
      }
    }
    if (cleared === 0 && outcome.failed === 0) {
      toast.info(i18n.t(plan.markedReviewed ? "bridge:bulkAttention.alreadyReviewed" : "bridge:bulk.alreadyCleared"));
    }
    if (outcome.failed > 0) {
      toast.error(i18n.t(plan.markedReviewed ? "bridge:bulkAttention.reviewFailed" : "bridge:bulk.failed", { count: outcome.failed }));
    }
    return outcome;
  }, []);

  return { apply, applying };
}
