import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import * as stylex from "@stylexjs/stylex";
import { Dialog } from "@/components/aui/components/Dialog";
import { Button } from "@/components/aui/components/Button";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { downloadSnapshot } from "@/components/ai-elements/download-snapshot";
import { useTranslation } from "@/i18n";
import { shownTarsBridge } from "@/store/tars-profiles-store";
import { tarsAttachmentSummary, type TarsAttachmentSummary } from "@/lib/tars/conversation";

interface FileRequest {
  messageId: string;
  index: number;
  summary: TarsAttachmentSummary;
}

const OpenFile = createContext<((request: FileRequest) => void) | null>(null);

export function TarsFilePreview({ children, ...request }: FileRequest & { children: ReactNode }) {
  const { t } = useTranslation("ui");
  const open = useContext(OpenFile);
  if (!open) return children;
  return <Button type="button" layout="host" xstyle={styles.trigger} aria-haspopup="dialog"
    aria-label={t("imageLightbox.previewFile", { name: request.summary.name })} onClick={() => open(request)}>
    {children}
  </Button>;
}

/** One dialog for the list. A late read cannot replace a subsequent preview or reopen a closed one. */
export function TarsFilePreviewProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation("ui");
  const [preview, setPreview] = useState<{ request: FileRequest; text?: string | null }>();
  const open = useCallback(async (request: FileRequest) => {
    const { messageId, index, summary } = request;
    setPreview({ request });
    let text: string | null = null;
    try {
      const part = await shownTarsBridge()?.getAttachmentFile?.({ messageId, index });
      if (part && part.filePath === summary.name && part.language === summary.type &&
        tarsAttachmentSummary(part).size === summary.size) text = part.content;
    } catch {
      // Missing and inaccessible snapshots have the same recovery path.
    }
    setPreview(current => current?.request === request ? { request, text } : current);
  }, []);
  const text = preview?.text;
  const name = preview?.request.summary.name ?? "";
  return <OpenFile.Provider value={open}>
    {children}
    <Dialog open={Boolean(preview)} onOpenChange={next => { if (!next) setPreview(undefined); }}
      width="lg" title={<span className={sx(styles.name)}>{name}</span>}
      description={t("imageLightbox.sentCopy")} closeLabel={t("imageLightbox.closePreview")}
      footer={typeof text === "string" && <Button type="button" size="sm"
        onClick={() => downloadSnapshot(name, { text })}><Download aria-hidden />{t("imageLightbox.downloadFile")}</Button>}>
      {typeof text === "string" ? <pre className={sx(styles.content)}>{text}</pre> :
        <span role="status">{text === null ? t("imageLightbox.fileUnavailable") : t("imageLightbox.loadingFile")}</span>}
    </Dialog>
  </OpenFile.Provider>;
}

const styles = stylex.create({
  trigger: { display: "flex", minInlineSize: 0, maxInlineSize: "100%", textAlign: "start", cursor: "pointer" },
  name: { overflowWrap: "anywhere" },
  content: {
    margin: 0, padding: vars["--aui-space-12"], borderRadius: vars["--aui-radius-control"],
    backgroundColor: vars["--aui-color-surface"], color: vars["--aui-color-text"],
    fontSize: vars["--aui-font-size-body"], whiteSpace: "pre-wrap", overflowWrap: "anywhere",
  },
});
