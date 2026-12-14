import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/layout/ConfirmDialog";
import { useTranslation } from "@/i18n";
import { workspaceFsAdapter } from "@/lib/fs";
import { reviewFilesToConfirm } from "@/lib/review/review-navigation";
import { useAppStore } from "@/store/app.store";

/** Recheck the captured batch, including comments on tabs that have since closed. */
export function useReviewSend(taskId: string | null | undefined) {
  const { t } = useTranslation(["review"]);
  const [warning, setWarning] = useState<{ paths: string[]; send: () => void } | null>(null);
  const generation = useRef(0);
  useEffect(() => {
    setWarning(null);
    const invalidate = () => { generation.current++; };
    return invalidate;
  }, [taskId]);
  async function check(filePath?: string, onSent?: (blocked: boolean) => void) {
    if (!taskId) return;
    const state = useAppStore.getState();
    const snapshot = state.reviewCommentsByTask[taskId];
    if (!snapshot?.length) return;
    const request = ++generation.current;
    const current = () => request === generation.current &&
      state.activeWorkspaceId === useAppStore.getState().activeWorkspaceId &&
      snapshot === useAppStore.getState().reviewCommentsByTask[taskId];
    const paths = await reviewFilesToConfirm(filePath ? snapshot.filter(c => c.filePath === filePath) : snapshot, async path => {
      if (!current()) return undefined;
      const disk = await workspaceFsAdapter.readFile({ filePath: path });
      if (!disk || disk.tooLarge || state.editorTabs.some(tab => tab.filePath === path && tab.isDirty)) return undefined;
      return disk.revision;
    });
    if (!current()) return;
    const send = () => {
      setWarning(null);
      if (!current()) return;
      generation.current++;
      void state.submitReviewFeedback({ taskId, filePath }).then(result => onSent?.(result.status === "blocked"));
    };
    if (paths.length) setWarning({ paths, send });
    else send();
  }
  const dialog = <ConfirmDialog open={Boolean(warning)} tone="neutral" defaultFocus="cancel"
    title={t("review:comments.recheck")} description={t("review:comments.recheckDetails")}
    confirmLabel={t("review:comments.sendAnyway")}
    onCancel={() => setWarning(null)} onConfirm={() => warning?.send()}>
    {warning?.paths.map(path => <p key={path}>{path}</p>)}
  </ConfirmDialog>;
  return { check, dialog };
}
