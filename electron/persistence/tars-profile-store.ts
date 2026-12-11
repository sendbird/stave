import { createHash, randomUUID } from "node:crypto";
import {
  CreateTarsProfileInputSchema, ReorderTarsProfilesInputSchema, TARS_DEFAULT_PROFILE_ID, TARS_PROFILES_MAX, TarsProfileRejection, TarsProfileSchema,
  UpdateTarsProfileInputSchema, sortTarsProfiles, tarsProfileNameKey,
  type CreateTarsProfileInput, type TarsProfile, type TarsProfileUnfinished, type UpdateTarsProfileInput,
} from "../../src/lib/tars/profiles";
import { TARS_DEFAULT_PROFILE_NAME_MAX_CHARS } from "../../src/lib/tars/profile-id";
import { TARS_IDENTITY_UNSAVED_AT } from "../../src/lib/tars/default-instructions";
import { TarsChangeSignal, type TarsChangeListener } from "./tars-changes";

interface ProfileDatabase {
  exec(sql: string): unknown;
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
    run(...params: unknown[]): { changes?: number | bigint };
  };
  transaction<T>(operation: () => T): { (): T; immediate(): T };
}

interface StoredRow { body_json: string; request_hash: string | null }

/** The name the default profile starts with when no identity was saved. */
const DEFAULT_PROFILE_NAME = "Tars";

function tableExists(db: ProfileDatabase, name: string) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

/**
 * Gives an owning table its `profile_id` column and assigns every row saved
 * before profiles to the default profile. Expand-only and idempotent: the
 * column is added once, and only rows without a profile are written. A build
 * that does not know the column leaves it null on the rows it inserts, which
 * read as the default profile (`TARS_PROFILE_ID_SQL`) and are assigned on the
 * next open.
 */
export function ensureTarsProfileColumn(database: unknown, table: "tars_responsibilities" | "tars_messages" | "tars_clears") {
  const db = database as ProfileDatabase;
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "profile_id")) {
    try { db.exec(`ALTER TABLE ${table} ADD COLUMN profile_id TEXT`); }
    catch (error) {
      // Main and the host-service open the same file: the other one may have added it between the check and here.
      if (!(error instanceof Error && /duplicate column/i.test(error.message))) throw error;
    }
  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_${table}_profile ON ${table}(profile_id)`);
  db.prepare(`UPDATE ${table} SET profile_id = ? WHERE profile_id IS NULL`).run(TARS_DEFAULT_PROFILE_ID);
}

/** A row's profile in SQL: the one saved, else the default profile. `alias` is the table's alias with its dot. */
export function tarsProfileIdSql(alias = ""): string {
  return `COALESCE(${alias}profile_id, '${TARS_DEFAULT_PROFILE_ID}')`;
}

function hash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function requireFreeName(db: ProfileDatabase, name: string, except?: string) {
  const taken = db.prepare("SELECT id FROM tars_profiles WHERE name_key = ? AND archived_at IS NULL").get(tarsProfileNameKey(name)) as { id: string } | undefined;
  if (taken && taken.id !== except) throw new TarsProfileRejection("nameTaken", "Another active profile already has this name.");
}

function saveProfile(db: ProfileDatabase, profile: TarsProfile) {
  const result = db.prepare("UPDATE tars_profiles SET name_key = ?, position = ?, archived_at = ?, body_json = ? WHERE id = ?")
    .run(tarsProfileNameKey(profile.name), profile.position, profile.archivedAt, JSON.stringify(profile), profile.id);
  if (Number(result.changes ?? 0) !== 1) throw new TarsProfileRejection("notFound", "The profile was not found.");
}

/**
 * The saved profiles. Nothing here deletes a profile: archiving hides it and
 * keeps all of its history.
 */
export class TarsProfileStore {
  private readonly db: ProfileDatabase;
  private readonly changes = new TarsChangeSignal();

  constructor(database: unknown, options: { now?: () => string } = {}) {
    this.db = database as ProfileDatabase;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tars_profiles (
        id TEXT PRIMARY KEY, request_id TEXT UNIQUE, request_hash TEXT, name_key TEXT NOT NULL,
        position INTEGER NOT NULL, archived_at TEXT, created_at TEXT NOT NULL, body_json TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_tars_profiles_active_name ON tars_profiles(name_key) WHERE archived_at IS NULL;
    `);
    const now = (options.now ?? (() => new Date().toISOString()))();
    this.write(() => {
      // temporary-migration: move-tars-identity-name
      if (this.migrateDefaultName(now)) return;
      // end temporary-migration: move-tars-identity-name
      this.insertDefault(now);
    });
  }

  /** The default profile inherits the global settings and sets no work limit of its own. */
  private insertDefault(createdAt: string, name = DEFAULT_PROFILE_NAME) {
    const profile = TarsProfileSchema.parse({ id: TARS_DEFAULT_PROFILE_ID, name, purpose: "", instructions: "", repositoryScope: [],
      autonomy: null, model: null, maxConcurrentWork: null, pinned: true, position: 0, createdAt, updatedAt: createdAt, archivedAt: null });
    this.db.prepare(`INSERT OR IGNORE INTO tars_profiles (id, request_id, request_hash, name_key, position, archived_at, created_at, body_json)
      VALUES (?, NULL, NULL, ?, 0, NULL, ?, ?)`).run(profile.id, tarsProfileNameKey(profile.name), profile.createdAt, JSON.stringify(profile));
  }

  // temporary-migration: move-tars-identity-name
  /** Moves the old settings name into the profile and consumes it in the same transaction. */
  private migrateDefaultName(now: string): boolean {
    if (!tableExists(this.db, "tars_identity")) return false;
    const row = this.db.prepare("SELECT body_json FROM tars_identity WHERE id = 'personal'").get() as Pick<StoredRow, "body_json"> | undefined;
    if (!row) return false;
    let identity: { name?: unknown; updatedAt?: unknown } | null;
    try { identity = JSON.parse(row.body_json); } catch { return false; }
    if (typeof identity?.name !== "string") return false;
    const current = this.get(TARS_DEFAULT_PROFILE_ID);
    const { name: legacyName, ...standingIdentity } = identity;
    const wasSaved = identity.updatedAt !== TARS_IDENTITY_UNSAVED_AT;
    const savedName = legacyName.trim().slice(0, TARS_DEFAULT_PROFILE_NAME_MAX_CHARS);
    if (!current || (wasSaved && savedName && savedName !== current.name)) {
      const preferred = savedName || DEFAULT_PROFILE_NAME;
      const taken = this.db.prepare("SELECT 1 FROM tars_profiles WHERE name_key = ? AND archived_at IS NULL AND id != ?");
      let name = preferred;
      for (let number = 2; taken.get(tarsProfileNameKey(name), TARS_DEFAULT_PROFILE_ID); number++) {
        const suffix = ` (${number})`;
        name = preferred.slice(0, TARS_DEFAULT_PROFILE_NAME_MAX_CHARS - suffix.length).trimEnd() + suffix;
      }
      if (current) TarsProfileStore.renameDefault(this.db, current, name, now);
      else this.insertDefault(wasSaved && typeof identity.updatedAt === "string" && identity.updatedAt < now ? identity.updatedAt : now, name);
    }
    this.db.prepare("UPDATE tars_identity SET body_json = ? WHERE id = 'personal'").run(JSON.stringify(standingIdentity));
    return true;
  }
  // end temporary-migration: move-tars-identity-name

  /** IMMEDIATE, as the other Tars stores: main and the host-service share this file and every unit reads before it writes. */
  private write<T>(work: () => T): T {
    return this.db.transaction(work).immediate();
  }

  onChange(listener: TarsChangeListener): () => void {
    return this.changes.subscribe(listener);
  }

  private read(row: unknown): TarsProfile | null {
    return row ? TarsProfileSchema.parse(JSON.parse((row as StoredRow).body_json)) : null;
  }

  get(id: string): TarsProfile | null {
    return this.read(this.db.prepare("SELECT body_json FROM tars_profiles WHERE id = ?").get(id));
  }

  /** The profile a row names, or the default profile when it names one that is gone. */
  resolve(id: string | null | undefined): TarsProfile {
    return (id ? this.get(id) : null) ?? this.get(TARS_DEFAULT_PROFILE_ID)!;
  }

  /** Active profiles in the switcher's order; archived ones after them when asked for. */
  list(options: { includeArchived?: boolean } = {}): TarsProfile[] {
    const rows = this.db.prepare(`SELECT body_json FROM tars_profiles ${options.includeArchived ? "" : "WHERE archived_at IS NULL"}`).all()
      .map((row) => this.read(row)!);
    return [...sortTarsProfiles(rows.filter((row) => !row.archivedAt)), ...sortTarsProfiles(rows.filter((row) => row.archivedAt))];
  }

  private save(profile: TarsProfile) {
    saveProfile(this.db, profile);
    this.changes.emit("profiles");
  }

  /** Creates one profile per request id: the same request again returns the saved profile. */
  create(rawInput: CreateTarsProfileInput, now: string): TarsProfile {
    const { requestId, ...input } = CreateTarsProfileInputSchema.parse(rawInput);
    const requestHash = hash(input);
    return this.write(() => {
      const prior = this.db.prepare("SELECT body_json, request_hash FROM tars_profiles WHERE request_id = ?").get(requestId) as StoredRow | undefined;
      if (prior) {
        if (prior.request_hash !== requestHash) throw new Error("This request ID already names a different profile.");
        return this.read(prior)!;
      }
      const count = this.db.prepare("SELECT COUNT(*) AS count, COALESCE(MAX(position), 0) AS last FROM tars_profiles").get() as { count: number; last: number };
      if (count.count >= TARS_PROFILES_MAX) throw new TarsProfileRejection("tooMany", "There are too many profiles. Reuse an archived one.");
      requireFreeName(this.db, input.name);
      const profile = TarsProfileSchema.parse({ ...input, id: randomUUID(), position: count.last + 1, createdAt: now, updatedAt: now, archivedAt: null });
      this.db.prepare(`INSERT INTO tars_profiles (id, request_id, request_hash, name_key, position, archived_at, created_at, body_json)
        VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`).run(profile.id, requestId, requestHash, tarsProfileNameKey(profile.name), profile.position, now, JSON.stringify(profile));
      this.changes.emit("profiles");
      return profile;
    });
  }

  update(rawInput: UpdateTarsProfileInput, now: string): TarsProfile {
    const { id, ...patch } = UpdateTarsProfileInputSchema.parse(rawInput);
    return this.write(() => {
      const current = this.get(id);
      if (!current) throw new TarsProfileRejection("notFound", "The profile was not found.");
      if (current.archivedAt) throw new TarsProfileRejection("archived", "Restore this profile before changing it.");
      if (patch.name !== undefined && tarsProfileNameKey(patch.name) !== tarsProfileNameKey(current.name)) requireFreeName(this.db, patch.name, id);
      const defined = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
      const next = TarsProfileSchema.parse({ ...current, ...defined, updatedAt: now });
      // The default profile's standing permissions are the global settings' own.
      if (id === TARS_DEFAULT_PROFILE_ID) delete next.allowRules;
      if (JSON.stringify({ ...next, updatedAt: current.updatedAt }) === JSON.stringify(current)) return current;
      this.save(next);
      if (id === TARS_DEFAULT_PROFILE_ID && next.name !== current.name) this.changes.emit("snapshot");
      return next;
    });
  }

  /**
   * Hides a profile and keeps everything it holds. Refused for the default
   * profile and while `unfinished` finds work or messages that have not ended;
   * the check runs inside the write, so work admitted meanwhile is seen.
   */
  archive(id: string, now: string, unfinished: (profile: TarsProfile) => TarsProfileUnfinished | null): { profile: TarsProfile; unfinished: TarsProfileUnfinished | null } {
    return this.write(() => {
      const current = this.get(id);
      if (!current) throw new TarsProfileRejection("notFound", "The profile was not found.");
      if (id === TARS_DEFAULT_PROFILE_ID) throw new TarsProfileRejection("defaultProfile", "The default profile cannot be archived.");
      if (current.archivedAt) return { profile: current, unfinished: null };
      const blockers = unfinished(current);
      if (blockers) return { profile: current, unfinished: blockers };
      const next = TarsProfileSchema.parse({ ...current, archivedAt: now, updatedAt: now });
      this.save(next);
      return { profile: next, unfinished: null };
    });
  }

  /** Brings an archived profile back as it was. Refused while another active profile has its name. */
  restore(id: string, now: string): TarsProfile {
    return this.write(() => {
      const current = this.get(id);
      if (!current) throw new TarsProfileRejection("notFound", "The profile was not found.");
      if (!current.archivedAt) return current;
      requireFreeName(this.db, current.name, id);
      const next = TarsProfileSchema.parse({ ...current, archivedAt: null, updatedAt: now });
      this.save(next);
      return next;
    });
  }

  /** Saves the switcher's order. Profiles the list leaves out keep their relative order after the listed ones. */
  reorder(rawInput: unknown, now: string): TarsProfile[] {
    const { ids } = ReorderTarsProfilesInputSchema.parse(rawInput);
    return this.write(() => {
      const active = this.list();
      const known = new Map(active.map((profile) => [profile.id, profile]));
      if (ids.some((id) => !known.has(id))) throw new TarsProfileRejection("notFound", "The profile was not found.");
      const order = [...ids, ...active.map((profile) => profile.id).filter((id) => !ids.includes(id))];
      for (const [position, id] of order.entries()) {
        const profile = known.get(id)!;
        if (profile.position !== position) this.save(TarsProfileSchema.parse({ ...profile, position, updatedAt: now }));
      }
      return this.list();
    });
  }

  /** Renames the default profile as part of the caller's identity transaction. */
  static renameDefault(database: unknown, current: TarsProfile, name: string, now: string): void {
    const db = database as ProfileDatabase;
    requireFreeName(db, name, current.id);
    saveProfile(db, TarsProfileSchema.parse({ ...current, name, updatedAt: now }));
  }

  /**
   * The saved profile a store on this connection reads for a row, without a
   * store of its own: null when the table or the profile is missing.
   */
  static read(database: unknown, id: string): TarsProfile | null {
    const db = database as ProfileDatabase;
    if (!tableExists(db, "tars_profiles")) return null;
    const row = db.prepare("SELECT body_json FROM tars_profiles WHERE id = ?").get(id) as Pick<StoredRow, "body_json"> | undefined;
    if (!row) return null;
    const parsed = TarsProfileSchema.safeParse(JSON.parse(row.body_json));
    return parsed.success ? parsed.data : null;
  }
}
