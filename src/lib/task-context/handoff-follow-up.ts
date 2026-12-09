import { i18n } from "@/i18n/runtime";
import type { HandoffSectionId, TaskHandoffRecord } from "@/lib/task-context/handoff-record";

/**
 * The handoff items a follow-up task can start from. Cautions stay with the
 * source task: they qualify its work, and the new draft names where it came
 * from instead.
 */
export const HANDOFF_FOLLOW_UP_SECTION_IDS = ["goal", "decisions", "verified", "remaining"] as const satisfies readonly HandoffSectionId[];
export type HandoffFollowUpSectionId = (typeof HANDOFF_FOLLOW_UP_SECTION_IDS)[number];

export function handoffFollowUpSectionLabel(id: HandoffFollowUpSectionId) {
  switch (id) {
    case "goal":
      return i18n.t("session:handoffFollowUp.sections.goal");
    case "decisions":
      return i18n.t("session:handoffFollowUp.sections.decisions");
    case "verified":
      return i18n.t("session:handoffFollowUp.sections.verified");
    case "remaining":
      return i18n.t("session:handoffFollowUp.sections.remaining");
  }
}

/** The saved items a person can choose, in record order; empty ones are left out. */
export function listHandoffFollowUpItems(record: TaskHandoffRecord | null | undefined) {
  if (!record) return [];
  return HANDOFF_FOLLOW_UP_SECTION_IDS.flatMap((id) => {
    const text = record.sections[id]?.text.trim();
    return text ? [{ id, text }] : [];
  });
}

/** Where the source task opens; a link only, so it adds none of its conversation. */
export function buildTaskLink(args: { workspaceId: string; taskId: string }) {
  return `stave://workspace/${encodeURIComponent(args.workspaceId)}/task/${encodeURIComponent(args.taskId)}`;
}

/**
 * The new task's draft: a line naming the source task and the record revision
 * the items come from, its link, then each chosen item under its heading, in
 * record order. Null when none of the chosen items has text.
 */
export function buildHandoffFollowUpDraft(args: {
  record: TaskHandoffRecord;
  sections: readonly HandoffFollowUpSectionId[];
  source: { workspaceId: string; taskId: string; title: string };
}): string | null {
  const chosen = new Set(args.sections);
  const items = listHandoffFollowUpItems(args.record).filter((item) => chosen.has(item.id));
  if (items.length === 0) return null;
  const intro = i18n.t("session:handoffFollowUp.draftIntro", {
    title: args.source.title,
    revision: args.record.revision,
  });
  return [
    intro,
    buildTaskLink(args.source),
    ...items.map((item) => `## ${handoffFollowUpSectionLabel(item.id)}\n${item.text}`),
  ].join("\n\n");
}
