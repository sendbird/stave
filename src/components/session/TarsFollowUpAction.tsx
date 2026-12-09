import { MessageSquareShare } from "lucide-react";
import { i18n, useTranslation } from "@/i18n";
import { transition } from "@/components/aui/recipes/transition";
import { sx } from "@/components/aui/utils/stylex";
import { MessageAction } from "@/components/ai-elements";
import { askTarsAboutTaskMessage } from "@/components/tars/ask-tars";
import { conversationTurnActionsStyles as styles } from "./conversation-turn-actions.styles";

/** Opens the Tars draft with this message as context; it never sends. Offered on every provider's replies. */
export function TarsFollowUpAction(props: { taskId: string; messageId: string; variant?: "inline" | "preview" }) {
  useTranslation();
  return (
    <MessageAction
      label={i18n.t("session:conversationTurnActions.tarsFollowUpHint")}
      data-conversation-turn-action="tars-follow-up"
      className={sx(props.variant === "preview" ? styles.actionPreview : styles.actionInline, transition.control)}
      onClick={() => { void askTarsAboutTaskMessage({ taskId: props.taskId, messageId: props.messageId }); }}
    >
      <MessageSquareShare className={sx(styles.iconSm)} />
      {i18n.t("session:conversationTurnActions.tarsFollowUp")}</MessageAction>
  );
}
