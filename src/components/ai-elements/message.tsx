import { i18n, useTranslation } from "@/i18n";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { Tooltip as AuiTooltip } from "@/components/aui/components/Tooltip";
import type {
  ButtonHTMLAttributes,
  CSSProperties,
  HTMLAttributes,
  MouseEvent,
  ReactNode,
} from "react";
import { useMemo } from "react";
import { Paperclip, X } from "lucide-react";
import { cx, sx } from "@/components/aui/utils/stylex";
import type { ButtonPress } from "@/components/aui/components/Button.types";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { messageStyles as styles } from "./message.styles";
import {
  getKnownFilePathSet,
  resolveWorkspaceFileLink,
  type ResolvedWorkspaceFileLink,
} from "@/lib/message-file-links";
import {
  Button,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui";
import { ServiceLinkBadge } from "@/components/ui/service-link-badge";
import { useAppStore } from "@/store/app.store";
import { normalizeExternalUrl } from "@/lib/external-links";
import { useShallow } from "zustand/react/shallow";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
} from "./code-block";
import {
  MarkdownMessage,
  MessageFileLink,
  type MarkdownLineBreaks,
} from "./message-markdown";
import { MermaidBlock } from "./mermaid-block";
import { StructuredViewFence } from "./structured-view-block";
import { isStructuredViewFenceLanguage } from "@/lib/structured-view/view-spec";
import { MathBlock } from "./math-block";
import { RichCodeBlock } from "./rich-code-block";
import { codeBlockLanguageLabel } from "./code-block-language";
import { MESSAGE_BODY_LINE_HEIGHT } from "./message-styles";
import {
  scaleMessageCodeFontSize,
  chatTypeScaleVars,
  scaleMessageFontSize,
  useMessageTextScale,
} from "./message-text-scale";
import { PromptTokenChip } from "./prompt-token-chip";
import { parsePromptTokenSegments } from "@/lib/prompt-token-chips";

interface MessageProps extends HTMLAttributes<HTMLDivElement> {
  from: "user" | "assistant";
}

const EMPTY_REPOSITORY_FILES: readonly string[] = [];
const MESSAGE_FILE_PATH_CACHE_KEY = "__staveMessageFilePathCache";

type MessageFilePathCache = {
  hasSubscribed: boolean;
  knownFilePaths: ReadonlySet<string>;
};

const globalMessageFilePathCache = globalThis as typeof globalThis & {
  [MESSAGE_FILE_PATH_CACHE_KEY]?: MessageFilePathCache;
};

const messageFilePathCache =
  globalMessageFilePathCache[MESSAGE_FILE_PATH_CACHE_KEY] ??
  (globalMessageFilePathCache[MESSAGE_FILE_PATH_CACHE_KEY] = {
    hasSubscribed: false,
    knownFilePaths: getKnownFilePathSet(EMPTY_REPOSITORY_FILES),
  });

function syncKnownRepositoryFilePaths() {
  messageFilePathCache.knownFilePaths = getKnownFilePathSet(
    useAppStore.getState().repositoryFiles,
  );
  if (messageFilePathCache.hasSubscribed) {
    return;
  }
  messageFilePathCache.hasSubscribed = true;
  useAppStore.subscribe((state, prevState) => {
    if (state.repositoryFiles === prevState.repositoryFiles) {
      return;
    }
    messageFilePathCache.knownFilePaths = getKnownFilePathSet(
      state.repositoryFiles,
    );
  });
}

syncKnownRepositoryFilePaths();

export function Message({ from, className, style, ...props }: MessageProps) {
  useTranslation();
  // `group` and `is-user`/`is-assistant` are a cross-component contract:
  // FailedOutgoingMessages targets `group-[.is-user]:` and a test asserts the
  // class, so they stay as literal class names, not utilities. The user-bubble
  // chrome is published as CSS custom properties here so `MessageContent`
  // (which has no `from` prop) can read it without an ancestor selector.
  const bubbleVars =
    from === "user"
      ? ({
          "--message-bubble-radius": vars["--aui-radius-panel"],
          // A neutral step off the conversation ground, so the bubble reads as
          // yours without tinting every prompt in the theme's accent.
          "--message-bubble-bg": vars["--aui-color-surface-tint"],
          "--message-bubble-pad-inline": vars["--aui-space-16"],
          "--message-bubble-pad-block": vars["--aui-space-12"],
        } as CSSProperties)
      : undefined;
  return (
    <article
      className={cx(
        sx(
          styles.article,
          from === "user" ? styles.articleUser : styles.articleAssistant,
        ),
        "group",
        from === "user" ? "is-user" : "is-assistant",
        className,
      )}
      style={bubbleVars ? { ...bubbleVars, ...style } : style}
      {...props}
    />
  );
}

export function MessageContent({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  useTranslation();
  const messageFontSize = useAppStore(
    (state) => state.settings.messageFontSize,
  );
  return (
    <div
      className={cx(sx(styles.content), className)}
      style={{
        ...chatTypeScaleVars(messageFontSize),
        fontSize: `${messageFontSize}px`,
        lineHeight: MESSAGE_BODY_LINE_HEIGHT,
      }}
      {...props}
    />
  );
}

interface MessageResponseProps extends HTMLAttributes<HTMLDivElement> {
  isStreaming?: boolean;
  tokenizePromptTokens?: boolean;
  /** Global conversations have no owning workspace; local paths remain text. */
  fileLinkContext?: "active-workspace" | "none";
  /** How one newline inside a paragraph renders (`MarkdownMessage`). */
  lineBreaks?: MarkdownLineBreaks;
}

export function MessageResponse({
  isStreaming,
  tokenizePromptTokens,
  fileLinkContext = "active-workspace",
  lineBreaks,
  children,
  className,
  style,
  ...props
}: MessageResponseProps) {
  useTranslation();
  const [
    openFileFromTree,
    settingsMessageFontSize,
    settingsMessageCodeFontSize,
    workspaceCwd,
  ] = useAppStore(
    useShallow(
      (state) =>
        [
          state.openFileFromTree,
          state.settings.messageFontSize,
          state.settings.messageCodeFontSize,
          fileLinkContext === "none" ? "" : state.workspacePathById[state.activeWorkspaceId] ??
            state.repositoryPath ??
            "",
        ] as const,
    ),
  );
  const textScale = useMessageTextScale();
  const messageFontSize = scaleMessageFontSize(
    textScale,
    settingsMessageFontSize,
  );
  const messageCodeFontSize = scaleMessageCodeFontSize(
    textScale,
    settingsMessageCodeFontSize,
  );
  const content = typeof children === "string" ? children : "";
  const tokenSegments = useMemo(
    () =>
      tokenizePromptTokens
        ? parsePromptTokenSegments(content, {
            allowGenericCommandTokens: true,
            allowGenericSkillTokens: true,
          })
        : [],
    [content, tokenizePromptTokens],
  );
  // Link tokens alone keep markdown: its link renderer already draws service
  // badges, and switching to raw text would drop lists, emphasis and code.
  const hasPromptTokenSegments = tokenSegments.some(
    (segment) => segment.type === "token" && segment.descriptor.kind !== "link",
  );

  function resolveFileLink(args: {
    href?: string;
    allowUnknownPath?: boolean;
  }) {
    if (fileLinkContext === "none") return null;
    return resolveWorkspaceFileLink({
      href: args.href,
      workspaceCwd,
      knownFilePaths: messageFilePathCache.knownFilePaths,
      allowUnknownPaths: args.allowUnknownPath,
    });
  }

  async function openResolvedFileLink(args: {
    resolved: ResolvedWorkspaceFileLink;
    fallbackContent?: string;
  }) {
    await openFileFromTree({
      filePath: args.resolved.filePath,
      ...(args.resolved.line ? { line: args.resolved.line } : {}),
      ...(args.resolved.column ? { column: args.resolved.column } : {}),
      ...(args.fallbackContent
        ? { fallbackContent: args.fallbackContent }
        : {}),
    });
  }

  async function handleFileLinkClick(args: {
    event: MouseEvent<HTMLAnchorElement>;
    href?: string;
    resolvedFileLink?: ResolvedWorkspaceFileLink | null;
    code?: string;
  }) {
    // A cached streaming block can still carry its previous resolved path.
    if (fileLinkContext === "none") {
      if (!normalizeExternalUrl(args.href)) args.event.preventDefault();
      return;
    }
    const resolved =
      args.resolvedFileLink ?? resolveFileLink({ href: args.href });
    if (!resolved) {
      return;
    }
    args.event.preventDefault();
    await openResolvedFileLink({ resolved, fallbackContent: args.code });
  }

  if (hasPromptTokenSegments) {
    return (
      <div
        className={cx(sx(styles.responseBody), className)}
        style={{
          ...chatTypeScaleVars(messageFontSize),
          fontSize: `${messageFontSize}px`,
          lineHeight: MESSAGE_BODY_LINE_HEIGHT,
          ...style,
        }}
        data-streaming={isStreaming ? "true" : undefined}
        {...props}
      >
        {tokenSegments.map((segment, index) => {
          if (segment.type === "text") {
            return <span key={`text-${index}`}>{segment.text}</span>;
          }

          const { descriptor } = segment;
          const key = `token-${index}-${descriptor.token}`;
          if (descriptor.kind === "link" && descriptor.serviceLink) {
            return (
              <ServiceLinkBadge
                key={key}
                href={descriptor.token}
                badge={{
                  kind: descriptor.serviceLink,
                  label: descriptor.label,
                }}
                label={descriptor.label}
              />
            );
          }

          return (
            <PromptTokenChip
              key={key}
              descriptor={descriptor}
              compact
              className={sx(styles.tokenMargin)}
            />
          );
        })}
      </div>
    );
  }

  return (
    <MarkdownMessage
      content={content}
      disableLocalLinks={fileLinkContext === "none"}
      isStreaming={isStreaming}
      lineBreaks={lineBreaks}
      messageFontSize={messageFontSize}
      messageCodeFontSize={messageCodeFontSize}
      resolveFileLink={resolveFileLink}
      onFileLinkClick={handleFileLinkClick}
      renderBlockCode={({
        code,
        language,
        fileHref,
        resolvedFileLink,
        isStreaming: isStreamingBlock,
      }) => {
        const title = (
          <CodeBlockTitle className={sx(styles.codeTitle)}>
            {resolvedFileLink ? (
              <MessageFileLink
                href={fileHref ?? resolvedFileLink.filePath}
                filePath={resolvedFileLink.filePath}
                fileName={resolvedFileLink.fileName}
                line={resolvedFileLink.line}
                column={resolvedFileLink.column}
                onClick={(event) =>
                  void handleFileLinkClick({
                    event,
                    href: fileHref ?? resolvedFileLink.filePath,
                    resolvedFileLink,
                    code,
                  })
                }
              />
            ) : null}
            <span className={sx(styles.codeLanguage)}>{language ? codeBlockLanguageLabel(language) : i18n.t("composer:message.copy")}</span>
          </CodeBlockTitle>
        );
        const block = (
          <CodeBlock
            code={code}
            language={language}
            isStreaming={isStreamingBlock}
          >
            <CodeBlockHeader>
              {title}
              <CodeBlockActions>
                <CodeBlockCopyButton />
              </CodeBlockActions>
            </CodeBlockHeader>
          </CodeBlock>
        );
        // Code and diagrams keep the column's edges: a long line scrolls
        // inside the block and a diagram scales down, so neither sticks out
        // past the prose around it.
        const fenceLanguage = language?.toLowerCase();
        if (fenceLanguage === "mermaid") {
          return <MermaidBlock code={code} isStreaming={Boolean(isStreaming)} source={block} />;
        }
        // A view's JSON is unreadable until the fence closes, so a streaming
        // fence holds a placeholder instead of growing code.
        if (isStructuredViewFenceLanguage(fenceLanguage)) {
          return <StructuredViewFence code={code} isStreaming={Boolean(isStreamingBlock)} source={block} />;
        }
        // A block still being written stays plain code, so it is not
        // re-read as math, JSON or terminal output on every delta.
        if (isStreamingBlock) {
          return block;
        }
        if (fenceLanguage === "math") {
          return <MathBlock tex={code} source={block} />;
        }
        return <RichCodeBlock code={code} language={language} title={title} fallback={block} />;
      }}
      className={className}
      style={style}
      {...props}
    />
  );
}

export function MessageToolbar(props: HTMLAttributes<HTMLDivElement>) {
  useTranslation();
  return <div className={sx(styles.toolbar)} {...props} />;
}

export function MessageActions(props: HTMLAttributes<HTMLDivElement>) {
  useTranslation();
  return (
    <div className={cx(sx(styles.actions), props.className)} {...props} />
  );
}

interface MessageActionProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label?: string;
  /** Tooltip body; defaults to `label`. Rendered only while the tooltip is open. */
  tooltip?: ReactNode;
  press?: ButtonPress;
}

export function MessageAction({
  label,
  tooltip,
  className,
  ...props
}: MessageActionProps) {
  useTranslation();
  const button = (
    <Button
      variant="ghost"
      size="sm"
      type="button"
      className={cx(sx(styles.action), className)}
      aria-label={label}
      {...props}
    />
  );

  if (!tooltip && !label) {
    return button;
  }

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger render={button}></TooltipTrigger>
        <TooltipContent side="top">{tooltip ?? label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export function MessageAttachments(props: HTMLAttributes<HTMLDivElement>) {
  useTranslation();
  const hasChildren = Boolean(props.children);
  if (!hasChildren) {
    return null;
  }
  return (
    <div
      className={cx(sx(styles.attachments), props.className)}
      {...props}
    />
  );
}

interface MessageAttachmentData {
  url: string;
  mediaType?: string;
  filename?: string;
}

interface MessageAttachmentProps extends HTMLAttributes<HTMLDivElement> {
  data: MessageAttachmentData;
  onRemove?: () => void;
}

export function MessageAttachment({
  data,
  onRemove,
  className,
  ...props
}: MessageAttachmentProps) {
  useTranslation();
  const isImage = data.mediaType?.startsWith("image/");
  return (
    <div className={cx(sx(styles.attachment), className)} {...props}>
      {isImage && data.url ? (
        <img
          src={data.url}
          alt={data.filename ?? i18n.t("composer:message.alt")}
          className={sx(styles.attachmentImage)}
        />
      ) : (
        <div className={sx(styles.attachmentFile)}>
          <Paperclip className={sx(styles.attachmentFileIcon)} />
          <span className={sx(styles.attachmentFileName)}>
            {data.filename ?? i18n.t("composer:message.messageAttachment")}
          </span>
        </div>
      )}
      {onRemove ? (
        <AuiTooltip content={i18n.t("composer:message.removeAttachment")}>
          <AuiButton
            layout="host"
            type="button"
            xstyle={styles.attachmentRemove}
            onClick={onRemove}
            aria-label={i18n.t("composer:message.removeAttachment")}
          >
            <X className={sx(styles.attachmentRemoveIcon)} />
          </AuiButton>
        </AuiTooltip>
      ) : null}
    </div>
  );
}
