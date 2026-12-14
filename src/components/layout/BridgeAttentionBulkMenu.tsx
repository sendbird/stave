import { useTranslation } from "@/i18n";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui";
import {
  countBridgeBulkPlan,
  pickBridgeBulkEffect,
  planBridgeAttentionSnooze,
  planBridgeOutcomeRead,
  planBridgeOutcomeReview,
  planBridgeReviewClear,
  summarizeBridgeBulkPlan,
  type BridgeBulkEffect,
  type BridgeBulkPlan,
} from "@/lib/bridge/attention-bulk";
import type { BridgeAttentionItem } from "@/lib/bridge/attention-projection";
import { getBridgeAttentionTier } from "@/lib/bridge/attention-projection";
import { BRIDGE_ATTENTION_SNOOZE_DURATIONS } from "@/lib/bridge/attention-snooze";
import { BRIDGE_SNOOZE_DURATION_LABEL_KEY } from "@/lib/bridge/bridge-vocabulary";
import { inboxRowStyles as rowStyles } from "./inbox-row.styles";

/** Shared by Bridge and the bell: read outcomes, or temporarily hide any need. */
export function BridgeAttentionBulkMenu(props: {
  items: readonly BridgeAttentionItem[];
  busy: boolean;
  onApply: (plan: BridgeBulkPlan) => void;
}) {
  const { t } = useTranslation(["bridge"]);
  if (props.items.length === 0) return null;
  const readPlan = planBridgeOutcomeRead(props.items);
  const readableCount = countBridgeBulkPlan(readPlan);
  const reviewPlan = planBridgeOutcomeReview(props.items);
  const reviewableCount = countBridgeBulkPlan(reviewPlan);
  const total = new Set(props.items.map((item) => item.id)).size;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            size="sm"
            variant="ghost"
            xstyle={rowStyles.rowAction}
            disabled={props.busy}
          />
        }
      >
        {t("bridge:bulkAttention.manage", { count: total })}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>
          {t("bridge:bulkAttention.scope", { count: props.items.filter((item) => getBridgeAttentionTier(item.kind) === "blocking").length })}
        </DropdownMenuLabel>
        {readableCount > 0 ? (
          <DropdownMenuItem onSelect={() => props.onApply(readPlan)}>
            {t("bridge:bulkAttention.readOutcomes", { count: readableCount })}
          </DropdownMenuItem>
        ) : null}
        {reviewableCount > 0 ? (
          <DropdownMenuItem onSelect={() => props.onApply(reviewPlan)}>
            {t("bridge:bulkAttention.reviewResults", { count: reviewableCount })}
          </DropdownMenuItem>
        ) : null}
        {readableCount > 0 || reviewableCount > 0 ? <DropdownMenuSeparator /> : null}
        <DropdownMenuLabel>
          {t("bridge:bulkAttention.snoozeLabel", { count: total })}
        </DropdownMenuLabel>
        {BRIDGE_ATTENTION_SNOOZE_DURATIONS.map((duration) => (
          <DropdownMenuItem
            key={duration.id}
            onSelect={() => props.onApply(planBridgeAttentionSnooze(props.items, duration.ms))}
          >
            {t("bridge:bulkAttention.snoozeFor", {
              count: total,
              duration: t(BRIDGE_SNOOZE_DURATION_LABEL_KEY[duration.id]),
            })}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>
          {t("bridge:bulkAttention.requestsUnanswered")}
        </DropdownMenuLabel>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const BULK_EFFECT_LABEL_KEY = {
  "review-results": "bridge:bulkAttention.readResults",
  "read-notifications": "bridge:bulk.readNotifications",
  "hide-for-a-day": "bridge:bulk.hideForADay",
} as const satisfies Record<BridgeBulkEffect, string>;

/**
 * `Clear all` for the `In review` group, as a menu that says what it will do
 * before it does it: each effect with its count (mark results read, mark
 * notifications read, hide pull requests for a day), any one of them alone,
 * or all of them. Pending interactions stay outside this clear plan.
 */
export function BridgeReviewClearMenu(props: {
  items: readonly BridgeAttentionItem[];
  busy: boolean;
  onApply: (plan: BridgeBulkPlan) => void;
}) {
  const { t: tI18n } = useTranslation(["bridge"]);
  const plan = planBridgeReviewClear(props.items);
  const total = countBridgeBulkPlan(plan);
  const effects = summarizeBridgeBulkPlan(plan);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            size="sm"
            variant="ghost"
            xstyle={rowStyles.rowAction}
            disabled={props.busy || total === 0}
            aria-label={
              props.items.length === 1
                ? tI18n("bridge:bridgeAttentionInbox.clearOneInReview")
                : tI18n("bridge:bridgeAttentionInbox.clearAllInReview", { reviewCount: props.items.length })
            }
          />
        }
      >
        {tI18n("bridge:bridgeAttentionInbox.clearAll")}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{tI18n("bridge:bulk.menuLabel")}</DropdownMenuLabel>
        {effects.map((summary) => (
          <DropdownMenuItem
            key={summary.effect}
            onSelect={() => props.onApply(pickBridgeBulkEffect(plan, summary.effect))}
          >
            {tI18n(BULK_EFFECT_LABEL_KEY[summary.effect], { count: summary.count })}
          </DropdownMenuItem>
        ))}
        {effects.length > 1 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => props.onApply(plan)}>
              {tI18n("bridge:bulk.applyAll", { count: total })}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
