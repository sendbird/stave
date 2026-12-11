/**
 * Why Tars could not answer a message, read from the English diagnostic the
 * planner saves with it (`describeTarsReasoningFailure`), so the interface can
 * say the reason and a way on instead of one fixed sentence. Messages saved
 * before this existed classify the same way, from the same text.
 *
 * - `tooLong`: the message, attachments and history did not fit one turn.
 * - `unreadable`: the model answered without a readable reply.
 * - `signIn`: the conversation account is signed out or lacks access.
 * - `usageLimit`: the account hit a usage, rate or billing limit.
 * - `modelUnavailable`: the selected conversation model cannot be used.
 * - `unavailable`: the provider did not respond, even after the one retry.
 * - `refused`: the model declined to answer.
 * - `other`: anything else.
 */
export type TarsMessageFailureKind =
  | "tooLong" | "unreadable" | "signIn" | "usageLimit" | "modelUnavailable" | "unavailable" | "refused" | "other";

const TOO_LONG = /exceeds the bounded reasoning context|prompt is too long|context (?:length|window) (?:exceeded|limit)|maximum context length|too many tokens/i;
const UNREADABLE = /did not return a JSON decision|decision was not readable|returned an empty answer|decision did not match its schema|output was not valid JSON/i;
const SIGN_IN = /not logged in|(?:please|must) (?:log|sign) in|login required|authenticat|unauthori[sz]ed|invalid (?:api|x-api) key|\b40[13]\b|forbidden|oauth token/i;
const USAGE_LIMIT = /usage limit|quota|credit balance|out of credits|billing|rate[ _-]?limit|too many requests|\b429\b|insufficient_quota/i;
/** Overload and outages name the model too ("the model is overloaded"), so they are read before an unavailable model. */
const TRANSIENT = /temporarily|overloaded|at capacity|try again later|service unavailable|bad gateway|gateway timeout|internal server error|\b50[0234]\b|\b529\b/i;
/**
 * The selected model itself cannot be used. "model" must name a model: a quoted name, or an id with a
 * digit or a separator ("gpt-6.1-x", "claude-opus-5-5[1m]") before or after it, or "model" itself is
 * "not found" or "not available". A plain word ("The model configuration is invalid", "The model
 * response format is not supported") is about something else and never spends a default-model call.
 */
const MODEL_ID = String.raw`(?:[\x60'"][^\x60'"\n]{1,80}[\x60'"]|(?=[\w.:/@\[\]-]*(?:\d|[-./:@\[][\w\[]))[\w][\w.:/@\[\]-]{0,79})`;
const MODEL_NOT_USABLE = String.raw`(?:is\s+|was\s+|are\s+)?(?:not supported|not available|unavailable|does not exist|doesn't exist|not found|unsupported|invalid|not allowed)`;
const MODEL_UNAVAILABLE = new RegExp([
  String.raw`\bmodel\s+${MODEL_ID}\s+${MODEL_NOT_USABLE}`,
  String.raw`${MODEL_ID}\s+model\s+${MODEL_NOT_USABLE}`,
  String.raw`\bmodel\s+${MODEL_NOT_USABLE}`,
  String.raw`(?:unknown|invalid|unsupported) model`, "model_not_found", String.raw`not_found_error[^\n]{0,40}\bmodel\b`,
  "issue with the selected model", String.raw`(?:not have|no) access to (?:the |this )?model`,
].join("|"), "i");
const NO_RESPONSE = /timed out|timeout|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|socket hang up|network error|fetch failed|stream (?:closed|ended) unexpectedly|discovery (?:failed|timed out)/i;
const REFUSED = /refus|content policy|usage policy/i;

/** The planner's fixed sentence and phase ("… Failed at model: ") say nothing about the cause; only what follows is read. */
const PHASE_PREFIX = /^[\s\S]*?Failed at (?:context|prompt|admission|model|decision|answer): /;

/** Classifies a provider's or the planner's own failure text; the order settles text that matches several kinds. */
export function classifyTarsMessageFailure(text: string): TarsMessageFailureKind {
  const diagnostic = text.replace(PHASE_PREFIX, "");
  if (TOO_LONG.test(diagnostic)) return "tooLong";
  if (UNREADABLE.test(diagnostic)) return "unreadable";
  if (SIGN_IN.test(diagnostic)) return "signIn";
  if (USAGE_LIMIT.test(diagnostic)) return "usageLimit";
  if (TRANSIENT.test(diagnostic)) return "unavailable";
  if (MODEL_UNAVAILABLE.test(diagnostic)) return "modelUnavailable";
  if (NO_RESPONSE.test(diagnostic)) return "unavailable";
  if (REFUSED.test(diagnostic)) return "refused";
  return "other";
}

/**
 * Whether a provider failure says the selected model itself cannot be used,
 * the one failure another model of the same provider and account can answer.
 */
export function isTarsModelUnavailableFailure(diagnostic: string) {
  return classifyTarsMessageFailure(diagnostic) === "modelUnavailable";
}
