import { TARS_PLANNER_EARLIER_MESSAGES, TARS_PLANNER_HISTORY_MESSAGES } from "../../src/lib/tars/knowledge";
import type { TarsMessage } from "../../src/lib/tars/conversation";
import { tarsProfileIdSql } from "./tars-profile-store";

interface Reader {
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
  };
}

export type TarsPlannerHistoryEntry = Pick<TarsMessage, "id" | "text" | "reply" | "target" | "state"> & {
  origin?: Pick<NonNullable<TarsMessage["origin"]>, "kind">;
};

interface InstructionExcerpt {
  textExcerpt: string;
  truncated: boolean;
}

export interface TarsPlannerHistory {
  entries: TarsPlannerHistoryEntry[];
  total: number;
  workInstructions?: { responsibilityId: string; original: InstructionExcerpt | null; updates: InstructionExcerpt[]; omittedEarlierUpdates: boolean };
  answeredQuestions: Array<{ messageId: string; question: string; choice: string; at: string }>;
}

/**
 * Read only the words needed for planning. Do not load attachment bytes, proposed
 * actions or old settings. A clear and the message's profile bound all three reads.
 * Row order is the admission order, even when several answers share a timestamp.
 */
export function readTarsPlannerHistory(db: Reader, message: TarsMessage, after: { at: string; keep: readonly string[] } | null, originalId: string | null): TarsPlannerHistory {
  const at = after?.at ?? null;
  const args = [message.id, message.id, at, at, at, JSON.stringify(after?.keep ?? [])];
  const scope = `m.rowid < (SELECT rowid FROM tars_messages WHERE id = ?)
    AND ${tarsProfileIdSql("m.")} = (SELECT ${tarsProfileIdSql()} FROM tars_messages WHERE id = ?)`;
  const retained = `(? IS NULL OR m.created_at > ? OR json_extract(m.body_json, '$.updatedAt') > ? OR m.id IN (SELECT value FROM json_each(?)))`;
  const visible = `${scope} AND ${retained}`;
  const { total } = db.prepare(`SELECT COUNT(*) AS total FROM tars_messages m WHERE ${visible}`).get(...args) as { total: number };
  const rows = db.prepare(`SELECT m.id, m.state, substr(json_extract(m.body_json, '$.text'), 1, 1000) AS text,
    substr(json_extract(m.body_json, '$.reply'), 1, 1000) AS reply,
    json_extract(m.body_json, '$.target.responsibilityId') AS target, json_extract(m.body_json, '$.origin.kind') AS origin
    FROM tars_messages m WHERE ${visible} ORDER BY m.rowid DESC LIMIT ?`)
    .all(...args, TARS_PLANNER_HISTORY_MESSAGES + TARS_PLANNER_EARLIER_MESSAGES) as Array<{
      id: string; state: TarsMessage["state"]; text: string; reply: string | null; target: string | null; origin: NonNullable<TarsMessage["origin"]>["kind"] | null;
    }>;
  const entries = rows.reverse().map(({ target, origin, ...entry }) => ({ ...entry,
    ...(target ? { target: { responsibilityId: target } } : {}), ...(origin ? { origin: { kind: origin } } : {}) }));

  // A reply choice is a saved user decision. Controls, rejected options and model
  // suggestions are not. A newer answer replaces the old one for this exact work
  // and question. A current choice supersedes the previous one immediately.
  const target = message.target?.responsibilityId ?? (message.origin?.kind === "followUp" ? message.origin.responsibilityId : null);
  const replacing = message.origin?.kind === "answer" ? message.origin.question.trim() : "";
  const answeredQuestions = db.prepare(`WITH choices AS (
    SELECT m.rowid AS sequence, m.id AS messageId, m.created_at AS at, trim(json_extract(m.body_json, '$.origin.question')) AS question,
      json_extract(a.body_json, '$.label') AS choice
    FROM tars_decision_answers a JOIN tars_messages m ON m.id = json_extract(a.body_json, '$.messageId')
    WHERE a.status = 'applied' AND json_extract(a.body_json, '$.effect.kind') = 'reply'
      AND json_extract(m.body_json, '$.origin.kind') = 'answer' AND json_extract(m.body_json, '$.origin.decisionId') = a.decision_id
      AND (json_extract(m.body_json, '$.target.responsibilityId') IS ? OR m.id = ?) AND ${visible}
  ) SELECT messageId, question, choice, at FROM (
    SELECT *, row_number() OVER (PARTITION BY question ORDER BY sequence DESC) AS rank FROM choices
  ) WHERE rank = 1 AND question <> ? AND choice IS NOT NULL ORDER BY sequence DESC LIMIT 12`)
    .all(target, originalId, ...args, replacing) as TarsPlannerHistory["answeredQuestions"];
  if (!target) return { entries, total, answeredQuestions };

  // The admitting request predates the work, so it has no target. Resolve
  // exactly its id, never the nearest untargeted message or a matching title.
  const original = originalId && db.prepare(`SELECT substr(json_extract(m.body_json, '$.text'), 1, 4001) AS text FROM tars_messages m
    WHERE m.id = ? AND m.state = 'answered' AND (json_extract(m.body_json, '$.origin') IS NULL
      OR json_extract(m.body_json, '$.origin.kind') = 'answer') AND ${visible}`)
    .get(originalId, ...args) as { text: string } | undefined;
  const correction = `m.state = 'answered' AND json_extract(m.body_json, '$.origin') IS NULL
    AND m.rowid > COALESCE((SELECT rowid FROM tars_messages WHERE id = ?), 0)
    AND json_extract(m.body_json, '$.target.responsibilityId') = ?`;
  const updates = db.prepare(`SELECT substr(json_extract(m.body_json, '$.text'), 1, 1001) AS text FROM tars_messages m
    WHERE ${correction} AND ${visible} ORDER BY m.rowid DESC LIMIT 129`)
    .all(originalId, target, ...args) as Array<{ text: string }>;
  // Clearing chat must not replay hidden text, even for automatic follow-ups.
  // Reveal only that the selected work has a gap in its instructions.
  const missing = Boolean((originalId && !original) || (after && db.prepare(
    `SELECT 1 FROM tars_messages m WHERE ${correction} AND ${scope} AND (${retained}) IS NOT TRUE LIMIT 1`
  ).get(originalId, target, ...args)));
  // Keep corrections together with their source. If space runs out, preserve
  // the newest words and flag the missing part instead of presenting it as complete.
  const excerpt = (text: string, limit: number) => ({ textExcerpt: text.slice(0, limit), truncated: text.length > limit });
  let remaining = 8000;
  const kept: InstructionExcerpt[] = [];
  for (const { text } of updates.slice(0, 128)) {
    if (remaining <= 0) break;
    const item = excerpt(text, Math.min(remaining, 1000));
    remaining -= item.textExcerpt.length;
    kept.push(item);
  }
  return { entries, total, answeredQuestions, workInstructions: { responsibilityId: target,
    original: original ? excerpt(original.text, 4000) : null, updates: kept.reverse(), omittedEarlierUpdates: missing || kept.length !== updates.length } };
}
