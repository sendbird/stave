import { useEffect, useMemo, useState } from "react";
import { ListChecks } from "lucide-react";
import * as stylex from "@stylexjs/stylex";
import { i18n, useTranslation } from "@/i18n";
import { Checkbox } from "@/components/aui/components/Checkbox";
import { transition } from "@/components/aui/recipes/transition";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { MessageAction } from "@/components/ai-elements";
import { Button, toast } from "@/components/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  buildHandoffFollowUpDraft,
  handoffFollowUpSectionLabel,
  listHandoffFollowUpItems,
  type HandoffFollowUpSectionId,
} from "@/lib/task-context/handoff-follow-up";
import { useAppStore } from "@/store/app.store";
import { taskHandoffKey, useTaskHandoffStore } from "@/store/task-handoff-store";
import { conversationTurnActionsStyles as actionStyles } from "./conversation-turn-actions.styles";

/**
 * On a task's newest finished reply, when the task has a saved handoff record:
 * choose its goal, decisions, verified results or remaining work, preview the
 * draft, and start a new task in this workspace from just those items and a
 * link back. Fork here is separate and carries the conversation instead.
 */
export function HandoffFollowUpAction(props: { taskId: string; messageId: string; variant?: "inline" | "preview" }) {
  useTranslation();
  const workspaceId = useAppStore((state) => state.taskWorkspaceIdById[props.taskId] ?? state.activeWorkspaceId);
  const latestId = useAppStore((state) => state.messagesByTask[props.taskId]?.findLast((message) => message.role === "assistant" && !message.isStreaming)?.id);
  const title = useAppStore((state) => state.tasks.find((task) => task.id === props.taskId)?.title ?? "");
  const key = taskHandoffKey(workspaceId, props.taskId);
  const record = useTaskHandoffStore((state) => state.records[key]);
  const load = useTaskHandoffStore((state) => state.load);
  const isLatest = latestId === props.messageId;
  useEffect(() => {
    if (isLatest && !record && workspaceId) load(workspaceId, props.taskId).catch(() => undefined);
  }, [isLatest, load, props.taskId, record, workspaceId]);
  const items = useMemo(() => listHandoffFollowUpItems(record), [record]);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<HandoffFollowUpSectionId[]>([]);
  const [pending, setPending] = useState(false);
  // The revision the dialog shows, so the task gets those items even if the
  // record is saved again while it is open (the action then refuses).
  const [revision, setRevision] = useState<number | null>(null);
  const preview = useMemo(
    () => (record ? buildHandoffFollowUpDraft({ record, sections: chosen, source: { workspaceId, taskId: props.taskId, title } }) : null),
    [chosen, props.taskId, record, title, workspaceId],
  );
  if (!isLatest || items.length === 0 || !record) return null;

  function openDialog() {
    setChosen(items.map((item) => item.id));
    setRevision(record?.revision ?? null);
    setOpen(true);
  }

  async function create() {
    if (pending || revision === null || chosen.length === 0) return;
    setPending(true);
    try {
      const result = await useAppStore.getState().createTaskFromHandoffItems({
        taskId: props.taskId, workspaceId, revision, sections: chosen,
      });
      if (result.ok) {
        setOpen(false);
        toast.success(result.detail);
      } else {
        toast.error(i18n.t("session:handoffFollowUp.failed"), { description: result.detail });
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <MessageAction
        data-testid="handoff-follow-up"
        className={sx(props.variant === "preview" ? actionStyles.actionPreview : actionStyles.actionInline, transition.control)}
        onClick={openDialog}
      >
        <ListChecks aria-hidden className={sx(actionStyles.iconSm)} />
        {i18n.t("session:handoffFollowUp.action")}
      </MessageAction>
      <Dialog open={open} onOpenChange={(next) => { if (!pending) setOpen(next); }}>
        <DialogContent showCloseButton={!pending} xstyle={styles.dialog}>
          <DialogHeader>
            <DialogTitle>{i18n.t("session:handoffFollowUp.title")}</DialogTitle>
            <DialogDescription>
              {i18n.t("session:handoffFollowUp.description", { revision: revision ?? record.revision })}
            </DialogDescription>
          </DialogHeader>
          <fieldset className={sx(styles.choices)}>
            <legend className={sx(styles.legend)}>{i18n.t("session:handoffFollowUp.choose")}</legend>
            {items.map((item) => (
              <Checkbox
                key={item.id}
                label={handoffFollowUpSectionLabel(item.id)}
                description={<span className={sx(styles.itemText)}>{item.text}</span>}
                checked={chosen.includes(item.id)}
                onCheckedChange={(checked) =>
                  setChosen((current) =>
                    checked ? items.map((entry) => entry.id).filter((id) => id === item.id || current.includes(id))
                      : current.filter((id) => id !== item.id))}
              />
            ))}
          </fieldset>
          <section aria-label={i18n.t("session:handoffFollowUp.previewLabel")} className={sx(styles.previewSection)}>
            <p className={sx(styles.legend)}>{i18n.t("session:handoffFollowUp.previewLabel")}</p>
            {preview ? (
              <pre className={sx(styles.preview)} tabIndex={0} data-testid="handoff-follow-up-preview">{preview}</pre>
            ) : (
              <p className={sx(styles.empty)}>{i18n.t("session:handoffFollowUp.nothingChosen")}</p>
            )}
          </section>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => setOpen(false)}>
              {i18n.t("common:actions.cancel")}
            </Button>
            <Button type="button" size="sm" disabled={pending || !preview} onClick={() => void create()}>
              {i18n.t("session:handoffFollowUp.create")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const styles = stylex.create({
  dialog: { maxWidth: "32rem" },
  choices: {
    display: "grid",
    gap: vars["--aui-space-12"],
    margin: 0,
    padding: 0,
    borderWidth: 0,
    minWidth: 0,
  },
  legend: {
    margin: 0,
    padding: 0,
    marginBlockEnd: vars["--aui-space-8"],
    fontSize: vars["--aui-font-size-caption"],
    fontWeight: vars["--aui-font-weight-medium"],
    color: vars["--aui-color-text-muted"],
  },
  // A long item reads in full in the preview; here three lines name it.
  itemText: {
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: 3,
    overflow: "hidden",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  previewSection: { display: "grid", minWidth: 0 },
  preview: {
    margin: 0,
    padding: vars["--aui-space-8"],
    maxHeight: "12rem",
    overflow: "auto",
    borderRadius: vars["--aui-radius-control"],
    backgroundColor: vars["--aui-color-surface-tint"],
    color: vars["--aui-color-text"],
    fontFamily: vars["--aui-font-mono"],
    fontSize: vars["--aui-font-size-caption"],
    lineHeight: vars["--aui-line-height-caption"],
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  empty: { margin: 0, color: vars["--aui-color-text-muted"], fontSize: vars["--aui-font-size-caption"] },
});
