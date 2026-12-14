import { z } from "zod";

export const BridgeTaskControlArgsSchema = z.object({
  workspaceId: z.string().trim().min(1).max(200),
  taskId: z.string().trim().min(1).max(200),
}).strict();
export const BridgeTaskControlResultSchema = z.object({
  ok: z.boolean(),
  message: z.string().max(1000).optional(),
  reason: z.string().max(100).optional(),
}).strict();
export const BridgeStopChildrenResultSchema = z.object({
  ok: z.boolean(),
  stopped: z.number().int().min(0),
  skipped: z.array(z.object({ taskId: z.string(), reason: z.string() }).strict()),
  message: z.string().max(1000).optional(),
  reason: z.string().max(100).optional(),
}).strict();
export type BridgeTaskControlArgs = z.infer<typeof BridgeTaskControlArgsSchema>;
export type BridgeTaskControlResult = z.infer<typeof BridgeTaskControlResultSchema>;
export type BridgeStopChildrenResult = z.infer<typeof BridgeStopChildrenResultSchema>;

export const BridgeStopPreviewArgsSchema = z.object({ targets: z.array(BridgeTaskControlArgsSchema).min(1).max(500) }).strict();
const BridgeStopPreviewItemSchema = BridgeTaskControlArgsSchema.extend({
  turns: z.number().int().nonnegative(), children: z.number().int().nonnegative(), runs: z.number().int().nonnegative(), owned: z.number().int().nonnegative(),
});
export const BridgeStopPreviewResultSchema = z.object({
  ok: z.boolean(), turns: z.number().int().nonnegative(), children: z.number().int().nonnegative(), runs: z.number().int().nonnegative(), owned: z.number().int().nonnegative(),
  items: z.array(BridgeStopPreviewItemSchema).max(500), reason: z.string().max(100).optional(),
}).strict();
export type BridgeStopPreviewArgs = z.infer<typeof BridgeStopPreviewArgsSchema>;
export type BridgeStopPreviewResult = z.infer<typeof BridgeStopPreviewResultSchema>;

export const BridgeArchiveArgsSchema = BridgeTaskControlArgsSchema.extend({ restore: z.boolean().optional(), expectedArchivedAt: z.string().max(100).optional() });
export const BridgeArchiveResultSchema = BridgeTaskControlResultSchema.extend({ archivedAt: z.string().nullable().optional() });
export type BridgeArchiveArgs = z.infer<typeof BridgeArchiveArgsSchema>;
export type BridgeArchiveResult = z.infer<typeof BridgeArchiveResultSchema>;
