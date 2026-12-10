import type { EventEmitter } from "node:events";
import type { IpcMainEvent, WebContents } from "electron";
import type { LensReviewTarget } from "../../../src/lib/lens/lens-review.types";
import { answerLensDialog, type LensDialogType } from "./browser-action-effects";
import { isLensAutomationRunning } from "./browser-automation-control";
import type { LensAgentPromptResult } from "./browser-agent-prompt-channel";

interface ElectronDialog {
  dialogType: Exclude<LensDialogType, "beforeunload">;
  messageText: string;
  defaultPromptText: string;
}

type DialogCallback = (accepted: boolean, text: string) => void;

const dialogOwners = new WeakMap<
  WebContents,
  { owner: WebContents; target: LensReviewTarget }
>();

export function handleLensAgentPrompt(
  event: IpcMainEvent,
  message: unknown,
  defaultText: unknown,
): void {
  let result: LensAgentPromptResult = { handled: false };
  const session = dialogOwners.get(event.sender);
  if (
    session &&
    !session.owner.isDestroyed() &&
    !event.sender.isDestroyed() &&
    event.senderFrame === event.sender.mainFrame &&
    isLensAutomationRunning(session.target) &&
    typeof message === "string" &&
    typeof defaultText === "string"
  ) {
    const { accepted, text } = answerLensDialog(session.owner, "prompt", message, session.target, event.sender);
    result = { handled: true, value: accepted ? text ?? defaultText : null };
  }
  event.returnValue = result;
}

/**
 * Electron v44's native bridge delivers -run-dialog to its own default
 * listener. Route that listener through Lens so the callback has one owner.
 * Keep Electron's listener for direct interaction, including prompt rejection.
 */
export function bindLensAgentDialogs(
  guest: WebContents,
  owner: WebContents,
  target: LensReviewTarget,
): void {
  if (dialogOwners.has(guest)) return;
  dialogOwners.set(guest, { owner, target });
  const emitter = guest as unknown as EventEmitter;
  const nativeListeners = emitter.listeners("-run-dialog") as Array<
    (info: ElectronDialog, callback: DialogCallback) => void
  >;
  for (const listener of nativeListeners) emitter.off("-run-dialog", listener);
  emitter.on("-run-dialog", (info: ElectronDialog, callback: DialogCallback) => {
    if (!isLensAutomationRunning(target) && nativeListeners.length > 0) {
      for (const listener of nativeListeners) listener.call(guest, info, callback);
      return;
    }
    const { accepted, text } = answerLensDialog(
      owner,
      info.dialogType,
      info.messageText,
      target,
      guest,
    );
    const value = accepted && info.dialogType === "prompt" ? text ?? info.defaultPromptText : "";
    callback(accepted, value);
  });

  guest.on("will-prevent-unload", (event) => {
    if (!isLensAutomationRunning(target)) return;
    // Chromium does not expose the handler's custom string in this event.
    if (answerLensDialog(owner, "beforeunload", "", target, guest).accepted) event.preventDefault();
  });
}
