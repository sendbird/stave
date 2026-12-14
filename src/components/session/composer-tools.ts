import { listModelEffortOptions } from "@/lib/providers/model-effort";
import type { ModelSelectorOption } from "@/components/ai-elements/model-selector.utils";
import type { PromptDraft } from "@/types/chat";
import type { ModelShortcutEffort } from "@/lib/providers/model-shortcuts";

type WorkingCopy = Pick<PromptDraft, "text" | "attachments" | "attachedFilePaths" | "promptBatch">;
export interface RecentChoice {
  model: string;
  effort?: Exclude<ModelShortcutEffort, "">;
}

export function resolveChoice(choice: RecentChoice, options: readonly ModelSelectorOption[]) {
  const selection = options.find((entry) => entry.model === choice.model && !entry.isAuto);
  if (!selection?.available) return;
  if (choice.effort && !(selection.supportedEfforts?.includes(choice.effort)
      ?? listModelEffortOptions(selection).some((option) => option.value === choice.effort))) return;
  return { selection, effort: choice.effort };
}

export function rememberChoice(previous: readonly RecentChoice[], next: RecentChoice) {
  return [next, ...previous.filter((item) => item.model !== next.model || item.effort !== next.effort)].slice(0, 3);
}

// Only composition belongs on the shelf. Never bring back a queue, permission,
// account or bound secret from the time the draft was parked.
export function workingCopy(draft: PromptDraft, text: string): WorkingCopy {
  return { text, attachedFilePaths: draft.attachedFilePaths, attachments: draft.attachments, promptBatch: draft.promptBatch };
}

export function draftHasContent(copy: WorkingCopy) {
  return Boolean(copy.text || copy.attachedFilePaths.length || copy.attachments.length || copy.promptBatch?.length);
}

export function quoteMessage(source: string, text: string) {
  return [source, ...text.split(/\r?\n/)].map((line) => "> " + line).join("\n");
}
