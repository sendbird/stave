// temporary-migration: bridge-names
import { parseTarsConfirmationRequestId } from "../../src/lib/tars/conversation";

interface Database {
  prepare(sql: string): {
    get(): unknown;
    all(): unknown[];
    run(...args: unknown[]): unknown;
  };
  transaction(work: () => void): { immediate(): void };
}

/** Only change typed fields. The same word in a user's text must survive. */
export function migrateBridgeActions(db: Database, hash: (value: unknown) => string) {
  const done = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bridge_actions_migrated'");
  if (done.get()) return;
  db.transaction(() => {
    if (done.get()) return;
    const saved = db.prepare(`SELECT m.id, a.fullkey AS path FROM tars_messages m,
      json_each(m.body_json, '$.decision.actions') a
      WHERE json_extract(a.value, '$.kind') = 'open' AND json_extract(a.value, '$.target') = 'fleet'`)
      .all() as { id: string; path: string }[];
    const update = db.prepare("UPDATE tars_messages SET body_json=json_replace(body_json, ?, 'bridge') WHERE id=?");
    for (const { id, path } of saved) update.run(path + ".target", id);

    // Both the receipt and the replay guard store the request hash.
    const receipts = db.prepare(`SELECT rowid, body_json FROM tars_action_receipts
      WHERE json_extract(body_json, '$.action.kind')='open' AND json_extract(body_json, '$.action.target')='fleet'`)
      .all() as { rowid: number; body_json: string }[];
    const saveReceipt = db.prepare("UPDATE tars_action_receipts SET body_json=?, request_hash=? WHERE rowid=?");
    for (const row of receipts) {
      const receipt = JSON.parse(row.body_json);
      receipt.action.target = "bridge";
      receipt.requestHash = hash(receipt.action);
      saveReceipt.run(JSON.stringify(receipt), receipt.requestHash, row.rowid);
    }
    const records = db.prepare("SELECT body_json FROM tars_action_records WHERE json_extract(body_json, '$.source')='fleet'")
      .all() as { body_json: string }[];
    const saveRecord = db.prepare("UPDATE tars_action_records SET body_json=?, request_hash=? WHERE request_id=?");
    for (const row of records) {
      const record = JSON.parse(row.body_json);
      record.source = "bridge";
      if (!parseTarsConfirmationRequestId(record.requestId)) {
        record.requestHash = hash({ source: record.source, action: record.action });
      }
      saveRecord.run(JSON.stringify(record), record.requestHash, record.requestId);
    }
    db.prepare("CREATE TABLE bridge_actions_migrated (id INTEGER PRIMARY KEY)").run();
  }).immediate();
}
// end temporary-migration: bridge-names
