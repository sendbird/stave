import { i18n, useTranslation } from "@/i18n";
import { useEffect, useRef, type FormEvent, type ReactNode } from "react";
import { Dialog } from "@/components/aui/components/Dialog";
import type { StyleXValue } from "@/components/aui/utils/stylex";
import type { Tone } from "@/components/aui/utils/tone";
import { Button, Loader } from "@/components/ui";
import { UI_LAYER_CLASS } from "@/lib/ui-layers";

/**
 * How much a confirmation can cost. `danger` loses work or data that cannot
 * be brought back (delete, discard, reset, stop a running process): the
 * confirm button is the destructive one and Cancel holds the focus. `neutral`
 * is reversible or keeps the work (archive, close a window, remove from a
 * list): the confirm button is the primary one and holds the focus.
 */
export type ConfirmDialogTone = Extract<Tone, "danger" | "neutral">;

interface ConfirmDialogProps {
  open: boolean;
  tone: ConfirmDialogTone;
  /** Overrides the tone's default: Cancel for `danger`, the confirm button for `neutral`. */
  defaultFocus?: "cancel" | "confirm";
  title: string;
  description?: string;
  confirmLabel?: string;
  confirmIcon?: ReactNode;
  confirmStyle?: StyleXValue;
  cancelLabel?: string;
  loading?: boolean;
  /** Optional extra controls rendered between the description and the buttons. */
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}

type ShownContent = Pick<ConfirmDialogProps, "title" | "description" | "confirmLabel" | "confirmIcon" | "confirmStyle" | "cancelLabel" | "children" | "tone">;

/**
 * A confirmation on the AUI Dialog, which keeps Tab inside it while it is
 * open and gives focus back to the control that opened it when it closes.
 * Escape, the backdrop and Cancel all cancel; none of them can while the
 * confirmed action is running (`loading`).
 */
export function ConfirmDialog(args: ConfirmDialogProps) {
  useTranslation();
  const { open, loading = false, onConfirm, onCancel } = args;
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const confirmButtonRef = useRef<HTMLButtonElement | null>(null);
  // Callers clear the content as they close; the closing dialog keeps what it showed.
  const shownRef = useRef<ShownContent>(args);
  if (open) {
    shownRef.current = args;
  }
  const shown = shownRef.current;
  const focus = args.defaultFocus ?? (args.tone === "danger" ? "cancel" : "confirm");
  // The dialog's initial focus follows `focus` on open; this follows it while
  // open, when the caller changes what is at stake or a confirm attempt ends.
  useEffect(() => {
    if (!open || loading) {
      return;
    }
    (focus === "cancel" ? cancelButtonRef : confirmButtonRef).current?.focus();
  }, [focus, loading, open]);
  const confirmLabel = shown.confirmLabel ?? i18n.t("shell:confirmDialog.confirm");
  const cancelLabel = shown.cancelLabel ?? i18n.t("shell:confirmDialog.cancel");

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // When Cancel holds the focus, Enter confirms only from the confirm button itself.
    if (loading || (focus === "cancel" && document.activeElement !== confirmButtonRef.current)) {
      return;
    }
    onConfirm();
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !loading) {
          onCancel();
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={UI_LAYER_CLASS.dialog} />
        <Dialog.Popup
          width="sm"
          data-confirm-tone={shown.tone}
          className={UI_LAYER_CLASS.dialog}
          initialFocus={focus === "cancel" ? cancelButtonRef : confirmButtonRef}
          render={<form onSubmit={handleSubmit} />}
        >
          <Dialog.Header>
            <Dialog.HeaderContent>
              <Dialog.Title>{shown.title}</Dialog.Title>
              {shown.description ? (
                <Dialog.Description>{shown.description}</Dialog.Description>
              ) : null}
            </Dialog.HeaderContent>
          </Dialog.Header>
          {shown.children ? <Dialog.Body>{shown.children}</Dialog.Body> : null}
          <Dialog.Footer>
            <Button
              ref={cancelButtonRef}
              type="button"
              variant="outline"
              onClick={onCancel}
              disabled={loading}
            >
              {cancelLabel}
            </Button>
            <Button
              ref={confirmButtonRef}
              type="submit"
              xstyle={shown.confirmStyle}
              variant={shown.tone === "danger" ? "destructive" : "default"}
              disabled={loading}
            >
              {loading ? (
                <Loader aria-hidden size="xs" variant="persist" />
              ) : shown.confirmIcon}
              {confirmLabel}
            </Button>
          </Dialog.Footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
