import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyAppLocale, i18n } from "@/i18n";
import { describeTarsNotifications, readTarsNotificationTarget } from "@/lib/tars/notifications";
import { createTarsNotificationSync } from "@/lib/tars/notification-sync";
import { isTarsWorkRunning } from "@/lib/tars/live-progress";
import { countTarsWorkNeedingUser } from "@/lib/tars/next-step";
import { tarsProfileCreateInput, tarsProfileDraftFromSuggestion, tarsProfileDraftFromTemplate, tarsProfileDraftProblem, EMPTY_TARS_PROFILE_DRAFT } from "@/lib/tars/profile-form";
import { TARS_PROFILE_SUGGESTION_KINDS } from "@/lib/tars/profile-suggestions";
import { TarsProfileSuggestions } from "../src/components/tars/TarsProfileSuggestions";
import { TARS_PROFILE_TEMPLATES, TARS_PROFILE_TEMPLATE_IDS, freeTarsProfileName, tarsProfileTemplateText } from "@/lib/tars/profile-templates";
import { countTarsProfiles, resolveActiveTarsProfile, scopeTarsBridge, scopedTarsBridge, tarsBatchBelongsToProfile, tarsSnapshotForProfile } from "@/lib/tars/profile-view";
import { CreateTarsProfileInputSchema, TARS_PROFILE_INSTRUCTIONS_MAX_CHARS, TARS_PROFILE_NAME_MAX_CHARS, TARS_PROFILE_PURPOSE_MAX_CHARS, type TarsProfile } from "@/lib/tars/profiles";
import type { AppNotification } from "@/lib/notifications/notification.types";
import type { TarsBridgeApi, TarsPendingDecision, TarsSnapshot } from "@/lib/tars/types";
import { moveTarsProfile } from "../src/components/tars/TarsProfileManager";
import { TarsProfileMenu } from "../src/components/tars/TarsProfileSwitcher";
import { describeTarsNavStatus } from "../src/components/tars/TarsNavStatus";
import { hydrateTarsDraft, flushTarsDraft, resetTarsDraftForTests, setTarsDraftText, useTarsDraftStore } from "@/store/tars-draft-store";
import { clearTarsNotificationFocus, openTarsAt, requestTarsNotificationFocus, useTarsNotificationFocusStore } from "@/store/tars-notification-focus-store";
import { dismissTarsProfileSuggestion, publishTarsProfiles, setActiveTarsProfile, shownTarsProfileBridge, showTarsProfileOfWork, useTarsProfilesStore } from "@/store/tars-profiles-store";
import { publishTarsSnapshot, useTarsSnapshotStore } from "@/store/tars-snapshot-store";
import { tarsResponsibility, TARS_AT } from "./fixtures/tars-host-bridge";

const profile = (id: string, name: string, patch: Partial<TarsProfile> = {}): TarsProfile => ({ id, name, purpose: "", instructions: "", repositoryScope: [], autonomy: null, model: null,
  maxConcurrentWork: 1, pinned: false, position: 0, createdAt: TARS_AT, updatedAt: TARS_AT, archivedAt: null, ...patch });
const DEFAULT = profile("default", "Tars", { maxConcurrentWork: null });
const BUGS = profile("bugs", "Bug fixer", { position: 1 });
const PULLS = profile("pulls", "PR finisher", { position: 2 });
const GONE = profile("gone", "Old notes", { position: 3, archivedAt: TARS_AT });
const PROFILES = [DEFAULT, BUGS, PULLS, GONE];

const decision = (responsibilityId: string, messageId: string): TarsPendingDecision => ({ responsibilityId, expectedRevision: 4, messageId, actionIndex: 0, operation: "resume", proposedAt: TARS_AT });
/** One running work in the default profile, one in the bug fixer, and two paused ones that wait for a Confirm in the finisher. */
const snapshot = (): TarsSnapshot => ({
  identity: { id: "personal", name: "Tars", instructions: "", updatedAt: TARS_AT }, runtime: "desktop", followUps: [],
  responsibilities: [
    tarsResponsibility({ id: "own", title: "Own work" }),
    tarsResponsibility({ id: "crash", title: "Fix the crash", profileId: "bugs", agentRunId: "run-crash", taskId: "task-crash" }),
    tarsResponsibility({ id: "release", title: "Check the release", state: "paused", profileId: "pulls", agentRunId: null, taskId: "task-release" }),
    tarsResponsibility({ id: "review", title: "Answer the review", state: "paused", profileId: "pulls", agentRunId: null, taskId: "task-review" }),
  ],
  pendingDecisions: [decision("release", "message-release"), decision("review", "message-review")],
});
const attention = () => snapshot().pendingDecisions.map((entry) => ({ id: `tars:decision:${entry.messageId}:0`, kind: "tars-decision", tarsResponsibilityId: entry.responsibilityId }));

beforeEach(() => applyAppLocale("en"));
afterEach(() => {
  applyAppLocale("en");
  useTarsProfilesStore.setState({ profiles: null, activeId: "default", dismissedSuggestions: [] });
  useTarsSnapshotStore.setState({ snapshot: null });
  useTarsNotificationFocusStore.setState({ request: null });
  resetTarsDraftForTests();
});

describe("the profile the panel shows", () => {
  test("is the chosen one while it is active, else the default profile, and none before the profiles are read", () => {
    expect(resolveActiveTarsProfile(null, "bugs")).toBeNull();
    expect(resolveActiveTarsProfile(PROFILES, "bugs")?.id).toBe("bugs");
    expect(resolveActiveTarsProfile(PROFILES, "gone")?.id).toBe("default");
    expect(resolveActiveTarsProfile(PROFILES, "never-existed")?.id).toBe("default");
  });

  test("sees only its own work, decisions and follow-ups; the shared identity stays", () => {
    const all = { ...snapshot(), followUps: [{ responsibilityId: "release" }, { responsibilityId: "own" }] } as unknown as TarsSnapshot;
    const pulls = tarsSnapshotForProfile(all, "pulls");
    expect(pulls.responsibilities.map((row) => row.id)).toEqual(["release", "review"]);
    expect(pulls.pendingDecisions.map((entry) => entry.responsibilityId)).toEqual(["release", "review"]);
    expect(pulls.followUps.map((entry) => entry.responsibilityId)).toEqual(["release"]);
    expect(pulls.identity).toBe(all.identity);
    const own = tarsSnapshotForProfile(all, "default");
    expect(own.responsibilities.map((row) => row.id)).toEqual(["own"]);
    expect(own.pendingDecisions).toEqual([]);
    // Work saved before profiles names none and is the default profile's.
    const legacy = { ...snapshot(), responsibilities: [tarsResponsibility({ id: "old" })], pendingDecisions: [] };
    expect(tarsSnapshotForProfile(legacy, "default")).toBe(legacy);
    expect(tarsSnapshotForProfile(legacy, "bugs").responsibilities).toEqual([]);
  });

  test("names its profile on every call that takes one and leaves the shared calls alone", async () => {
    const calls: Array<[string, unknown]> = [];
    const record = (name: string) => async (...args: unknown[]) => { calls.push([name, args.at(-1)]); return null as never; };
    const bridge = { get: record("get"), create: record("create"), act: record("act"), undoAction: record("undoAction"), sendMessage: record("sendMessage"), getConversation: record("getConversation"),
      cancelMessage: record("cancelMessage"), getDraft: record("getDraft"), saveDraft: record("saveDraft"), clear: record("clear"), getAway: record("getAway"),
      saveAway: record("saveAway"), configureConversation: record("configureConversation"), updateIdentity: record("updateIdentity") } as unknown as TarsBridgeApi;
    const scoped = scopeTarsBridge(bridge, "bugs");
    await scoped.create({} as never);
    await scoped.act({} as never);
    await scoped.undoAction!({ requestId: "pause", expectedRevision: 1 });
    await scoped.sendMessage!({} as never);
    await scoped.getConversation!();
    await scoped.cancelMessage!({} as never);
    await scoped.getDraft!();
    await scoped.saveDraft!({ draft: null });
    await scoped.clear!({} as never);
    await scoped.getAway!();
    await scoped.saveAway!({} as never);
    expect(calls.map(([name]) => name)).toEqual(["create", "act", "undoAction", "sendMessage", "getConversation", "cancelMessage", "getDraft", "saveDraft", "clear", "getAway", "saveAway"]);
    for (const [, scope] of calls) expect(scope).toEqual({ profileId: "bugs" });
    // Settings and identity are shared by every profile: the same functions, called with no profile.
    expect(scoped.configureConversation).toBe(bridge.configureConversation);
    expect(scoped.updateIdentity).toBe(bridge.updateIdentity);
    expect(scoped.get).toBe(bridge.get);
    expect(scoped.batch).toBeUndefined();
  });
});

describe("parts of the panel that reach the bridge themselves", () => {
  test("get one bridge per profile, so what they load and save is that profile's", async () => {
    const seen: unknown[] = [];
    const bridge = { getAway: async (scope?: unknown) => { seen.push(scope); return null as never; }, getAttachmentFile: async (_input: unknown, scope?: unknown) => { seen.push(scope); return null; }, getAttachmentImage: async (_input: unknown, scope?: unknown) => { seen.push(scope); return null; } } as unknown as TarsBridgeApi;
    expect(scopedTarsBridge(bridge, "bugs")).toBe(scopedTarsBridge(bridge, "bugs"));
    expect(scopedTarsBridge(bridge, "bugs")).not.toBe(scopedTarsBridge(bridge, "pulls"));
    await scopedTarsBridge(bridge, "bugs").getAway!();
    await scopedTarsBridge(bridge, "pulls").getAttachmentImage!({} as never);
    await scopedTarsBridge(bridge, "bugs").getAttachmentFile!({} as never);
    expect(seen).toEqual([{ profileId: "bugs" }, { profileId: "pulls" }, { profileId: "bugs" }]);
  });

  test("a tray batch shows in the conversation of the profile its work belongs to", () => {
    const { responsibilities } = snapshot();
    const record = (...ids: string[]) => ({ items: ids.map((responsibilityId) => ({ responsibilityId })) });
    expect(tarsBatchBelongsToProfile(record("release", "review"), responsibilities, "pulls")).toBe(true);
    expect(tarsBatchBelongsToProfile(record("release", "review"), responsibilities, "default")).toBe(false);
    expect(tarsBatchBelongsToProfile(record("own"), responsibilities, "default")).toBe(true);
    expect(tarsBatchBelongsToProfile(record("release", "own"), responsibilities, "default")).toBe(true);
    expect(tarsBatchBelongsToProfile(record("release", "own"), responsibilities, "pulls")).toBe(false);
    expect(tarsBatchBelongsToProfile(record("own"), responsibilities, "bugs")).toBe(false);
    // Work that is no longer known was the default profile's concern before profiles, and stays there.
    expect(tarsBatchBelongsToProfile(record("long-gone"), responsibilities, "default")).toBe(true);
    expect(tarsBatchBelongsToProfile(record("long-gone"), responsibilities, "pulls")).toBe(false);
    expect(tarsBatchBelongsToProfile(record(), responsibilities, "default")).toBe(true);
  });
});

describe("the switcher's counts", () => {
  test("say what runs and what needs the user in each profile, and add up to the sidebar's total", () => {
    const { responsibilities } = snapshot();
    const active = PROFILES.filter((entry) => !entry.archivedAt);
    const counts = countTarsProfiles(active, responsibilities, attention());
    expect(counts.get("default")).toEqual({ running: 1, needsYou: 0 });
    expect(counts.get("bugs")).toEqual({ running: 1, needsYou: 0 });
    expect(counts.get("pulls")).toEqual({ running: 0, needsYou: 2 });
    // The sidebar's Tars entry counts all work by the same rules (`useTarsNavCounts`).
    const total = { running: responsibilities.filter(isTarsWorkRunning).length, needsYou: countTarsWorkNeedingUser(attention(), responsibilities) };
    expect(total).toEqual({ running: 2, needsYou: 2 });
    expect([...counts.values()].reduce((sum, entry) => sum + entry.needsYou, 0)).toBe(total.needsYou);
    expect([...counts.values()].reduce((sum, entry) => sum + entry.running, 0)).toBe(total.running);
    expect(describeTarsNavStatus(counts.get("pulls")!)).toBe("2 need you");
    expect(describeTarsNavStatus(counts.get("bugs")!)).toBe("1 running");
  });

  for (const [lang, label, elsewhere] of [["en", "Profile: Tars, 2 need you", "Profile: PR finisher"], ["ko", "프로필: Tars, 확인 필요 2", "프로필: PR finisher"]] as const) {
    test(`the title names the profile on screen and counts what waits in the others (${lang})`, () => {
      applyAppLocale(lang);
      const active = PROFILES.filter((entry) => !entry.archivedAt);
      const counts = countTarsProfiles(active, snapshot().responsibilities, attention());
      const noop = () => {};
      const render = (shown: TarsProfile) => renderToStaticMarkup(createElement(TarsProfileMenu, { profiles: active, active: shown, counts, onSelect: noop, onNew: noop, onEdit: noop, onManage: noop }));
      const onDefault = render(DEFAULT);
      expect(onDefault).toContain('data-tars-profile-switcher="default"');
      expect(onDefault).toContain(`aria-label="${label}"`);
      expect(onDefault).toContain('data-tars-profile-elsewhere="2"');
      expect(onDefault).toContain('aria-haspopup="menu"');
      // On the profile that holds the waiting work nothing waits elsewhere, so the title carries no count.
      const onPulls = render(PULLS);
      expect(onPulls).toContain(`aria-label="${elsewhere}"`);
      expect(onPulls).not.toContain("data-tars-profile-elsewhere");
    });
  }

  test("a profile moves only among its own kind: pinned ones stay first", () => {
    const list = [{ id: "a", pinned: true }, { id: "b", pinned: false }, { id: "c", pinned: false }];
    expect(moveTarsProfile(list, "c", -1)).toEqual(["a", "c", "b"]);
    expect(moveTarsProfile(list, "b", 1)).toEqual(["a", "c", "b"]);
    expect(moveTarsProfile(list, "b", -1)).toBeNull();
    expect(moveTarsProfile(list, "c", 1)).toBeNull();
    expect(moveTarsProfile(list, "missing", 1)).toBeNull();
  });
});

describe("starter templates", () => {
  const t = (key: string) => i18n.t(key as never) as string;

  for (const lang of ["en", "ko"] as const) {
    for (const template of TARS_PROFILE_TEMPLATES) {
      test(`${template.id} fills a draft the host accepts as it is (${lang})`, () => {
        applyAppLocale(lang);
        const text = tarsProfileTemplateText(template.id, t);
        for (const value of [text.name, text.purpose, text.instructions]) {
          expect(value.trim()).not.toBe("");
          // A missing key comes back as the key itself.
          expect(value).not.toContain("tars.profiles.templates");
        }
        expect(text.name.length).toBeLessThanOrEqual(TARS_PROFILE_NAME_MAX_CHARS);
        expect(text.purpose.length).toBeLessThanOrEqual(TARS_PROFILE_PURPOSE_MAX_CHARS);
        expect(text.purpose).not.toContain("\n");
        expect(text.instructions.length).toBeLessThanOrEqual(TARS_PROFILE_INSTRUCTIONS_MAX_CHARS);
        const draft = tarsProfileDraftFromTemplate(template, t, PROFILES);
        expect(tarsProfileDraftProblem(draft, { limited: false, others: PROFILES })).toBeNull();
        const input = CreateTarsProfileInputSchema.parse(tarsProfileCreateInput(draft, `profile-${template.id}`));
        expect(input).toMatchObject({ requestId: `profile-${template.id}`, purpose: text.purpose, instructions: text.instructions.trim(), repositoryScope: [], autonomy: null, model: null,
          maxConcurrentWork: template.id === "prFinisher" ? 3 : 1 });
      });
    }

    test(`the six templates have six different names, purposes and instructions (${lang})`, () => {
      applyAppLocale(lang);
      const texts = TARS_PROFILE_TEMPLATE_IDS.map((id) => tarsProfileTemplateText(id, t));
      expect(TARS_PROFILE_TEMPLATE_IDS).toEqual(["general", "bugFixer", "prFinisher", "researcher", "docsKeeper", "uiPolisher"]);
      for (const field of ["name", "purpose", "instructions"] as const) expect(new Set(texts.map((entry) => entry[field])).size).toBe(6);
    });
  }

  test("the Korean texts are written in Korean, not copied from English", () => {
    applyAppLocale("en");
    const english = TARS_PROFILE_TEMPLATE_IDS.map((id) => tarsProfileTemplateText(id, t));
    applyAppLocale("ko");
    const korean = TARS_PROFILE_TEMPLATE_IDS.map((id) => tarsProfileTemplateText(id, t));
    for (const [index, text] of korean.entries()) {
      expect(text.purpose).not.toBe(english[index]!.purpose);
      expect(text.instructions).not.toBe(english[index]!.instructions);
      expect(text.purpose).toMatch(/[가-힣]/);
      expect(text.instructions).toMatch(/[가-힣]/);
    }
  });

  test("a template's name is made free among the active profiles and changing the template keeps the choices already made", () => {
    expect(freeTarsProfileName("Bug fixer", ["Tars", "bug FIXER "])).toBe("Bug fixer 2");
    expect(freeTarsProfileName("Bug fixer", ["Bug fixer", "Bug fixer 2"])).toBe("Bug fixer 3");
    expect(freeTarsProfileName("x".repeat(60), [])).toHaveLength(40);
    expect(freeTarsProfileName("x".repeat(40), ["x".repeat(40)])).toHaveLength(40);
    const bugFixer = TARS_PROFILE_TEMPLATES.find((entry) => entry.id === "bugFixer")!;
    const chosen = { ...EMPTY_TARS_PROFILE_DRAFT, repositoryScope: ["/repo/app"], autonomy: "careful" as const, model: { providerId: "codex" as const, model: "m" } };
    const draft = tarsProfileDraftFromTemplate(bugFixer, t, PROFILES, chosen);
    // "Bug fixer" is taken by an active profile; an archived profile's name is free again.
    expect(draft.name).toBe("Bug fixer 2");
    expect(draft).toMatchObject({ repositoryScope: ["/repo/app"], autonomy: "careful", model: { providerId: "codex", model: "m" } });
    expect(tarsProfileDraftFromTemplate(bugFixer, t, [{ name: "Bug fixer", archivedAt: TARS_AT }]).name).toBe("Bug fixer");
  });

  test("a draft is held back for a missing name, a taken name, or a limited scope with no repository", () => {
    const draft = { ...EMPTY_TARS_PROFILE_DRAFT, name: "Notes" };
    expect(tarsProfileDraftProblem({ ...draft, name: "  " }, { limited: false, others: PROFILES })).toBe("nameMissing");
    expect(tarsProfileDraftProblem({ ...draft, name: " pr FINISHER" }, { limited: false, others: PROFILES })).toBe("nameTaken");
    expect(tarsProfileDraftProblem({ ...draft, name: "Old notes" }, { limited: false, others: PROFILES })).toBeNull();
    expect(tarsProfileDraftProblem(draft, { limited: true, others: PROFILES })).toBe("scopeMissing");
    expect(tarsProfileDraftProblem({ ...draft, repositoryScope: ["/repo/app"] }, { limited: true, others: PROFILES })).toBeNull();
    // A purpose pasted over several lines is saved as one.
    expect(tarsProfileCreateInput({ ...draft, purpose: "Keeps notes\n  and  \r\n lists" }, "profile-1").purpose).toBe("Keeps notes and lists");
  });
});

describe("Suggested for you", () => {
  const t = (key: string) => i18n.t(key as never) as string;
  const repositories = [{ repositoryPath: "/repo/api", repositoryName: "api-server" }];
  const render = (suggestions: Parameters<typeof TarsProfileSuggestions>[0]["suggestions"]) =>
    renderToStaticMarkup(createElement(TarsProfileSuggestions, { suggestions, repositories, onUse: () => {}, onDismiss: () => {} }));

  test("shows nothing without a suggestion", () => {
    expect(render([])).toBe("");
  });

  for (const lang of ["en", "ko"] as const) {
    test(`names each suggestion with the count it rests on (${lang})`, () => {
      applyAppLocale(lang);
      const html = render([
        { id: "repository:/repo/api", template: "general", repositoryPath: "/repo/api", matched: 9, total: 16 },
        ...TARS_PROFILE_SUGGESTION_KINDS.map((kind, index) => ({ id: `template:${kind}`, template: kind, matched: 4 + index, total: 16 })),
      ]);
      expect(html).toContain(`aria-label="${lang === "en" ? "Suggested for you" : "추천 프로필"}"`);
      expect(html).toContain(lang === "en" ? "9 of the 16 pieces of work in the last 60 days were in api-server." : "최근 60일 동안 맡긴 일 16건 중 9건이 api-server 저장소의 일이었습니다.");
      expect(html).toContain(lang === "en" ? "4 of the 16 pieces of work in the last 60 days were bug fixes." : "최근 60일 동안 맡긴 일 16건 중 4건이 버그 수정이었습니다.");
      for (const kind of TARS_PROFILE_SUGGESTION_KINDS) {
        expect(html).toContain(`data-tars-profile-suggestion="template:${kind}"`);
        expect(html).toContain(t(`shell:tars.profiles.templates.${kind}.name`));
      }
      // Every evidence line is a written sentence, not a key.
      expect(html).not.toContain("tars.profiles.suggestions");
      expect(html).toContain(`aria-label="${lang === "en" ? "Dismiss the suggestion api-server" : "api-server 추천 닫기"}"`);
    });
  }

  test("a repository suggestion fills a General profile for that repository, named after it", () => {
    const general = TARS_PROFILE_TEMPLATES.find((entry) => entry.id === "general")!;
    const draft = tarsProfileDraftFromSuggestion({ template: "general", repositoryScope: ["/repo/api"], name: "api-server" }, general, t, PROFILES);
    expect(draft).toMatchObject({ name: "api-server", repositoryScope: ["/repo/api"], purpose: tarsProfileTemplateText("general", t).purpose, maxConcurrentWork: 1 });
    expect(tarsProfileDraftFromSuggestion({ template: "general", repositoryScope: ["/repo/api"], name: "Bug fixer" }, general, t, PROFILES).name).toBe("Bug fixer 2");
    // A kind of work keeps its template's own name and works everywhere.
    const fixer = TARS_PROFILE_TEMPLATES.find((entry) => entry.id === "bugFixer")!;
    expect(tarsProfileDraftFromSuggestion({ template: "bugFixer", repositoryScope: [] }, fixer, t, [DEFAULT])).toMatchObject({ name: "Bug fixer", repositoryScope: [] });
  });

  test("a dismissal is remembered once", () => {
    dismissTarsProfileSuggestion("template:bugFixer");
    dismissTarsProfileSuggestion("template:bugFixer");
    dismissTarsProfileSuggestion("repository:/repo/api");
    expect(useTarsProfilesStore.getState().dismissedSuggestions).toEqual(["template:bugFixer", "repository:/repo/api"]);
  });
});

describe("notifications", () => {
  const persisted = (draft: ReturnType<typeof describeTarsNotifications>[number]): AppNotification => ({ ...draft, createdAt: TARS_AT, readAt: null });

  test("name the profile of the work and carry it, once there is more than one profile", () => {
    const drafts = describeTarsNotifications(snapshot(), PROFILES);
    const release = drafts.find((draft) => draft.payload?.responsibilityId === "release")!;
    expect(release.title).toBe("PR finisher needs your decision: Check the release");
    expect(release.payload).toMatchObject({ source: "tars", responsibilityId: "release", profileId: "pulls" });
    expect(readTarsNotificationTarget(persisted(release))).toMatchObject({ responsibilityId: "release", profileId: "pulls" });
    applyAppLocale("ko");
    expect(describeTarsNotifications(snapshot(), PROFILES).find((draft) => draft.payload?.responsibilityId === "release")!.title)
      .toBe("PR finisher 프로필이 결정을 기다립니다: Check the release");
  });

  test("stay as they were with one profile, and without the profile list", () => {
    const single = { ...snapshot(), responsibilities: snapshot().responsibilities.map((row) => ({ ...row, profileId: undefined })) };
    const plain = describeTarsNotifications(single);
    // An archived profile is not a second profile.
    expect(describeTarsNotifications(single, [DEFAULT, GONE])).toEqual(plain);
    expect(describeTarsNotifications(single, [DEFAULT])).toEqual(plain);
    expect(plain[0]!.title).toBe("Tars needs your decision: Check the release");
    expect(plain[0]!.payload).not.toHaveProperty("profileId");
    expect(readTarsNotificationTarget(persisted(plain[0]!))).not.toHaveProperty("profileId");
  });

  test("the sync reads the saved profiles when it writes a notification", async () => {
    const written: string[] = [];
    const sync = createTarsNotificationSync({
      getSnapshot: snapshot, getProfiles: () => PROFILES, notificationsReady: () => true, getNotifications: () => [],
      persist: async (drafts) => { for (const draft of drafts) written.push(draft.title); },
      markRead: async () => {},
    } as never);
    await sync.reconcile();
    expect(written).toContain("PR finisher needs your decision: Check the release");
  });

  test("opening one shows the profile its work belongs to before the panel looks for the work", () => {
    publishTarsProfiles(PROFILES);
    publishTarsSnapshot(snapshot());
    expect(useTarsProfilesStore.getState().activeId).toBe("default");
    requestTarsNotificationFocus({ responsibilityId: "release", decisionId: "tars:decision:message-release:0" });
    expect(useTarsProfilesStore.getState().activeId).toBe("pulls");
    // The request is still there for the profile's panel, which mounts after the switch.
    expect(useTarsNotificationFocusStore.getState().request).toMatchObject({ responsibilityId: "release" });
    clearTarsNotificationFocus(useTarsNotificationFocusStore.getState().request!.id);

    // A Bridge row or a task opens the work the same way.
    openTarsAt({ kind: "brief", responsibilityId: "crash" });
    expect(useTarsProfilesStore.getState().activeId).toBe("bugs");
  });

  test("work that is not in the last snapshot opens in the profile the notification carries; an archived or unknown one leaves the panel where it is", () => {
    publishTarsProfiles(PROFILES);
    setActiveTarsProfile("bugs");
    requestTarsNotificationFocus({ responsibilityId: "not-read-yet", profileId: "pulls" });
    expect(useTarsProfilesStore.getState().activeId).toBe("pulls");
    showTarsProfileOfWork("not-read-yet", "gone");
    expect(useTarsProfilesStore.getState().activeId).toBe("pulls");
    showTarsProfileOfWork("not-read-yet");
    expect(useTarsProfilesStore.getState().activeId).toBe("pulls");
    showTarsProfileOfWork("not-read-yet", "never-existed");
    expect(useTarsProfilesStore.getState().activeId).toBe("pulls");
  });
});

describe("the composer draft", () => {
  function draftBridges() {
    const saved = new Map<string, unknown>();
    const of = (id: string) => ({ getDraft: async () => (saved.get(id) ?? null) as never, saveDraft: async ({ draft }: { draft: unknown }) => { if (draft) saved.set(id, draft); else saved.delete(id); } });
    return { saved, of };
  }

  test("is kept per profile: switching saves the one on screen under its own profile and shows the other's", async () => {
    const { saved, of } = draftBridges();
    await hydrateTarsDraft(of("default"), "default");
    setTarsDraftText("for the default profile");
    await hydrateTarsDraft(of("bugs"), "bugs");
    expect(useTarsDraftStore.getState().text).toBe("");
    expect(useTarsDraftStore.getState().ready).toBe(true);
    expect(saved.get("default")).toMatchObject({ text: "for the default profile" });
    setTarsDraftText("for the bug fixer");
    await flushTarsDraft();
    expect(saved.get("bugs")).toMatchObject({ text: "for the bug fixer" });
    // Nothing of the bug fixer's reached the default profile's saved draft.
    expect(saved.get("default")).toMatchObject({ text: "for the default profile" });

    await hydrateTarsDraft(of("default"), "default");
    expect(useTarsDraftStore.getState().text).toBe("for the default profile");
    await hydrateTarsDraft(of("bugs"), "bugs");
    expect(useTarsDraftStore.getState().text).toBe("for the bug fixer");
  });

  test("after a restart each profile reads its own saved draft", async () => {
    const { saved, of } = draftBridges();
    saved.set("default", { text: "saved default", includeWorkingChanges: false, requestId: null });
    saved.set("pulls", { text: "saved finisher", includeWorkingChanges: false, requestId: null });
    await hydrateTarsDraft(of("pulls"), "pulls");
    expect(useTarsDraftStore.getState().text).toBe("saved finisher");
    await hydrateTarsDraft(of("bugs"), "bugs");
    expect(useTarsDraftStore.getState().text).toBe("");
    await hydrateTarsDraft(of("default"), "default");
    expect(useTarsDraftStore.getState().text).toBe("saved default");
  });

  test("an entry outside the panel fills the draft of the profile on screen", () => {
    const bridge = { getDraft: async (scope?: unknown) => scope as never, saveDraft: async () => {} } as unknown as TarsBridgeApi;
    expect(shownTarsProfileBridge(bridge)).toEqual({ bridge, profileId: "default" });
    publishTarsProfiles(PROFILES);
    setActiveTarsProfile("bugs");
    const shown = shownTarsProfileBridge(bridge);
    expect(shown.profileId).toBe("bugs");
    return expect(shown.bridge!.getDraft!()).resolves.toEqual({ profileId: "bugs" });
  });
});
