import { z } from "zod";

/** An explicit inclusive boundary also supports removing a task's first turn. */
export const TruncateTaskMessagesAfterArgsSchema = z.object({
  expectedTail: z.array(z.string().min(1)).optional(),
  before: z.literal(true).optional(),
  workspaceId: z.string().min(1).max(200),
  taskId: z.string().min(1).max(200),
  messageId: z.string().min(1).max(200),
}).strict();

export const TruncateTaskMessagesResultSchema = z.object({
  ok: z.boolean(),
  removedCount: z.number().int().nonnegative(),
}).strict();

export type TruncationBoundary = z.infer<typeof TruncateTaskMessagesAfterArgsSchema>;

// An empty suffix is a successful replay after a lost acknowledgement.
export function matchesExpectedTail(actual: string[], expected: string[]): boolean {
  return !actual.length || (actual.length === expected.length &&
    actual.every((id, index) => id === expected[index]));
}
