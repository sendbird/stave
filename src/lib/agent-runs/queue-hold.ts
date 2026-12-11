import { z } from "zod";

/**
 * Why a new helper or a reply waits in the queue: a condition that clears by
 * itself. A condition that does not (a spent budget, a stopped run, a missing
 * workspace, a model that is not allowed) is refused instead.
 */
export const DelegationQueueHoldSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("helper-slot") }),
  z.strictObject({
    kind: z.literal("usage-limit"),
    resetsAt: z.string().datetime({ offset: true }).nullable(),
    scope: z.enum(["account", "model", "daily"]).optional(),
  }),
  z.strictObject({ kind: z.literal("run-paused") }),
  z.strictObject({ kind: z.literal("turn-in-progress") }),
]);
export type DelegationQueueHold = z.infer<typeof DelegationQueueHoldSchema>;
