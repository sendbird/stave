/**
 * The system prompt Stave gives every Claude session: a cacheable static prefix
 * (turn rules, the user's base prompt, response style, browser and Lens policy)
 * and a per-session dynamic suffix (workspace root, the task's Agent, Worker
 * mode brief).
 *
 * Used by: `claude-sdk-runtime.ts`.
 */
import { buildBrowseBrowserInstructions } from "../../src/lib/provider-browser";
import { currentMcpDelegationPrompt } from "../provider-accounts/mcp-delegation";
import { currentProviderAccountId } from "../provider-accounts/runtime-scope";
import {
  CLAUDE_STAVE_LENS_INSTRUCTIONS,
  CLAUDE_STAVE_NATIVE_BROWSER_INSTRUCTIONS,
} from "./claude-browser-instructions";
import { REPLY_LANGUAGE_RULE } from "../../src/lib/supervision/reply-language";
import { WORKSPACE_SCRATCH_INSTRUCTION } from "../../src/lib/workspace-scratch";

/**
 * Cache boundary marker for the claude-agent-sdk systemPrompt string[] API.
 * Matches the SDK's SYSTEM_PROMPT_DYNAMIC_BOUNDARY export — inlined here to
 * avoid a flaky ESM named-value import in bun's parallel test runner.
 */
const SYSTEM_PROMPT_DYNAMIC_BOUNDARY = "__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__";

/**
 * Always-on behavioral guardrail injected into every Claude turn.
 *
 * Stave drives the provider one turn at a time and has no persistent loop that can
 * re-invoke the model after a turn ends, so the CLI's "notify you when the background
 * task finishes" pattern is not available here. Without this directive the model
 * routinely ends a turn promising an unprompted follow-up (which never arrives) or
 * leaves a plain-text question that Stave cannot surface an answer control for,
 * stranding the user in a loading/queue-only state.
 *
 * Kept as a module-level constant so it stays byte-stable in the cacheable static
 * prefix of the system prompt.
 */
export const STAVE_TURN_BEHAVIOR_DIRECTIVE = [
  "Stave runtime constraints (read carefully):",
  '- You run inside Stave, which drives you one turn at a time. After a turn ends you CANNOT send an unprompted follow-up message, and there is no channel to autonomously notify the user later. Never promise things like "I\'ll let you know when this finishes" or "I\'ll continue automatically once the background task completes."',
  "- Do not end a turn while expecting to resume on your own. If work must continue, either keep doing it within the current turn or finish with a concrete recommendation the user can act on.",
  "- Background completion notifications (from background subagents, background shell tasks, or workflows) can only reach you while the current turn is still running. Never end a turn waiting to be notified about background work. When you start a local subagent with the Agent tool, set `run_in_background: false` so its result comes back in the tool call.",
  "- If a foreground subagent returns no output or stops before completing its brief, continue that same agent once when its result provides a continuation handle. If it still cannot finish, complete the remaining verification yourself before ending this turn. Never end merely by announcing that the worker stopped.",
  "- To ask a question that must block on the user's decision, use the AskUserQuestion tool so Stave can render a real answer control. A plain-text question at the end of a turn cannot receive an inline answer and will strand the user in a waiting state.",
].join("\n");

export function buildClaudeSystemPrompt(args: {
  cwd: string;
  baseSystemPrompt?: string;
  responseStylePrompt?: string;
  /**
   * Whether the Stave local MCP is registered for this session. The Lens block
   * is included only then, because its tools do not otherwise exist.
   */
  hasStaveLocalMcp?: boolean;
  /** The `@web` connection the browser policy block describes. */
  providerBrowserBackend?: "native" | "browse";
  /**
   * A read-only secondary or tool-less turn: it cannot write files, so the
   * scratch folder instruction is left out. Matches the Codex adapter.
   */
  secondaryReadOnly?: boolean;
  /** Instructions of the Agent the task runs as; see `ProviderRuntimeOptions.agentInstructions`. */
  agentInstructions?: string;
  delegationBrief?: string;
  /**
   * The note about MCP servers only the user's other Claude accounts can use.
   * Omitted, it is read for the account this turn's scope runs on
   * (`provider-accounts/mcp-delegation.ts`); null leaves it out.
   */
  mcpDelegationPrompt?: string | null;
}): string[] {
  const workspacePrompt = [
    "Stave workspace context:",
    `Current workspace root: ${args.cwd}`,
    "Resolve every relative filesystem path against the workspace root above.",
    "Do not rewrite a user-provided relative path like ./docs into a sibling directory outside that workspace root.",
    "If the user explicitly asks to access a path outside the workspace root, keep the exact requested path and request approval instead of guessing a nearby absolute path.",
  ].join("\n");

  // Static prefix — eligible for cross-session prompt caching.
  const staticParts: string[] = [STAVE_TURN_BEHAVIOR_DIRECTIVE];
  // A secondary read-only run (a judge, a planner) answers under its own
  // prompt's output contract, which says what language its fields are in.
  if (!args.secondaryReadOnly) {
    staticParts.push(REPLY_LANGUAGE_RULE);
  }
  const baseSystemPrompt = args.baseSystemPrompt?.trim();
  if (baseSystemPrompt) {
    staticParts.push(baseSystemPrompt);
  }
  const responseStyle = args.responseStylePrompt?.trim();
  if (responseStyle) {
    staticParts.push(responseStyle);
  }
  // Browser policy is identical on every turn of every Stave-managed session,
  // so it belongs in the cacheable prefix. It is stated unconditionally rather
  // than only on `@web` turns: the model needs to know *not* to reach for
  // Chrome — and not to substitute Lens or desktop control for it — on the
  // turns where the browser is deliberately off.
  staticParts.push(args.providerBrowserBackend === "browse" ? buildBrowseBrowserInstructions("claude-code") : CLAUDE_STAVE_NATIVE_BROWSER_INSTRUCTIONS);
  if (args.hasStaveLocalMcp) {
    staticParts.push(CLAUDE_STAVE_LENS_INSTRUCTIONS);
  }
  // Relative path only, so it stays byte-stable in the cached prefix.
  if (!args.secondaryReadOnly) {
    staticParts.push(WORKSPACE_SCRATCH_INSTRUCTION);
  }

  // Dynamic suffix — session-specific, not globally cached. Worker mode belongs
  // here rather than in the cached prefix: it is a per-turn choice, so caching
  // it would leak one turn's execution shape into the next.
  const dynamicParts: string[] = [workspacePrompt];
  if (args.delegationBrief) dynamicParts.push(args.delegationBrief);
  // The task's Agent is chosen per task, so it stays out of the shared cached prefix.
  const agentInstructions = args.agentInstructions?.trim();
  if (agentInstructions) {
    dynamicParts.push(agentInstructions);
  }

  // Follows the account the turn runs on, so it stays out of the cached prefix too.
  // Needs Stave's subagent tool, which a read-only secondary turn does not get.
  const mcpDelegation = !args.hasStaveLocalMcp || args.delegationBrief
    ? undefined
    : (args.mcpDelegationPrompt === undefined
        ? currentMcpDelegationPrompt(currentProviderAccountId("claude-code"))
        : args.mcpDelegationPrompt)?.trim();
  if (mcpDelegation) {
    dynamicParts.push(mcpDelegation);
  }

  return [
    staticParts.join("\n\n"),
    SYSTEM_PROMPT_DYNAMIC_BOUNDARY,
    dynamicParts.join("\n\n"),
  ];
}
