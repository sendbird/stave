import { create } from "zustand";
import { AttachmentContextsSchema } from "@/lib/providers/attachment-context";
import type { TarsIntakeDraft, TarsIntakeSource } from "@/lib/tars/intake";
import type { TarsWorkTarget } from "@/lib/tars/selected-work";
import { TARS_MESSAGE_MAX_CHARS, type TarsResponsibility } from "@/lib/tars/types";
import {
  type TarsDraftState, appendTarsDraft, setTarsDraftAttachments, setTarsDraftTarget, setTarsDraftText, setTarsDraftWorkingChanges, useTarsDraftStore,
} from "./tars-draft-store";

/** Validate the combined draft first. An intake must never erase unsent direction. */
export function stageTarsIntake(draft: TarsIntakeDraft): void {
  const current = useTarsDraftStore.getState();
  if (current.reading) throw new Error("Draft attachments are being read.");
  const text = current.text.trim() ? `${current.text.trimEnd()}\n\n${draft.text}` : draft.text;
  if (text.length > TARS_MESSAGE_MAX_CHARS) throw new Error("Draft too long.");
  const names = new Set(current.attachments.map((part) => part.type === "file_context" ? part.filePath : part.label));
  const additions = draft.attachments.map((part) => {
    const original = part.type === "file_context" ? part.filePath : part.label;
    let name = original;
    for (let index = 2; names.has(name); index++) name = `${index}-${original}`.slice(0, 500);
    names.add(name);
    return part.type === "file_context" ? { ...part, filePath: name } : { ...part, label: name };
  });
  const attachments = AttachmentContextsSchema.parse([...current.attachments, ...additions]);
  appendTarsDraft(draft.text);
  setTarsDraftAttachments(attachments);
}

/** The draft as it stood before an import: what cancelling the import puts back. */
type TarsDraftBefore = Pick<TarsDraftState, "text" | "attachments" | "savedMarkdown" | "target" | "includeWorkingChanges">;

/**
 * The Task a draft's imported context came from, kept beside the draft for
 * this window only. `targetAtImport` is the work the draft was already set to
 * send to; `choice` is the user's answer when that work and the source differ:
 * `keep` the work, `choose` another (sending waits for an explicit pick).
 */
export interface TarsIntakeSourceState {
  source: TarsIntakeSource | null;
  before: TarsDraftBefore | null;
  targetAtImport: TarsWorkTarget | undefined;
  choice: "keep" | "choose" | null;
}

const NONE: TarsIntakeSourceState = { source: null, before: null, targetAtImport: undefined, choice: null };
export const useTarsIntakeSourceStore = create<TarsIntakeSourceState>(() => ({ ...NONE }));

/**
 * Adds a Task message to the draft as context and remembers where it came
 * from. The draft's selected work is left as it was: the source never becomes
 * the target. Throws, changing nothing, when the combined draft does not fit.
 */
export function stageTarsTaskMessageIntake(draft: TarsIntakeDraft, source: TarsIntakeSource): void {
  const current = useTarsDraftStore.getState();
  const before: TarsDraftBefore = { text: current.text, attachments: current.attachments, savedMarkdown: current.savedMarkdown, target: current.target, includeWorkingChanges: current.includeWorkingChanges };
  stageTarsIntake(draft);
  // A second import keeps the draft from before the first, so cancelling never leaves half of one behind.
  const previous = useTarsIntakeSourceStore.getState();
  useTarsIntakeSourceStore.setState({ source, before: previous.source ? previous.before : before,
    targetAtImport: previous.source ? previous.targetAtImport : current.target, choice: null });
}

/**
 * Where the imported context and the draft's work stand, from the host's rows:
 * `mismatch` when the selected work runs in another Task than the source and
 * the user has not kept it; `choosing` while the user picks another work.
 * Either one holds every send. `none` without an import.
 */
export type TarsIntakeStatus = "none" | "same" | "noTarget" | "kept" | "mismatch" | "choosing";

export function tarsIntakeStatus(state: Pick<TarsIntakeSourceState, "source" | "targetAtImport" | "choice">, target: TarsWorkTarget | undefined,
  rowOf: (responsibilityId: string) => Pick<TarsResponsibility, "taskId"> | undefined): TarsIntakeStatus {
  if (!state.source) return "none";
  // A work picked after the import is the user's explicit choice.
  const picked = target?.responsibilityId !== state.targetAtImport?.responsibilityId;
  if (state.choice === "choose") return target && picked ? "kept" : "choosing";
  if (!target) return "noTarget";
  if (picked || state.choice === "keep") return "kept";
  return rowOf(target.responsibilityId)?.taskId === state.source.taskId ? "same" : "mismatch";
}

export function tarsIntakeHoldsSend(status: TarsIntakeStatus) {
  return status === "mismatch" || status === "choosing";
}

/** Keep the work the draft was set to send to; the imported context stays. */
export function keepTarsIntakeTarget() {
  if (useTarsIntakeSourceStore.getState().source) useTarsIntakeSourceStore.setState({ choice: "keep" });
}

/** Choose another work: the selection is cleared and sending waits until the user picks one. */
export function chooseTarsIntakeTargetAgain() {
  const state = useTarsIntakeSourceStore.getState();
  if (!state.source) return;
  useTarsIntakeSourceStore.setState({ choice: "choose", targetAtImport: undefined });
  setTarsDraftTarget(undefined);
}

/**
 * Cancels the import: the draft's words, files, selected work and working
 * changes choice return to what they were before it, and nothing is sent.
 */
export function cancelTarsIntake() {
  const { before, source } = useTarsIntakeSourceStore.getState();
  if (!source || !before) return;
  useTarsIntakeSourceStore.setState({ ...NONE });
  setTarsDraftText(before.text);
  setTarsDraftAttachments(before.attachments, before.savedMarkdown ?? []);
  setTarsDraftTarget(before.target);
  setTarsDraftWorkingChanges(before.includeWorkingChanges);
}

/** The draft that carried the import was sent: the source line goes with it. */
export function clearTarsIntakeSource() {
  if (useTarsIntakeSourceStore.getState().source) useTarsIntakeSourceStore.setState({ ...NONE });
}
