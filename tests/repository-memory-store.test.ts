import { beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { RepositoryMemoryStore } from "../electron/persistence/repository-memory-store";
import {
  REPOSITORY_MEMORY_INJECTION_MAX_CHARS,
  REPOSITORY_MEMORY_INJECTION_MAX_ITEMS,
  REPOSITORY_MEMORY_RESTORE_WINDOW_MS,
  REPOSITORY_MEMORY_STALE_AFTER_MS,
} from "../src/lib/repository-memory";
import { buildRepositoryMemoryRetrievedContextPart } from "../src/lib/task-context/repository-memory";

const REPOSITORY_P = "/tmp/stave-memory/project-p";
const REPOSITORY_Q = "/tmp/stave-memory/project-q";
function enableCollection(database: Database) {
  for (const repositoryPath of [REPOSITORY_P, REPOSITORY_Q]) {
    database.prepare(`INSERT INTO repository_memory_settings
      (project_path, settings_json, collection_opt_in) VALUES (?, ?, 1)`)
      .run(repositoryPath, JSON.stringify({ collectAutomatically: true }));
  }
}

const NOW = Date.parse("2026-09-03T00:00:00.000Z");

function seedDistinctFacts(args: {
  database: Database;
  repositoryPath: string;
  count: number;
  now: number;
}) {
  const insert = args.database.prepare(`
    INSERT INTO repository_memories (
      id, project_path, kind, content, source_task_id, source_turn_id,
      confidence, created_at, last_confirmed_at, updated_at, deleted_at, recall_mode
    ) VALUES (?, ?, 'fact', ?, NULL, NULL, 0.9, ?, ?, ?, NULL, 'contextual')
  `);
  const seed = args.database.transaction(() => {
    for (let index = 0; index < args.count; index += 1) {
      const at = args.now + index;
      insert.run(
        `mem-${index}`,
        args.repositoryPath,
        `Fact number ${index}: ${Array.from(
          { length: 10 },
          (_, word) => `token${(index * 7919 + word * 104_729) % 99_991}`,
        ).join(" ")}`,
        at,
        at,
        at,
      );
    }
  });
  seed();
}

describe("RepositoryMemoryStore", () => {
  let database: Database;
  let store: RepositoryMemoryStore;

  beforeEach(() => {
    database = new Database(":memory:");
    store = new RepositoryMemoryStore(database);
    enableCollection(database);
  });

  test("uses the FTS5 trigram index when the SQLite build has it", () => {
    expect(store.index).toBe("fts5-trigram");
  });

  test("inserts and lists project-scoped rows only", () => {
    const inserted = store.remember({
      repositoryPath: REPOSITORY_P,
      kind: "convention",
      content: "Use Bun commands and `bunx --bun`.",
      confidence: 0.9,
      sourceTaskId: "task-a",
      now: NOW,
    });
    expect(inserted?.outcome).toBe("inserted");
    store.remember({
      repositoryPath: REPOSITORY_Q,
      kind: "fact",
      content: "Project Q deploys from the release branch.",
      confidence: 0.9,
      now: NOW,
    });

    expect(
      store.list({ repositoryPath: REPOSITORY_P }).map((m) => m.content),
    ).toEqual(["Use Bun commands and `bunx --bun`."]);
    expect(store.recall({ repositoryPath: REPOSITORY_Q, query: "release", now: NOW })).toHaveLength(1);
    expect(
      store.recall({ repositoryPath: REPOSITORY_P, query: "Bun", now: NOW })[0]?.sourceTaskId,
    ).toBe("task-a");
  });

  test("an exact same-kind duplicate confirms the existing row instead of inserting", () => {
    const first = store.remember({
      repositoryPath: REPOSITORY_P,
      kind: "gotcha",
      content: "tests/sqlite-store.test.ts is skipped under bun test.",
      confidence: 0.6,
      now: NOW,
    });
    const second = store.remember({
      repositoryPath: REPOSITORY_P,
      kind: "gotcha",
      content: "tests/sqlite-store.test.ts  is skipped under bun test.",
      confidence: 0.9,
      now: NOW + 1_000,
    });

    expect(second?.outcome).toBe("confirmed");
    expect(second?.memory.id).toBe(first!.memory.id);
    expect(second?.memory.confidence).toBe(0.9);
    expect(second?.memory.lastConfirmedAt).toBe(NOW + 1_000);
    expect(store.list({ repositoryPath: REPOSITORY_P })).toHaveLength(1);

    // Same text, different kind: a separate memory.
    const other = store.remember({
      repositoryPath: REPOSITORY_P,
      kind: "fact",
      content: "tests/sqlite-store.test.ts is skipped under bun test.",
      confidence: 0.6,
      now: NOW,
    });
    expect(other?.outcome).toBe("inserted");
  });

  test("soft delete hides the row and blocks re-extraction from resurrecting it", () => {
    const inserted = store.remember({
      repositoryPath: REPOSITORY_P,
      kind: "decision",
      content:
        "Memory writes go through the host-service SqliteStore directly.",
      confidence: 0.6,
      now: NOW,
    })!;
    expect(store.softDelete({ id: inserted.memory.id, now: NOW })).toBe(true);
    expect(store.softDelete({ id: inserted.memory.id, now: NOW })).toBe(false);
    expect(store.list({ repositoryPath: REPOSITORY_P })).toEqual([]);
    expect(
      store.list({ repositoryPath: REPOSITORY_P, includeDeleted: true })[0]
        ?.deletedAt,
    ).toBe(NOW);

    const again = store.remember({
      repositoryPath: REPOSITORY_P,
      kind: "decision",
      content:
        "Memory writes go through the host-service SqliteStore directly.",
      confidence: 0.6,
      now: NOW + 5,
    });
    expect(again).toBeNull();
    expect(store.recall({ repositoryPath: REPOSITORY_P, now: NOW + 5 })).toEqual([]);
    expect(store.update({ id: inserted.memory.id, repositoryPath: REPOSITORY_P, content: "x" })).toBeNull();
  });

  test("update rewrites content and kind and refreshes the FTS index", () => {
    const inserted = store.remember({
      repositoryPath: REPOSITORY_P,
      kind: "fact",
      content: "The renderer talks to main over IPC.",
      confidence: 0.9,
      now: NOW,
    })!;
    const updated = store.update({
      id: inserted.memory.id,
      repositoryPath: REPOSITORY_P,
      kind: "convention",
      content: "Renderer reaches main only through preload IPC.",
      now: NOW + 1,
    });
    expect(updated?.kind).toBe("convention");
    expect(
      store.recall({ repositoryPath: REPOSITORY_P, query: "preload", now: NOW + 1 }),
    ).toHaveLength(1);
    expect(
      store
        .recall({
          repositoryPath: REPOSITORY_P,
          query: "talks over zzz",
          now: NOW + 1,
        })
        .map((m) => m.content),
    ).toEqual([]);
  });

  test("recall promotes query hits ahead of stronger rows and never crosses projects", () => {
    store.remember({
      repositoryPath: REPOSITORY_P,
      kind: "fact",
      content:
        "The Information panel is rendered by WorkspaceInformationPanel.tsx.",
      confidence: 0.9,
      now: NOW,
    });
    store.remember({
      repositoryPath: REPOSITORY_P,
      kind: "gotcha",
      content: "Terminal snapshots are keyed by slotKey, not by tab id.",
      confidence: 0.9,
      now: NOW,
    });
    store.remember({
      repositoryPath: REPOSITORY_Q,
      kind: "gotcha",
      content: "Terminal snapshots in project Q are disabled.",
      confidence: 0.95,
      now: NOW,
    });

    const recalled = store.recall({
      repositoryPath: REPOSITORY_P,
      query: "Why does the terminal snapshot restore the wrong tab?",
      now: NOW,
    });
    expect(recalled.map((m) => m.kind)).toEqual(["gotcha"]);
    expect(recalled.every((m) => m.repositoryPath === REPOSITORY_P)).toBe(true);
  });

  test("stale low-confidence rows drop out of recall but stay listed", () => {
    store.remember({
      repositoryPath: REPOSITORY_P,
      kind: "fact",
      content: "An old auto-extracted fact nobody confirmed.",
      confidence: 0.6,
      now: NOW - REPOSITORY_MEMORY_STALE_AFTER_MS - 1,
    });
    store.remember({
      repositoryPath: REPOSITORY_P,
      kind: "fact",
      content: "An old explicit fact stays because confidence is high.",
      confidence: 0.9,
      now: NOW - REPOSITORY_MEMORY_STALE_AFTER_MS - 1,
    });

    expect(
      store.recall({ repositoryPath: REPOSITORY_P, query: "explicit", now: NOW }).map((m) => m.content),
    ).toEqual(["An old explicit fact stays because confidence is high."]);
    expect(
      store.recall({
        repositoryPath: REPOSITORY_P,
        query: "nobody confirmed",
        now: NOW,
      }),
    ).toHaveLength(0);
    expect(store.list({ repositoryPath: REPOSITORY_P })).toHaveLength(2);
  });

  test("the injected block never exceeds the cap even with 1,000 stored rows", () => {
    // Seed through SQL so the cap is checked against a large table without
    // paying per-row FTS MATCH + Jaccard from `remember()`.
    seedDistinctFacts({
      database,
      repositoryPath: REPOSITORY_P,
      count: 1_000,
      now: NOW,
    });
    expect(store.list({ repositoryPath: REPOSITORY_P })).toHaveLength(1_000);

    const recalled = store.recall({
      repositoryPath: REPOSITORY_P,
      query: "Fact number 999 lorem",
      now: NOW + 2_000,
    });
    expect(recalled.length).toBeLessThanOrEqual(
      REPOSITORY_MEMORY_INJECTION_MAX_ITEMS,
    );

    const part = buildRepositoryMemoryRetrievedContextPart({ memories: recalled });
    expect(part).not.toBeNull();
    expect(part!.content.length).toBeLessThanOrEqual(
      REPOSITORY_MEMORY_INJECTION_MAX_CHARS,
    );
    const itemLines = part!.content
      .split("\n")
      .filter((line) => line.startsWith("- ("));
    expect(itemLines.length).toBeLessThanOrEqual(
      REPOSITORY_MEMORY_INJECTION_MAX_ITEMS,
    );
    expect(
      itemLines.reduce((total, line) => total + line.length + 1, 0),
    ).toBeLessThanOrEqual(REPOSITORY_MEMORY_INJECTION_MAX_CHARS);
  });

  test("rejects empty and over-long content", () => {
    expect(() =>
      store.remember({
        repositoryPath: REPOSITORY_P,
        kind: "fact",
        content: "   ",
        confidence: 0.9,
      }),
    ).toThrow(/required/);
    expect(() =>
      store.remember({
        repositoryPath: REPOSITORY_P,
        kind: "fact",
        content: "x".repeat(281),
        confidence: 0.9,
      }),
    ).toThrow(/280/);
  });
});

describe("curated memory lifecycle", () => {
  function setup() {
    const database = new Database(":memory:");
    const store = new RepositoryMemoryStore(database);
    enableCollection(database);
    return { database, store };
  }

  test("candidates never enter recall, including matching and repeated extraction", () => {
    const { store } = setup();
    const args = { repositoryPath: REPOSITORY_P, kind: "gotcha" as const, content: "Terminal snapshots require stable slot keys.", confidence: 0.6, now: NOW };
    const first = store.remember(args)!;
    store.remember({ ...args, now: NOW + 1 });
    expect(store.list({ repositoryPath: REPOSITORY_P })).toHaveLength(1);
    expect(store.recall({ repositoryPath: REPOSITORY_P, query: "Terminal", now: NOW })).toEqual([]);
    const updated = store.update({ id: first.memory.id, repositoryPath: REPOSITORY_P, recallMode: "contextual", now: NOW + 2 })!;
    expect(updated.recallMode).toBe("contextual");
    expect(store.recall({ repositoryPath: REPOSITORY_P, query: "Terminal", now: NOW + 2 })).toHaveLength(1);
    store.remember({ ...args, now: NOW + 3 });
    expect(store.get(first.memory.id)?.lastConfirmedAt).toBe(NOW + 2);
    expect(store.get(first.memory.id)?.recallMode).toBe("contextual");
  });

  test("explicit curation promotes a candidate and unrelated requests do not receive it", () => {
    const { store } = setup();
    const args = { repositoryPath: REPOSITORY_P, kind: "decision" as const, content: "Composer shelves use derived theme colors.", now: NOW };
    const candidate = store.remember({ ...args, confidence: 0.6 })!;
    const curated = store.remember({ ...args, confidence: 0.9 })!;
    expect(curated.memory.id).toBe(candidate.memory.id);
    expect(curated.memory.recallMode).toBe("contextual");
    expect(store.recall({ repositoryPath: REPOSITORY_P, query: "database migrations", now: NOW })).toEqual([]);
    expect(store.recall({ repositoryPath: REPOSITORY_P, query: "composer", now: NOW })).toHaveLength(1);
    expect(store.recall({ repositoryPath: REPOSITORY_P, now: NOW })).toEqual([]);
  });

  test("core memory is small and survives unrelated queries; database also enforces its bound", () => {
    const { database, store } = setup();
    for (const content of ["Prefer durable decisions.", "Verify user corrections.", "Keep project context small."]) {
      store.remember({ repositoryPath: REPOSITORY_P, kind: "convention", content, confidence: 0.9, recallMode: "core", now: NOW });
    }
    expect(store.recall({ repositoryPath: REPOSITORY_P, query: "unrelated", now: NOW })).toHaveLength(3);
    const extra = store.remember({ repositoryPath: REPOSITORY_P, kind: "fact", content: "Database writes are serialized.", confidence: 0.9, now: NOW })!;
    expect(() => store.update({ id: extra.memory.id, repositoryPath: REPOSITORY_P, recallMode: "core" })).toThrow(/three|3/);
    expect(() => database.prepare("UPDATE repository_memories SET recall_mode = 'core' WHERE id = ?").run(extra.memory.id)).toThrow(/full/);
    expect(store.recall({ repositoryPath: REPOSITORY_P, limit: 1, now: NOW })).toHaveLength(1);
    expect(store.recall({ repositoryPath: REPOSITORY_P, limit: 0, now: NOW })).toEqual([]);
  });

  test("a rewrite preserves identity, changes retrieval, and refuses another project", () => {
    const { store } = setup();
    const first = store.remember({ repositoryPath: REPOSITORY_P, kind: "decision", content: "Default engine is alpha.", confidence: 0.9, now: NOW })!;
    expect(store.update({ id: first.memory.id, repositoryPath: REPOSITORY_Q, content: "Default engine is beta." })).toBeNull();
    const updated = store.update({ id: first.memory.id, repositoryPath: REPOSITORY_P, content: "Default engine is beta.", now: NOW + 1 })!;
    expect(updated.id).toBe(first.memory.id);
    expect(store.recall({ repositoryPath: REPOSITORY_P, query: "alpha", now: NOW + 1 })).toEqual([]);
    expect(store.recall({ repositoryPath: REPOSITORY_P, query: "beta", now: NOW + 1 })[0]?.content).toBe("Default engine is beta.");
    store.softDelete({ id: updated.id, now: NOW + 2 });
    expect(store.remember({ repositoryPath: REPOSITORY_P, kind: "decision", content: updated.content, confidence: 0.6, now: NOW + 3 })).toBeNull();
  });

  test("similar but opposite decisions are not silently confirmed as identical", () => {
    const { store } = setup();
    const args = { repositoryPath: REPOSITORY_P, kind: "decision" as const, confidence: 0.9, now: NOW };
    const yes = store.remember({ ...args, content: "Enable the renderer recovery switch for all new projects." })!;
    const no = store.remember({ ...args, content: "Disable the renderer recovery switch for all new projects." })!;
    expect(no.memory.id).not.toBe(yes.memory.id);
  });

  test("a 51st candidate replaces the least recently confirmed live candidate", () => {
    const { store } = setup();
    const args = { repositoryPath: REPOSITORY_P, kind: "fact" as const, confidence: 0.6 };
    const forgotten = store.remember({ ...args, content: "Cleared by the user.", now: NOW - 20 })!.memory;
    expect(store.settings.clear({ repositoryPath: REPOSITORY_P, scope: "candidates", now: NOW - 10 })).toBe(1);
    store.purgeForgotten({ now: NOW + REPOSITORY_MEMORY_RESTORE_WINDOW_MS });
    const fingerprint = store.get(forgotten.id);
    expect(fingerprint?.content).toMatch(/^stave-forgotten:sha256:/);
    const pendingUndo = store.remember({ ...args, content: "Recently forgotten.", now: NOW - 8, collectionRevision: 1, sourceCreatedAt: NOW - 9 })!.memory;
    store.softDelete({ id: pendingUndo.id, now: NOW - 6 });
    const tombstone = store.get(pendingUndo.id);
    const promoted = store.remember({ ...args, content: "Promoted knowledge.", confidence: 0.9, now: NOW - 12 })!.memory;
    const otherRepository = store.remember({ ...args, repositoryPath: REPOSITORY_Q, content: "Other repository.", now: NOW - 15 })!.memory;
    const current = { ...args, collectionRevision: 1, sourceCreatedAt: NOW };
    const candidates = Array.from({ length: 50 }, (_, index) => store.remember({
      ...current, content: `Candidate ${index}.`, now: NOW + index,
    })!.memory);
    const reconfirmed = store.remember({ ...current, content: candidates[0]!.content, now: NOW + 50 })!.memory;
    const newest = store.remember({ ...current, content: "Candidate 51.", now: NOW + 51 });

    expect(newest?.outcome).toBe("inserted");
    expect(store.get(candidates[1]!.id)).toBeNull();
    expect(store.get(reconfirmed.id)).toEqual(reconfirmed);
    expect(store.get(promoted.id)).toEqual(promoted);
    expect(store.get(otherRepository.id)).toEqual(otherRepository);
    expect(store.get(forgotten.id)).toEqual(fingerprint);
    expect(store.get(pendingUndo.id)).toEqual(tombstone);
    expect(store.remember({ ...current, content: forgotten.content, now: NOW + 52 })).toBeNull();
    expect(store.remember({ ...current, content: pendingUndo.content, now: NOW + 52 })).toBeNull();
    expect(store.list({ repositoryPath: REPOSITORY_P }).filter((row) => row.recallMode === "candidate")).toHaveLength(50);
    expect(store.recall({ repositoryPath: REPOSITORY_P, query: "candidate", now: NOW })).toEqual([]);
  });

  test("candidates over the limit after an undone forget are trimmed back to it", () => {
    const { store } = setup();
    const args = { repositoryPath: REPOSITORY_P, kind: "fact" as const, confidence: 0.6 };
    for (let index = 0; index < 50; index++) {
      store.remember({ ...args, content: `Candidate ${index}.`, now: NOW + index });
    }
    const live = () => store.list({ repositoryPath: REPOSITORY_P }).filter((row) => row.recallMode === "candidate");
    const has = (content: string) => live().some((row) => row.content === content);
    const forgotten = live().find((row) => row.content === "Candidate 10.")!;
    store.softDelete({ id: forgotten.id, now: NOW + 60 });
    expect(store.remember({ ...args, content: "Candidate 50.", now: NOW + 61 })?.outcome).toBe("inserted");
    expect(live()).toHaveLength(50);
    // Undo brings the forgotten row back beside the one stored meanwhile.
    expect(store.restore({ id: forgotten.id, repositoryPath: REPOSITORY_P, now: NOW + 62 })).not.toBeNull();
    expect(live()).toHaveLength(51);

    expect(store.remember({ ...args, content: "Candidate 51.", now: NOW + 63 })?.outcome).toBe("inserted");
    expect(live()).toHaveLength(50);
    expect(has("Candidate 0.")).toBe(false);
    expect(has("Candidate 1.")).toBe(false);
    expect(has("Candidate 2.")).toBe(true);
    expect(has("Candidate 10.")).toBe(true);
    expect(has("Candidate 51.")).toBe(true);
  });

  test("a failed eviction rolls back the incoming candidate", () => {
    const { database, store } = setup();
    const args = { repositoryPath: REPOSITORY_P, kind: "fact" as const, confidence: 0.6, now: NOW };
    for (let index = 0; index < 50; index++) {
      store.remember({ ...args, content: `Candidate ${index}.` });
    }
    const before = store.list({ repositoryPath: REPOSITORY_P });
    database.exec(`CREATE TRIGGER reject_eviction BEFORE DELETE ON repository_memories
      BEGIN SELECT RAISE(ABORT, 'Test eviction failure'); END;`);

    expect(() => store.remember({ ...args, content: "Incoming candidate." })).toThrow("Test eviction failure");
    expect(database.inTransaction).toBe(false);
    expect(store.list({ repositoryPath: REPOSITORY_P })).toEqual(before);
  });

  test("search pages are bounded, filterable and project-scoped", () => {
    const { store } = setup();
    for (let i = 0; i < 30; i++) store.remember({ repositoryPath: REPOSITORY_P, kind: "fact", content: `Terminal candidate ${i}.`, confidence: 0.6, now: NOW });
    store.remember({ repositoryPath: REPOSITORY_Q, kind: "fact", content: "Terminal private detail.", confidence: 0.9, now: NOW });
    const ids = new Set<string>();
    let offset: number | null = 0;
    do {
      const page = store.search({ repositoryPath: REPOSITORY_P, query: "Terminal", recallMode: "candidate", offset });
      expect(page.memories.length).toBeLessThanOrEqual(12);
      for (const memory of page.memories) {
        expect(memory.repositoryPath).toBe(REPOSITORY_P);
        expect(ids.has(memory.id)).toBe(false);
        ids.add(memory.id);
      }
      offset = page.nextOffset;
    } while (offset !== null);
    expect(ids.size).toBe(30);
    expect(store.search({ repositoryPath: REPOSITORY_P, query: "unmatched" }).memories).toEqual([]);
    expect(() => store.search({ repositoryPath: REPOSITORY_P, offset: -1 })).toThrow();
  });

  test("two-character Korean terms and literal underscores work without FTS", () => {
    const { database } = setup();
    const store = new RepositoryMemoryStore({
      get inTransaction() { return database.inTransaction; },
      exec(sql: string) { if (sql.includes("CREATE VIRTUAL TABLE")) throw new Error("FTS unavailable"); return database.exec(sql); },
      prepare(sql: string) { return database.prepare(sql); },
    });
    store.remember({ repositoryPath: REPOSITORY_P, kind: "convention", content: "모델 설정은 task_key로 연결한다.", confidence: 0.9, now: NOW });
    expect(store.recall({ repositoryPath: REPOSITORY_P, query: "모델", now: NOW })).toHaveLength(1);
    expect(store.recall({ repositoryPath: REPOSITORY_P, query: "task_key", now: NOW })).toHaveLength(1);
    expect(store.recall({ repositoryPath: REPOSITORY_P, query: "taskXkey", now: NOW })).toHaveLength(0);
  });

  test("legacy migration preserves rows and deletion, and reopening preserves curation", () => {
    const database = new Database(":memory:");
    database.exec(`CREATE TABLE repository_memories (
      id TEXT PRIMARY KEY, project_path TEXT NOT NULL, kind TEXT NOT NULL, content TEXT NOT NULL,
      source_task_id TEXT, source_turn_id TEXT, confidence REAL NOT NULL,
      created_at INTEGER NOT NULL, last_confirmed_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
    );`);
    const insert = database.prepare("INSERT INTO repository_memories VALUES (?, ?, 'fact', ?, NULL, NULL, ?, ?, ?, ?, ?)");
    insert.run("auto", REPOSITORY_P, "Automatic terminal fact.", 0.6, NOW, NOW, NOW, null);
    insert.run("explicit", REPOSITORY_P, "Explicit terminal fact.", 0.9, NOW, NOW, NOW, null);
    insert.run("deleted", REPOSITORY_P, "Forgotten terminal fact.", 0.9, NOW, NOW, NOW, NOW);
    const store = new RepositoryMemoryStore(database);
    expect(store.get("auto")?.recallMode).toBe("candidate");
    expect(store.get("explicit")?.recallMode).toBe("contextual");
    expect(store.get("deleted")?.deletedAt).toBe(NOW);
    expect(store.recall({ repositoryPath: REPOSITORY_P, query: "terminal", now: NOW }).map((m) => m.id)).toEqual(["explicit"]);
    store.update({ id: "auto", repositoryPath: REPOSITORY_P, recallMode: "core", now: NOW });
    expect(new RepositoryMemoryStore(database).get("auto")?.recallMode).toBe("core");
  });
});

describe("forget, restore and purge", () => {
  const CONTENT = "Terminal snapshots use shared slot keys.";

  function setup() {
    const database = new Database(":memory:");
    const store = new RepositoryMemoryStore(database);
    enableCollection(database);
    const memory = store.remember({
      repositoryPath: REPOSITORY_P,
      kind: "decision",
      content: CONTENT,
      confidence: 0.9,
      sourceTaskId: "task-a",
      sourceTurnId: "turn-a",
      now: NOW,
    })!.memory;
    return { database, store, memory };
  }

  test("restore brings a forgotten memory back exactly as it was, into the list and recall", () => {
    const { store, memory } = setup();
    expect(store.softDelete({ id: memory.id, now: NOW + 10 })).toBe(true);
    expect(store.list({ repositoryPath: REPOSITORY_P })).toEqual([]);
    expect(store.recall({ repositoryPath: REPOSITORY_P, query: "terminal", now: NOW + 10 })).toEqual([]);

    const restored = store.restore({ id: memory.id, repositoryPath: REPOSITORY_P, now: NOW + 20 });
    expect(restored).toEqual({ ...memory, deletedAt: null, updatedAt: NOW + 20 });
    expect(store.list({ repositoryPath: REPOSITORY_P }).map((item) => item.id)).toEqual([memory.id]);
    expect(store.recall({ repositoryPath: REPOSITORY_P, query: "terminal", now: NOW + 20 })[0]?.id).toBe(memory.id);
    // Recall still finds it through the FTS index the forget never touched.
    expect(store.index).toBe("fts5-trigram");
  });

  test("restore refuses another repository, a memory that is not forgotten, and an unknown id", () => {
    const { store, memory } = setup();
    expect(store.restore({ id: memory.id, repositoryPath: REPOSITORY_P, now: NOW + 1 })).toBeNull();
    store.softDelete({ id: memory.id, now: NOW + 1 });
    expect(store.restore({ id: memory.id, repositoryPath: REPOSITORY_Q, now: NOW + 2 })).toBeNull();
    expect(store.get(memory.id)?.deletedAt).toBe(NOW + 1);
    expect(store.restore({ id: "missing", repositoryPath: REPOSITORY_P, now: NOW + 2 })).toBeNull();
  });

  test("restore ends with the window; the purge then erases the text but still blocks re-extraction", () => {
    const { store, memory } = setup();
    store.softDelete({ id: memory.id, now: NOW });
    const expired = NOW + REPOSITORY_MEMORY_RESTORE_WINDOW_MS + 1;
    expect(store.restore({ id: memory.id, repositoryPath: REPOSITORY_P, now: expired })).toBeNull();

    expect(store.purgeForgotten({ now: expired })).toBe(1);
    expect(store.purgeForgotten({ now: expired })).toBe(0);
    const tombstone = store.get(memory.id)!;
    expect(tombstone.content).not.toContain("Terminal");
    expect(tombstone.content).toMatch(/^stave-forgotten:sha256:[0-9a-f]{64}$/);
    expect(tombstone).toMatchObject({ sourceTaskId: null, sourceTurnId: null, deletedAt: NOW, kind: "decision" });
    expect(store.search({ repositoryPath: REPOSITORY_P, query: "stave-forgotten" }).memories).toEqual([]);

    for (const confidence of [0.6, 0.9]) {
      expect(
        store.remember({
          repositoryPath: REPOSITORY_P,
          kind: "decision",
          content: `  ${CONTENT}  `,
          confidence,
          now: expired + 1,
        }),
      ).toBeNull();
    }
    // Only this kind is blocked: dedup has always been per kind.
    expect(
      store.remember({ repositoryPath: REPOSITORY_P, kind: "fact", content: CONTENT, confidence: 0.9, now: expired })?.outcome,
    ).toBe("inserted");
    expect(store.restore({ id: memory.id, repositoryPath: REPOSITORY_P, now: NOW + 1 })).toBeNull();
  });

  test("the purge leaves active rows and rows still inside the window alone", () => {
    const { store, memory } = setup();
    const recent = store.remember({ repositoryPath: REPOSITORY_P, kind: "fact", content: "Recently forgotten fact.", confidence: 0.9, now: NOW })!.memory;
    const active = store.remember({ repositoryPath: REPOSITORY_P, kind: "fact", content: "Active fact.", confidence: 0.9, now: NOW })!.memory;
    store.softDelete({ id: memory.id, now: NOW });
    const later = NOW + REPOSITORY_MEMORY_RESTORE_WINDOW_MS + 5;
    // Forgetting another memory purges the expired one on the way.
    store.softDelete({ id: recent.id, now: later });
    expect(store.get(memory.id)?.content).toMatch(/^stave-forgotten:/);
    expect(store.get(recent.id)?.content).toBe("Recently forgotten fact.");
    expect(store.get(active.id)?.content).toBe("Active fact.");
    expect(store.restore({ id: recent.id, repositoryPath: REPOSITORY_P, now: later + 1 })?.content).toBe("Recently forgotten fact.");
  });

  test("opening the store purges what expired while the app was closed", () => {
    const { database, memory } = setup();
    // Forgotten long before now (the store's own clock).
    database.prepare("UPDATE repository_memories SET deleted_at = ? WHERE id = ?")
      .run(Date.now() - REPOSITORY_MEMORY_RESTORE_WINDOW_MS - 60_000, memory.id);
    const reopened = new RepositoryMemoryStore(database);
    expect(reopened.get(memory.id)?.content).toMatch(/^stave-forgotten:/);
    expect(reopened.get(memory.id)?.sourceTaskId).toBeNull();
  });

  test("a restored core memory still counts against the core limit", () => {
    const { store } = setup();
    const pinned = store.remember({ repositoryPath: REPOSITORY_P, kind: "convention", content: "Pinned one.", confidence: 0.9, recallMode: "core", now: NOW })!.memory;
    store.softDelete({ id: pinned.id, now: NOW + 1 });
    for (const content of ["Pinned two.", "Pinned three.", "Pinned four."]) {
      store.remember({ repositoryPath: REPOSITORY_P, kind: "convention", content, confidence: 0.9, recallMode: "core", now: NOW + 2 });
    }
    expect(() => store.restore({ id: pinned.id, repositoryPath: REPOSITORY_P, now: NOW + 3 })).toThrow(/core/);
    expect(store.get(pinned.id)?.deletedAt).toBe(NOW + 1);
  });

  test("a forgotten memory never reaches the injected block, even from a stale read", () => {
    const { store, memory } = setup();
    const before = store.list({ repositoryPath: REPOSITORY_P });
    store.softDelete({ id: memory.id, now: NOW + 1 });
    expect(store.recall({ repositoryPath: REPOSITORY_P, query: "terminal snapshots", now: NOW + 1 })).toEqual([]);
    const stale = before.map((item) => ({ ...item, deletedAt: NOW + 1 }));
    expect(buildRepositoryMemoryRetrievedContextPart({ memories: stale })).toBeNull();
    expect(buildRepositoryMemoryRetrievedContextPart({ memories: before })?.content).toContain(CONTENT);
  });
});
