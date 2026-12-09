import { AttachmentContextsSchema } from "@/lib/providers/attachment-context";
import { TARS_INTAKE_LABEL_MAX_CHARS } from "@/lib/tars/composer-draft";
import type { TarsIntakeDraft, TarsIntakeSource } from "@/lib/tars/intake";
import type { TarsWorkTarget } from "@/lib/tars/selected-work";
import { TARS_MESSAGE_MAX_CHARS, type TarsResponsibility } from "@/lib/tars/types";
import {
  type TarsDraftBefore, type TarsDraftIntake, appendTarsDraft, setTarsDraftAttachments, setTarsDraftIntake, setTarsDraftTarget, setTarsDraftText,
  setTarsDraftWorkingChanges, useTarsDraftStore,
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

/**
 * Adds a Task message to the draft as context and remembers where it came
 * from, with the draft, so the question it raises outlives a restart. The
 * draft's selected work is left as it was: the source never becomes the
 * target. Throws, changing nothing, when the combined draft does not fit.
 */
export function stageTarsTaskMessageIntake(draft: TarsIntakeDraft, source: TarsIntakeSource): void {
  const current = useTarsDraftStore.getState();
  const before: TarsDraftBefore = { text: current.text, attachments: current.attachments, savedMarkdown: current.savedMarkdown, target: current.target, includeWorkingChanges: current.includeWorkingChanges };
  stageTarsIntake(draft);
  // A second import keeps the draft from before the first, so cancelling never leaves half of one behind.
  const previous = current.intake;
  setTarsDraftIntake({
    source: { ...source, taskTitle: source.taskTitle.slice(0, TARS_INTAKE_LABEL_MAX_CHARS), project: source.project?.slice(0, TARS_INTAKE_LABEL_MAX_CHARS) ?? null },
    before: previous ? previous.before : before, targetAtImport: previous ? previous.targetAtImport : current.target, choice: null,
  });
}

/**
 * Where the imported context and the draft's work stand, from the host's rows:
 * `mismatch` when the selected work runs in another Task than the source and
 * the user has not kept it; `choosing` while the user picks another work.
 * Either one holds every send. `none` without an import.
 */
export type TarsIntakeStatus = "none" | "same" | "noTarget" | "kept" | "mismatch" | "choosing";

export function tarsIntakeStatus(intake: Pick<TarsDraftIntake, "source" | "targetAtImport" | "choice"> | null, target: TarsWorkTarget | undefined,
  rowOf: (responsibilityId: string) => Pick<TarsResponsibility, "taskId"> | undefined): TarsIntakeStatus {
  if (!intake) return "none";
  // A work picked after the import is the user's explicit choice.
  const picked = target?.responsibilityId !== intake.targetAtImport?.responsibilityId;
  if (intake.choice === "choose") return target && picked ? "kept" : "choosing";
  if (!target) return "noTarget";
  if (picked || intake.choice === "keep") return "kept";
  return rowOf(target.responsibilityId)?.taskId === intake.source.taskId ? "same" : "mismatch";
}

export function tarsIntakeHoldsSend(status: TarsIntakeStatus) {
  return status === "mismatch" || status === "choosing";
}

/** Keep the work the draft was set to send to; the imported context stays. */
export function keepTarsIntakeTarget() {
  const intake = useTarsDraftStore.getState().intake;
  if (intake) setTarsDraftIntake({ ...intake, choice: "keep" });
}

/** Choose another work: the selection is cleared and sending waits until the user picks one. */
export function chooseTarsIntakeTargetAgain() {
  const intake = useTarsDraftStore.getState().intake;
  if (!intake) return;
  setTarsDraftIntake({ ...intake, choice: "choose", targetAtImport: undefined });
  setTarsDraftTarget(undefined);
}

/**
 * Cancels the import: the draft's words, files, selected work and working
 * changes choice return to what they were before it, and nothing is sent.
 */
export function cancelTarsIntake() {
  const intake = useTarsDraftStore.getState().intake;
  if (!intake) return;
  const { before } = intake;
  setTarsDraftIntake(null);
  setTarsDraftText(before.text);
  setTarsDraftAttachments(before.attachments, before.savedMarkdown ?? []);
  setTarsDraftTarget(before.target);
  setTarsDraftWorkingChanges(before.includeWorkingChanges);
}

/** The draft that carried the import was sent: the source line goes with it. */
export function clearTarsIntakeSource() {
  setTarsDraftIntake(null);
}
