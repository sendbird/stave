import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { applyTarsDecision, confirmTarsProposal, type TarsDecisionPorts } from "../electron/host-service/tars-decisions";
import { createTarsMergeArchiver, type TarsMergeArchivePorts } from "../electron/host-service/tars-merge-archive";
import { createTarsPrWatcher } from "../electron/host-service/tars-pr-watch";
import { createTarsRuntime, type TarsRuntimePorts } from "../electron/host-service/tars-runtime";
import { admitTarsFollowUps } from "../electron/main/tars-follow-up";
import { createTarsProfileService } from "../electron/main/tars-profile-service";
import { TarsConversationStore } from "../electron/persistence/tars-conversation-store";
import { TarsProfileStore } from "../electron/persistence/tars-profile-store";
import { TarsStore } from "../electron/persistence/tars-store";
import type { PersistenceRepositoryRegistryEntry } from "../electron/persistence/types";
import type { TarsDecisionAction, TarsMessageOrigin } from "../src/lib/tars/conversation";
import { TARS_DEFAULT_PROFILE_ID, tarsProfileIdOf } from "../src/lib/tars/profiles";
import type { TarsResponsibility } from "../src/lib/tars/types";
import type { WorkspaceCleanupActArgs, WorkspaceCleanupRow } from "../src/lib/workspace-cleanup-contract";
import { followUpFixture } from "./tars-follow-up-fixture";
import { SETTINGS } from "./tars-test-context";

const NOW = "2026-11-20T00:00:00.000Z";
const SHA = "a".repeat(40);
const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const clean of cleanup.splice(0).reverse()) await clean(); });

const REGISTRY = [
  { repositoryPath: "/tmp/project", repositoryName: "Project", workspaces: [{ id: "source", name: "Source", updatedAt: NOW }] },
  { repositoryPath: "/tmp/website", repositoryName: "Website", workspaces: [{ id: "website", name: "Website", updatedAt: NOW }] },
] as PersistenceRepositoryRegistryEntry[];
const work = (requestId: string, profileId?: string, patch: Record<string, unknown> = {}) => ({ requestId, title: requestId, instruction: "Verify the release.",
  acceptanceCriteria: ["Checks pass"], workspaceId: "source", repositoryPath: "/tmp/project", providerId: "codex" as const, ...(profileId ? { profileId } : {}), ...patch });
const delegate = (workspaceId: string, extra: Partial<Extract<TarsDecisionAction, { kind: "delegate" }>> = {}): TarsDecisionAction => ({ kind: "delegate", workspaceId,
  title: "Repair search", instruction: "Repair search and verify its behavior.", acceptanceCriteria: ["Search finds the requested item."], priority: 50, ...extra });

describe("several profiles on one host", () => {
  test("each profile's own work is followed up in its own conversation, and neither waits for the other", async () => {
    const f = followUpFixture(); cleanup.push(f.close); f.service.start();
    const bugs = f.profiles.create({ requestId: "p-bugs", name: "Bug fixer", purpose: "Fixes reported bugs." }, f.now());
    const docs = f.profiles.create({ requestId: "p-docs", name: "Docs keeper", purpose: "Keeps the documentation current." }, f.now());
    const bugWork = f.responsibility("running", {}, bugs.id);
    const docWork = f.responsibility("running", {}, docs.id);
    const ownWork = f.responsibility("running");
    // Only the bug fixer's work stops: the other two profiles get no turn.
    f.observations.set(bugWork.id, { state: "blocked", detail: "The run stopped: tests fail." });
    await f.settle();
    expect(f.automatic().map((message) => [message.profileId, message.origin?.kind === "followUp" && message.origin.responsibilityId])).toEqual([[bugs.id, bugWork.id]]);
    // Then the others stop, while the bug fixer's follow-up is already answered.
    f.observations.set(docWork.id, { state: "blocked", detail: "The run stopped: a link is broken." });
    f.observations.set(ownWork.id, { state: "blocked", detail: "The run stopped: lint fails." });
    await f.settle();
    const owners = new Map(f.automatic().map((message) => [message.origin?.kind === "followUp" ? message.origin.responsibilityId : "", message.profileId]));
    expect(owners).toEqual(new Map([[bugWork.id, bugs.id], [docWork.id, docs.id], [ownWork.id, undefined]]));
    expect(f.planner).toHaveLength(3);
    // Each conversation holds its own follow-up only.
    for (const [profileId, row] of [[bugs.id, bugWork], [docs.id, docWork], [TARS_DEFAULT_PROFILE_ID, ownWork]] as const) {
      const shown = f.service.getConversation({}, profileId);
      expect(shown.messages.map((message) => message.origin?.kind === "followUp" && message.origin.responsibilityId)).toEqual([row.id]);
    }
    expect(f.errors).toEqual([]);
  });

  test("the built planner prompt holds the acting profile's conversation, portfolio and instructions, and nothing of another's", async () => {
    const f = followUpFixture({ registry: REGISTRY }); cleanup.push(f.close); f.service.start();
    const bugs = f.profiles.create({ requestId: "p-bugs", name: "Bug fixer", purpose: "Fixes reported bugs.",
      instructions: "BUGS-ONLY-RULE: reproduce every bug before changing code.", repositoryScope: ["/tmp/project"] }, f.now());
    const docs = f.profiles.create({ requestId: "p-docs", name: "Docs keeper", purpose: "Keeps the documentation current.",
      instructions: "DOCS-ONLY-RULE: never touch source files.", repositoryScope: ["/tmp/website"] }, f.now());
    f.responsibilities.create(work("bug-portfolio-item", bugs.id, { title: "Fix the crash on empty search" }), f.now());
    f.responsibilities.create(work("docs-portfolio-item", docs.id, { title: "Rewrite the install guide", workspaceId: "website", repositoryPath: "/tmp/website" }), f.now());
    f.responsibilities.create(work("default-portfolio-item", undefined, { title: "Tidy the release notes" }), f.now());
    await f.send("BUGS-EARLIER-WORDS: the search crashes when the query is empty.", bugs.id);
    await f.send("DOCS-EARLIER-WORDS: the install guide skips the first step.", docs.id);
    await f.send("DEFAULT-EARLIER-WORDS: what is left for the release?");
    f.planner.length = 0;

    await f.send("What are you working on?", bugs.id);
    await f.send("What are you working on?", docs.id);
    const [bugPrompt, docPrompt] = f.planner.map((request) => request.input.prompt);
    expect(f.planner).toHaveLength(2);
    const own = { bugs: ["Bug fixer", "Fixes reported bugs.", "BUGS-ONLY-RULE", "BUGS-EARLIER-WORDS", "Fix the crash on empty search"],
      docs: ["DOCS-ONLY-RULE", "DOCS-EARLIER-WORDS", "Rewrite the install guide"], other: ["DEFAULT-EARLIER-WORDS", "Tidy the release notes"] };
    for (const text of own.bugs) expect(bugPrompt).toContain(text);
    for (const text of [...own.docs, ...own.other]) expect(bugPrompt).not.toContain(text);
    for (const text of [...own.docs, "Docs keeper", "Keeps the documentation current."]) expect(docPrompt).toContain(text);
    for (const text of ["BUGS-ONLY-RULE", "BUGS-EARLIER-WORDS", "Fix the crash on empty search", ...own.other]) expect(docPrompt).not.toContain(text);
    // Another profile is named with its purpose and scope only, so Tars can send the user there.
    expect(bugPrompt).toContain('"otherProfiles":[');
    expect(bugPrompt).toContain('{"name":"Docs keeper","purpose":"Keeps the documentation current.","repositoryScope":["/tmp/website"]}');
    expect(bugPrompt).toContain('"representative":"Bug fixer"');
    // A repository outside the profile's scope is shown as such, never hidden.
    expect(bugPrompt).toContain('"outsideProfileScope":true');
    expect(f.errors).toEqual([]);
  });

  test("one default profile with nothing of its own adds no profile block to the prompt", async () => {
    const f = followUpFixture(); cleanup.push(f.close); f.service.start();
    await f.send("What is left?");
    expect(f.planner).toHaveLength(1);
    expect(f.planner[0]!.input.prompt).not.toContain('"profile":');
    expect(f.planner[0]!.input.prompt).not.toContain("otherProfiles");
  });
});

describe("profile concurrency", () => {
  function fixture(globalLimit = 0) {
    const database = new Database(":memory:"); cleanup.push(() => database.close());
    const store = new TarsStore(database), profiles = new TarsProfileStore(database);
    let limit = globalLimit;
    const ports: TarsRuntimePorts = { store, now: () => NOW, validateScope: async () => {},
      prepareWorkspace: async (row) => `workspace-${row.id}`, prepareTask: async () => {}, findRun: async () => null,
      startRun: async (row) => `run-${row.id}`, observe: async () => ({ state: "running", detail: null }), controlRun: async () => {},
      concurrencyLimit: () => limit, profileLimit: (profileId) => profiles.get(profileId)?.maxConcurrentWork ?? 0 };
    const runtime = createTarsRuntime(ports); cleanup.push(() => runtime.stop());
    const tick = async () => { runtime.requestTick(); await runtime.drain(); runtime.requestTick(); await runtime.drain(); };
    const running = (profileId: string) => store.snapshot().responsibilities.filter((row) => tarsProfileIdOf(row) === profileId && row.state === "running").length;
    const add = (profileId: string | undefined, count: number, prefix: string) => { for (let n = 0; n < count; n++) store.create(work(`${prefix}-${n}`, profileId), NOW); };
    return { store, profiles, ports, runtime, tick, running, add, setGlobal: (value: number) => { limit = value; } };
  }

  test("each profile fills its own limit; a full profile never holds another's queue", async () => {
    const f = fixture();
    const one = f.profiles.create({ requestId: "one", name: "One at a time" }, NOW);
    const three = f.profiles.create({ requestId: "three", name: "Three at a time", maxConcurrentWork: 3 }, NOW);
    f.add(one.id, 4, "one"); f.add(three.id, 5, "three"); f.add(undefined, 4, "default");
    await f.tick();
    // The migrated default profile has no limit of its own.
    expect([f.running(one.id), f.running(three.id), f.running(TARS_DEFAULT_PROFILE_ID)]).toEqual([1, 3, 4]);
    const waiting = (await f.runtime.get()).responsibilities.filter((row) => row.state === "queued");
    expect(waiting.filter((row) => row.profileId === one.id).map((row) => row.queueWait)).toEqual(Array(3).fill({ code: "capacity", scope: "profile", active: 1, limit: 1 }));
    expect(waiting.filter((row) => row.profileId === three.id).map((row) => row.queueWait)).toEqual(Array(2).fill({ code: "capacity", scope: "profile", active: 3, limit: 3 }));

    // One of the single profile's works ends: its next starts, and the other profile is unchanged.
    const done = f.store.snapshot().responsibilities.find((row) => row.profileId === one.id && row.state === "running")!;
    f.ports.observe = async (row) => row.id === done.id ? { state: "completed", detail: null } : { state: "running", detail: null };
    await f.tick(); await f.tick();
    expect(f.store.get(done.id)?.state).not.toBe("running");
    expect([f.running(one.id), f.running(three.id)]).toEqual([1, 3]);
    // Raising a limit applies to the next pass without a restart.
    f.profiles.update({ id: one.id, maxConcurrentWork: 2 }, NOW);
    await f.tick();
    expect(f.running(one.id)).toBe(2);
  });

  test("the global limit holds across profiles, whatever each profile allows", async () => {
    const f = fixture(3);
    const a = f.profiles.create({ requestId: "a", name: "A", maxConcurrentWork: 2 }, NOW);
    const b = f.profiles.create({ requestId: "b", name: "B", maxConcurrentWork: 2 }, NOW);
    f.add(a.id, 3, "a"); f.add(b.id, 3, "b");
    await f.tick();
    expect(f.running(a.id) + f.running(b.id)).toBe(3);
    expect(f.running(a.id)).toBeLessThanOrEqual(2);
    expect(f.running(b.id)).toBeLessThanOrEqual(2);
    const waits = (await f.runtime.get()).responsibilities.filter((row) => row.state === "queued").map((row) => row.queueWait);
    expect(waits).toHaveLength(3);
    expect(waits.every((wait) => wait?.code === "capacity")).toBe(true);
    // Without the global limit each profile reaches its own.
    f.setGlobal(0); await f.tick();
    expect([f.running(a.id), f.running(b.id)]).toEqual([2, 2]);
  });
});

describe("profile scope and ownership at admission", () => {
  function fixture() {
    const database = new Database(":memory:"); cleanup.push(() => database.close());
    const conversations = new TarsConversationStore(database), responsibilities = new TarsStore(database), profiles = new TarsProfileStore(database);
    conversations.configure({ ...SETTINGS, autonomy: "handsOff" });
    const ports: TarsDecisionPorts = { conversations, responsibilities, profiles, now: () => NOW, readRegistry: () => REGISTRY, requestTick: () => {} };
    let made = 0;
    const answered = (profileId: string, actions: TarsDecisionAction[], origin?: TarsMessageOrigin) => {
      const queued = conversations.create({ requestId: `message-${made++}`, text: "Repair search on the website too." }, NOW, undefined, origin, profileId);
      const claimed = conversations.claim(queued.id, queued.revision, NOW);
      return conversations.answer(claimed.id, claimed.revision, { reply: "On it.", actions }, NOW);
    };
    const apply = (message: { id: string; revision: number }) => applyTarsDecision({ messageId: message.id, expectedRevision: message.revision }, ports);
    const project = profiles.create({ requestId: "p-project", name: "Project fixer", repositoryScope: ["/tmp/project"] }, NOW);
    const website = profiles.create({ requestId: "p-website", name: "Website keeper", repositoryScope: ["/tmp/website"] }, NOW);
    return { conversations, responsibilities, profiles, ports, answered, apply, project, website };
  }

  test("work inside the profile's scope starts and belongs to that profile", async () => {
    const f = fixture();
    const receipts = await f.apply(f.answered(f.project.id, [delegate("source")]));
    expect(receipts).toMatchObject([{ status: "applied" }]);
    expect(f.responsibilities.snapshot().responsibilities).toMatchObject([{ profileId: f.project.id, repositoryPath: "/tmp/project" }]);
  });

  test("a delegation outside the scope is refused with the profiles that cover the repository", async () => {
    const f = fixture();
    const receipts = await f.apply(f.answered(f.project.id, [delegate("website")]));
    expect(receipts).toMatchObject([{ status: "rejected", reason: "outOfProfileScope" }]);
    expect(receipts[0]!.error).toContain('outside the scope of the profile "Project fixer"');
    // The profile that lists the repository comes first, then the default profile, which works everywhere.
    expect(receipts[0]!.error).toContain('Profiles whose scope includes it: "Website keeper", "Tars".');
    expect(f.responsibilities.snapshot().responsibilities).toEqual([]);
    // The same decision again is the same refusal: nothing starts on a retry.
    expect((await f.apply(f.conversations.get(receipts[0]!.messageId)!))).toEqual(receipts);
  });

  test("asked for explicitly in the user's own message, it is held for their confirmation and starts only after it", async () => {
    const f = fixture();
    const message = f.answered(f.project.id, [delegate("website", { outsideProfileScope: true })]);
    const [held] = await f.apply(message);
    // Hands-off autonomy starts delegations at once; this one still waits.
    expect(held).toMatchObject({ status: "proposed" });
    expect(f.responsibilities.snapshot().responsibilities).toEqual([]);
    const confirmed = await confirmTarsProposal({ messageId: message.id, actionIndex: 0 }, f.ports);
    expect(confirmed).toMatchObject({ status: "applied" });
    expect(f.responsibilities.snapshot().responsibilities).toMatchObject([{ profileId: f.project.id, repositoryPath: "/tmp/website", workspaceId: "website" }]);
  });

  test("an automatic follow-up can never start work outside the scope, whatever its decision says", async () => {
    const f = fixture();
    const owned = f.responsibilities.create(work("owned", f.project.id), NOW);
    const origin: TarsMessageOrigin = { kind: "followUp", eventKey: `blocked:${owned.id}:1`, responsibilityId: owned.id, reason: "blocked", observedRevision: owned.revision,
      summary: "The run stopped." };
    for (const flag of [true, undefined] as const) {
      const message = f.answered(f.project.id, [delegate("website", flag ? { outsideProfileScope: true } : {})], { ...origin, eventKey: `blocked:${owned.id}:${flag ? 1 : 2}` });
      expect(message.origin?.kind).toBe("followUp");
      const receipts = await f.apply(message);
      expect(receipts).toMatchObject([{ status: "rejected" }]);
      expect(receipts[0]!.status).not.toBe("proposed");
    }
    expect(f.responsibilities.snapshot().responsibilities.map((row) => row.id)).toEqual([owned.id]);
  });

  test("a chosen option's turn is not the user's own words either", async () => {
    const f = fixture();
    const origin: TarsMessageOrigin = { kind: "answer", decisionId: "ask:earlier-message:0", optionIndex: 0, source: "click", question: "Start it there?", rationale: "" };
    const receipts = await f.apply(f.answered(f.project.id, [delegate("website", { outsideProfileScope: true })], origin));
    expect(receipts).toMatchObject([{ status: "rejected", reason: "outOfProfileScope" }]);
    expect(f.responsibilities.snapshot().responsibilities).toEqual([]);
  });

  test("a profile whose scope is every repository starts work anywhere without a second registry read", async () => {
    const f = fixture();
    let reads = 0;
    f.ports.readRegistry = () => { reads++; return REGISTRY; };
    expect(await f.apply(f.answered(TARS_DEFAULT_PROFILE_ID, [delegate("website")]))).toMatchObject([{ status: "applied" }]);
    expect(reads).toBe(1);
  });

  test("an action naming another profile's work is refused and that work is untouched", async () => {
    const f = fixture();
    const foreign = f.responsibilities.create(work("website-work", f.website.id, { workspaceId: "website", repositoryPath: "/tmp/website" }), NOW);
    const controls: string[] = [];
    f.ports.control = async (input) => { controls.push((input as { operation: string }).operation); return { ok: true } as never; };
    const receipts = await f.apply(f.answered(f.project.id, [
      { kind: "control", responsibilityId: foreign.id, expectedRevision: foreign.revision, operation: "cancel" },
      { kind: "reprioritize", responsibilityId: foreign.id, expectedRevision: foreign.revision, priority: 100 },
    ]));
    expect(receipts).toMatchObject([{ status: "rejected", reason: "notOwned" }, { status: "rejected", reason: "notOwned" }]);
    expect(receipts[0]!.error).toContain('belongs to the profile "Website keeper"');
    expect(controls).toEqual([]);
    expect(f.responsibilities.get(foreign.id)).toMatchObject({ state: foreign.state, priority: foreign.priority, revision: foreign.revision });
    // The message cannot even be addressed to another profile's work.
    expect(() => f.conversations.create({ requestId: "targeted", text: "Stop it.", target: { responsibilityId: foreign.id } }, NOW, undefined, undefined, f.project.id))
      .toThrow("belongs to another profile");
  });
});

describe("archiving a profile", () => {
  function fixture() {
    const database = new Database(":memory:"); cleanup.push(() => database.close());
    const conversations = new TarsConversationStore(database), responsibilities = new TarsStore(database), profiles = new TarsProfileStore(database);
    conversations.configure(SETTINGS);
    const service = createTarsProfileService({ profiles, responsibilities, conversations, readRegistry: () => REGISTRY, now: () => NOW });
    return { conversations, responsibilities, profiles, service };
  }

  test("refused while the profile has unfinished work or messages, listing them; allowed once they end, and undoable", () => {
    const f = fixture();
    const created = f.service.create({ requestId: "p", name: "Researcher", repositoryScope: ["/tmp/project/"] });
    expect(created).toMatchObject({ refusal: null, profile: { repositoryScope: ["/tmp/project"] } });
    const id = created.profile!.id;
    const running = f.responsibilities.create(work("running-work", id), NOW);
    const ended = f.responsibilities.create(work("ended-work", id), NOW);
    f.responsibilities.patch(ended.id, ended.revision, { state: "cancelled" }, NOW);
    f.responsibilities.create(work("another-profile's-work".replace("'", "")), NOW);
    const message = f.conversations.create({ requestId: "m", text: "Compare the two libraries." }, NOW, undefined, undefined, id);

    const refused = f.service.archive({ id });
    expect(refused).toMatchObject({ refusal: "unfinishedWork", profile: { archivedAt: null },
      unfinished: { work: [{ responsibilityId: running.id, title: "running-work", state: "queued" }], omittedWork: 0, messages: 1 } });
    expect(f.profiles.get(id)?.archivedAt).toBeNull();

    f.responsibilities.patch(running.id, running.revision, { state: "cancelled" }, NOW);
    expect(f.service.archive({ id })).toMatchObject({ refusal: "unfinishedWork", unfinished: { work: [], messages: 1 } });
    f.conversations.cancel(message.id, message.revision, NOW);
    const archived = f.service.archive({ id });
    expect(archived).toMatchObject({ refusal: null, profile: { archivedAt: NOW } });
    expect(f.service.list({}).map((profile) => profile.id)).toEqual([TARS_DEFAULT_PROFILE_ID]);
    // History stays: both works and the message are still saved under the profile.
    expect(f.responsibilities.snapshot().responsibilities.filter((row) => row.profileId === id)).toHaveLength(2);
    expect(f.conversations.get(message.id)?.profileId).toBe(id);

    expect(f.service.restore({ id })).toMatchObject({ refusal: null, profile: { archivedAt: null, name: "Researcher" } });
    expect(f.service.list({}).map((profile) => profile.name)).toEqual(["Tars", "Researcher"]);
  });

  test("the default profile is never archived, and refusals come back as codes", () => {
    const f = fixture();
    expect(f.service.archive({ id: TARS_DEFAULT_PROFILE_ID })).toEqual({ profile: null, refusal: "defaultProfile" });
    expect(f.service.archive({ id: "missing" })).toEqual({ profile: null, refusal: "notFound" });
    expect(f.service.create({ requestId: "dup", name: "tars" })).toEqual({ profile: null, refusal: "nameTaken" });
    expect(f.service.create({ requestId: "scope", name: "Elsewhere", repositoryScope: ["/tmp/not-registered"] })).toEqual({ profile: null, refusal: "unknownRepository" });
    expect(() => f.service.create({ requestId: "bad", name: "Extra", grantRoot: "/" })).toThrow();
    expect(() => f.service.update({ id: "../escape", name: "x" })).toThrow();
  });

  test("renaming the default profile renames Tars, and the name stays the one identity", () => {
    const f = fixture();
    expect(f.service.update({ id: TARS_DEFAULT_PROFILE_ID, name: "Friday" })).toMatchObject({ refusal: null, profile: { name: "Friday" } });
    expect(f.responsibilities.snapshot().identity.name).toBe("Friday");
  });
});

describe("pull request watch and merge archive across profiles", () => {
  function fixture() {
    let at = Date.parse(NOW);
    const now = () => new Date(at).toISOString();
    const database = new Database(":memory:"); cleanup.push(() => database.close());
    const conversations = new TarsConversationStore(database); conversations.configure(SETTINGS);
    const responsibilities = new TarsStore(database, { now }), profiles = new TarsProfileStore(database, { now });
    const live = new Map<number, { state: string; number: number; url: string; isCrossRepository: boolean; baseRefName: string; isDraft: boolean; headRefName: string; headRefOid: string; statusCheckRollup: unknown[] }>();
    const opened = (requestId: string, profileId: string | undefined, number: number, completionGoal: "pullRequest" | "merge") => {
      const created = responsibilities.create(work(requestId, profileId, { completionGoal }), now());
      const patch = (value: Partial<TarsResponsibility>) => responsibilities.patch(created.id, responsibilities.get(created.id)!.revision, value, now());
      patch({ agentRunId: `run-${number}`, taskId: `task-${number}`, executionWorkspaceId: `execution-${number}` });
      patch({ state: "resultReady", resultVerifiedRunId: `run-${number}`, publication: { agentRunId: `run-${number}`, state: "opened", failedStep: null, commit: SHA,
        branch: `tars/work-${number}`, base: "main", commitMessage: "fix: checks", title: "fix: checks", url: `https://github.com/example/repo/pull/${number}`, number,
        error: null, reason: null, updatedAt: now() } });
      live.set(number, { state: "OPEN", number, url: `https://github.com/example/repo/pull/${number}`, baseRefName: "main", isCrossRepository: false, isDraft: false, headRefName: `tars/work-${number}`, headRefOid: SHA, statusCheckRollup: [{ name: "unit", status: "COMPLETED", conclusion: "SUCCESS" }] });
      return created.id;
    };
    const numberOf = (args: readonly string[]) => Number(args.join(" ").match(/pull\/(\d+)/)?.[1] ?? args.find((value) => /^\d+$/.test(value)));
    const watcher = createTarsPrWatcher({ responsibilities, conversations, now, resolveWorkspace: async () => ({ path: "/tmp/execution", base: "main", repositoryName: "repo" }),
      run: async (_command, args) => args[0] === "auth" ? { ok: true, code: 0, stdout: "", stderr: "" } : args[0] === "api"
        ? { ok: true, code: 0, stdout: JSON.stringify({ data: { repository: { pullRequest: { headRefOid: SHA, reviewThreads: { nodes: [], totalCount: 0 }, reviews: { nodes: [] } } } } }), stderr: "" }
        : { ok: true, code: 0, stdout: JSON.stringify(live.get(numberOf(args))), stderr: "" } });
    return { conversations, responsibilities, profiles, live, opened, watcher, now, advance: (ms: number) => { at += ms; } };
  }

  test("one watch pass reads every profile's pull request, and each failure wakes its own profile", async () => {
    const f = fixture();
    const bugs = f.profiles.create({ requestId: "p-bugs", name: "Bug fixer" }, f.now());
    const docs = f.profiles.create({ requestId: "p-docs", name: "Docs keeper" }, f.now());
    const bugWork = f.opened("bug-pr", bugs.id, 7, "pullRequest");
    const docWork = f.opened("docs-pr", docs.id, 8, "pullRequest");
    f.live.get(7)!.statusCheckRollup = [{ name: "unit", status: "COMPLETED", conclusion: "FAILURE" }];
    await f.watcher.tick();
    const failedFor = () => f.responsibilities.events.listRecent(100).filter((event) => event.kind === "ciFailed").map((event) => event.responsibilityId).sort();
    expect(failedFor()).toEqual([bugWork]);
    // Both were read in the one pass.
    expect([bugWork, docWork].map((id) => f.responsibilities.get(id)?.publication?.watch?.polls)).toEqual([1, 1]);
    admitTarsFollowUps({ events: f.responsibilities.events, conversations: f.conversations, responsibilities: f.responsibilities, now: f.now, reaskable: () => new Map() });
    // Each pull request's news is told in its own profile's conversation: the failure in one, the passed checks in the other.
    const followUps = f.conversations.list(100).flatMap((message) => message.origin?.kind === "followUp"
      ? [[message.origin.responsibilityId, message.profileId, message.origin.reason] as const] : []);
    expect(followUps.find(([id]) => id === bugWork)).toEqual([bugWork, bugs.id, "ciFailed"]);
    expect(followUps.filter(([id]) => id === docWork).every(([, profileId, reason]) => profileId === docs.id && reason !== "ciFailed")).toBe(true);
    expect(followUps.every(([, profileId]) => profileId === bugs.id || profileId === docs.id)).toBe(true);
    expect(f.conversations.listViews(100, bugs.id).every((view) => view.origin?.kind === "followUp" && view.origin.responsibilityId === bugWork)).toBe(true);
    expect(f.conversations.listViews(100, bugs.id).length).toBeGreaterThan(0);
    expect(f.conversations.listViews(100, "default")).toEqual([]);
  });

  test("a merge observed in one profile archives its workspace while another profile's open pull request stays", async () => {
    const f = fixture();
    const bugs = f.profiles.create({ requestId: "p-bugs", name: "Bug fixer" }, f.now());
    const docs = f.profiles.create({ requestId: "p-docs", name: "Docs keeper" }, f.now());
    const bugWork = f.opened("bug-pr", bugs.id, 7, "merge");
    const docWork = f.opened("docs-pr", docs.id, 8, "merge");
    const workspaces = new Map<string, WorkspaceCleanupRow>([7, 8].map((number) => [`execution-${number}`, { id: `execution-${number}`, repositoryPath: "/tmp/project",
      repositoryName: "Project", name: `work-${number}`, path: `/tmp/execution-${number}`, branch: `tars/work-${number}`, archived: false, branchOnly: false, readOnly: false,
      archivedAt: null, lastActive: null, blockers: [], reasons: ["prMerged"], bytes: null, branchDeletable: true }]));
    const acts: WorkspaceCleanupActArgs[] = [];
    const ports: TarsMergeArchivePorts = { responsibilities: () => f.responsibilities, conversations: () => f.conversations, now: f.now, otherOpenTasks: () => 0,
      archivedWorkspaceIds: () => new Set([...workspaces.values()].filter((row) => row.archived).map((row) => row.id)),
      cleanup: { list: async () => ({ rows: [...workspaces.values()].map((row) => structuredClone(row)), policy: {} as never, recent: [] }),
        act: async (args: WorkspaceCleanupActArgs, _automatic: unknown, _verify: unknown, guard?: (row: WorkspaceCleanupRow) => Promise<string | null> | string | null) => {
          acts.push(args);
          const row = workspaces.get(args.workspaceId)!;
          const refused = await guard?.(structuredClone(row)) || null;
          if (!refused) row.archived = true;
          return { ok: !refused, workspaceId: args.workspaceId, action: args.action, reason: refused };
        } } as unknown as TarsMergeArchivePorts["cleanup"] };
    const archiver = createTarsMergeArchiver(ports);
    f.live.get(7)!.state = "MERGED";
    await f.watcher.tick(); await archiver.tick();
    expect(f.responsibilities.get(bugWork)).toMatchObject({ state: "completed", profileId: bugs.id, mergeArchive: { state: "archived" } });
    expect(f.responsibilities.get(docWork)).toMatchObject({ state: "resultReady", profileId: docs.id });
    expect(f.responsibilities.get(docWork)?.mergeArchive).toBeUndefined();
    expect(acts.map((args) => args.workspaceId)).toEqual(["execution-7"]);
    // The second profile's merge is archived on its own later pass.
    f.live.get(8)!.state = "MERGED";
    f.advance(600_000); await f.watcher.tick(); await archiver.tick();
    expect(f.responsibilities.get(docWork)).toMatchObject({ state: "completed", mergeArchive: { state: "archived" } });
    expect(acts.map((args) => args.workspaceId)).toEqual(["execution-7", "execution-8"]);
  });
});

test("the host settings command preserves the full default name in its snapshot and profile list", () => {
  const source = `
    import { mock } from "bun:test";
    import { Database } from "bun:sqlite";
    import { TarsConversationStore } from "./electron/persistence/tars-conversation-store";
    import { TarsProfileStore } from "./electron/persistence/tars-profile-store";
    import { TarsStore } from "./electron/persistence/tars-store";
    const database = new Database(":memory:");
    const persistence = { tars: new TarsStore(database), tarsConversations: new TarsConversationStore(database), tarsProfiles: new TarsProfileStore(database) };
    mock.module("./electron/host-service/persistence", () => ({ ensureHostServicePersistenceReady: () => persistence }));
    mock.module("./electron/host-service/supervision/assign-host", () => ({ hostAgents: () => [] }));
    mock.module("./electron/host-service/local-mcp-runtime", () => ({}));
    mock.module("./electron/providers/runtime", () => ({ providerRuntime: {} }));
    const { createHostTarsRuntime } = await import("./electron/host-service/tars-host");
    const scopes = [];
    const runtime = createHostTarsRuntime({ agentRuns: {}, assignments: {}, emitChanged: event => scopes.push(event.scope) });
    const snapshot = await runtime.updateIdentity({ name: "A".repeat(80), instructions: "Keep this." });
    console.log(JSON.stringify({ identity: snapshot.identity.name, profile: persistence.tarsProfiles.list()[0].name, scopes }));
    runtime.stop();
    database.close();
  `;
  const result = Bun.spawnSync({ cmd: [process.execPath, "--eval", source], cwd: `${import.meta.dir}/..`, stdout: "pipe", stderr: "pipe" });
  expect(result.exitCode, result.stderr.toString()).toBe(0);
  expect(JSON.parse(result.stdout.toString().trim().split("\n").at(-1)!)).toEqual({
    identity: "A".repeat(80), profile: "A".repeat(80), scopes: ["profiles", "snapshot"],
  });
});
