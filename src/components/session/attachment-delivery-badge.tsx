import { createContext, useContext, useId, useMemo, type ReactNode } from "react";
import { FileText, FileX2, Image as ImageIcon, Link2 } from "lucide-react";
import { i18n, useTranslation } from "@/i18n";
import { VisuallyHidden } from "@/components/aui/components/VisuallyHidden";
import { sx } from "@/components/aui/utils/stylex";
import { Badge, Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui";
import type { AttachmentDeliveryRecord } from "@/types/chat";
import { chatPanelFileBlocksStyles as styles } from "./chat-panel-file-blocks.styles";

/**
 * How a sent user message's attached workspace files went into its request.
 * Only an immediate chat send records it; a message without a record shows no
 * label, so nothing reads as "excluded" by omission.
 */
const AttachmentDeliveryContext = createContext<
  ReadonlyMap<string, AttachmentDeliveryRecord> | null
>(null);

export function AttachmentDeliveryProvider(args: {
  records: AttachmentDeliveryRecord[] | undefined;
  children: ReactNode;
}) {
  const value = useMemo(
    () =>
      args.records && args.records.length > 0
        ? new Map(args.records.map((record) => [record.filePath, record]))
        : null,
    [args.records],
  );
  return (
    <AttachmentDeliveryContext.Provider value={value}>
      {args.children}
    </AttachmentDeliveryContext.Provider>
  );
}

export function useAttachmentDelivery(filePath: string) {
  return useContext(AttachmentDeliveryContext)?.get(filePath);
}

/** Files left out of the request: they have no file context part to draw. */
export function useExcludedAttachments(): AttachmentDeliveryRecord[] {
  const records = useContext(AttachmentDeliveryContext);
  return useMemo(
    () =>
      records
        ? [...records.values()].filter((record) => record.delivery === "excluded")
        : [],
    [records],
  );
}

export function attachmentDeliveryLabel(record: AttachmentDeliveryRecord) {
  switch (record.delivery) {
    case "content":
      return i18n.t("session:attachmentDelivery.content");
    case "image":
      return i18n.t("session:attachmentDelivery.image");
    case "path":
      return i18n.t("session:attachmentDelivery.path");
    case "excluded":
      return i18n.t("session:attachmentDelivery.excluded");
  }
}

export function attachmentDeliveryReason(record: AttachmentDeliveryRecord) {
  switch (record.reason) {
    case "too-large":
      return i18n.t("session:attachmentDelivery.reasonTooLarge");
    case "binary":
      return i18n.t("session:attachmentDelivery.reasonBinary");
    case "image":
      return record.delivery === "image"
        ? i18n.t("session:attachmentDelivery.reasonImageNative")
        : i18n.t("session:attachmentDelivery.reasonImage");
    case "pasted-preview":
      return i18n.t("session:attachmentDelivery.reasonPastedPreview");
    case "missing":
      return i18n.t("session:attachmentDelivery.reasonMissing");
    case undefined:
      return i18n.t("session:attachmentDelivery.reasonContent");
  }
}

const DELIVERY_ICON = {
  content: FileText,
  image: ImageIcon,
  path: Link2,
  excluded: FileX2,
} as const;

/**
 * Text and icon name the state; the reason is in a tooltip and, for screen
 * readers, in the row's description. Color only repeats what the words say.
 */
export function AttachmentDeliveryBadge(args: {
  record: AttachmentDeliveryRecord;
  /** A row that is itself a button already takes focus; others need a stop. */
  focusable?: boolean;
}) {
  useTranslation();
  const reasonId = useId();
  const Icon = DELIVERY_ICON[args.record.delivery];
  const label = attachmentDeliveryLabel(args.record);
  const reason = attachmentDeliveryReason(args.record);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={sx(styles.shrink0)}
            data-attachment-delivery={args.record.delivery}
            aria-describedby={reasonId}
            tabIndex={args.focusable ? 0 : undefined}
          />
        }
      >
        <Badge variant={args.record.delivery === "excluded" ? "warning" : "outline"}>
          <Icon aria-hidden className={sx(styles.deliveryIcon)} />
          {label}
        </Badge>
        <VisuallyHidden id={reasonId}>{reason}</VisuallyHidden>
      </TooltipTrigger>
      <TooltipContent>{reason}</TooltipContent>
    </Tooltip>
  );
}
