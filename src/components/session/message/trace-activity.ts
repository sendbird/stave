import type { AppTFunction, I18nKey } from "@/i18n";
import { parseSubagentToolInput } from "@/lib/subagent-tool-input";
import type { ToolUsePart } from "@/types/chat";
import type { AssistantTraceEntry } from "./assistant-trace-builder";
import { deriveTraceToolSummary, getToolTitle } from "./assistant-trace.utils";
import { isTraceToolFailure } from "./turn-event-state";
import { traceToolCategory, type TraceCategory } from "./trace-summary";

/**
 * What a streaming turn is doing right now, in one short line for the trace
 * header: the title of the newest step still in progress. A step that has
 * finished, failed or waits on the user is not "in progress", so a turn
 * between steps falls back to the generic thinking indicator
 * until a specific activity or a blocking request arrives.
 */

const ACTIVITY_KEYS: Partial<Record<TraceCategory, I18nKey>> = {
  read: "session:assistantTrace.activity.read",
  edit: "session:assistantTrace.activity.edit",
  command: "session:assistantTrace.activity.command",
  search: "session:assistantTrace.activity.search",
  web: "session:assistantTrace.activity.web",
};

function isRunning(part: ToolUsePart): boolean {
  return !isTraceToolFailure(part) && (part.state === "input-streaming" || part.state === "input-available");
}

interface TraceLabelPart {
  kind: "action" | "detail";
  text: string;
}

function detailPart(text: string): TraceLabelPart {
  return { kind: "detail", text: text.replace(/\s+/g, " ").trim() };
}

function toolActivity(part: ToolUsePart, t: AppTFunction): TraceLabelPart[] {
  const category = traceToolCategory(part.toolName);
  const target = deriveTraceToolSummary({ toolName: part.toolName, input: part.input })?.text;
  const key = target ? ACTIVITY_KEYS[category] : undefined;
  // Keep the locale's word order and leave provider text out of the template.
  const [before = "", after = ""] = t(key ?? "session:assistantTrace.activity.tool", {
    skipInterpolation: true,
  }).split("{{target}}");
  return [
    { kind: "action", text: before },
    detailPart((key && target) || getToolTitle(part.toolName)),
    { kind: "action", text: after },
  ];
}

function entryActivity(entry: AssistantTraceEntry, t: AppTFunction): TraceLabelPart[] | null {
  switch (entry.kind) {
    case "reasoning":
      return entry.isStreaming ? [{ kind: "action", text: t("ui:thinking.thinking") }] : null;
    case "tool":
      return isRunning(entry.part) ? toolActivity(entry.part, t) : null;
    case "subagent": {
      if (!isRunning(entry.part)) return null;
      const parsed = parseSubagentToolInput({ input: entry.part.input });
      return [detailPart(parsed.description ?? parsed.subagentType ?? t("session:assistantTrace.baseTitle"))];
    }
    case "todo":
      return isRunning(entry.part) ? [detailPart(entry.title)] : null;
    default:
      return null;
  }
}

export interface TraceSignal {
  label: string;
  parts: readonly TraceLabelPart[];
  kind: TraceCategory | "subagent" | "todo" | "reasoning";
}

/** The newest in-progress step's title, or null when nothing is in progress. */
export function resolveTraceSignal(
  entries: readonly AssistantTraceEntry[],
  t: AppTFunction,
): TraceSignal | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    const parts = entryActivity(entry, t)?.filter((part) => part.text);
    if (parts?.length) {
      return {
        label: parts.map((part) => part.text).join(""),
        parts,
        kind: entry.kind === "tool" ? traceToolCategory(entry.part.toolName) : entry.kind === "subagent" || entry.kind === "todo" ? entry.kind : "reasoning",
      };
    }
  }
  return null;
}

export function resolveTraceActivity(entries: readonly AssistantTraceEntry[], t: AppTFunction) {
  return resolveTraceSignal(entries, t)?.label ?? null;
}
