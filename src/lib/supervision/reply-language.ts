/**
 * The reply-language rule of a turn Stave started.
 *
 * Such a turn opens with English text Stave wrote (a stage instruction, a wake
 * notice, tool output), and the nearest text is what a model tends to answer
 * in. The rule names whose language counts, so it holds for any language the
 * user writes in. It never names one: the display language is UI state and
 * stays out of model-facing prompts (`docs/developer/i18n.md`).
 *
 * Every turn the user did not type carries it: agent run stage turns of each
 * reason, replies inside a stage, and the wake-up turns.
 */
// i18n-ignore: model-facing turn context
export const AUTOMATIC_TURN_REPLY_LANGUAGE_RULE =
  "Reply language: write everything the user reads in the user's language, which is the language of the user's own messages in this task or the one their instructions name. Stave or another agent wrote this message, the tool output and any helper results, so their language is never a reason to switch. If another agent wrote your assignment, use the language it names, otherwise the assignment's own. Keep code, commands, identifiers and quoted text unchanged.";

/** Stage reports are shown to the user as written, so their prose follows the same rule. */
// i18n-ignore: model-facing turn context
export const STAGE_REPORT_REPLY_LANGUAGE_RULE =
  "The same language applies to the prose of a stage report or block: its summary, decisions, reasons and detail. Copy each acceptance criterion's text unchanged.";

/** For tool descriptions, where the turn context above may not be in view. */
// i18n-ignore: model-facing tool description
export const STAGE_REPORT_LANGUAGE_NOTE =
  "The user reads the summary, decisions and reasons as written: write them in the user's language, not in the language of these instructions.";
