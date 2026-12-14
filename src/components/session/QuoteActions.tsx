import { sx } from "@/components/aui/utils/stylex";
import { conversationTurnActionsStyles as iconStyles } from "./conversation-turn-actions.styles";
import { useRef } from "react";
import { toast } from "@/components/ui";
import { Quote, MessageCircleQuestion } from "lucide-react";
import { useTranslation } from "@/i18n";
import { MessageAction } from "@/components/ai-elements";
import { isSideChatProvider, SIDE_CHAT_QUESTION_MAX_CHARS } from "@/lib/side-chat/side-chat";
import { useAppStore } from "@/store/app.store";
import { useSideChatStore } from "@/store/side-chat-store";
import { openTaskSideQuestion } from "@/components/panes/task-surface-entry";
import { quoteMessage } from "./composer-tools";

function selectionInMessage(node: HTMLElement) {
  const selection = node.ownerDocument.getSelection();
  const row = node.closest("[data-message-id]");
  return selection && row?.contains(selection.anchorNode) && row.contains(selection.focusNode)
    ? selection.toString().trim() : "";
}

export function QuoteActions(props: { taskId: string; messageId: string; text: string }) {
  const { t } = useTranslation(["composer"]);
  const task = useAppStore((s) => s.tasks.find((entry) => entry.id === props.taskId));
  const excerpt = useRef("");
  if (!props.text.trim() || !task) return null;
  function capture(event: React.PointerEvent<HTMLButtonElement>) {
    excerpt.current = selectionInMessage(event.currentTarget);
  }
  function take(event: React.MouseEvent<HTMLButtonElement>) {
    const selected = event.detail ? excerpt.current : selectionInMessage(event.currentTarget);
    excerpt.current = "";
    return quoteMessage(t("composer:editing.source", { title: task?.title ?? props.taskId, id: props.messageId }), selected || props.text);
  }
  return <>
    <MessageAction label={t("composer:editing.quote")} onPointerDown={capture} onClick={(event) => {
      const app = useAppStore.getState();
      const promptBatch = app.promptDraftByTask[props.taskId]?.promptBatch ?? [];
      app.updatePromptDraft({ taskId: props.taskId, patch: { promptBatch: [...promptBatch, {
        id: crypto.randomUUID(), createdAt: new Date().toISOString(), content: take(event),
      }] } });
    }}>
      <Quote className={sx(iconStyles.iconMd)} />
    </MessageAction>
    {task.parentTaskId && isSideChatProvider(task.provider) ? (
      <MessageAction label={t("composer:editing.ask")} onPointerDown={capture} onClick={(event) => {
        const side = useSideChatStore.getState();
        const existing = side.draftByTask[props.taskId] ?? "";
        const next = [existing, take(event)].filter(Boolean).join("\n\n");
        // Opening with a question auto-sends. Set the editable text separately.
        if (next.length + 2 <= SIDE_CHAT_QUESTION_MAX_CHARS) side.setDraft(props.taskId, next + "\n\n");
        else {
          toast.warning(t("composer:editing.shorten"));
          return;
        }
        openTaskSideQuestion(props.taskId);
      }}>
        <MessageCircleQuestion className={sx(iconStyles.iconMd)} />
      </MessageAction>
    ) : null}
  </>;
}
