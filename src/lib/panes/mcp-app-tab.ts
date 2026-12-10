import { z } from "zod";
import { readMcpAppViewReference, type McpAppViewReference } from "../mcp-app/mcp-app-view";

const ReferenceSchema = z.unknown().transform((raw, ctx): McpAppViewReference => {
  const reference = readMcpAppViewReference(raw);
  if (reference) return reference;
  // i18n-ignore: validation diagnostic
  ctx.addIssue({ code: "custom", message: "Invalid MCP App reference" });
  return z.NEVER;
});

export const WorkspaceMcpAppTabSchema = z.object({
  reference: ReferenceSchema,
  taskId: z.string().min(1),
  toolUseId: z.string().optional(),
});

export type WorkspaceMcpAppTab = z.infer<typeof WorkspaceMcpAppTabSchema>;

export function normalizeMcpAppTabs(value: unknown, validTaskIds: ReadonlySet<string>): WorkspaceMcpAppTab[] {
  if (!Array.isArray(value)) return [];
  const tabs = new Map<string, WorkspaceMcpAppTab>();
  for (const raw of value) {
    const result = WorkspaceMcpAppTabSchema.safeParse(raw);
    if (result.success && validTaskIds.has(result.data.taskId) && !tabs.has(result.data.reference.viewId)) {
      tabs.set(result.data.reference.viewId, result.data);
    }
  }
  return [...tabs.values()];
}
