import { i18n } from "@/i18n";
import type { AgentModelRoute } from "@/lib/agents/selector-choice";

/**
 * How far a chosen model reaches before the turn runs, from what is already
 * selected (docs/features/agents.md, "Your choice wins"): a model picked in the
 * composer or Kickoff holds for this turn and the ones after it until you
 * switch back to Auto; an Agent's own Fixed model holds for its turns. Either
 * way it binds this task's turns, not helpers, which pick their model when
 * they run. Auto is never resolved here: an Auto selection has no scope line.
 */
export type ModelPinScope =
  | { kind: "pinned"; model: string }
  | { kind: "agent-fixed"; model: string };

export function resolveModelPinScope(args: {
  /** The current selection; `label` is the name shown for it. */
  selection: { isAuto?: boolean; label: string } | null;
  /** Stave Auto is on, so there is an Auto to switch back to. */
  autoAvailable: boolean;
  /** How an Agent's turns pick their model; null or absent for a Chat task. */
  agentRoute?: AgentModelRoute | null;
}): ModelPinScope | null {
  const { selection } = args;
  if (!selection || selection.isAuto || !selection.label.trim()) return null;
  if (args.agentRoute === "auto") return null;
  if (args.agentRoute === "agent-fixed") return { kind: "agent-fixed", model: selection.label };
  // Without Stave Auto there is nothing to switch back to: the pick is simply
  // the model, and "until you switch to Auto" would not be true.
  return args.autoAvailable ? { kind: "pinned", model: selection.label } : null;
}

export function describeModelPinScope(scope: ModelPinScope): string {
  return scope.kind === "pinned"
    ? i18n.t("composer:modelPinScope.pinned", { model: scope.model })
    : i18n.t("composer:modelPinScope.agentFixed", { model: scope.model });
}
