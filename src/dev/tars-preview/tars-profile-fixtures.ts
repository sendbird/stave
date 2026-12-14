import { tarsMessageView, type TarsConversation, type TarsMessage } from "@/lib/tars/conversation";
import type { TarsComposerDraft } from "@/lib/tars/composer-draft";
import { CreateTarsProfileInputSchema, TARS_DEFAULT_PROFILE_ID, UpdateTarsProfileInputSchema, sortTarsProfiles, tarsProfileIdOf, tarsProfileNameKey,
  type TarsProfile, type TarsProfileResult } from "@/lib/tars/profiles";
import type { TarsBridgeApi, TarsChangedEvent, TarsSnapshot } from "@/lib/tars/types";

/** The profiles of `profiles=true`, beside the default one. */
export const TARS_PREVIEW_PROFILE_IDS = { bugs: "preview-bug-fixer", pulls: "preview-pr-finisher" } as const;

const STORAGE_KEY = "stave-preview-profiles";
const ENDED = new Set(["completed", "cancelled", "failed"]);

/**
 * `profiles=true`: three profiles over the tray's work. The default one keeps
 * the billing fix and the taken-over and finished work, the bug fixer runs a fix of its own and the
 * pull-request finisher holds the paused release check that waits for the
 * user, so another profile than the one on screen needs them.
 */
export function assignTarsProfileFixtures(snapshot: TarsSnapshot): TarsSnapshot {
  const billing = snapshot.responsibilities.find((row) => row.id === "billing");
  return { ...snapshot, responsibilities: [
    ...snapshot.responsibilities.map((row) => row.id === "release" ? { ...row, profileId: TARS_PREVIEW_PROFILE_IDS.pulls } : row),
    ...(billing ? [{ ...billing, id: "crash", requestId: "request-crash", title: "Fix the crash when a saved search is renamed", taskId: "task-crash", agentRunId: "run-crash",
      executionWorkspaceId: "exec-crash", branchName: "fix/saved-search-rename-7c1e0b42", profileId: TARS_PREVIEW_PROFILE_IDS.bugs }] : []),
  ] };
}

/**
 * `profiles=suggest`: nine finished fixes given to the default profile in the
 * last weeks, so the New profile dialog has a habit to suggest a profile from.
 * Their times count back from the real clock, which the suggestion reads.
 */
export function addTarsProfileSuggestionFixtures(snapshot: TarsSnapshot): TarsSnapshot {
  const base = snapshot.responsibilities.find((row) => row.id === "docs");
  if (!base) return snapshot;
  const titles = ["Fix the crash on an empty search", "Fix the broken avatar upload", "Fix the timezone bug in reminders", "Fix the login redirect loop", "Fix the duplicate invoice rows",
    "Fix the stale cache after sign-out", "Fix the regression in CSV import", "Fix the misaligned totals", "Fix the retry storm on timeouts"];
  return { ...snapshot, responsibilities: [...snapshot.responsibilities, ...titles.map((title, index) => {
    const at = new Date(Date.now() - (index + 2) * 86_400_000).toISOString();
    return { ...base, id: `habit-${index}`, requestId: `request-habit-${index}`, title, taskId: `task-habit-${index}`, agentRunId: null, executionWorkspaceId: `exec-habit-${index}`, createdAt: at, updatedAt: at };
  })] };
}

function seedProfiles(now: string, korean: boolean): TarsProfile[] {
  const base = { instructions: "", repositoryScope: [], autonomy: null, model: null, pinned: false, createdAt: now, updatedAt: now, archivedAt: null };
  return [
    // As the host creates it: pinned first, with no limit of its own.
    { ...base, id: TARS_DEFAULT_PROFILE_ID, name: "Tars", purpose: "", maxConcurrentWork: null, position: 0, pinned: true },
    { ...base, id: TARS_PREVIEW_PROFILE_IDS.bugs, name: korean ? "버그 수정" : "Bug fixer", position: 1, maxConcurrentWork: 1,
      purpose: korean ? "버그를 재현하고 원인을 고친 뒤 테스트로 확인합니다." : "Reproduces a bug, fixes its cause and proves it with a test.",
      instructions: korean ? "코드를 바꾸기 전에 먼저 실패를 재현합니다." : "Reproduce the failure before changing code." },
    { ...base, id: TARS_PREVIEW_PROFILE_IDS.pulls, name: korean ? "PR 마무리" : "PR finisher", position: 2, maxConcurrentWork: 3, autonomy: "careful",
      purpose: korean ? "열린 PR의 리뷰와 검사를 끝까지 챙깁니다." : "Carries open pull requests through review and checks." },
  ];
}

function seedMessages(profileId: string, now: string, korean: boolean, settings: Pick<TarsMessage, "providerId" | "model" | "maxTurns">): TarsMessage[] {
  const pair = profileId === TARS_PREVIEW_PROFILE_IDS.bugs
    ? korean ? ["저장한 검색의 이름을 바꾸면 앱이 멈춥니다. 고쳐 주세요.", "이름을 바꿀 때 멈추는 것을 재현했고, 원인을 찾는 중입니다."]
      : ["The app crashes when I rename a saved search. Please fix it.", "I reproduced the crash on rename and am finding its cause."]
    : profileId === TARS_PREVIEW_PROFILE_IDS.pulls
      ? korean ? ["릴리스 후보 PR을 마무리해 주세요.", "스테이징 배포가 끝날 때까지 릴리스 확인을 멈췄습니다. 다시 시작하려면 확인해 주세요."]
        : ["Finish the release candidate's pull request.", "I paused the release check until staging finishes deploying. Confirm to resume it."]
      : null;
  if (!pair) return [];
  return [{ id: `message-${profileId}`, requestId: `request-${profileId}`, text: pair[0]!, ...settings, revision: 2, state: "answered", reply: pair[1]!,
    decision: { reply: pair[1]!, actions: [] }, error: null, profileId, createdAt: now, updatedAt: now }];
}

/**
 * The preview bridge with profiles: the saved list and its commands, and for
 * every profile but the default one its own conversation and draft. The
 * default profile keeps the preview's conversation, as the host keeps the
 * rows saved before profiles.
 */
export function withTarsProfileFixtures(bridge: TarsBridgeApi, options: { now: string; korean: boolean; getSnapshot: () => TarsSnapshot }): TarsBridgeApi {
  const { now, korean } = options;
  let profiles: TarsProfile[] = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null") ?? seedProfiles(now, korean);
  const listeners = new Set<(event: TarsChangedEvent) => void>();
  const messages = new Map<string, TarsMessage[]>();
  const save = () => { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(profiles)); for (const listener of listeners) listener({ scope: "profiles" }); };
  const list = (includeArchived: boolean) => structuredClone([...sortTarsProfiles(profiles.filter((profile) => !profile.archivedAt)),
    ...(includeArchived ? profiles.filter((profile) => profile.archivedAt) : [])]);
  const refused = (refusal: NonNullable<TarsProfileResult["refusal"]>): TarsProfileResult => ({ profile: null, refusal });
  const taken = (name: string, except?: string) => profiles.some((profile) => !profile.archivedAt && profile.id !== except && tarsProfileNameKey(profile.name) === tarsProfileNameKey(name));
  const saved = (profile: TarsProfile): TarsProfileResult => { save(); return { profile: structuredClone(profile), refusal: null }; };
  const own = (scope?: { profileId?: string }) => { const id = tarsProfileIdOf(scope); return id === TARS_DEFAULT_PROFILE_ID ? null : id; };
  const settingsOf = async () => (await bridge.getConversation!()).settings;
  const messagesOf = async (profileId: string) => {
    if (!messages.has(profileId)) {
      const settings = await settingsOf();
      messages.set(profileId, seedMessages(profileId, now, korean, { providerId: settings?.providerId ?? "codex", model: settings?.model ?? "preview-model", maxTurns: settings?.maxTurns ?? 6 }));
    }
    return messages.get(profileId)!;
  };
  const draftKey = (profileId: string) => `stave-preview-draft-${profileId}`;

  return {
    ...bridge,
    onChanged: (listener) => {
      const off = bridge.onChanged?.(listener);
      listeners.add(listener);
      return () => { off?.(); listeners.delete(listener); };
    },
    profiles: {
      list: async (input) => list(input?.includeArchived ?? false),
      create: async (raw) => {
        const input = CreateTarsProfileInputSchema.parse(raw);
        const existing = profiles.find((profile) => profile.id === `preview-${input.requestId}`);
        if (existing) return { profile: structuredClone(existing), refusal: null };
        if (taken(input.name)) return refused("nameTaken");
        const at = new Date().toISOString();
        const { requestId, ...fields } = input;
        const profile: TarsProfile = { ...fields, id: `preview-${requestId}`.slice(0, 80), position: Math.max(0, ...profiles.map((entry) => entry.position)) + 1, createdAt: at, updatedAt: at, archivedAt: null };
        profiles.push(profile);
        return saved(profile);
      },
      update: async (raw) => {
        const { id, ...patch } = UpdateTarsProfileInputSchema.parse(raw);
        const profile = profiles.find((entry) => entry.id === id);
        if (!profile) return refused("notFound");
        if (profile.archivedAt) return refused("archived");
        if (patch.name !== undefined && taken(patch.name, id)) return refused("nameTaken");
        Object.assign(profile, patch, { updatedAt: new Date().toISOString() });
        return saved(profile);
      },
      archive: async ({ id }) => {
        const profile = profiles.find((entry) => entry.id === id);
        if (!profile) return refused("notFound");
        if (id === TARS_DEFAULT_PROFILE_ID) return refused("defaultProfile");
        const work = options.getSnapshot().responsibilities.filter((row) => tarsProfileIdOf(row) === id && !ENDED.has(row.state));
        if (work.length) return { profile: structuredClone(profile), refusal: "unfinishedWork",
          unfinished: { work: work.map((row) => ({ responsibilityId: row.id, title: row.title.slice(0, 120), state: row.state })), omittedWork: 0, messages: 0 } };
        profile.archivedAt = new Date().toISOString();
        return saved(profile);
      },
      restore: async ({ id }) => {
        const profile = profiles.find((entry) => entry.id === id);
        if (!profile) return refused("notFound");
        if (taken(profile.name, id)) return refused("nameTaken");
        profile.archivedAt = null;
        return saved(profile);
      },
      reorder: async ({ ids }) => {
        ids.forEach((id, position) => { const profile = profiles.find((entry) => entry.id === id); if (profile) profile.position = position; });
        save();
        return list(false);
      },
    },
    getConversation: async (input, scope) => {
      const base = await bridge.getConversation!(input);
      const profileId = own(scope);
      if (!profileId) return base;
      const conversation: TarsConversation = { settings: base.settings, activity: [], receipts: [], records: [],
        messages: (await messagesOf(profileId)).map((message) => tarsMessageView(structuredClone(message))), ...(base.view ? { view: { ...base.view, clearedAt: null } } : {}) };
      return conversation;
    },
    sendMessage: async (input, scope) => {
      const profileId = own(scope);
      if (!profileId) return bridge.sendMessage!(input);
      const settings = await settingsOf();
      if (!settings) throw new Error("Missing global settings.");
      const thread = await messagesOf(profileId);
      let message = thread.find((entry) => entry.requestId === input.requestId);
      if (!message) {
        const name = profiles.find((profile) => profile.id === profileId)?.name ?? profileId;
        const reply = korean ? `${name} 프로필의 대화에 저장했습니다.` : `Saved in the conversation of the profile ${name}.`;
        const at = new Date().toISOString();
        message = { ...input, providerId: settings.providerId, model: settings.model, maxTurns: settings.maxTurns, id: input.requestId, state: "answered", revision: 1,
          decision: { reply, actions: [] }, reply, error: null, profileId, createdAt: at, updatedAt: at } as TarsMessage;
        thread.push(message);
        sessionStorage.removeItem(draftKey(profileId));
      }
      return tarsMessageView(structuredClone(message));
    },
    getDraft: async (scope) => {
      const profileId = own(scope);
      if (!profileId) return bridge.getDraft!();
      return JSON.parse(sessionStorage.getItem(draftKey(profileId)) ?? "null") as TarsComposerDraft | null;
    },
    saveDraft: async (input, scope) => {
      const profileId = own(scope);
      if (!profileId) return bridge.saveDraft!(input);
      if (input.draft) sessionStorage.setItem(draftKey(profileId), JSON.stringify(input.draft));
      else sessionStorage.removeItem(draftKey(profileId));
    },
  };
}
