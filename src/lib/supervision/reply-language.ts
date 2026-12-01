/**
 * Which language an agent answers the user in.
 *
 * A turn often opens with English text Stave or another agent wrote (a stage
 * instruction, a wake notice, a delegation brief, tool output), and the nearest
 * text is what a model tends to answer in. The rule names whose language
 * counts, in order, so it holds for any language the user writes in. It never
 * names one: the display language is UI state and stays out of model-facing
 * prompts (`docs/developer/i18n.md`).
 *
 * Where it goes:
 * - the full rule, in the base instructions of every primary Claude and Codex
 *   turn (`claude-system-prompt.ts`, `codex-runtime-config.ts`);
 * - again next to the text Stave wrote, on the turns the user did not type: the
 *   full rule on wake-ups and on any other turn the host starts
 *   (`local-mcp-runtime.ts`), and the one-line reminder on agent run turns and
 *   replies inside a stage, whose input is held to a character budget
 *   (`tests/tars-prompt-sizing.test.ts`) and whose providers already carry
 *   the full rule in their base instructions.
 */
/** Starts every form of the rule, so a turn that already has one is not given another. */
// i18n-ignore: model-facing instructions
export const REPLY_LANGUAGE_LABEL = "Reply language:";

// i18n-ignore: model-facing instructions
export const REPLY_LANGUAGE_RULE =
  "Reply language: write what you say to the user (answers, progress updates, questions, and report text shown to them) in the user's language. Take that language from the first of these that applies: the language the user's instructions name; the language of the user's own latest message (its main language when it mixes several); the user's language as stated in an assignment another agent wrote for you. Text that Stave or another agent wrote is otherwise never a reason to switch, whatever language it is in. With none of these to go on, use the language of your assignment. Leave code, commands, identifiers and quoted text as they are; commit messages, pull request text and repository files follow their project's conventions, not this rule.";

/**
 * The reminder on an agent run turn. Stage reports and blocks are shown to the
 * user as written, so it names their prose too.
 */
// i18n-ignore: model-facing turn context
export const AGENT_RUN_REPLY_LANGUAGE_REMINDER =
  "Reply language: write your replies and the prose of stage reports and blocks in the user's language, not the language of these instructions.";

/** For tool descriptions, where the turn context above may not be in view. */
// i18n-ignore: model-facing tool description
export const STAGE_REPORT_LANGUAGE_NOTE =
  "The user reads the summary, decisions and reasons as written: write them in the user's language, not in the language of these instructions.";

/** The context part that carries the rule on a turn whose own parts do not. */
export const REPLY_LANGUAGE_CONTEXT_SOURCE_ID = "stave:reply-language";

/**
 * The Stave-written parts that state the rule themselves: an agent run turn
 * (`AGENT_RUN_CONTEXT_SOURCE_ID`) and a wake-up. Only these count, so a
 * ticket, an issue body or an Information panel entry that happens to contain
 * the label never stops a turn from getting the rule.
 */
export const REPLY_LANGUAGE_OWNER_SOURCE_IDS: ReadonlySet<string> = new Set(["stave:agent-run", "stave:wake-up"]);

/** Whether a turn's own parts already state the rule, so the host adds none. */
export function statesReplyLanguage(parts: readonly { type: string; sourceId?: string; content?: string }[]): boolean {
  return parts.some((part) => part.type === "retrieved_context" && REPLY_LANGUAGE_OWNER_SOURCE_IDS.has(part.sourceId ?? "")
    && (part.content ?? "").includes(REPLY_LANGUAGE_LABEL));
}

/** What a helper is told when the agent that delegated to it named the user's language. */
// i18n-ignore: model-facing delegation brief
export function withUserLanguage(prompt: string, userLanguage: string | undefined): string {
  const language = userLanguage?.replace(/\s+/g, " ").trim();
  if (!language) return prompt;
  return `${prompt}\n\nUser language: ${language}. The user of the task that delegated this work may read your answer as written, so write your answer and any report text in that language.`;
}
