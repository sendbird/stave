import { isCodexModelUnavailableError } from "./codex-app-server-errors";
import { resolveCodexModelRetryFallback } from "./codex-model-availability";
import type { BridgeEvent } from "./types";

/** Work a rerun of the turn would repeat, or that the user already saw. */
function isTurnOutput(event: BridgeEvent) {
  switch (event.type) {
    case "text":
    case "thinking":
      return event.text.trim().length > 0;
    case "tool":
    case "tool_progress":
    case "tool_result":
    case "diff":
    case "approval":
    case "user_input":
    case "subagent_progress":
    case "subagent_model":
    case "hook_activity":
      return true;
    default:
      return false;
  }
}

/**
 * Decides whether a primary turn the runtime refused reruns on the model's
 * same-rung predecessor: once, only when the refusal says the model is
 * unavailable (an account that has not received a model the runtime already
 * lists), and only before the turn produced anything a rerun would repeat.
 */
export function createCodexTurnModelRetry(args: {
  model: string | undefined;
  connectionModels?: readonly string[];
  enabled: boolean;
}) {
  let fallback = args.enabled ? resolveCodexModelRetryFallback(args) : undefined;
  let outputObserved = false;
  // App Server marks the refusal `codexErrorInfo: "modelNotFound"` (codex-cli
  // 0.177.3); the message test covers runtimes that send only text.
  const eligible = (message: string, errorInfo?: unknown) =>
    Boolean(fallback) &&
    !outputObserved &&
    (errorInfo === "modelNotFound" || isCodexModelUnavailableError(message));
  return {
    observe(event: BridgeEvent) {
      if (!outputObserved && isTurnOutput(event)) outputObserved = true;
    },
    /** An App Server error the rerun answers: the rerun's outcome is shown instead. */
    holdsError: eligible,
    /** The model to rerun a refused turn on; undefined after the first. */
    take(message: string, errorInfo?: unknown): string | undefined {
      if (!eligible(message, errorInfo)) return undefined;
      const next = fallback;
      fallback = undefined;
      return next;
    },
  };
}
