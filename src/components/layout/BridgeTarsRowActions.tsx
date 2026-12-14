import { useState } from "react";
import { useTranslation } from "@/i18n";
import { sx } from "@/components/aui/utils/stylex";
import { Button } from "@/components/ui";
import type { BridgeAttentionItem } from "@/lib/bridge/attention-projection";
import { confirmBridgeTarsDecision } from "@/lib/bridge/tars-decision-confirm";
import { isTarsTaskOperation, type TarsControlOperation } from "@/lib/tars/types";
import { openBridgeTarsItem } from "./inbox-actions";
import { tarsBridge } from "@/store/tars-snapshot-store";
import { inboxRowStyles as rowStyles } from "./inbox-row.styles";

const CONFIRM_LABEL_KEY = {
  pause: "bridge:tarsAttention.confirm.pause",
  resume: "bridge:tarsAttention.confirm.resume",
  cancel: "bridge:tarsAttention.confirm.cancel",
  takeover: "bridge:tarsAttention.confirm.takeover",
  handBack: "bridge:tarsAttention.confirm.handBack",
  acceptCompletion: "bridge:tarsAttention.confirm.acceptCompletion",
  startNow: "bridge:tarsAttention.confirm.startNow",
  extend: "bridge:tarsAttention.confirm.extend",
  retryStage: "bridge:tarsAttention.confirm.retryStage",
  skipStage: "bridge:tarsAttention.confirm.skipStage",
  signOff: "bridge:tarsAttention.confirm.signOff",
  approve: "bridge:tarsAttention.confirm.approve",
  deny: "bridge:tarsAttention.confirm.deny",
  answer: "bridge:tarsAttention.confirm.answer",
  message: "bridge:tarsAttention.confirm.message",
  requestChanges: "bridge:tarsAttention.confirm.requestChanges",
} as const satisfies Record<TarsControlOperation, string>;

/**
 * Confirm on a Tars decision row: names what it confirms, sends it through
 * Tars, and on a refusal says why in the row, translated.
 */
export function BridgeTarsDecisionConfirm(props: { item: BridgeAttentionItem; disabled: boolean }) {
  const { t } = useTranslation(["bridge", "shell"]);
  const [pending, setPending] = useState(false);
  const [failureKey, setFailureKey] = useState<string | null>(null);
  const decision = props.item.tarsDecision;
  // An answer in the task (approve, answer, words) is confirmed only on the conversation card that shows it; the row offers Tars instead.
  if (!decision || isTarsTaskOperation(decision.operation)) return null;
  const label = t(CONFIRM_LABEL_KEY[decision.operation]);
  const confirm = async () => {
    setPending(true);
    setFailureKey(null);
    const outcome = await confirmBridgeTarsDecision(props.item, tarsBridge());
    setPending(false);
    if (!outcome.ok) setFailureKey(outcome.reasonKey);
  };
  return (
    <>
      <Button
        type="button"
        size="sm"
        xstyle={rowStyles.rowAction}
        disabled={props.disabled || pending}
        aria-label={t("bridge:tarsAttention.confirmLabel", { action: label, title: props.item.taskTitle ?? "" })}
        onClick={() => void confirm()}
      >
        {label}
      </Button>
      {failureKey ? (
        <span className={sx(rowStyles.rowError)} role="alert">
          {t(failureKey as "shell:tars.controlReasons.unknown")}
        </span>
      ) : null}
    </>
  );
}

/** Opens Tars, where the conversation behind a Tars row lives. */
export function BridgeOpenInTarsButton(props: { item: BridgeAttentionItem; disabled: boolean }) {
  const { t } = useTranslation(["bridge"]);
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      xstyle={rowStyles.rowAction}
      disabled={props.disabled}
      aria-label={t("bridge:tarsAttention.openInTarsLabel", { title: props.item.taskTitle ?? "" })}
      onClick={() => openBridgeTarsItem(props.item)}
    >
      {t("bridge:tarsAttention.openInTars")}
    </Button>
  );
}
