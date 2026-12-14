import { i18n, type I18nKey } from "@/i18n/runtime";
import type {
  BridgeAttentionKind,
  BridgeAttentionTier,
} from "./attention-projection";
import type { BridgeAttentionSnoozeDurationId } from "./attention-snooze";
import type { WorkQueueLane } from "./work-attention-order";

/**
 * Bridge's words, kept in one place so every entry point says the same thing.
 *
 * The blocking tier and the sidebar lane it fills are both "Action required";
 * the review tier and its lane are both "In review" (the lane names fixed in
 * `docs/architecture/agent-platform-taxonomy.md`). The inbox headings, the
 * sidebar Work queue, the board filter and the top bar read these instead of
 * keeping their own synonyms, and the kind labels are shared by the inbox,
 * the notification bell and the table view.
 */
export const BRIDGE_TIER_LABEL: Record<BridgeAttentionTier, string> = {
  get blocking() { return i18n.t("bridge:vocabulary.actionRequired"); },
  get review() { return i18n.t("bridge:vocabulary.inReview"); },
};

export const BRIDGE_LANE_LABEL: Record<WorkQueueLane, string> = {
  get "action-required"() { return i18n.t("bridge:vocabulary.actionRequired"); },
  get "in-progress"() { return i18n.t("bridge:vocabulary.inProgress"); },
  get "in-review"() { return i18n.t("bridge:vocabulary.inReview"); },
  get idle() { return i18n.t("bridge:vocabulary.idle"); },
};

/** What an attention item is, as its row badge says it. */
export const BRIDGE_ATTENTION_KIND_LABEL: Record<BridgeAttentionKind, string> = {
  get "user-input"() { return i18n.t("bridge:vocabulary.kind.userInput"); },
  get approval() { return i18n.t("bridge:vocabulary.kind.approval"); },
  get "run-failed"() { return i18n.t("bridge:vocabulary.kind.runFailed"); },
  get "turn-stalled"() { return i18n.t("bridge:vocabulary.kind.turnStalled"); },
  get "result-ready"() { return i18n.t("bridge:vocabulary.kind.resultReady"); },
  get "pr-changes-requested"() { return i18n.t("bridge:vocabulary.kind.prChangesRequested"); },
  get "pr-checks-failed"() { return i18n.t("bridge:vocabulary.kind.prChecksFailed"); },
  get "pr-merge-conflict"() { return i18n.t("bridge:vocabulary.kind.prMergeConflict"); },
  get "pr-behind-base"() { return i18n.t("bridge:vocabulary.kind.prBehindBase"); },
  get "pr-ready-to-merge"() { return i18n.t("bridge:vocabulary.kind.prReadyToMerge"); },
  get "agent-run-sign-off"() { return i18n.t("bridge:vocabulary.kind.agentRunSignOff"); },
  get "agent-run-blocked"() { return i18n.t("bridge:vocabulary.kind.agentRunBlocked"); },
  get "agent-run-stuck"() { return i18n.t("bridge:vocabulary.kind.agentRunStuck"); },
  get "tars-decision"() { return i18n.t("bridge:vocabulary.kind.tarsDecision"); },
  get "tars-blocked"() { return i18n.t("bridge:vocabulary.kind.tarsBlocked"); },
};

/** How long a snooze hides a row, as the row menu and the bulk menu say it. */
export const BRIDGE_SNOOZE_DURATION_LABEL_KEY = {
  "1h": "bridge:snoozeDuration.oneHour",
  "4h": "bridge:snoozeDuration.fourHours",
  "1d": "bridge:snoozeDuration.oneDay",
  "1w": "bridge:snoozeDuration.oneWeek",
} as const satisfies Record<BridgeAttentionSnoozeDurationId, I18nKey>;

/**
 * The Action required count as a sentence ("2 waiting on you"), so the live
 * region that carries it says what the number counts instead of a bare digit.
 */
export function describeBridgeWaitingCount(blockingCount: number) {
  return blockingCount > 0
    ? i18n.t("bridge:vocabulary.waitingOnYou", { count: blockingCount })
    : i18n.t("bridge:vocabulary.nothingWaitingOnYou");
}

/**
 * "Bridge View · 2 actions required · 3 in review": the blocking count first,
 * review items named separately, each part present only when it counts.
 */
export function describeBridgeAttentionCounts(args: {
  blockingCount: number;
  reviewCount: number;
}) {
  return [
    i18n.t("bridge:bridgeView.bridgeView"),
    args.blockingCount > 0
      ? i18n.t("bridge:vocabulary.actionRequiredCount", { count: args.blockingCount })
      : null,
    args.reviewCount > 0
      ? i18n.t("bridge:vocabulary.inReviewCount", { count: args.reviewCount })
      : null,
  ]
    .filter((part): part is string => Boolean(part))
    .join(" · ");
}

/** What opening an attention item does, for its accessible name. */
export function describeBridgeAttentionPrimaryAction(kind: BridgeAttentionKind) {
  switch (kind) {
    case "user-input":
      return i18n.t("bridge:vocabulary.primaryAction.openQuestion");
    case "approval":
      return i18n.t("bridge:vocabulary.primaryAction.openApproval");
    case "run-failed":
      return i18n.t("bridge:vocabulary.primaryAction.openFailure");
    case "turn-stalled":
      return i18n.t("bridge:vocabulary.primaryAction.openTurn");
    case "result-ready":
      return i18n.t("bridge:vocabulary.primaryAction.reviewResult");
    case "pr-changes-requested":
    case "pr-checks-failed":
    case "pr-merge-conflict":
    case "pr-behind-base":
      return i18n.t("bridge:vocabulary.primaryAction.openWorkspace");
    case "pr-ready-to-merge":
      return i18n.t("bridge:vocabulary.primaryAction.openMergeControls");
    case "agent-run-sign-off":
      return i18n.t("bridge:vocabulary.primaryAction.reviewSignOff");
    case "agent-run-blocked":
    case "agent-run-stuck":
      return i18n.t("bridge:vocabulary.primaryAction.openRun");
    case "tars-decision":
      return i18n.t("bridge:vocabulary.primaryAction.reviewTarsDecision");
    case "tars-blocked":
      return i18n.t("bridge:vocabulary.primaryAction.openTarsBlocked");
  }
}
