import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { TarsConversationStore } from "../electron/persistence/tars-conversation-store";
import { TarsProfileStore } from "../electron/persistence/tars-profile-store";
import { TarsStore } from "../electron/persistence/tars-store";
import { TARS_DEFAULT_PROFILE_ID, TarsProfileRejection, tarsProfileIdOf } from "../src/lib/tars/profiles";
import { SETTINGS } from "./tars-test-context";

const NOW = "2026-11-20T00:00:00.000Z";
const LATER = "2026-11-21T00:00:00.000Z";
const cleanup: Array<() => void> = [];
afterEach(() => { for (const clean of cleanup.splice(0).reverse()) clean(); });

const OWNING_TABLES = ["tars_responsibilities", "tars_messages", "tars_clears"] as const;
const work = (requestId: string, profileId?: string) => ({ requestId, title: requestId, instruction: "Verify the release.", acceptanceCriteria: ["Checks pass"],
  workspaceId: "source", repositoryPath: "/tmp/project", providerId: "codex" as const, ...(profileId ? { profileId } : {}) });

/** The stores as a process opens them, in the order `SqliteStore` does. */
function open(database: Database) {
  const responsibilities = new TarsStore(database);
  const conversations = new TarsConversationStore(database);
  const profiles = new TarsProfileStore(database, { now: () => NOW });
  return { responsibilities, conversations, profiles };
}
function file() {
  const directory = mkdtempSync(path.join(tmpdir(), "tars-profiles-"));
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }));
  return path.join(directory, "tars.sqlite");
}
const columns = (database: Database, table: string) => (database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((column) => column.name);
const profileColumn = (database: Database, table: string) => (database.prepare(`SELECT profile_id FROM ${table}`).all() as Array<{ profile_id: string | null }>).map((row) => row.profile_id);

/**
 * A database as a build without profiles left it: rows saved through the real
 * stores, then every profile table, column and index removed, so the rows'
 * bodies are exactly what that build wrote.
 */
function preProfileDatabase(filename: string) {
  const database = new Database(filename);
  const responsibilities = new TarsStore(database);
  const identity = responsibilities.updateIdentity({ name: "Friday", instructions: "Answer briefly." }, NOW);
  const stores = open(database);
  stores.conversations.configure(SETTINGS);
  const first = stores.responsibilities.create(work("before-1"), NOW);
  const second = stores.responsibilities.create(work("before-2"), NOW);
  const message = stores.conversations.create({ requestId: "message-before", text: "Check the release." }, NOW);
  stores.responsibilities.view.clear({ requestId: "clear-before", scopes: ["conversation"], source: "click" }, { responsibilities: [], now: NOW });
  for (const table of OWNING_TABLES) {
    database.exec(`DROP INDEX IF EXISTS idx_${table}_profile`);
    database.exec(`ALTER TABLE ${table} DROP COLUMN profile_id`);
  }
  database.exec("DROP TABLE tars_profiles; DROP TABLE tars_profile_drafts; DROP TABLE tars_profile_away;");
  database.prepare("UPDATE tars_identity SET body_json = ? WHERE id = 'personal'").run(JSON.stringify(identity));
  for (const table of OWNING_TABLES) expect(columns(database, table)).not.toContain("profile_id");
  return { database, ids: { first: first.id, second: second.id, message: message.id } };
}

describe("Tars profile migration", () => {
  test("a database saved before profiles gets the default profile and every earlier row belongs to it", () => {
    const filename = file();
    const before = preProfileDatabase(filename);
    const bodies = before.database.prepare("SELECT id, body_json FROM tars_responsibilities ORDER BY id").all();
    before.database.close();

    const database = new Database(filename); cleanup.push(() => { if (!database.closed) database.close(); });
    const stores = open(database);
    // The default profile takes the name the user gave Tars and sets nothing of its own.
    expect(stores.profiles.list()).toEqual([expect.objectContaining({ id: TARS_DEFAULT_PROFILE_ID, name: "Friday", purpose: "", instructions: "",
      repositoryScope: [], autonomy: null, model: null, maxConcurrentWork: null, pinned: true, archivedAt: null })]);
    for (const table of OWNING_TABLES) {
      expect(columns(database, table)).toContain("profile_id");
      expect(profileColumn(database, table).length).toBeGreaterThan(0);
      expect(new Set(profileColumn(database, table))).toEqual(new Set([TARS_DEFAULT_PROFILE_ID]));
    }
    // The saved bodies are untouched: an earlier row carries no profile and reads as the default one.
    expect(database.prepare("SELECT id, body_json FROM tars_responsibilities ORDER BY id").all()).toEqual(bodies);
    const rows = stores.responsibilities.snapshot().responsibilities;
    expect(rows.map((row) => row.requestId).sort()).toEqual(["before-1", "before-2"]);
    expect(rows.every((row) => row.profileId === undefined && tarsProfileIdOf(row) === TARS_DEFAULT_PROFILE_ID)).toBe(true);
    expect(stores.conversations.get(before.ids.message)).toMatchObject({ text: "Check the release." });
    expect(stores.conversations.profileIdOf(before.ids.message)).toBe(TARS_DEFAULT_PROFILE_ID);
    expect(stores.conversations.listViews(100, TARS_DEFAULT_PROFILE_ID).map((view) => view.id)).toEqual([before.ids.message]);
    // The same request again is the same saved row, so a retry across the upgrade creates nothing.
    expect(stores.responsibilities.create(work("before-1"), LATER).id).toBe(before.ids.first);
  });

  test("migrating twice, and reopening, changes nothing", () => {
    const filename = file();
    preProfileDatabase(filename).database.close();
    const dump = (database: Database) => ({
      profiles: database.prepare("SELECT * FROM tars_profiles ORDER BY id").all(),
      rows: OWNING_TABLES.map((table) => database.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()),
      schema: database.prepare("SELECT name, sql FROM sqlite_master WHERE name LIKE '%profile%' AND name NOT LIKE 'sqlite_%' ORDER BY name").all(),
    });
    const first = new Database(filename);
    const stores = open(first);
    const created = stores.profiles.create({ requestId: "create-bugs", name: "Bug fixer", purpose: "Fixes reported bugs." }, NOW);
    stores.responsibilities.create(work("after-1", created.id), NOW);
    // A second set of stores on the same connection is the other process opening the file again.
    open(first);
    const once = dump(first);
    first.close();

    const second = new Database(filename); cleanup.push(() => { if (!second.closed) second.close(); });
    const reopened = open(second); open(second);
    expect(dump(second)).toEqual(once);
    expect(reopened.profiles.list().map((profile) => profile.name)).toEqual(["Friday", "Bug fixer"]);
    expect(reopened.responsibilities.snapshot().responsibilities.find((row) => row.requestId === "after-1")?.profileId).toBe(created.id);
    expect(once.schema.map((entry) => (entry as { name: string }).name)).toEqual(["idx_tars_clears_profile", "idx_tars_messages_profile",
      "idx_tars_profiles_active_name", "idx_tars_responsibilities_profile", "tars_profile_away", "tars_profile_drafts", "tars_profiles"]);
  });

  test("a row another build inserted without a profile reads as the default profile and is assigned on the next open", () => {
    const filename = file();
    const database = new Database(filename); cleanup.push(() => { if (!database.closed) database.close(); });
    const stores = open(database);
    stores.conversations.configure(SETTINGS);
    const other = stores.profiles.create({ requestId: "create-docs", name: "Docs keeper" }, NOW);
    const own = stores.responsibilities.create(work("own"), NOW);
    stores.responsibilities.create(work("docs", other.id), NOW);
    const message = stores.conversations.create({ requestId: "message-own", text: "Check the release." }, NOW);
    // What a build that does not know the column leaves behind.
    database.prepare("UPDATE tars_responsibilities SET profile_id = NULL WHERE id = ?").run(own.id);
    database.prepare("UPDATE tars_messages SET profile_id = NULL WHERE id = ?").run(message.id);

    expect(stores.conversations.profileIdOf(message.id)).toBe(TARS_DEFAULT_PROFILE_ID);
    expect(stores.conversations.listViews(100, TARS_DEFAULT_PROFILE_ID).map((view) => view.id)).toEqual([message.id]);
    expect(stores.conversations.listViews(100, other.id)).toEqual([]);
    expect(stores.conversations.countOutstanding(TARS_DEFAULT_PROFILE_ID)).toBe(1);
    expect(stores.conversations.countOutstanding(other.id)).toBe(0);
    expect(tarsProfileIdOf(stores.responsibilities.get(own.id)!)).toBe(TARS_DEFAULT_PROFILE_ID);

    open(database);
    expect(new Set(profileColumn(database, "tars_responsibilities"))).toEqual(new Set([TARS_DEFAULT_PROFILE_ID, other.id]));
    expect(profileColumn(database, "tars_messages")).toEqual([TARS_DEFAULT_PROFILE_ID]);
  });

  test("a fresh database starts with the one default profile named Tars", () => {
    const database = new Database(":memory:"); cleanup.push(() => database.close());
    expect(open(database).profiles.list()).toEqual([expect.objectContaining({ id: TARS_DEFAULT_PROFILE_ID, name: "Tars", maxConcurrentWork: null })]);
  });
});

describe("Tars profile store", () => {
  function fresh() {
    const database = new Database(":memory:"); cleanup.push(() => database.close());
    return { database, ...open(database) };
  }
  const refusal = (work: () => unknown) => { try { work(); } catch (error) { return error instanceof TarsProfileRejection ? error.refusal : `error: ${String(error)}`; } return null; };

  test("a new profile is saved once per request, with one concurrent work unless it says otherwise", () => {
    const f = fresh();
    const input = { requestId: "create-1", name: "  PR finisher  ", purpose: "Takes open pull requests to merge.", repositoryScope: ["/tmp/project"] };
    const created = f.profiles.create(input, NOW);
    expect(created).toMatchObject({ name: "PR finisher", maxConcurrentWork: 1, autonomy: null, model: null, pinned: false, archivedAt: null, createdAt: NOW });
    expect(f.profiles.create(input, LATER)).toEqual(created);
    expect(() => f.profiles.create({ ...input, purpose: "Another purpose." }, LATER)).toThrow("already names a different profile");
    expect(f.profiles.list()).toHaveLength(2);
  });

  test("names are unique among active profiles whatever their case, and bounded to 40 characters", () => {
    const f = fresh();
    f.profiles.create({ requestId: "a", name: "Researcher" }, NOW);
    expect(refusal(() => f.profiles.create({ requestId: "b", name: "researcher " }, NOW))).toBe("nameTaken");
    expect(refusal(() => f.profiles.create({ requestId: "c", name: "tars" }, NOW))).toBe("nameTaken");
    expect(() => f.profiles.create({ requestId: "d", name: "x".repeat(41) }, NOW)).toThrow();
    expect(() => f.profiles.create({ requestId: "e", name: "   " }, NOW)).toThrow();
    const other = f.profiles.create({ requestId: "f", name: "Docs keeper" }, NOW);
    expect(refusal(() => f.profiles.update({ id: other.id, name: "RESEARCHER" }, LATER))).toBe("nameTaken");
    // Its own name in another case is a rename, not a clash.
    expect(f.profiles.update({ id: other.id, name: "docs Keeper" }, LATER).name).toBe("docs Keeper");
  });

  test("an update changes only the named fields and null returns a setting to inherit", () => {
    const f = fresh();
    const created = f.profiles.create({ requestId: "a", name: "UI polisher", autonomy: "careful", model: { providerId: "codex", model: "small" }, maxConcurrentWork: 3 }, NOW);
    const next = f.profiles.update({ id: created.id, purpose: "Fixes layout defects.", autonomy: null, model: null }, LATER);
    expect(next).toMatchObject({ name: "UI polisher", purpose: "Fixes layout defects.", autonomy: null, model: null, maxConcurrentWork: 3, updatedAt: LATER });
    // Nothing to change writes nothing.
    expect(f.profiles.update({ id: created.id, purpose: "Fixes layout defects." }, "2026-11-22T00:00:00.000Z").updatedAt).toBe(LATER);
    expect(() => f.profiles.update({ id: created.id, maxConcurrentWork: 9 }, LATER)).toThrow();
    expect(() => f.profiles.update({ id: created.id, maxConcurrentWork: 0 }, LATER)).toThrow();
    expect(refusal(() => f.profiles.update({ id: "missing", purpose: "x" }, LATER))).toBe("notFound");
  });

  test("archiving hides a profile, keeps everything it holds, frees its name and can be undone", () => {
    const f = fresh();
    const created = f.profiles.create({ requestId: "a", name: "Researcher" }, NOW);
    const row = f.responsibilities.create(work("research", created.id), NOW);
    f.conversations.configure(SETTINGS);
    const message = f.conversations.create({ requestId: "m", text: "Compare the two libraries." }, NOW, undefined, undefined, created.id);
    expect(f.profiles.archive(created.id, LATER, () => ({ work: [{ responsibilityId: row.id, title: row.title, state: row.state }], omittedWork: 0, messages: 0 })))
      .toMatchObject({ profile: { archivedAt: null }, unfinished: { work: [{ responsibilityId: row.id }] } });
    expect(f.profiles.get(created.id)?.archivedAt).toBeNull();

    expect(f.profiles.archive(created.id, LATER, () => null).profile.archivedAt).toBe(LATER);
    expect(f.profiles.list().map((profile) => profile.id)).toEqual([TARS_DEFAULT_PROFILE_ID]);
    expect(f.profiles.list({ includeArchived: true }).map((profile) => profile.id)).toEqual([TARS_DEFAULT_PROFILE_ID, created.id]);
    // Nothing it held is deleted.
    expect(f.responsibilities.get(row.id)?.profileId).toBe(created.id);
    expect(f.conversations.get(message.id)?.profileId).toBe(created.id);
    expect(refusal(() => f.profiles.update({ id: created.id, purpose: "x" }, LATER))).toBe("archived");
    // New work cannot join an archived or unknown profile.
    expect(() => f.responsibilities.create(work("late", created.id), LATER)).toThrow("not available");
    expect(() => f.responsibilities.create(work("nowhere", "no-such-profile"), LATER)).toThrow("not available");
    // A new message cannot join an archived profile's conversation.
    expect(() => f.conversations.create({ requestId: "m2", text: "And one more." }, LATER, undefined, undefined, created.id)).toThrow();

    const replacement = f.profiles.create({ requestId: "b", name: "Researcher" }, LATER);
    expect(refusal(() => f.profiles.restore(created.id, LATER))).toBe("nameTaken");
    f.profiles.update({ id: replacement.id, name: "Researcher 2" }, LATER);
    expect(f.profiles.restore(created.id, "2026-11-22T00:00:00.000Z")).toMatchObject({ archivedAt: null, name: "Researcher" });
    expect(f.profiles.list().map((profile) => profile.name)).toEqual(["Tars", "Researcher", "Researcher 2"]);
  });

  test("the default profile cannot be archived", () => {
    const f = fresh();
    expect(refusal(() => f.profiles.archive(TARS_DEFAULT_PROFILE_ID, LATER, () => null))).toBe("defaultProfile");
    expect(f.profiles.get(TARS_DEFAULT_PROFILE_ID)?.archivedAt).toBeNull();
  });

  test("the saved order puts pinned profiles first and survives a reopen", () => {
    const filename = file();
    const database = new Database(filename);
    const stores = open(database);
    const a = stores.profiles.create({ requestId: "a", name: "A" }, NOW);
    const b = stores.profiles.create({ requestId: "b", name: "B" }, NOW);
    const c = stores.profiles.create({ requestId: "c", name: "C", pinned: true }, NOW);
    expect(stores.profiles.list().map((profile) => profile.name)).toEqual(["Tars", "C", "A", "B"]);
    expect(stores.profiles.reorder({ ids: [b.id, c.id, a.id, TARS_DEFAULT_PROFILE_ID] }, LATER).map((profile) => profile.name)).toEqual(["C", "Tars", "B", "A"]);
    expect(refusal(() => stores.profiles.reorder({ ids: ["missing"] }, LATER))).toBe("notFound");
    database.close();
    const reopened = new Database(filename); cleanup.push(() => reopened.close());
    expect(open(reopened).profiles.list().map((profile) => profile.name)).toEqual(["C", "Tars", "B", "A"]);
  });

  test("drafts and the seen state are kept per profile and never cross", () => {
    const f = fresh();
    const other = f.profiles.create({ requestId: "a", name: "Bug fixer" }, NOW);
    const draft = (text: string) => ({ text, includeWorkingChanges: false, requestId: null });
    const saved = (profileId?: string) => f.conversations.getDraft(profileId)?.text ?? null;
    f.conversations.saveDraft(draft("for the default profile"));
    f.conversations.saveDraft(draft("for the bug fixer"), other.id);
    expect([saved(), saved(TARS_DEFAULT_PROFILE_ID), saved(other.id)]).toEqual(["for the default profile", "for the default profile", "for the bug fixer"]);
    f.conversations.saveDraft(null, other.id);
    expect([saved(), saved(other.id)]).toEqual(["for the default profile", null]);

    const view = f.responsibilities.view;
    view.saveAway({ lastSeenAt: NOW, summary: null });
    view.saveAway({ lastSeenAt: LATER, summary: null }, other.id);
    expect([view.getAway().lastSeenAt, view.getAway(other.id).lastSeenAt]).toEqual([NOW, LATER]);
  });
});

test("a message retry acknowledges its own profile and conflicts with the same request in another profile", () => {
  const database = new Database(":memory:");
  cleanup.push(() => database.close());
  const { conversations, profiles } = open(database);
  const other = profiles.create({ requestId: "other", name: "Other" }, NOW);
  conversations.configure(SETTINGS);
  const input = { requestId: "shared-request", text: "Check the release." };
  const draft = { ...input, includeWorkingChanges: false };
  conversations.saveDraft(draft, other.id);
  const first = conversations.create(input, NOW);
  database.prepare("UPDATE tars_messages SET profile_id = NULL WHERE id = ?").run(first.id);
  expect(() => conversations.create(input, LATER, undefined, undefined, other.id)).toThrow("This request ID already names a different message.");
  expect(conversations.create(input, LATER, undefined, undefined, TARS_DEFAULT_PROFILE_ID)).toEqual(first);
  expect(conversations.listViews(10, other.id)).toEqual([]);
  expect(conversations.getDraft(other.id)).toEqual(draft);
  conversations.saveDraft(draft, other.id);
  expect(conversations.getDraft(other.id)).toEqual(draft);
});

test("settings and the default profile share one name and reject a duplicate without changing instructions", () => {
  const database = new Database(":memory:");
  cleanup.push(() => database.close());
  const { responsibilities, profiles } = open(database);
  const settingsName = "A".repeat(80);
  profiles.create({ requestId: "taken", name: "Taken" }, NOW);
  responsibilities.updateIdentity({ name: settingsName, instructions: "Keep these instructions." }, NOW);
  expect(profiles.get(TARS_DEFAULT_PROFILE_ID)?.name).toBe(settingsName);
  profiles.update({ id: TARS_DEFAULT_PROFILE_ID, name: "Renamed in profiles" }, LATER);
  expect(responsibilities.snapshot().identity).toMatchObject({ name: "Renamed in profiles", instructions: "Keep these instructions." });
  expect(() => responsibilities.updateIdentity({ name: "taken", instructions: "Do not save these." }, LATER)).toThrow("Another active profile");
  expect(responsibilities.snapshot().identity).toMatchObject({ name: "Renamed in profiles", instructions: "Keep these instructions." });
});

test("migration uses the full name saved in a pre-profile identity", () => {
  const database = new Database(":memory:");
  cleanup.push(() => database.close());
  const responsibilities = new TarsStore(database);
  const name = "A".repeat(80);
  responsibilities.updateIdentity({ name, instructions: "Keep these instructions." }, NOW);
  const profiles = new TarsProfileStore(database);
  expect(profiles.get(TARS_DEFAULT_PROFILE_ID)?.name).toBe(name);
  expect(responsibilities.snapshot().identity.name).toBe(name);
});
