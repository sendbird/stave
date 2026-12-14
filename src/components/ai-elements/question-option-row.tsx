import { useAppStore } from "@/store/app.store";
import { useTranslation } from "@/i18n";
import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { Check, PencilLine } from "lucide-react";
import { Badge } from "@/components/ui";
import { Kbd } from "@/components/aui/components/Kbd";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { sx } from "@/components/aui/utils/stylex";
import { questionOptionRowStyles as styles } from "./question-option-row.styles";
import type { QuestionOptionRowModel } from "./question-option-rows";
import { userInputCardStyles } from "./user-input-card.styles";

export { questionOptionRowStyles } from "./question-option-row.styles";

/** The radio or checkbox mark a row leads with; the real input stays hidden. */
function QuestionOptionMark(args: {
  kind: "radio" | "checkbox";
  checked: boolean;
}) {
  if (args.kind === "checkbox") {
    return (
      <span
        className={sx(styles.checkbox, args.checked && styles.checkboxChecked)}
      >
        {args.checked ? <Check className={sx(styles.checkIcon)} /> : null}
      </span>
    );
  }
  return (
    <span className={sx(styles.radio, args.checked && styles.radioChecked)}>
      {args.checked ? <span className={sx(styles.radioDot)} /> : null}
    </span>
  );
}

function QuestionOptionShortcut(args: { shortcut: number | null; centered?: boolean }) {
  if (args.shortcut === null) {
    return null;
  }
  return (
    <Kbd
      aria-hidden
      size="sm"
      xstyle={args.centered ? styles.shortcutCentered : styles.shortcut}
    >
      {args.shortcut}
    </Kbd>
  );
}

/**
 * One answer to a question: a radio (single choice) or checkbox (several),
 * the label and description, and the number key that picks it.
 */
export function QuestionOptionRow(args: {
  row: QuestionOptionRowModel;
  kind: "radio" | "checkbox";
  name: string;
  divided: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  onChange?: () => void;
  /** The row took focus or the pointer: show its preview. */
  onPreview?: (source: "focus" | "pointer") => void;
  /** A mark after the label, such as a risk tag; display only, not part of the option's value. */
  tag?: ReactNode;
}) {
  const { t } = useTranslation(["composer"]);
  const { row, kind, readOnly = false, disabled = false } = args;
  const onPreview = args.onPreview;
  return (
    <label
      data-option-value={row.value}
      onFocus={onPreview ? () => onPreview("focus") : undefined}
      onPointerEnter={onPreview ? () => onPreview("pointer") : undefined}
      className={sx(
        styles.row,
        args.divided && styles.rowDivided,
        focusRing.ringWithin,
        styles.rowFocusInset,
        row.selected && styles.rowSelected,
        readOnly && styles.rowReadOnly,
        !readOnly && disabled && styles.rowDisabled,
      )}
    >
      <input
        className={sx(styles.srOnly)}
        type={kind}
        name={args.name}
        value={row.value}
        checked={row.selected}
        disabled={readOnly || disabled}
        aria-keyshortcuts={row.shortcut === null ? undefined : String(row.shortcut)}
        onChange={args.onChange}
      />
      <span className={sx(styles.markSlot)} aria-hidden>
        <QuestionOptionMark kind={kind} checked={row.selected} />
      </span>
      <span className={sx(styles.body)}>
        <span className={sx(styles.labelRow)}>
          <span className={sx(styles.label)}>{row.label}</span>
          {row.recommended ? (
            // The small chip is one label line tall, so the label stays on the mark's line.
            <Badge variant="secondary" size="sm">
              {t("userInputCard.copy")}
            </Badge>
          ) : null}
          {args.tag}
        </span>
        {row.description ? (
          <span className={sx(styles.description)}>{row.description}</span>
        ) : null}
      </span>
      <QuestionOptionShortcut shortcut={row.shortcut} />
    </label>
  );
}

/**
 * The free-text row that follows the options. `children` is the field; the
 * row is marked as picked while it holds text.
 */
export function QuestionOptionTextRow(args: {
  filled: boolean;
  disabled?: boolean;
  shortcut: number | null;
  children: ReactNode;
}) {
  return (
    <label
      className={sx(
        styles.row,
        styles.rowDivided,
        styles.rowText,
        focusRing.ringWithin,
        styles.rowFocusInset,
        args.filled && styles.rowSelected,
        args.disabled && styles.rowDisabled,
      )}
    >
      <span className={sx(styles.markSlot)} aria-hidden>
        <PencilLine className={sx(styles.textIcon)} />
      </span>
      {args.children}
      <QuestionOptionShortcut shortcut={args.shortcut} centered />
    </label>
  );
}

/**
 * The borderless field a `QuestionOptionTextRow` holds for typed words. The
 * row draws the frame and the focus ring, so the field itself has none.
 */
export const QuestionOptionInlineTextarea = forwardRef<
  HTMLTextAreaElement,
  Omit<ComponentPropsWithoutRef<"textarea">, "className" | "style" | "rows"> & {
    xstyle?: Parameters<typeof sx>[number];
  }
>(function QuestionOptionInlineTextarea({ xstyle, ...props }, ref) {
  const fontSize = useAppStore((state) => state.settings.messageFontSize);
  return (
    <textarea
      style={{ fontSize }}
      ref={ref}
      rows={1}
      className={sx(
        userInputCardStyles.customInlineField,
        userInputCardStyles.customInlineTextarea,
        xstyle,
      )}
      {...props}
    />
  );
});
