import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import type { Element, ElementContent } from "hast";
import * as stylex from "@stylexjs/stylex";
import { ChevronRight } from "lucide-react";
import { i18n, useTranslation } from "@/i18n";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { TranscriptWideScope } from "./transcript-wide";

/**
 * What the transcript's find is looking for, empty while find is closed. An
 * appendix whose text matches opens while the search lasts and folds back
 * once it ends, so a match is never hidden inside a closed appendix.
 */
export const MessageFindQueryContext = createContext("");

/** The reply is long enough that its appendices start folded (see `shouldCollapseResponse`). */
export const MarkdownLongReplyContext = createContext(false);

const DetailsOpenContext = createContext(false);

/** Find starts matching at this many characters, as the transcript's find does. */
export const FIND_QUERY_MIN_CHARS = 2;

function hastText(node: ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type !== "element") return "";
  return node.children.map(hastText).join(node.tagName === "p" ? " " : "");
}

/** Match the same contiguous phrase as Find in the conversation. */
export function detailsMatchQuery(text: string, query: string): boolean {
  const normalized = query.trim().toLocaleLowerCase();
  if (normalized.length < FIND_QUERY_MIN_CHARS) return false;
  return text.toLocaleLowerCase().includes(normalized);
}

/**
 * An appendix the author folded with `<details>`. In a long reply it starts
 * closed (unless written `<details open>`); in a short one it starts open,
 * since folding a few lines hides more than it saves. The reader's own toggle
 * wins over both, and a find match opens it until the search ends.
 */
export function MarkdownDetails(props: { node?: Element; children?: ReactNode }) {
  const long = useContext(MarkdownLongReplyContext);
  const query = useContext(MessageFindQueryContext);
  const text = useMemo(() => (props.node ? hastText(props.node) : ""), [props.node]);
  const [readerOpen, setReaderOpen] = useState<boolean | null>(null);
  // A match the reader closed again stays closed for that query.
  const [dismissedQuery, setDismissedQuery] = useState<string | null>(null);
  const written = props.node?.properties.open === true || props.node?.properties.open === "";
  const findOpen = dismissedQuery !== query && detailsMatchQuery(text, query);
  const open = findOpen || (readerOpen ?? (written || !long));

  const onToggle = (event: SyntheticEvent<HTMLDetailsElement>) => {
    const next = event.currentTarget.open;
    // React setting `open` fires the same event; only the reader's toggle counts.
    if (next === open) return;
    if (!next && findOpen) setDismissedQuery(query);
    setReaderOpen(next);
  };

  return (
    <details
      className={sx(styles.details)}
      open={open}
      onToggle={onToggle}
      data-markdown-details=""
      data-find-opened={findOpen ? "true" : undefined}
    >
      <DetailsOpenContext.Provider value={open}>
        <TranscriptWideScope enabled={false}>{props.children}</TranscriptWideScope>
      </DetailsOpenContext.Provider>
    </details>
  );
}

export function MarkdownDetailsSummary(props: { children?: ReactNode }) {
  useTranslation();
  const open = useContext(DetailsOpenContext);
  const hasLabel = props.children !== undefined && props.children !== null &&
    !(Array.isArray(props.children) && props.children.length === 0);
  return (
    <summary className={sx(styles.summary, open && styles.summaryOpen, focusRing.ring)}>
      <span aria-hidden className={sx(styles.mark)}>
        <ChevronRight className={sx(styles.chevron, open && styles.chevronOpen)} />
      </span>
      <span className={sx(styles.summaryLabel)}>
        {hasLabel ? props.children : i18n.t("composer:richContent.detailsFallback")}
      </span>
    </summary>
  );
}

const styles = stylex.create({
  details: {
    marginTop: 0,
    // The reply's block gap (`MARKDOWN_BLOCK_GAP` in message-markdown.styles.ts).
    marginBottom: { default: vars["--aui-space-12"], ":last-child": 0 },
    minInlineSize: 0,
  },
  summary: {
    display: "flex",
    alignItems: "flex-start",
    gap: vars["--aui-space-4"],
    listStyle: "none",
    cursor: "pointer",
    color: {
      default: vars["--aui-color-text-muted"],
      ":hover": vars["--aui-color-text"],
    },
    fontWeight: vars["--aui-font-weight-medium"],
    borderRadius: vars["--aui-radius-mark"],
    inlineSize: "fit-content",
    maxInlineSize: "100%",
  },
  summaryOpen: {
    marginBottom: vars["--aui-space-8"],
  },
  summaryLabel: {
    minInlineSize: 0,
    overflowWrap: "anywhere",
  },
  mark: { blockSize: "1lh", display: "grid", flexShrink: 0, placeItems: "center" },
  chevron: {
    inlineSize: "1em",
    blockSize: "1em",
    transitionProperty: "transform",
    transitionDuration: {
      default: vars["--aui-motion-duration-fast"],
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
  },
  chevronOpen: {
    transform: "rotate(90deg)",
  },
});
