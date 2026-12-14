import { expect, test } from "bun:test";
import path from "node:path";

/** Runs the IPC module in its own process, so its Electron mocks never reach another test file. */
function run(body: string) {
  const source = `
    import { mock } from "bun:test";
    import { Database } from "bun:sqlite";
    import { TarsConversationStore } from "./electron/persistence/tars-conversation-store";
    import { TarsProfileStore } from "./electron/persistence/tars-profile-store";
    import { TarsStore } from "./electron/persistence/tars-store";
    const database = new Database(":memory:");
    const store = { tars: new TarsStore(database), tarsConversations: new TarsConversationStore(database), tarsProfiles: new TarsProfileStore(database),
      loadRepositoryRegistry: () => [{ repositoryPath: "/tmp/project", workspaces: [{ id: "source" }] }] };
    const handlers = new Map(); const host = []; const service = []; const sent = [];
    mock.module("electron", () => ({ webContents: { getAllWebContents: () => [{ isDestroyed: () => false, send: (...args) => sent.push(args) }] },
      ipcMain: { handle: (key, callback) => handlers.set(key, callback) } }));
    mock.module("./electron/main/state", () => ({ ensurePersistenceReady: async () => store }));
    mock.module("./electron/main/host-service-client", () => ({ onHostServiceEvent: () => () => {}, invokeHostService: async (...args) => { host.push(args); return { ok: true }; } }));
    const record = (name) => (...args) => { service.push([name, ...args]); return name === "getDraft" ? null : { id: "stored" }; };
    mock.module("./electron/main/tars-conversation-instance", () => ({ getTarsConversationService: async () => ({
      sendMessage: record("sendMessage"), getConversation: record("getConversation"), getDraft: record("getDraft"), saveDraft: record("saveDraft"),
      clear: record("clear"), getAway: record("getAway"), answerDecision: record("answerDecision") }) }));
    const { registerTarsHandlers } = await import("./electron/main/ipc/tars"); registerTarsHandlers();
    const call = (channel, ...args) => handlers.get(channel)(null, ...args);
    const refused = async (channel, ...args) => { try { await call(channel, ...args); return null; } catch (error) { return String(error?.message ?? error); } };
    const work = (requestId, profileId) => store.tars.create({ requestId, title: requestId, instruction: "Verify.", acceptanceCriteria: ["Verified"],
      workspaceId: "source", repositoryPath: "/tmp/project", providerId: "codex", ...(profileId ? { profileId } : {}) }, "2026-11-20T00:00:00.000Z");
    ${body}
  `;
  const result = Bun.spawnSync({ cmd: [process.execPath, "--eval", source], cwd: path.join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe" });
  expect(result.exitCode, result.stderr.toString()).toBe(0);
  return JSON.parse(result.stdout.toString().trim().split("\n").at(-1)!);
}

test("profile IPC creates, lists, changes, orders, archives and restores, and validates every input before the store", () => {
  const output = run(`
    const created = await call("tars:profiles:create", { requestId: "create-1", name: "Bug fixer", purpose: "Fixes reported bugs.", repositoryScope: ["/tmp/project"] });
    const again = await call("tars:profiles:create", { requestId: "create-1", name: "Bug fixer", purpose: "Fixes reported bugs.", repositoryScope: ["/tmp/project"] });
    const id = created.profile.id;
    const taken = await call("tars:profiles:create", { requestId: "create-2", name: "bug fixer" });
    const unknown = await call("tars:profiles:create", { requestId: "create-3", name: "Elsewhere", repositoryScope: ["/tmp/unregistered"] });
    const updated = await call("tars:profiles:update", { id, maxConcurrentWork: 4, autonomy: "careful" });
    const order = (await call("tars:profiles:reorder", { ids: [id, "default"] })).map((profile) => profile.name);
    const row = work("unfinished", id);
    const blocked = await call("tars:profiles:archive", { id });
    store.tars.patch(row.id, row.revision, { state: "cancelled" }, "2026-11-20T00:00:00.000Z");
    const archived = await call("tars:profiles:archive", { id });
    const active = (await call("tars:profiles:list", {})).map((profile) => profile.name);
    const all = (await call("tars:profiles:list", { includeArchived: true })).map((profile) => profile.name);
    const restored = await call("tars:profiles:restore", { id });
    const defaultArchive = await call("tars:profiles:archive", { id: "default" });
    let denied = 0;
    const invalid = [
      ["tars:profiles:create", { name: "No request id" }],
      ["tars:profiles:create", { requestId: "x", name: "" }],
      ["tars:profiles:create", { requestId: "x", name: "n".repeat(41) }],
      ["tars:profiles:create", { requestId: "x", name: "Extra", id: "chosen-by-caller" }],
      ["tars:profiles:create", { requestId: "x", name: "Extra", archivedAt: null }],
      ["tars:profiles:create", { requestId: "x", name: "Cap", maxConcurrentWork: 9 }],
      ["tars:profiles:create", { requestId: "x", name: "Cap", maxConcurrentWork: 0 }],
      ["tars:profiles:create", { requestId: "x", name: "Level", autonomy: "unlimited" }],
      ["tars:profiles:create", { requestId: "x", name: "Model", model: { providerId: "cursor", model: "auto" } }],
      ["tars:profiles:create", { requestId: "x", name: "Long", instructions: "i".repeat(8001) }],
      ["tars:profiles:update", { id: "../escape", name: "x" }],
      ["tars:profiles:update", { id, position: 0 }],
      ["tars:profiles:archive", { id, force: true }],
      ["tars:profiles:archive", undefined],
      ["tars:profiles:reorder", { ids: [id, id] }],
      ["tars:profiles:list", { includeArchived: "yes" }],
    ];
    for (const [channel, value] of invalid) if (await refused(channel, value)) denied++;
    console.log(JSON.stringify({ created, same: again.profile.id === id, taken, unknown, updated, order, blocked, archived, active, all, restored, defaultArchive, denied,
      invalid: invalid.length, count: store.tarsProfiles.list({ includeArchived: true }).length, scopes: [...new Set(sent.map((args) => args[1]?.scope))] }));
  `);
  expect(output.created).toMatchObject({ refusal: null, profile: { name: "Bug fixer", repositoryScope: ["/tmp/project"], maxConcurrentWork: 1, archivedAt: null } });
  expect(output.same).toBe(true);
  expect(output.taken).toEqual({ profile: null, refusal: "nameTaken" });
  expect(output.unknown).toEqual({ profile: null, refusal: "unknownRepository" });
  expect(output.updated).toMatchObject({ refusal: null, profile: { maxConcurrentWork: 4, autonomy: "careful", name: "Bug fixer" } });
  expect(output.order).toEqual(["Tars", "Bug fixer"]);
  expect(output.blocked).toMatchObject({ refusal: "unfinishedWork", unfinished: { work: [{ title: "unfinished", state: "queued" }], messages: 0 } });
  expect(output.archived).toMatchObject({ refusal: null });
  expect(output.archived.profile.archivedAt).toBeString();
  expect(output.active).toEqual(["Tars"]);
  expect(output.all).toEqual(["Tars", "Bug fixer"]);
  expect(output.restored).toMatchObject({ refusal: null, profile: { archivedAt: null } });
  expect(output.defaultArchive).toEqual({ profile: null, refusal: "defaultProfile" });
  expect(output.denied).toBe(output.invalid);
  expect(output.count).toBe(2);
  // Every window hears a profile change.
  expect(output.scopes).toContain("profiles");
});

test("existing Tars IPC acts as the default profile without a scope, as the named one with it, and refuses another profile's work", () => {
  const output = run(`
    const bugs = store.tarsProfiles.create({ requestId: "p-bugs", name: "Bug fixer" }, "2026-11-20T00:00:00.000Z");
    const docs = store.tarsProfiles.create({ requestId: "p-docs", name: "Docs keeper" }, "2026-11-20T00:00:00.000Z");
    const bugWork = work("bug-work", bugs.id); const docWork = work("docs-work", docs.id); const ownWork = work("own-work");
    const message = { requestId: "send", text: "Repair search" };
    await call("tars:send-message", message);
    await call("tars:send-message", message, { profileId: bugs.id });
    await call("tars:get-conversation", undefined, { profileId: docs.id });
    await call("tars:get-draft", undefined, { profileId: bugs.id });
    await call("tars:get-draft");
    await call("tars:get-away", undefined, { profileId: docs.id });

    const act = (row, scope) => refused("tars:act", { requestId: "act-" + row.id + (scope?.profileId ?? ""), responsibilityId: row.id, expectedRevision: row.revision, operation: "pause", source: "click" }, scope);
    const acts = { own: await act(bugWork, { profileId: bugs.id }), foreign: await act(docWork, { profileId: bugs.id }), defaultForeign: await act(bugWork, { profileId: "default" }),
      defaultOwn: await act(ownWork, { profileId: "default" }), unscoped: await act(docWork) };
    const hostActs = host.filter(([channel]) => channel === "tars.act").map(([, input]) => input.responsibilityId);
    const others = {
      brief: await refused("tars:get-brief", { responsibilityId: docWork.id }, { profileId: bugs.id }),
      reprioritize: await refused("tars:reprioritize", { requestId: "move", responsibilityId: docWork.id, expectedRevision: docWork.revision, move: { direction: "earlier" }, source: "click" }, { profileId: bugs.id }),
      publishPreview: await refused("tars:publish-preview", { responsibilityId: docWork.id }, { profileId: bugs.id }),
    };
    const created = { requestId: "admit", title: "Owned outcome", instruction: "Verify the result", acceptanceCriteria: ["Verified"], repositoryPath: "/tmp/project", workspaceId: "source", providerId: "codex" };
    await call("tars:create", created, { profileId: bugs.id });
    await call("tars:create", { ...created, requestId: "admit-2" });
    const creates = host.filter(([channel, input]) => channel === "tars.invoke" && input.action === "create").map(([, input]) => input.args.profileId ?? null);
    let denied = 0;
    const invalid = [{ profileId: "../escape" }, { profileId: "" }, { profileId: bugs.id, workspaceId: "source" }, "default", { profileId: 7 }];
    for (const scope of invalid) if (await refused("tars:send-message", { ...message, requestId: "bad" }, scope)) denied++;
    console.log(JSON.stringify({ ids: { bugs: bugs.id, docs: docs.id, bugWork: bugWork.id, docWork: docWork.id, ownWork: ownWork.id }, service, acts, hostActs, others, creates,
      denied, invalid: invalid.length, hostCalls: host.map(([channel]) => channel) }));
  `);
  const { ids } = output;
  expect(output.service).toEqual([
    ["sendMessage", expect.objectContaining({ requestId: "send" }), null],
    ["sendMessage", expect.objectContaining({ requestId: "send" }), ids.bugs],
    ["getConversation", expect.anything(), ids.docs],
    ["getDraft", ids.bugs],
    ["getDraft", null],
    ["getAway", ids.docs],
  ]);
  const another = "This work belongs to another Tars profile.";
  expect(output.acts).toEqual({ own: null, foreign: another, defaultForeign: another, defaultOwn: null, unscoped: null });
  // Only the admitted controls reached the host: a refused one is never forwarded.
  expect(output.hostActs).toEqual([ids.bugWork, ids.ownWork, ids.docWork]);
  expect(output.others).toEqual({ brief: another, reprioritize: another, publishPreview: another });
  expect(output.hostCalls).not.toContain("tars.brief");
  expect(output.hostCalls).not.toContain("tars.reprioritize");
  expect(output.hostCalls).not.toContain("tars.publish-preview");
  expect(output.creates).toEqual([ids.bugs, null]);
  expect(output.denied).toBe(output.invalid);
});

test("batch IPC carries the active profile through preview, confirm, decline and restore", () => {
  const output = run(`
    const profileId = "active";
    await call("tars:batch", { operation: "preview", action: { kind: "cleanup", scope: { kind: "all" } }, profileId: "other" }, { profileId });
    for (const operation of ["confirm", "decline", "restore"]) {
      await call("tars:batch", { operation, id: "saved" }, { profileId });
    }
    console.log(JSON.stringify(host.filter(([channel]) => channel === "tars.batch").map(([, input]) => [input.operation, input.profileId])));
  `);
  expect(output).toEqual(["preview", "confirm", "decline", "restore"].map(operation => [operation, "active"]));
});
