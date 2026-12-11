import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { TarsProfileStore } from "../electron/persistence/tars-profile-store";
import { TarsStore } from "../electron/persistence/tars-store";
import { TARS_DEFAULT_PROFILE_ID } from "../src/lib/tars/profile-id";

const NOW = "2026-11-20T00:00:00.000Z";
const LATER = "2026-11-21T00:00:00.000Z";
const databases: Database[] = [];
afterEach(() => { for (const database of databases.splice(0)) database.close(); });

function open(database: Database) {
  const responsibilities = new TarsStore(database);
  const profiles = new TarsProfileStore(database, { now: () => LATER });
  return { responsibilities, profiles };
}

test.each([false, true])("a saved settings name wins over the older default profile name (collision: %s)", conflict => {
  const database = new Database(":memory:");
  databases.push(database);
  const { profiles } = open(database);
  const other = conflict ? profiles.create({ requestId: "other", name: "saved in settings" }, NOW) : null;
  database.prepare("UPDATE tars_identity SET body_json = ? WHERE id = 'personal'").run(JSON.stringify({
    id: "personal", name: "Saved in settings", instructions: "Keep these instructions.", updatedAt: LATER,
  }));

  const reopened = open(database);
  const name = conflict ? "Saved in settings (2)" : "Saved in settings";
  expect(reopened.profiles.get(TARS_DEFAULT_PROFILE_ID)?.name).toBe(name);
  expect(reopened.responsibilities.snapshot().identity).toMatchObject({ name, instructions: "Keep these instructions.", updatedAt: LATER });
  if (other) expect(reopened.profiles.get(other.id)).toEqual(other);
  reopened.profiles.update({ id: TARS_DEFAULT_PROFILE_ID, name: "Renamed after upgrade" }, LATER);
  expect(open(database).responsibilities.snapshot().identity.name).toBe("Renamed after upgrade");
});
