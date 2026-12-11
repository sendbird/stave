/**
 * Reading the planner's raw output before its schema: whether it is a
 * decision object at all, and the top-level fields of one that is not valid
 * JSON. Output is a decision only when all of it is one object, optionally
 * inside a Markdown fence. Any text before or after the object makes the
 * whole output prose, shown as written and never read for actions: an
 * explanation that quotes an example decision looks the same as a decision
 * with a lead-in or a closing note, and only the bare object is unambiguous.
 */

/** A JSON (or unlabeled) Markdown fence around the whole output; a cut-short answer may lack the closing one. */
const OPEN_FENCE = /^```(?:json)?[ \t]*\n?/i;
const CLOSE_FENCE = /\n?[ \t]*```$/;

export interface TarsDecisionBody {
  /** The object's text. */
  body: string;
  /** Its top-level structure; `end` is null when the object was cut short and never closed. */
  object: TarsTopLevelObject;
}

/** The decision object when the whole output is one, else null (the output is prose). */
export function tarsDecisionBody(text: string): TarsDecisionBody | null {
  const trimmed = text.trim();
  const body = OPEN_FENCE.test(trimmed) ? trimmed.replace(OPEN_FENCE, "").replace(CLOSE_FENCE, "").trim() : trimmed;
  if (!body.startsWith("{")) return null;
  const object = scanTarsTopLevelObject(body);
  return object.end === null || object.end === body.length - 1 ? { body, object } : null;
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
