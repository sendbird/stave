import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createTarsRuntime, type TarsRuntimePorts } from "../electron/host-service/tars-runtime";
import { TarsProfileStore } from "../electron/persistence/tars-profile-store";
import { TarsStore } from "../electron/persistence/tars-store";
import { TarsConversationStore, TarsStorageBusyError } from "../electron/persistence/tars-conversation-store";
import { TarsConversationSettingsSchema } from "../src/lib/tars/conversation";
import { TARS_WAIT_FOLLOW_UP_MS } from "../src/lib/tars/events";
import { actTars } from "../electron/host-service/tars-control";

const NOW = "2026-11-09T00:00:00.000Z";
const input = (id: string, priority = 50) => ({ requestId: id, title: id, instruction: "Verify independent work.",
  acceptanceCriteria: ["Verified."], workspaceId: "source", repositoryPath: "/tmp/shared-repository",
  providerId: "codex" as const, model: null, maxTurns: 30, priority });
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; };
const flush = async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); };
function fixture(overrides: Partial<TarsRuntimePorts> = {}, db = new Database(":memory:")) {
  const store = new TarsStore(db), conversations = new TarsConversationStore(db);
  const starts: string[] = [];
  const ports: TarsRuntimePorts = { store, now: () => NOW, validateScope: async () => {},
    prepareWorkspace: async (row) => `workspace-${row.id}`, prepareTask: async () => {}, findRun: async () => null,
    startRun: async (row) => { starts.push(row.requestId); return `run-${row.id}`; },
    observe: async () => ({ state: "running", detail: null }), controlRun: async () => {},
    concurrencyLimit: () => conversations.getSettings()?.maxConcurrentResponsibilities ?? 0, ...overrides };
  const runtime = createTarsRuntime(ports);
  const tick = async () => { runtime.requestTick(); await runtime.drain(); };
  return { db, store, conversations, starts, ports, runtime, tick };
}

test("default admission starts 48 same-repository isolated tasks before any first start finishes, exactly once", async () => {
  const gate = deferred<string>();
  const admitted: string[] = [];
  const f = fixture({ startRun: async (row) => { admitted.push(row.id); await gate.promise; return `run-${row.id}`; } });
  for (let n = 0; n < 48; n++) f.store.create(input(`work-${n}`), NOW);
  f.runtime.requestTick(); await flush();
  expect(admitted).toHaveLength(48);
  expect(new Set(admitted).size).toBe(48);
  expect(f.store.snapshot().responsibilities.every((row) => row.state === "preparing")).toBe(true);
  f.runtime.requestTick(); await flush();
  expect(admitted).toHaveLength(48);
  gate.resolve("release"); await f.runtime.drain(); await f.tick();
  expect(f.store.snapshot().responsibilities.filter((row) => row.state === "running")).toHaveLength(48);
  expect(admitted).toHaveLength(48);
  f.runtime.stop(); f.db.close();
});

test("slow workspace preparation, scope denial and an unreadable run never hold unrelated slots", async () => {
  const gate = deferred<string>();
  const f = fixture({ prepareWorkspace: async (row) => row.requestId === "slow" ? gate.promise : `workspace-${row.id}`,
    validateScope: async (row) => { if (row.repositoryPath === "/tmp/denied") throw new Error("Scope denied"); } });
  f.store.create(input("slow", 100), NOW);
  const denied = f.store.create({ ...input("denied", 90), repositoryPath: "/tmp/denied" }, NOW);
  f.store.create(input("ready", 10), NOW);
  f.runtime.requestTick(); await flush();
  expect(f.starts).toEqual(["ready"]);
  expect(f.store.get(denied.id)?.state).toBe("blocked");
  // Even a new create is not behind slow Git preparation.
  await f.runtime.create(input("new")); await flush();
  expect(f.starts).toEqual(["ready", "new"]);
  gate.resolve("workspace-slow"); await f.runtime.drain();
  const observation = deferred<{ state: "completed"; detail: null }>();
  f.ports.observe = async (row) => row.requestId === "slow" ? observation.promise : { state: "running", detail: null };
  f.store.create(input("while-observing"), NOW); f.runtime.requestTick(); await flush();
  expect(f.starts).toContain("while-observing");
  observation.resolve({ state: "completed", detail: null }); await f.runtime.drain();
  f.runtime.stop(); f.db.close();
});

test("saved limits report observed capacity, change live, and absent or zero never restores a hidden cap", async () => {
  const f = fixture();
  const settings = { providerId: "codex", model: "gpt-6.1-sol", maxTurns: 30 };
  f.conversations.configure({ ...settings, maxConcurrentResponsibilities: 2 });
  for (let n = 0; n < 6; n++) f.store.create(input(`work-${n}`, 100 - n), NOW);
  await f.tick();
  expect(f.starts).toHaveLength(2);
  let queued = (await f.runtime.get()).responsibilities.filter((row) => row.state === "queued");
  expect(queued).toHaveLength(4);
  expect(queued.every((row) => row.queueWait?.code === "capacity" && row.queueWait.active === 2 && row.queueWait.limit === 2)).toBe(true);
  f.conversations.configure({ ...settings, maxConcurrentResponsibilities: 4 }); await f.tick();
  expect(f.starts).toHaveLength(4);
  queued = (await f.runtime.get()).responsibilities.filter((row) => row.state === "queued");
  expect(queued[0]?.queueWait).toEqual({ code: "capacity", scope: "global", active: 4, limit: 4 });
  f.conversations.configure({ ...settings, maxConcurrentResponsibilities: 0 }); await f.tick();
  expect(f.starts).toHaveLength(6);
  expect(TarsConversationSettingsSchema.safeParse({ ...settings, maxConcurrentResponsibilities: -1 }).success).toBe(false);
  expect(TarsConversationSettingsSchema.safeParse({ ...settings, maxConcurrentResponsibilities: 1.5 }).success).toBe(false);
  expect(TarsConversationSettingsSchema.parse({ ...settings, maxConcurrentResponsibilities: 1000 }).maxConcurrentResponsibilities).toBe(1000);
  f.runtime.stop(); f.db.close();
});

for (const outcome of ["completed", "cancelled", "blocked", "waiting"] as const) test(`${outcome} releases its slot and starts queued work without waiting for the next interval`, async () => {
  const f = fixture({ concurrencyLimit: () => 1 });
  f.store.create(input("first", 100), NOW); f.store.create(input("next", 10), NOW); await f.tick();
  // A blocked outcome here is an observed stopped run, not an unreadable result.
  // Existing blocked rows with a saved run retain capacity until its stop is observed again.
  f.ports.observe = async () => ({ state: outcome, detail: outcome === "blocked" ? "Run stopped" : null });
  await f.tick();
  expect(f.starts).toEqual(["first", "next"]);
  f.runtime.stop(); f.db.close();
});

test("a failed admission with no persisted run frees capacity; an unknown receipt retains only one reservation", async () => {
  const f = fixture({ concurrencyLimit: () => 2, startRun: async (row) => { if (row.requestId === "bad") throw new Error("Admission refused"); return `run-${row.id}`; } });
  const first = f.store.create(input("bad", 100), NOW);
  f.store.create(input("ready", 90), NOW); f.store.create(input("next", 10), NOW);
  await f.tick();
  expect(f.store.get(first.id)).toMatchObject({ state: "blocked", executionPending: false });
  expect(f.store.snapshot().responsibilities.filter((row) => row.state === "running")).toHaveLength(2);
  f.runtime.stop(); f.db.close();
});

test("a click cancelling one running task releases its slot while other tasks keep running", async () => {
  const f = fixture({ concurrencyLimit: () => 2 });
  for (let n = 0; n < 3; n++) f.store.create(input(`work-${n}`, 100 - n), NOW);
  await f.tick(); const first = f.store.snapshot().responsibilities[0]!;
  await actTars({ requestId: "cancel", responsibilityId: first.id, expectedRevision: first.revision, operation: "cancel", source: "click" },
    { conversations: f.conversations, runtime: f.runtime, now: () => NOW });
  await f.runtime.drain();
  expect(f.starts).toHaveLength(3);
  expect(f.store.get(first.id)?.state).toBe("cancelled");
  f.runtime.stop(); f.db.close();
});

test("unknown queue reasons and observed database contention are distinct and recover", async () => {
  let locked = true;
  const f = fixture({ validateScope: async () => { if (locked) throw new TarsStorageBusyError(); } });
  f.store.create(input("one"), NOW);
  expect((await f.runtime.get()).responsibilities[0]?.queueWait).toEqual({ code: "unknown" });
  await f.tick();
  expect((await f.runtime.get()).responsibilities[0]?.queueWait).toEqual({ code: "storageBusy" });
  locked = false; await f.tick();
  expect(f.starts).toEqual(["one"]);
  expect((await f.runtime.get()).responsibilities[0]?.queueWait).toBeUndefined();
  f.runtime.stop(); f.db.close();
});

test("reopened SQLite keeps the configured limit and reconciles lost receipts without a duplicate start", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tars-parallel-")), file = path.join(dir, "state.sqlite");
  try {
    const first = fixture({}, new Database(file));
    first.conversations.configure({ providerId: "codex", model: "gpt-6.1-sol", maxTurns: 30, maxConcurrentResponsibilities: 2 });
    const row = first.store.create(input("lost", 100), NOW);
    first.store.patch(row.id, row.revision, { state: "preparing", taskId: "lost-task", executionWorkspaceId: "lost-workspace", executionPending: true }, NOW);
    first.store.create(input("independent", 10), NOW); first.runtime.stop(); first.db.close();
    const f = fixture({ findRun: async (r) => r.id === row.id ? "persisted-run" : null }, new Database(file));
    await f.tick(); await f.tick();
    expect(f.store.get(row.id)).toMatchObject({ state: "running", agentRunId: "persisted-run", executionPending: false });
    expect(f.starts).toEqual(["independent"]);
    expect(f.conversations.getSettings()?.maxConcurrentResponsibilities).toBe(2);
    f.runtime.stop(); f.db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("unknown provider observation reserves one slot and does not block a second independent run", async () => {
  const f = fixture({ concurrencyLimit: () => 2, observe: async (row) => {
    if (row.requestId === "unknown") throw new Error("Account observation unavailable");
    return { state: "running", detail: null };
  } });
  const first = f.store.create(input("unknown", 100), NOW); await f.tick(); await f.tick();
  f.store.create(input("independent", 50), NOW); f.store.create(input("later", 10), NOW); await f.tick();
  expect(f.store.get(first.id)).toMatchObject({ state: "blocked", executionPending: true });
  expect(f.starts).toEqual(["unknown", "independent"]);
  expect((await f.runtime.get()).responsibilities.find((row) => row.requestId === "later")?.queueWait)
    .toEqual({ code: "capacity", scope: "global", active: 2, limit: 2 });
  f.runtime.stop(); f.db.close();
});

for (const state of ["waiting", "running"] as const) test(`an unchanged observation of ${state} work saved without an execution reservation leaves the row and its follow-up as they were`, async () => {
  // First observation after an upgrade, already past the quiet wait the row was saved with.
  const later = new Date(Date.parse(NOW) + TARS_WAIT_FOLLOW_UP_MS + 60_000).toISOString();
  const detail = state === "waiting" ? { detail: "Waiting for your answer.", detailCode: "waitingForUser" as const } : { detail: null };
  const f = fixture({ now: () => later, observe: async () => ({ state, ...detail }) });
  const created = f.store.create(input("legacy"), NOW);
  const saved = f.store.patch(created.id, created.revision, { state, taskId: "legacy-task", executionWorkspaceId: "legacy-workspace",
    agentRunId: "legacy-run", ...detail }, NOW);
  // Rows saved before the scheduler kept this field have no value for it at all.
  expect(Object.hasOwn(saved, "executionPending")).toBe(false);
  await f.tick(); await f.tick();
  expect(f.store.get(saved.id)).toEqual(saved);
  const expired = f.store.events.listRecent().filter((event) => event.kind === "waitExpired");
  expect(expired.map((event) => [event.responsibilityId, event.episode])).toEqual(state === "waiting" ? [[saved.id, String(saved.revision)]] : []);
  f.runtime.stop(); f.db.close();
});

test("a blocked run saved without the field keeps its uncertain reservation until one observation settles it, and only once", async () => {
  const f = fixture({ concurrencyLimit: () => 1, observe: async () => ({ state: "blocked", detail: "Run stopped" }) });
  const created = f.store.create(input("legacy", 100), NOW);
  const saved = f.store.patch(created.id, created.revision, { state: "blocked", detail: "Run stopped", taskId: "legacy-task",
    executionWorkspaceId: "legacy-workspace", agentRunId: "legacy-run" }, NOW);
  f.store.create(input("next", 10), NOW);
  await f.tick();
  expect(f.store.get(saved.id)).toMatchObject({ revision: saved.revision + 1, executionPending: false });
  expect(f.starts).toEqual(["next"]);
  await f.tick();
  expect(f.store.get(saved.id)?.revision).toBe(saved.revision + 1);
  f.runtime.stop(); f.db.close();
});

for (const step of ["workspace", "run"] as const) test(`start now under a full limit survives a restart at ${step} creation and a storage-busy retry, starting its run once`, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tars-start-now-")), file = path.join(dir, "state.sqlite");
  const runs = new Map<string, string>(), created: string[] = [];
  const hangs = (at: typeof step, hang: boolean, requestId: string) => hang && step === at && requestId === "chosen";
  const execution = (hang: boolean): Partial<TarsRuntimePorts> => ({
    findRun: async (row) => runs.get(row.taskId!) ?? null,
    prepareWorkspace: async (row) => hangs("workspace", hang, row.requestId) ? new Promise<string>(() => {}) : `workspace-${row.id}`,
    startRun: async (row) => {
      created.push(row.requestId); runs.set(row.taskId!, `run-${row.id}`);
      // The run exists, but its acknowledgement is lost with the process.
      return hangs("run", hang, row.requestId) ? new Promise<string>(() => {}) : `run-${row.id}`;
    },
  });
  try {
    const first = fixture(execution(true), new Database(file));
    first.conversations.configure({ providerId: "codex", model: "gpt-6.1-sol", maxTurns: 30, maxConcurrentResponsibilities: 1 });
    first.store.create(input("running", 90), NOW); await first.tick();
    const chosen = first.store.create(input("chosen", 10), NOW);
    first.store.create(input("other", 50), NOW); await first.tick();
    expect((await first.runtime.get()).responsibilities.find((row) => row.id === chosen.id)?.queueWait).toEqual({ code: "capacity", scope: "global", active: 1, limit: 1 });
    expect((await actTars({ requestId: "start-now", responsibilityId: chosen.id, expectedRevision: first.store.get(chosen.id)!.revision,
      operation: "startNow", source: "click" }, { conversations: first.conversations, runtime: first.runtime, now: () => NOW })).record).toMatchObject({ status: "applied" });
    await flush();
    // The host stops while the started work prepares.
    first.runtime.stop(); first.db.close();
    let busy = true;
    const busyOnce = (requestId: string) => { if (requestId === "chosen" && busy) { busy = false; throw new TarsStorageBusyError(); } };
    const f = fixture({ ...execution(false), validateScope: async (row) => busyOnce(row.requestId),
      findRun: async (row) => { busyOnce(row.requestId); return runs.get(row.taskId!) ?? null; } }, new Database(file));
    await f.tick();
    // The lock wait changed nothing: the started work keeps its reservation instead of queueing behind the limit.
    expect(busy).toBe(false);
    expect(f.store.get(chosen.id)).toMatchObject({ state: "preparing", agentRunId: null });
    await f.tick();
    expect(f.store.get(chosen.id)).toMatchObject({ state: "running", agentRunId: `run-${chosen.id}`, executionPending: false });
    expect(created).toEqual(["running", "chosen"]);
    // Only the chosen work bypassed the limit; the rest of the queue still follows it.
    expect((await f.runtime.get()).responsibilities.find((row) => row.requestId === "other"))
      .toMatchObject({ state: "queued", queueWait: { code: "capacity", scope: "global", active: 2, limit: 1 } });
    f.runtime.stop(); f.db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a slow saved control holds only its work across the recovery batch boundary", async () => {
  const gate = deferred<void>();
  const calls: string[] = [], seen: string[] = [];
  const f = fixture({
    controlRun: async row => { calls.push(row.requestId); if (row.requestId === "held-0") await gate.promise; },
    observe: async row => { seen.push(row.requestId); return { state: "running", detail: null }; },
  });
  f.ports.controls = f.conversations;
  try {
    for (let i = 0; i < 35; i++) {
      const item = f.store.create(input(`held-${i}`), NOW);
      const row = f.store.patch(item.id, item.revision, { state: "running", taskId: `task-${i}`, agentRunId: `run-${i}`, executionWorkspaceId: `ws-${i}` }, NOW);
      f.conversations.recordAction({ requestId: `pause-${i}`, responsibilityId: row.id, expectedRevision: row.revision, source: "click", operation: "pause" }, NOW);
    }
    const active = f.store.create(input("active"), NOW);
    f.store.patch(active.id, active.revision, { state: "running", taskId: "free", agentRunId: "free", executionWorkspaceId: "free" }, NOW);
    f.store.create(input("next"), NOW);
    f.runtime.requestTick();
    await flush();
    expect(seen).toContain("active");
    expect(seen.some(id => id.startsWith("held-"))).toBe(false);
    expect(f.starts).toEqual(["next"]);
    expect(f.conversations.getAction("pause-34")?.status).toBe("applied");
    expect(f.conversations.getAction("pause-0")?.status).toBe("pending");
    gate.resolve();
    await f.runtime.drain();
    expect(calls.length).toBe(35);
    expect(new Set(calls).size).toBe(35);
  } finally { gate.resolve(); await f.runtime.drain(); f.runtime.stop(); f.db.close(); }
});

test("queue capacity reads limits once per profile and pass, with fresh settings on the next read", async () => {
  let globalReads = 0, profileReads = 0, limit = 2;
  const f = fixture({ concurrencyLimit: () => { globalReads++; return limit; }, profileLimit: () => { profileReads++; return 4; } });
  try {
    for (let i = 0; i < 80; i++) f.store.create(input(`job-${i}`), NOW);
    await f.tick();
    expect(f.starts.length).toBe(2);
    expect([globalReads, profileReads]).toEqual([1, 1]);
    globalReads = profileReads = 0;
    const snapshot = await f.runtime.get();
    expect(snapshot.responsibilities.filter(row => row.queueWait?.code === "capacity")).toHaveLength(78);
    expect([globalReads, profileReads]).toEqual([1, 1]);
    limit = 3;
    await f.tick();
    expect(f.starts.length).toBe(3);
  } finally { f.runtime.stop(); f.db.close(); }
});

test("after SQLite reopen a slow stop precedes later clicks and delivery only on its own work", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "tars-recover-"));
  const file = path.join(directory, "controls.sqlite");
  const gate = deferred<void>();
  const sent: string[] = [], calls: string[] = [];
  const original = fixture({}, new Database(file));
  for (const id of ["stopping", "other"]) {
    const item = original.store.create(input(id), NOW);
    const row = original.store.patch(item.id, item.revision, { state: "running", agentRunId: id,
      taskId: `task-${id}`, executionWorkspaceId: `workspace-${id}` }, NOW);
    const control = { responsibilityId: row.id, expectedRevision: row.revision, source: "click" as const };
    original.conversations.recordAction({ ...control, requestId: id, operation: "message", input: { text: id } }, NOW);
    original.conversations.applyAction(id, () => {}, NOW, undefined, { agentRunId: id });
    if (id === "stopping") {
      original.conversations.recordAction({ ...control, requestId: "first", operation: "cancel" }, NOW);
      original.conversations.recordAction({ ...control, requestId: "later", operation: "pause" }, NOW);
    }
  }
  original.runtime.stop();
  original.db.close();
  const f = fixture({
    controlRun: async (_row, operation) => { calls.push(operation); await gate.promise; },
    deliverMessage: async (_row, text) => { sent.push(text); return "sent"; },
    hasUserTurn: id => sent.includes(id),
  }, new Database(file));
  f.ports.controls = f.ports.messages = f.conversations;
  try {
    f.runtime.requestTick();
    await flush();
    expect(sent).toEqual(["other"]);
    expect(f.conversations.getAction("other")?.delivery?.status).toBe("delivered");
    expect(f.conversations.getAction("later")?.status).toBe("pending");
    gate.resolve();
    await f.runtime.drain();
    expect(calls).toEqual(["cancel"]);
    expect(f.conversations.getAction("first")?.status).toBe("applied");
    expect(f.conversations.getAction("later")?.status).toBe("rejected");
    expect(f.conversations.getAction("stopping")?.delivery?.status).toBe("cancelled");
    expect(sent).toEqual(["other"]);
  } finally {
    gate.resolve(); await f.runtime.drain(); f.runtime.stop(); f.db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a dependent work waits through restart, completion review and failure without consuming a slot or allowing Start now", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "tars-order-"));
  const file = path.join(directory, "controls.sqlite");
  const first = fixture({}, new Database(file));
  const parent = first.store.create({ ...input("first"), completionGoal: "confirmation" }, NOW);
  first.store.patch(parent.id, parent.revision, { state: "blocked", executionPending: false }, NOW);
  const second = first.store.create({ ...input("second", 100), afterWorkId: parent.id }, NOW);
  first.store.create(input("independent", 10), NOW);
  first.runtime.stop();
  first.db.close();
  const f = fixture({ concurrencyLimit: () => 1 }, new Database(file));
  const wait = async () => (await f.runtime.get()).responsibilities.find(row => row.id === second.id)?.queueWait;
  try {
    await f.tick();
    expect(f.starts).toEqual(["independent"]);
    expect(await wait()).toMatchObject({ code: "prerequisite", title: "first" });
    const forced = await actTars({ operation: "startNow", requestId: "force", source: "click", responsibilityId: second.id,
      expectedRevision: second.revision }, { conversations: f.conversations, runtime: f.runtime, now: () => NOW });
    expect(forced.record).toMatchObject({ status: "rejected", reason: "prerequisitePending" });
    const patch = (state: "resultReady" | "completed") => f.store.patch(parent.id, f.store.get(parent.id)!.revision,
      { state, ...(state === "completed" ? { completionConfirmedAt: NOW } : {}) }, NOW);
    patch("resultReady");
    f.ports.concurrencyLimit = () => 0;
    await f.tick();
    expect(f.store.get(second.id)?.taskId).toBeNull();
    patch("completed");
    await f.tick();
    await f.tick();
    expect(f.starts).toEqual(["independent", "second"]);
  } finally { f.runtime.stop(); f.db.close(); rmSync(directory, { recursive: true, force: true }); }
});

test.each(["cancelled", "blocked", "paused", "takenOver"] as const)("a %s prerequisite never starts queued dependent work", async state => {
  const f = fixture();
  try {
    const parent = f.store.create(input("first"), NOW);
    f.store.patch(parent.id, parent.revision, { state, executionPending: false }, NOW);
    const child = f.store.create({ ...input("later"), afterWorkId: parent.id }, NOW);
    f.store.patch(child.id, child.revision, { priority: 100 }, NOW);
    await f.tick();
    await f.tick();
    const waiting = (await f.runtime.get()).responsibilities.find(item => item.id === child.id)!;
    expect(waiting).toMatchObject({ state: "queued", taskId: null, executionWorkspaceId: null,
      queueWait: { code: "prerequisite", title: "first", state } });
    expect(f.starts).toEqual([]);
  } finally { f.runtime.stop(); f.db.close(); }
});

function completedParent(store: TarsStore) {
  const created = store.create({ ...input("first"), completionGoal: "confirmation" }, NOW);
  const reviewed = store.patch(created.id, created.revision, { state: "resultReady", taskId: "task-first",
    agentRunId: "run-first", executionWorkspaceId: "work-first", executionPending: false }, NOW);
  return store.patch(created.id, reviewed.revision, { state: "completed", completionConfirmedAt: NOW }, NOW);
}

test("a new turn on a prerequisite during scope validation holds the child before any task or workspace is created", async () => {
  const gate = deferred<void>();
  const entered = deferred<void>();
  const f = fixture({ validateScope: async () => { entered.resolve(); await gate.promise; } });
  try {
    const parent = completedParent(f.store);
    const child = f.store.create({ ...input("second"), afterWorkId: parent.id }, NOW);
    const tick = f.tick();
    await entered.promise;
    f.ports.followTaskRun = row => row.agentRunId === "run-first" ? "new-user-run" : null;
    gate.resolve();
    await tick;
    expect(f.store.get(child.id)).toMatchObject({ state: "queued", taskId: null, executionWorkspaceId: null });
    await f.tick();
    expect(f.store.get(parent.id)?.agentRunId).toBe("new-user-run");
    expect(f.starts).toEqual([]);
  } finally { gate.resolve(); f.runtime.stop(); f.db.close(); }
});

test("an unsent follow-up on a completed prerequisite keeps its dependent queued", async () => {
  const f = fixture();
  try {
    const parent = completedParent(f.store);
    const child = f.store.create({ ...input("second"), afterWorkId: parent.id }, NOW);
    f.ports.messages = f.conversations;
    f.conversations.recordAction({ responsibilityId: parent.id, expectedRevision: parent.revision, source: "click",
      requestId: "follow", operation: "message", input: { text: "One correction" } }, NOW);
    f.conversations.applyAction("follow", () => {}, NOW, undefined, { agentRunId: parent.agentRunId! });
    await f.tick();
    expect(f.store.get(child.id)?.taskId).toBeNull();
    expect(f.starts).toEqual([]);
    f.conversations.cancelOpenDeliveries(parent.id, "ended", "Cancelled", NOW);
    await f.tick();
    expect(f.starts).toEqual(["second"]);
  } finally { f.runtime.stop(); f.db.close(); }
});

test("all parents must complete, a cancelled dependency takes priority and queued children consume no slot", async () => {
  const f = fixture({ concurrencyLimit: () => 1 });
  try {
    const parents = ["first", "second"].map(id => {
      const row = f.store.create(input(id), NOW);
      return f.store.patch(row.id, row.revision, { state: "paused" }, NOW);
    });
    const child = f.store.create({ ...input("child", 100), prerequisites: parents.map(p => ({ workId: p.id })) }, NOW);
    const waiting = async () => (await f.runtime.get()).responsibilities.find(r => r.id === child.id)?.queueWait;
    f.store.create(input("independent"), NOW);
    await f.tick();
    expect(f.starts).toEqual(["independent"]);
    expect(await waiting()).toMatchObject({ code: "prerequisite", title: "first", others: [{ title: "second" }] });
    f.store.patch(parents[1]!.id, parents[1]!.revision, { state: "cancelled" }, NOW);
    await f.tick();
    expect(await waiting()).toMatchObject({ code: "prerequisite", title: "second", state: "cancelled" });
    expect(f.store.get(child.id)?.taskId).toBeNull();
  } finally { f.runtime.stop(); f.db.close(); }
});

function fileParent(f: ReturnType<typeof fixture>, title: string) {
  const created = f.store.create({ ...input(title), completionGoal: "pullRequest" }, NOW);
  const agentRunId = "run-" + title;
  return f.store.patch(created.id, created.revision, { state: "completed", executionPending: false,
    agentRunId, taskId: "task-" + title, executionWorkspaceId: "work-" + title,
    publication: { agentRunId, state: "opened", failedStep: null, commit: "a".repeat(40), branch: title, base: "main",
      commitMessage: title, title, url: "https://github.com/example/repo/pull/7", number: 7, error: null, reason: null, updatedAt: NOW } }, NOW);
}

function markMerged(f: ReturnType<typeof fixture>, parent: ReturnType<typeof fileParent>) {
  return f.store.patch(parent.id, parent.revision, { publication: { ...parent.publication!,
    watch: { startedAt: NOW, nextAt: NOW, polls: 1, stopped: "merged", fixRounds: 0 } } }, NOW);
}

test("only after every merge does a child reserve and persist its verified checkout", async () => {
  const commit = "b".repeat(40);
  const observed: string[] = [];
  const f = fixture({ resolveMergedBase: async (_row, files) => { observed.push(...files.map(file => file.title)); return commit; },
    prepareWorkspace: async row => {
      expect(f.store.get(row.id)?.mergedBase?.commit).toBe(commit);
      return "child-worktree";
    } });
  try {
    const a = fileParent(f, "a"), b = fileParent(f, "b");
    const child = f.store.create({ ...input("child"), prerequisites: [a, b].map(p => ({ workId: p.id, needsFiles: true })) }, NOW);
    markMerged(f, a);
    await f.tick();
    const waiting = (await f.runtime.get()).responsibilities.find(row => row.id === child.id)!;
    expect(waiting).toMatchObject({ state: "queued", taskId: null, queueWait: { code: "prerequisite", title: "b", merge: "waiting" } });
    expect(observed).toEqual([]);
    const forced = await actTars({ operation: "startNow", requestId: "force", source: "click", responsibilityId: child.id,
      expectedRevision: child.revision }, { conversations: f.conversations, runtime: f.runtime, now: () => NOW });
    expect(forced.record).toMatchObject({ status: "rejected", reason: "prerequisitePending" });
    markMerged(f, b);
    await f.tick();
    await f.tick();
    expect(observed).toEqual(["a", "b"]);
    expect(f.starts).toEqual(["child"]);
  } finally { f.runtime.stop(); f.db.close(); }
});

test("a new parent turn during merge verification blocks workspace creation", async () => {
  const gate = deferred<string>(), entered = deferred<void>();
  const f = fixture({ resolveMergedBase: async () => { entered.resolve(); return gate.promise; } });
  try {
    const parent = markMerged(f, fileParent(f, "first"));
    const child = f.store.create({ ...input("child"), prerequisites: [{ workId: parent.id, needsFiles: true }] }, NOW);
    const tick = f.tick();
    await entered.promise;
    f.store.patch(parent.id, parent.revision, { state: "running" }, NOW);
    gate.resolve("b".repeat(40));
    await tick;
    expect(f.starts).toEqual([]);
    expect(f.store.get(child.id)).toMatchObject({ executionWorkspaceId: null, detailCode: "mergedBaseUnavailable" });
  } finally { gate.resolve("b".repeat(40)); f.runtime.stop(); f.db.close(); }
});

test("a PR access failure stays actionable and cannot start the consumer", async () => {
  const f = fixture();
  try {
    const parent = fileParent(f, "first");
    f.store.patch(parent.id, parent.revision, { publication: { ...parent.publication!,
      watch: { startedAt: NOW, nextAt: NOW, polls: 1, stopped: "unavailable", mergeReadFailures: 4, fixRounds: 0 } } }, NOW);
    const child = f.store.create({ ...input("child"), prerequisites: [{ workId: parent.id, needsFiles: true }] }, NOW);
    await f.tick();
    expect(f.starts).toEqual([]);
    const waiting = (await f.runtime.get()).responsibilities.find(row => row.id === child.id)!;
    expect(waiting.queueWait).toMatchObject({ code: "prerequisite", merge: "unconfirmed", pullRequest: parent.publication!.url });
  } finally { f.runtime.stop(); f.db.close(); }
});

test("an unverifiable base blocks before allocating the task and never falls back to the source branch", async () => {
  const f = fixture({ resolveMergedBase: async () => { throw new Error("unavailable"); } });
  try {
    const parent = markMerged(f, fileParent(f, "first"));
    const child = f.store.create({ ...input("child"), prerequisites: [{ workId: parent.id, needsFiles: true }] }, NOW);
    await f.tick();
    await f.tick();
    expect(f.starts).toEqual([]);
    expect(f.store.get(child.id)).toMatchObject({ state: "blocked", taskId: null, executionWorkspaceId: null, detailCode: "mergedBaseUnavailable" });
  } finally { f.runtime.stop(); f.db.close(); }
});

test("a restart after a lost workspace acknowledgement revalidates the saved base and starts exactly once", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tars-merge-"));
  const file = path.join(dir, "store.sqlite");
  const commit = "b".repeat(40);
  const observed: (string | undefined)[] = [];
  try {
    const first = fixture({ resolveMergedBase: async () => commit,
      prepareWorkspace: async () => { throw new TarsStorageBusyError(); } }, new Database(file));
    try {
      const parent = markMerged(first, fileParent(first, "first"));
      const child = first.store.create({ ...input("child"), prerequisites: [{ workId: parent.id, needsFiles: true }] }, NOW);
      await first.tick();
      expect(first.store.get(child.id)).toMatchObject({ state: "preparing", executionWorkspaceId: null, mergedBase: { branch: "main", commit } });
    } finally { first.runtime.stop(); first.db.close(); }
    const restored = fixture({
      resolveMergedBase: async row => { observed.push(row.mergedBase?.commit); return row.mergedBase?.commit ?? "c".repeat(40); },
      prepareWorkspace: async row => { observed.push(row.mergedBase?.commit); return "restored"; },
    }, new Database(file));
    try {
      await restored.tick();
      await restored.tick();
      expect(observed).toEqual([commit, commit]);
      expect(restored.starts).toEqual(["child"]);
    } finally { restored.runtime.stop(); restored.db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the same-title prerequisite that needs publication comes first, with exact links and satisfied work", async () => {
  const f = fixture();
  try {
    const ready = completedParent(f.store);
    const other = f.store.create({ ...input("paused"), title: "first" }, NOW);
    f.store.patch(other.id, other.revision, { state: "paused" }, NOW);
    const done = markMerged(f, fileParent(f, "published"));
    const child = f.store.create({ ...input("child"), prerequisites: [
      { workId: other.id }, { workId: ready.id, needsFiles: true }, { workId: done.id, needsFiles: true },
    ] }, NOW);
    await f.tick();
    const waiting = (await f.runtime.get()).responsibilities.find(row => row.id === child.id)!;
    expect(waiting.queueWait).toMatchObject({ code: "prerequisite", workId: ready.id, title: "first", merge: "unpublished",
      others: [{ workId: other.id, state: "paused" }], satisfied: [{ workId: done.id, title: "published", merged: true }] });
    expect(f.starts).toEqual([]);
  } finally { f.runtime.stop(); f.db.close(); }
});

test("a missing or foreign prerequisite never exposes a card target or its publication", async () => {
  const f = fixture();
  try {
    const parent = fileParent(f, "private");
    const profile = new TarsProfileStore(f.db).create({ requestId: "other", name: "Other" }, NOW);
    const child = f.store.create({ ...input("child"), profileId: profile.id, prerequisites: [
      { workId: parent.id, needsFiles: true }, { workId: "missing" },
    ] }, NOW);
    const waiting = (await f.runtime.get()).responsibilities.find(row => row.id === child.id)!;
    expect(waiting.queueWait).toEqual({ code: "prerequisite", title: null, state: null, others: [{ title: null, state: null }] });
  } finally { f.runtime.stop(); f.db.close(); }
});

for (const route of ["snapshot", "startNow"] as const) {
  test(`a saved parent control keeps its dependent waiting before recovery: ${route}`, async () => {
    const f = fixture();
    try {
      f.ports.controls = f.conversations;
      const parent = completedParent(f.store);
      const child = f.store.create({ ...input("second"), afterWorkId: parent.id }, NOW);
      f.conversations.recordAction({ requestId: "correction", responsibilityId: parent.id,
        expectedRevision: parent.revision, source: "click", operation: "message", input: { text: "Fix the total" } }, NOW);
      if (route === "snapshot") {
        const row = (await f.runtime.get()).responsibilities.find(row => row.id === child.id);
        expect(row?.queueWait).toMatchObject({ code: "prerequisite", workId: parent.id, state: "completed" });
      } else {
        const forced = await actTars({ operation: "startNow", requestId: "force", source: "click", responsibilityId: child.id,
          expectedRevision: child.revision }, { conversations: f.conversations, runtime: f.runtime, now: () => NOW });
        expect(forced.record).toMatchObject({ status: "rejected", reason: "prerequisitePending" });
      }
      expect(f.store.get(child.id)?.taskId).toBeNull();
      expect(f.starts).toEqual([]);
      f.conversations.rejectAction("correction", "stale", "Superseded", NOW);
      await f.tick();
      expect(f.starts).toEqual(["second"]);
    } finally { f.runtime.stop(); f.db.close(); }
  });
}

test("a control saved during workspace creation restores the wait and reuses the checkout", async () => {
  const entered = deferred<void>(), gate = deferred<string>();
  let creations = 0;
  const f = fixture({ prepareWorkspace: async () => { ++creations; entered.resolve(); return gate.promise; } });
  try {
    f.ports.controls = f.conversations;
    const parent = completedParent(f.store);
    const child = f.store.create({ ...input("second"), afterWorkId: parent.id }, NOW);
    const tick = f.tick();
    await entered.promise;
    f.conversations.recordAction({ requestId: "correction", responsibilityId: parent.id,
      expectedRevision: parent.revision, source: "click", operation: "message", input: { text: "Fix the total" } }, NOW);
    gate.resolve("prepared");
    await tick;
    expect(f.starts).toEqual([]);
    expect(f.store.get(child.id)).toMatchObject({ state: "queued", executionWorkspaceId: "prepared", executionPending: false });
    expect(f.store.get(child.id)?.detailCode ?? null).toBeNull();
    expect((await f.runtime.get()).responsibilities.find(row => row.id === child.id)?.queueWait)
      .toMatchObject({ code: "prerequisite", workId: parent.id });
    f.conversations.rejectAction("correction", "stale", "Superseded", NOW);
    await f.tick();
    expect(f.starts).toEqual(["second"]);
    expect(creations).toBe(1);
  } finally { gate.resolve("prepared"); f.runtime.stop(); f.db.close(); }
});
