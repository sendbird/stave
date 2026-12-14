import type { WorkState } from "@/components/aui/components/state-vocabulary";
import type { BridgeAttentionKind } from "@/lib/bridge/attention-projection";

/**
 * The attention kinds that are a state of agent work, as the work state
 * `StateMark` draws for them, so the sidebar and the Bridge inbox show a need
 * the way every other surface shows that state. Pull request and result kinds
 * are not agent states and keep their own marks.
 */
export const BRIDGE_ATTENTION_WORK_STATE: Partial<Record<BridgeAttentionKind, WorkState>> = {
  "user-input": "needs-you",
  approval: "approval",
  "run-failed": "failed",
  "turn-stalled": "halted",
  "agent-run-sign-off": "needs-you",
  "agent-run-blocked": "halted",
  "agent-run-stuck": "halted",
  "tars-decision": "needs-you",
  "tars-blocked": "halted",
};
