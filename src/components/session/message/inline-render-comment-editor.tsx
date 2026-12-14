import { useEffect, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { Button } from "@/components/aui/components/Button";
import { PromptTextarea } from "@/components/ai-elements/PromptTextarea";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { useTranslation } from "@/i18n";
import {
  INLINE_RENDER_COMMENT_MAX_CHARS,
  type InlineRenderCommentTarget,
} from "@/lib/inline-render/inline-render-comment";

const styles = stylex.create({
  form: {
    display: "grid",
    gap: vars["--aui-space-8"],
    padding: vars["--aui-space-8"],
    minInlineSize: 0,
  },
  target: {
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-caption"],
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  actions: {
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "end",
    gap: vars["--aui-space-4"],
  },
});

export function InlineRenderCommentEditor(props: {
  target: InlineRenderCommentTarget;
  onAdd: (comment: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation("session");
  const [comment, setComment] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => inputRef.current?.focus(), []);
  const target = props.target.snippet || props.target.selector;

  return (
    <form className={sx(styles.form)} onSubmit={(event) => {
      event.preventDefault();
      // The transcript and the composer handle their own submissions.
      event.stopPropagation();
      if (comment.trim()) props.onAdd(comment.trim());
    }}>
      <div className={sx(styles.target)} title={target}>
        {t("inlineRender.commentTarget", { target })}
      </div>
      <PromptTextarea
        ref={inputRef}
        aria-label={t("inlineRender.commentText")}
        placeholder={t("inlineRender.commentText")}
        value={comment}
        maxLength={INLINE_RENDER_COMMENT_MAX_CHARS}
        onChange={(event) => setComment(event.currentTarget.value)}
        rows={2}
      />
      <div className={sx(styles.actions)}>
        <Button type="button" size="xs" variant="quiet" onClick={props.onCancel}>
          {t("inlineRender.cancelComment")}
        </Button>
        <Button type="submit" size="xs" disabled={!comment.trim()}>
          {t("inlineRender.addComment")}
        </Button>
      </div>
    </form>
  );
}
