import { clearTimeout, setTimeout } from "node:timers";
import { setTimeout as delay } from "node:timers/promises";
import type { WebContents } from "electron";
import { executeInLensAnnotationWorld } from "./browser-annotation-world";
import type { LensReviewTarget } from "../../../src/lib/lens/lens-review.types";
import {
  assertLensAutomationAllowed,
  getLensAutomationDialogOptions,
  recordLensInFlightDialog,
  setLensAutomationDialogOptions,
} from "./browser-automation-control";

const QUIET_WINDOW_MS = 125;
const COMMIT_WINDOW_MS = 2_750;
const MUTATION_PROBE_MS = 50;

export type LensDialogType = "alert" | "confirm" | "prompt" | "beforeunload";

export interface LensDialogOptions {
  dialog?: "accept" | "dismiss";
  promptText?: string;
  /**
   * Origin of the document the action targeted. The agent's choice and text
   * apply only to dialogs that document's origin opens in the action's own tab.
   */
  origin?: string;
}

export interface LensActionOptions extends LensDialogOptions {
  expectUrl?: string;
}

export interface LensDialogEffect {
  type: LensDialogType;
  message: string;
  handled: "accepted" | "dismissed";
}

interface LensPopupEffect {
  url: string;
  outcome: "opened" | "denied" | "routed-external";
}

export interface LensActionEffects {
  navigated?: { from: string; to: string };
  popups?: LensPopupEffect[];
  dialog?: LensDialogEffect;
  domChanged: boolean;
}

interface ActionObservation {
  options: LensActionOptions;
  popups: LensPopupEffect[];
  dialog?: LensDialogEffect;
}

const observations = new WeakMap<WebContents, ActionObservation>();
const actionQueues = new WeakMap<WebContents, Promise<unknown>>();

export function matchesLensExpectedUrl(expected: string, actual: string): boolean {
  if (!expected.endsWith("*")) return actual === expected;
  const prefix = expected.slice(0, -1);
  return prefix.length > 0 && actual.startsWith(prefix);
}

export function computeLensActionEffects(input: {
  from: string;
  to: string;
  documentCommitted: boolean;
  beforeMutations?: number;
  afterMutations?: number;
  popups: LensPopupEffect[];
  dialog?: LensDialogEffect;
}): LensActionEffects {
  const { from, to, documentCommitted, beforeMutations, afterMutations, popups, dialog } = input;
  return {
    ...(from !== to ? { navigated: { from, to } } : {}),
    ...(popups.length > 0 ? { popups } : {}),
    ...(dialog ? { dialog } : {}),
    domChanged:
      documentCommitted ||
      (beforeMutations !== undefined &&
        afterMutations !== undefined &&
        beforeMutations !== afterMutations),
  };
}

export function recordLensPopup(
  owner: WebContents,
  url: string,
  outcome: LensPopupEffect["outcome"],
): void {
  observations.get(owner)?.popups.push({ url, outcome });
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "null";
  }
}

/**
 * Answer every dialog. The first one is the action's reported dialog.
 * `source` is the page that opened the dialog: a popup of the tab, or the tab
 * after it navigated to another origin, gets the defaults (alert accepted,
 * everything else dismissed) and never the agent's prompt text.
 */
export function answerLensDialog(
  owner: WebContents,
  type: LensDialogType,
  message: string,
  target?: LensReviewTarget,
  source: WebContents = owner,
): { accepted: boolean; text?: string } {
  const observation = observations.get(owner);
  const options = observation?.options ?? (target ? getLensAutomationDialogOptions(target) : undefined);
  const applies = source === owner &&
    (options?.origin === undefined || (!source.isDestroyed() && originOf(source.getURL()) === options.origin));
  const choice = applies ? options?.dialog : undefined;
  const accepted = choice ? choice === "accept" : type === "alert";
  const effect: LensDialogEffect = { type, message, handled: accepted ? "accepted" : "dismissed" };
  if (observation) observation.dialog ??= effect;
  else if (target) recordLensInFlightDialog(target, effect);
  return { accepted, text: applies ? options?.promptText : undefined };
}

// A single observer per document in the Lens isolated world. Observe the DOM
// tree without serializing it, and only count batches with at least one change.
const READ_MUTATIONS = `(() => {
  if (!globalThis.__staveActionMutationCount) {
    let count = 0;
    const observer = new MutationObserver(() => { count++; });
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    globalThis.__staveActionMutationCount = () => {
      if (observer.takeRecords().length > 0) count++;
      return count;
    };
  }
  return globalThis.__staveActionMutationCount();
})()`;

async function readMutations(guest: WebContents): Promise<number | undefined> {
  if (guest.isDestroyed() || guest.isLoadingMainFrame()) return undefined;
  let timer: ReturnType<typeof setTimeout> | number | undefined;
  try {
    return await Promise.race([
      executeInLensAnnotationWorld<number>(guest, READ_MUTATIONS),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(resolve, MUTATION_PROBE_MS);
      }),
    ]);
  } catch {
    // The document can disappear between the check and execution.
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

async function observeAction<T>(
  guest: WebContents,
  options: LensActionOptions,
  run: () => Promise<T>,
): Promise<{ result: T; effects: LensActionEffects }> {
  assertLensAutomationAllowed();
  const from = guest.getURL();
  let to = from;
  let pendingCommit = false;
  let documentCommitted = false;
  let releaseCommitWait: (() => void) | undefined;
  const onStart = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
    if (event.isMainFrame && !event.isSameDocument) pendingCommit = true;
  };
  const endCommitWait = () => {
    pendingCommit = false;
    releaseCommitWait?.();
  };
  const onCommit = (_event: Electron.Event, url: string) => {
    to = url;
    documentCommitted = true;
    endCommitWait();
  };
  const onInPage = (_event: Electron.Event, url: string, isMainFrame: boolean) => {
    if (isMainFrame) to = url;
  };
  const dialogOptions = { ...options, origin: originOf(from) };
  const observation: ActionObservation = { options: dialogOptions, popups: [] };
  setLensAutomationDialogOptions(dialogOptions);
  observations.set(guest, observation);
  guest.on("did-start-navigation", onStart);
  guest.on("did-navigate", onCommit);
  guest.on("did-navigate-in-page", onInPage);
  guest.on("did-stop-loading", endCommitWait);
  guest.on("destroyed", endCommitWait);
  try {
    const beforeMutations = await readMutations(guest);
    assertLensAutomationAllowed();
    const result = await run();
    await delay(QUIET_WINDOW_MS);
    if (pendingCommit) {
      let timer: ReturnType<typeof setTimeout> | number | undefined;
      try {
        await new Promise<void>((resolve) => {
          releaseCommitWait = resolve;
          timer = setTimeout(resolve, COMMIT_WINDOW_MS);
        });
      } finally {
        clearTimeout(timer);
        releaseCommitWait = undefined;
      }
    }
    const afterMutations = documentCommitted ? undefined : await readMutations(guest);
    const actual = guest.isDestroyed() ? to : guest.getURL();
    if (options.expectUrl !== undefined && !matchesLensExpectedUrl(options.expectUrl, actual)) {
      throw new Error(`Lens action already ran. Expected URL ${JSON.stringify(options.expectUrl)}, actual URL ${JSON.stringify(actual)}.`);
    }
    const effects = computeLensActionEffects({
      from, to: actual, documentCommitted, beforeMutations, afterMutations,
      popups: observation.popups, dialog: observation.dialog,
    });
    return { result, effects };
  } finally {
    observations.delete(guest);
    guest.off("did-start-navigation", onStart);
    guest.off("did-navigate", onCommit);
    guest.off("did-navigate-in-page", onInPage);
    guest.off("did-stop-loading", endCommitWait);
    guest.off("destroyed", endCommitWait);
  }
}

/** Keep concurrent page actions from sharing dialog choices or observations. */
export async function withLensPageEffects<T>(
  guest: WebContents,
  options: LensActionOptions,
  run: () => Promise<T>,
): Promise<{ result: T; effects: LensActionEffects }> {
  const action = (actionQueues.get(guest) ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => observeAction(guest, options, run));
  actionQueues.set(guest, action);
  try {
    return await action;
  } finally {
    if (actionQueues.get(guest) === action) actionQueues.delete(guest);
  }
}
