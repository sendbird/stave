/**
 * Reading the planner's raw output before its schema: whether it is a
 * decision object at all, and the top-level fields of one that is not valid
 * JSON. Only output that opens with the object (after an optional Markdown
 * fence) is a decision that can carry actions. A fenced object after one
 * short lead-in line ("Here is the decision.") keeps its reply, but its
 * actions are not read: the same shape is how an explanation quotes an
 * example. Any other prose, including prose that quotes an object or names
 * its fields, is prose and can never carry actions.
 */

/** A JSON (or unlabeled) Markdown fence around the whole output; a cut-short answer may lack the closing one. */
const OPEN_FENCE = /^```(?:json)?[ \t]*\n?/i;
const CLOSE_FENCE = /\n?[ \t]*```$/;
/** One short line, then a fenced object that ends the output. */
const LEAD_IN = /^([^\n`]{1,120})\n\s*```(?:json)?[ \t]*\n([\s\S]*?)\n?[ \t]*```$/i;

export interface TarsDecisionBody {
  /** The object's text. */
  body: string;
  /** Whether a lead-in line came before the object, so only its reply may be kept. */
  leadIn: boolean;
}

/** The decision object's text when the output is one, else null (the output is prose). */
export function tarsDecisionBody(text: string): TarsDecisionBody | null {
  const trimmed = text.trim();
  const body = OPEN_FENCE.test(trimmed) ? trimmed.replace(OPEN_FENCE, "").replace(CLOSE_FENCE, "").trim() : trimmed;
  if (body.startsWith("{")) return { body, leadIn: false };
  const fenced = LEAD_IN.exec(trimmed)?.[2]?.trim();
  return fenced?.startsWith("{") ? { body: fenced, leadIn: true } : null;
}

function stringEnd(text: string, open: number): number {
  for (let index = open + 1; index < text.length; index++) {
    if (text[index] === "\\") { index++; continue; }
    if (text[index] === "\"") return index;
  }
  return -1;
}

function skipSpace(text: string, index: number): number {
  while (index < text.length && /\s/.test(text[index]!)) index++;
  return index;
}

/** A JSON string literal, tolerating the raw line breaks and tabs models leave in long replies. */
function readString(literal: string): string | null {
  try {
    const value = JSON.parse(literal.replace(/\r/g, "\\r").replace(/\n/g, "\\n").replace(/\t/g, "\\t")) as unknown;
    return typeof value === "string" ? value : null;
  } catch { return null; }
}

export interface TarsTopLevelObject {
  /** Index of the brace that closes the object, or null when it never closes. */
  end: number | null;
  /** Where each of the object's own keys' values start; nested objects' keys are not listed. */
  values: Map<string, number>;
}

/** Scans the object that opens `body` without requiring it to be valid JSON. */
export function scanTarsTopLevelObject(body: string): TarsTopLevelObject {
  const values = new Map<string, number>();
  let depth = 0;
  for (let index = 0; index < body.length; index++) {
    const char = body[index];
    if (char === "\"") {
      const close = stringEnd(body, index);
      if (close < 0) return { end: null, values };
      const colon = skipSpace(body, close + 1);
      if (depth === 1 && body[colon] === ":") {
        const key = readString(body.slice(index, close + 1));
        if (key !== null && !values.has(key)) values.set(key, skipSpace(body, colon + 1));
        index = colon;
      } else index = close;
      continue;
    }
    if (char === "{" || char === "[") depth++;
    else if ((char === "}" || char === "]") && --depth === 0) return { end: index, values };
  }
  return { end: null, values };
}

/** The object's own string field, or null when it is missing or not a string. */
export function tarsTopLevelString(body: string, object: TarsTopLevelObject, key: string): string | null {
  const start = object.values.get(key);
  if (start === undefined || body[start] !== "\"") return null;
  const close = stringEnd(body, start);
  return close < 0 ? null : readString(body.slice(start, close + 1));
}

/** Whether the object's own array field holds at least one entry. */
export function tarsTopLevelArrayHasItems(body: string, object: TarsTopLevelObject, key: string): boolean {
  const start = object.values.get(key);
  if (start === undefined || body[start] !== "[") return false;
  const next = body[skipSpace(body, start + 1)];
  return next !== undefined && next !== "]";
}

// i18n-ignore: model output patterns, never rendered as product copy
const BARE_DECLINE_EN = /^(?:(?:sorry|i'?m sorry|unfortunately)[,.!]?\s*)?(?:i|we)\s*(?:could not|couldn't|cannot|can't|can not|am unable to|'m unable to|was unable to|am not able to|'m not able to|won't|will not)\s+(?:decide|answer|respond|help|assist|comply|do (?:that|this|it)|proceed|continue)(?:\s+(?:with\s+)?(?:that|this|it|this request|that request|your request))?(?:\s+(?:right now|here|now))?\s*[.!]?$/i;
// i18n-ignore: model output patterns, never rendered as product copy
const BARE_DECLINE_KO = /^(?:죄송(?:합니다|하지만|해요)[.,]?\s*)?(?:(?:그건|그것은|이건|이것은|이 요청은|그 요청은|요청은)\s*)?(?:결정|판단|답변|대답|답|도움을 드릴|도와드릴|처리|진행)(?:을|를|해|하|해 드릴|해드릴|드릴)?\s*(?:할\s*)?수\s*(?:가\s*)?없(?:습니다|어요|네요)[.!]?$/;

/**
 * A reply that only declines, naming neither what stopped it nor anything to
 * do instead ("I could not decide.", "도와드릴 수 없습니다."). A decline that
 * names its subject ("I can't deploy.") or goes on to say more is an answer.
 */
export function isTarsBareDecline(reply: string): boolean {
  const text = reply.trim();
  return text.length <= 80 && (BARE_DECLINE_EN.test(text) || BARE_DECLINE_KO.test(text));
}
