import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { UserInputCard, type UserInputDraft } from "@/components/ai-elements/user-input-card";
import { sx } from "@/components/aui/utils/stylex";
import { ToolApprovalCard } from "@/components/session/ToolApprovalCard";
import { useTranslation } from "@/i18n";
import { answerBridgeHostRequest, readBridgeHostRequest } from "@/lib/bridge/bridge-host-request";
import type { BridgeInteractionControlIdentity } from "@/lib/bridge/control-plane";
import type { BridgeInteractionResponse } from "@/lib/bridge/interaction-respond";
import { controlPanelStyles as styles } from "./bridge-task-control-panel.styles";

export function BridgeHostRequest({ request, draftKey, drafts }: {
  request: BridgeInteractionControlIdentity;
  draftKey: string;
  drafts?: Map<string, UserInputDraft>;
}) {
  const { t } = useTranslation(["bridge", "common"]);
  const [part, setPart] = useState<Awaited<ReturnType<typeof readBridgeHostRequest>>>();
  const [revision, refresh] = useState(0);
  const [status, setStatus] = useState<"ready" | "sending" | "delivered" | "closed" | "unknown">("ready");
  const sending = useRef(false);
  useEffect(() => {
    let active = true;
    void readBridgeHostRequest(request, true).then(
      value => { if (active) setPart(value); },
      () => { if (active) setPart(null); },
    );
    return () => { active = false; };
  }, [request, revision]);
  const reload = () => {
    sending.current = false;
    setPart(undefined);
    setStatus("ready");
    refresh(value => value + 1);
  };
  const submit = async (response: BridgeInteractionResponse) => {
    if (!part || sending.current) return;
    sending.current = true;
    setStatus("sending");
    const outcome = await answerBridgeHostRequest(request, part, response).catch(() => "unknown" as const);
    if (outcome !== "unknown") drafts?.delete(draftKey);
    setStatus(outcome);
  };
  const busy = status === "sending";
  return <div className={sx(styles.section)}>
    {status === "delivered" || status === "unknown" || status === "closed" ? (
      <span role="status">{status === "delivered"
        ? t("bridge:bridgeTaskControlPanel.responseDeliveredTheTaskCanContinue")
        : status === "closed" ? t("bridge:bridgeTaskControlPanel.thisRequestWasAlreadyAnsweredOrExpired")
        : t("bridge:bridgeTaskControlPanel.theRequestChangedDeliveryCannotBeConfirmed")}</span>
    ) : !part ? (
      <span role="status">{part === undefined ? t("bridge:inlineAnswer.loading") : t("bridge:inlineAnswer.otherRepository")}</span>
    ) : part.type === "approval" ? (
      <ToolApprovalCard part={part} allowAlways={false} density="compact" busy={busy} disabled={busy}
        onDecide={({ approved }) => void submit({ kind: "approval", approved })} />
    ) : (
      <UserInputCard toolName={part.toolName} questions={part.questions} state={part.state} answers={part.answers}
        draft={drafts ? { key: draftKey, cache: drafts } : undefined}
        disabled={busy} onSubmit={answers => void submit({ kind: "user-input", answers })}
        onDeny={() => void submit({ kind: "user-input", denied: true })} />
    )}
    {(status === "unknown" || status === "closed" || part === null) &&
      <Button size="sm" variant="outline" onClick={reload}>{t("common:actions.reload")}</Button>}
  </div>;
}
