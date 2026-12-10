export const LENS_AGENT_PROMPT_CHANNEL = "stave:lens-agent-prompt";

export type LensAgentPromptResult =
  | { handled: false }
  | { handled: true; value: string | null };
