import { useLaunchMedia } from "@/components/ai-elements/conversation-media";
import { TarsFilePreview } from "./TarsFilePreview";
import { useState, type CSSProperties, type ReactNode } from "react";
import { CircleStop, FileCode2, FileDiff, FileText, Image as ImageIcon, RotateCcw, X } from "lucide-react";
import { useTranslation } from "@/i18n";
import { Attachment } from "@/components/aui/components/Attachment";
import { Banner } from "@/components/aui/components/Banner";
import { Button } from "@/components/aui/components/Button";
import { StateMark } from "@/components/aui/components/StateMark";
import { TextShimmer } from "@/components/aui/components/TextShimmer";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { sx } from "@/components/aui/utils/stylex";
import { formatFileSize } from "@/lib/fs/file-preview-limits";
import type { TarsSavedMarkdown } from "@/lib/tars/saved-markdown";
import type { AttachmentContext } from "@/lib/providers/attachment-context";
import { tarsAttachmentSummary, type TarsAttachmentSummary, type TarsMessageView } from "@/lib/tars/conversation";
import { describeTarsMessageFailure } from "@/lib/tars/detail";
import { useAppStore } from "@/store/app.store";
import { chatTypeScaleVars } from "@/components/ai-elements/message-text-scale";
import { tarsMessageStyles as styles } from "./tars-message.styles";
import { TarsImagePending, TarsImageTile, TarsImageViewer, useTarsSavedImages } from "./TarsAttachmentImages";

/**
 * The conversation's type scale (`chat-type.stylex.ts`) for the chat font size
 * setting the task chat also reads. The conversation column sets it; status
 * lines, failures, times, file chips, the running strip and the composer are
 * sized from it.
 */
export function useTarsTextScale(): CSSProperties {
  const size = useAppStore((state) => state.settings.messageFontSize);
  return chatTypeScaleVars(size);
}

/** Code and structured text read as code; prose and logs as a document. */
const CODE_TYPES = /^(?:[cm]?[jt]sx?|py|rb|rs|go|java|kt|swift|sh|sql|css|scss|html?|xml|json|jsonl|ya?ml|toml|ini|svg)$/i;

function AttachmentIcon({ summary }: { summary: TarsAttachmentSummary }) {
  const Icon = summary.kind === "image" ? ImageIcon : /^(?:diff|patch)$/i.test(summary.type) ? FileDiff : CODE_TYPES.test(summary.type) ? FileCode2 : FileText;
  return <Icon aria-hidden="true" className={sx(styles.fileIcon)} />;
}

/** A chip's words on the conversation's scale; the AUI chip keeps its truncation and ink. */
function ChipName({ children }: { children: ReactNode }) {
  return <span className={sx(styles.chipName)}>{children}</span>;
}
function ChipMeta({ children }: { children: ReactNode }) {
  return <span className={sx(styles.chipMeta)}>{children}</span>;
}

/** "1.2 KB · YAML": the size, then the file type or image format. */
function useAttachmentMeta() {
  const { t } = useTranslation(["shell"]);
  return (summary: TarsAttachmentSummary) => {
    const size = formatFileSize(summary.size);
    const type = (summary.kind === "image" ? summary.type.replace(/^image\//i, "") : summary.type).toUpperCase();
    return type ? t("shell:tars.conversation.attachments.meta", { size, type }) : size;
  };
}

/**
 * What came with a sent message, above its bubble on the user's side, in the
 * order it was attached: each image as its own pixels, read from the saved
 * message on demand (the conversation holds summaries only), and each file as
 * a chip with its type, name and size. An image the bridge cannot read stays a
 * chip. Any image opens larger, with the message's other images beside it.
 */
export function TarsMessageAttachments({ messageId, attachments, workingChanges, unsentMarkdown }: {
  messageId: string; attachments: readonly TarsAttachmentSummary[]; workingChanges: boolean; unsentMarkdown?: readonly TarsSavedMarkdown[];
}) {
  const { t } = useTranslation(["shell"]);
  const meta = useAttachmentMeta();
  const saved = useTarsSavedImages(messageId, attachments.flatMap((summary, index) => summary.kind === "image" ? [index] : []));
  const launch = useLaunchMedia();
  return <>
    {attachments.length ? <ul className={sx(styles.fileList)} aria-label={t("shell:tars.conversation.attachments.sent")} data-tars-message-attachments="">
      {attachments.map((summary, index) => {
        const src = summary.kind === "image" ? saved.get(index) : null;
        const chip = <Attachment name={<ChipName>{summary.name}</ChipName>} meta={<ChipMeta>{unsentMarkdown?.some((ref) => ref.name === summary.name)
          ? t("shell:tars.conversation.attachments.noFollowUp") : meta(summary)}</ChipMeta>} icon={<AttachmentIcon summary={summary} />} xstyle={styles.chip} title={summary.name} />;
        return <li key={index} className={sx(styles.fileItem)} data-tars-attachment-kind={summary.kind}>
          {src ? <TarsImageTile image={{ name: summary.name, src }} onOpen={() => {
            const item = { messageId, key: String(index), name: summary.name, src };
            launch?.(item, () => [item]);
          }} />
            : src === undefined ? <TarsImagePending name={summary.name} />
            : summary.kind === "file" ? <TarsFilePreview messageId={messageId} index={index} summary={summary}>{chip}</TarsFilePreview>
            : chip}
        </li>;
      })}
    </ul> : null}
    {workingChanges ? <Attachment name={<ChipName>{t("shell:tars.conversation.workingChanges.badge")}</ChipName>} icon={<FileDiff aria-hidden="true" className={sx(styles.fileIcon)} />}
      xstyle={styles.chip} data-tars-message-working-changes="" /> : null}
  </>;
}

/**
 * The composer's picked files, in the order they will be sent: each image as
 * the same tile it becomes in the sent message, which opens larger, and each
 * file as a chip. Every one has its remove button while the composer is enabled.
 */
export function TarsComposerAttachments({ parts, nameOf, onRemove, textOnlyTo, savedMarkdown }: {
  parts: readonly AttachmentContext[];
  nameOf: (part: AttachmentContext) => string;
  /** Absent while the composer is disabled: the files stay as they are. */
  onRemove?: (name: string) => void;
  /** With selected work, show which files travel with the follow-up. */
  textOnlyTo?: string | null;
  savedMarkdown?: readonly TarsSavedMarkdown[];
}) {
  const { t } = useTranslation(["shell"]);
  const meta = useAttachmentMeta();
  const [open, setOpen] = useState<number | null>(null);
  if (!parts.length) return null;
  const images = parts.flatMap((part) => part.type === "image_context" ? [{ name: nameOf(part), src: part.dataUrl }] : []);
  return <div role="group" aria-label={t("shell:tars.conversation.attachments.draft")} className={sx(styles.composerFiles)} data-tars-composer-attachments="">
    {textOnlyTo && parts.some((part) => !savedMarkdown?.some((ref) => ref.name === nameOf(part))) ? <p className={sx(styles.composerFilesDelivery)} data-tars-attachment-delivery="textOnly">{t("shell:tars.conversation.attachments.textOnly", { work: textOnlyTo })}</p> : null}
    {parts.map((part) => {
      const name = nameOf(part);
      const removeLabel = t("shell:tars.conversation.attachments.remove", { name });
      if (part.type === "image_context") {
        const position = images.findIndex((image) => image.name === name);
        return <TarsImageTile key={name} image={images[position]!} onOpen={() => setOpen(position)}
          onRemove={onRemove ? () => onRemove(name) : undefined} removeLabel={removeLabel} />;
      }
      const summary = tarsAttachmentSummary(part);
      return <Attachment key={name} name={<ChipName>{name}</ChipName>} meta={<ChipMeta>{textOnlyTo && savedMarkdown?.some((ref) => ref.name === name)
        ? <span data-tars-attachment-delivery="sent">{t("shell:tars.conversation.attachments.sentWithRequest")}</span> : meta(summary)}</ChipMeta>} xstyle={styles.chip} title={name}
        icon={<AttachmentIcon summary={summary} />} onRemove={onRemove ? () => onRemove(name) : undefined} removeLabel={removeLabel} />;
    })}
    <TarsImageViewer images={images} index={open} onIndexChange={setOpen} />
  </div>;
}

/** The one control a message in progress has: cancel it, named and with a tooltip, since it is only a glyph. */
function CancelMessageButton({ state, busy, onCancel }: { state: "queued" | "reasoning"; busy: boolean; onCancel: () => void }) {
  const { t } = useTranslation(["shell"]);
  const label = t("shell:tars.conversation.cancel");
  return <Tooltip content={label}>
    <Button variant="quiet" size="2xs" iconOnly aria-label={label} disabled={busy} onClick={onCancel} data-tars-message-cancel="">
      {state === "reasoning" ? <CircleStop aria-hidden="true" className={sx(styles.cancelIcon)} /> : <X aria-hidden="true" className={sx(styles.cancelIcon)} />}
    </Button>
  </Tooltip>;
}

/**
 * Where Tars's reply will appear, what the message is doing instead: thinking
 * (the moving mark and a shimmer), waiting behind another message, or
 * cancelled. A message in progress can be cancelled from here.
 */
export function TarsMessageStatus({ state, busy, onCancel, inspection }: { state: "queued" | "reasoning" | "cancelled"; busy: boolean; onCancel: () => void; inspection?: TarsMessageView["inspection"] }) {
  const { t } = useTranslation(["shell"]);
  const label = state === "reasoning" && inspection?.reading
    ? t(`shell:tars.conversation.inspecting.${inspection.view}`, { title: inspection.title })
    : t(`shell:tars.conversation.states.${state}`);
  return <div className={sx(styles.status)} data-tars-message-state={state}>
    {/* The mark sits in the records' mark column, so a message's state lines up with the rail beside it. */}
    <span className={sx(styles.statusMark)}><StateMark state={state === "reasoning" ? "working" : state === "queued" ? "queued" : "stopped"} size="xs" motion={state === "reasoning" ? "moving" : "still"} /></span>
    {/* The words are the status a screen reader hears when the message starts or stops thinking. */}
    <span role="status" className={sx(styles.statusLabel)}>{state === "reasoning" ? <TextShimmer>{label}</TextShimmer> : label}</span>
    {state === "cancelled" ? null : <CancelMessageButton state={state} busy={busy} onCancel={onCancel} />}
  </div>;
}

/**
 * A message Tars could not answer: the AUI notice in place of the reply, with
 * why, the fact that it will not run again by itself, and one way on. An
 * interruption (Stave stopped mid-answer) is a warning; anything else failed.
 */
export function TarsMessageFailure({ message, onResend, onRecheck }: { message: Pick<TarsMessageView, "error" | "errorCode" | "attachments">; onResend?: () => boolean | void; onRecheck?: () => void }) {
  const { t } = useTranslation(["shell"]);
  const [conflict, setConflict] = useState(false);
  const hint = t(conflict ? "shell:tars.conversation.failure.draftConflict" : onRecheck ? "shell:tars.conversation.failure.checkHint" : onResend ? "shell:tars.conversation.failure.hintWithResend" : "shell:tars.conversation.failedHint");
  const interrupted = message.errorCode === "interrupted";
  const reason = describeTarsMessageFailure(message);
  return <Banner.Root tone={interrupted ? "warning" : "danger"} role="status" xstyle={styles.notice} data-tars-message-state="failed"
    data-tars-message-failure={message.errorCode ?? "diagnostic"}>
    <Banner.Title xstyle={styles.noticeTitle}>{t(interrupted ? "shell:tars.conversation.failure.interruptedTitle" : "shell:tars.conversation.failure.title")}</Banner.Title>
    <Banner.Description xstyle={styles.noticeBody}>
      {reason ? <p className={sx(styles.noticeText)} title={reason}>{reason}</p> : null}
      <p className={sx(styles.noticeText)} title={hint}>{hint}</p>
      {onResend && message.attachments?.length ? <p className={sx(styles.noticeText)} title={t("shell:tars.conversation.failure.reattach")}>{t("shell:tars.conversation.failure.reattach")}</p> : null}
    </Banner.Description>
    {onRecheck ? <Banner.Action><TarsNoticeAction onClick={onRecheck} data-tars-message-recheck="">
      {t("shell:tars.conversation.failure.checkAgain")}</TarsNoticeAction></Banner.Action>
    : onResend ? <Banner.Action><TarsNoticeAction icon={<RotateCcw aria-hidden="true" className={sx(styles.actionIcon)} />} onClick={() => setConflict(onResend() === false)} data-tars-message-resend="">
      {t("shell:tars.conversation.failure.resend")}</TarsNoticeAction></Banner.Action> : null}
  </Banner.Root>;
}

function TarsNoticeAction({ icon, children, onClick, ...data }: { icon?: ReactNode; children: ReactNode; onClick: () => void } & Record<`data-${string}`, string>) {
  return <Button size="xs" variant="outlined" onClick={onClick} {...data}>{icon}{children}</Button>;
}

/**
 * A request that did not go through, at the end of the conversation beside the
 * composer: a send that failed keeps its words in the message box and Retry
 * sends them again as the same request; any other failure reads the
 * conversation again.
 */
export function TarsConversationError({ error, send, onRetry }: { error: string; send: boolean; onRetry: () => void }) {
  const { t } = useTranslation(["shell"]);
  return <Banner.Root tone="danger" xstyle={styles.notice} data-tars-conversation-error={send ? "send" : "request"}>
    <Banner.Title xstyle={styles.noticeTitle}>{send ? t("shell:tars.conversation.sendFailed.title") : error}</Banner.Title>
    {send ? <Banner.Description xstyle={styles.noticeBody}>
      <p className={sx(styles.noticeText)} title={error}>{error}</p>
      <p className={sx(styles.noticeText)} title={t("shell:tars.conversation.sendFailed.kept")}>{t("shell:tars.conversation.sendFailed.kept")}</p>
    </Banner.Description> : null}
    <Banner.Action><TarsNoticeAction icon={<RotateCcw aria-hidden="true" className={sx(styles.actionIcon)} />} onClick={onRetry}>{t("shell:tars.retry")}</TarsNoticeAction></Banner.Action>
  </Banner.Root>;
}
