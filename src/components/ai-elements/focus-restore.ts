/**
 * Keyboard focus after a control removes itself (an attachment chip's remove
 * button, a queued message's delete button) or closes an inline editor. The
 * removed element took focus with it, so without this focus falls to the
 * document and a keyboard user starts over from the top.
 */

export const COMPOSER_EDITOR_SELECTOR = '[data-prompt-lexical-editor="true"]';

interface FocusCandidate {
  readonly isConnected: boolean;
}

/**
 * The element to focus once `before[removedIndex]` is gone: the nearest one
 * after it that is still on the page, else the nearest one before it, else
 * null (the caller falls back to the composer).
 */
export function pickSurvivingNeighbor<T extends FocusCandidate>(
  before: readonly T[],
  removedIndex: number,
  isAvailable: (candidate: T) => boolean = (candidate) => candidate.isConnected,
): T | null {
  for (let index = removedIndex + 1; index < before.length; index += 1) {
    const candidate = before[index];
    if (candidate && isAvailable(candidate)) return candidate;
  }
  for (let index = Math.min(removedIndex, before.length) - 1; index >= 0; index -= 1) {
    const candidate = before[index];
    if (candidate && isAvailable(candidate)) return candidate;
  }
  return null;
}

/** The composer's text editor nearest to `from`, searching outward. */
export function findComposerEditor(from: Element | null): HTMLElement | null {
  for (let node = from; node; node = node.parentElement) {
    const editor = node.querySelector<HTMLElement>(COMPOSER_EDITOR_SELECTOR);
    if (editor) return editor;
  }
  return null;
}

function isFocusable(element: HTMLElement) {
  return (
    element.isConnected &&
    !(element as HTMLButtonElement).disabled &&
    element.getAttribute("aria-hidden") !== "true"
  );
}

/** Buttons and other tab stops inside `root`, in document order. */
export function listFocusableControls(root: Element): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    ),
  ).filter(isFocusable);
}

/**
 * Run `remove`, then move focus to the control that followed `removedControl`
 * in `controls` (or preceded it), or to `fallback` when none remains. Focus
 * moves after the next frame, once the removal has rendered.
 */
export function removeAndRestoreFocus(args: {
  controls: readonly HTMLElement[];
  removedControl: HTMLElement | null;
  fallback: HTMLElement | null;
  remove: () => void;
}) {
  const removedIndex = args.removedControl
    ? args.controls.indexOf(args.removedControl)
    : -1;
  args.remove();
  if (removedIndex < 0) return;
  requestAnimationFrame(() => {
    const next =
      pickSurvivingNeighbor(args.controls, removedIndex, isFocusable) ??
      (args.fallback?.isConnected ? args.fallback : null);
    next?.focus();
  });
}
