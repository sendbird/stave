import { describe, expect, test } from "bun:test";
import { TARS_PROFILE_SUGGESTION_MAX, TARS_PROFILE_SUGGESTION_MIN_SAMPLE, TARS_PROFILE_SUGGESTION_WINDOW_DAYS, classifyTarsWorkKind, suggestTarsProfiles } from "@/lib/tars/profile-suggestions";

const NOW = Date.parse("2026-12-11T12:00:00.000Z");
const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(NOW - days * DAY).toISOString();
const DEFAULT = { id: "default", repositoryScope: [] as string[], archivedAt: null as string | null };

let serial = 0;
/** `count` pieces of work with this title, in the default profile and one repository unless said otherwise. */
function work(count: number, title: string, patch: { repositoryPath?: string; createdAt?: string; agentId?: string | null; profileId?: string } = {}) {
  return Array.from({ length: count }, () => ({ title: `${title} #${++serial}`, repositoryPath: "/repo/app", createdAt: daysAgo(3), agentId: null, ...patch }));
}
const suggest = (responsibilities: ReturnType<typeof work>, extra: Partial<Parameters<typeof suggestTarsProfiles>[0]> = {}) =>
  suggestTarsProfiles({ responsibilities, profiles: [DEFAULT], now: NOW, ...extra });

describe("what a piece of work was", () => {
  test("is read from its title in English or Korean, and from the agent it was given to", () => {
    expect(classifyTarsWorkKind({ title: "Fix the billing export on empty invoice lists", agentId: null })).toBe("bugFixer");
    expect(classifyTarsWorkKind({ title: "로그인 화면이 멈추는 버그", agentId: null })).toBe("bugFixer");
    expect(classifyTarsWorkKind({ title: "Look at the export", agentId: "debugger" })).toBe("bugFixer");
    expect(classifyTarsWorkKind({ title: "Address review comments on the search PR", agentId: null })).toBe("prFinisher");
    expect(classifyTarsWorkKind({ title: "검색 PR 리뷰 반영", agentId: null })).toBe("prFinisher");
    expect(classifyTarsWorkKind({ title: "Update the setup guide", agentId: null })).toBe("docsKeeper");
    expect(classifyTarsWorkKind({ title: "설치 문서 갱신", agentId: null })).toBe("docsKeeper");
    expect(classifyTarsWorkKind({ title: "Tighten the spacing of the settings sheet", agentId: null })).toBe("uiPolisher");
    expect(classifyTarsWorkKind({ title: "설정 화면 간격 정리", agentId: null })).toBe("uiPolisher");
    expect(classifyTarsWorkKind({ title: "Investigate why sync is slow on large repositories", agentId: null })).toBe("researcher");
    expect(classifyTarsWorkKind({ title: "동기화가 느린 이유 조사", agentId: null })).toBe("researcher");
    expect(classifyTarsWorkKind({ title: "Add a CSV export to the invoice list", agentId: null })).toBeNull();
  });

  test("takes the first kind that matches, and whole words only", () => {
    // A fix stays a fix whatever else its title names.
    expect(classifyTarsWorkKind({ title: "Fix the failing CI on the docs PR", agentId: null })).toBe("bugFixer");
    // "prefix", "build", "recipe" and "guideline" hold "fix", "ui", "ci" and "guide" but are other words.
    expect(classifyTarsWorkKind({ title: "Add a prefix option to the build recipe guideline", agentId: null })).toBeNull();
  });
});

describe("profile suggestions", () => {
  test("need a sample of at least eight pieces of work", () => {
    expect(TARS_PROFILE_SUGGESTION_MIN_SAMPLE).toBe(8);
    expect(suggest(work(7, "Fix a crash"))).toEqual([]);
    expect(suggest(work(8, "Fix a crash"))).toEqual([{ id: "template:bugFixer", template: "bugFixer", matched: 8, total: 8 }]);
  });

  test("count only the last sixty days", () => {
    expect(TARS_PROFILE_SUGGESTION_WINDOW_DAYS).toBe(60);
    const old = work(20, "Fix a crash", { createdAt: daysAgo(61) });
    expect(suggest(old)).toEqual([]);
    // Seven recent ones are under the sample however many older ones there are.
    expect(suggest([...old, ...work(7, "Fix a crash")])).toEqual([]);
    const edge = work(8, "Fix a crash", { createdAt: daysAgo(60) });
    expect(suggest(edge)).toHaveLength(1);
    // A time that cannot be read, or one in the future, is not counted.
    expect(suggest([...work(7, "Fix a crash"), ...work(1, "Fix a crash", { createdAt: "not a time" }), ...work(1, "Fix a crash", { createdAt: daysAgo(-1) })])).toEqual([]);
  });

  test("count only the work given to the default profile", () => {
    expect(suggest(work(12, "Fix a crash", { profileId: "bugs" }))).toEqual([]);
    const mixed = [...work(8, "Add a setting"), ...work(12, "Fix a crash", { profileId: "bugs" })];
    expect(suggest(mixed)).toEqual([]);
    expect(suggest([...work(4, "Add a setting"), ...work(4, "Fix a crash", { profileId: "default" })])).toEqual([{ id: "template:bugFixer", template: "bugFixer", matched: 4, total: 8 }]);
  });

  test("suggest a kind of work from four pieces of work and a quarter of the sample", () => {
    expect(suggest([...work(3, "Fix a crash"), ...work(5, "Add a setting")])).toEqual([]);
    expect(suggest([...work(4, "Fix a crash"), ...work(4, "Add a setting")])).toEqual([{ id: "template:bugFixer", template: "bugFixer", matched: 4, total: 8 }]);
    // Four of seventeen is under a quarter.
    expect(suggest([...work(4, "Fix a crash"), ...work(13, "Add a setting")])).toEqual([]);
    expect(suggest([...work(4, "Fix a crash"), ...work(12, "Add a setting")])).toHaveLength(1);
  });

  test("suggest a repository when the work spans several and half of it was in one, unless a profile already works there", () => {
    const sample = [...work(6, "Add a setting", { repositoryPath: "/repo/api" }), ...work(4, "Add a field", { repositoryPath: "/repo/app" })];
    expect(suggest(sample)).toEqual([{ id: "repository:/repo/api", template: "general", repositoryPath: "/repo/api", matched: 6, total: 10 }]);
    // All work in one repository says nothing about where to split.
    expect(suggest(work(10, "Add a setting", { repositoryPath: "/repo/api" }))).toEqual([]);
    // Under half.
    expect(suggest([...work(4, "Add a setting", { repositoryPath: "/repo/api" }), ...work(3, "Add a field"), ...work(2, "Add a page", { repositoryPath: "/repo/web" })])).toEqual([]);
    // Paths written differently are one repository.
    const spelled = [...work(3, "Add a setting", { repositoryPath: "/repo/api/" }), ...work(3, "Add a setting", { repositoryPath: "/repo/api" }), ...work(4, "Add a field")];
    expect(suggest(spelled)).toEqual([{ id: "repository:/repo/api", template: "general", repositoryPath: "/repo/api/", matched: 6, total: 10 }]);
    const scoped = { id: "api", repositoryScope: ["/repo/api/"], archivedAt: null };
    expect(suggest(sample, { profiles: [DEFAULT, scoped] })).toEqual([]);
    // An archived profile no longer works there.
    expect(suggest(sample, { profiles: [DEFAULT, { ...scoped, archivedAt: daysAgo(1) }] })).toHaveLength(1);
  });

  test("come at most three at a time, the strongest first, with ties in a fixed order", () => {
    expect(TARS_PROFILE_SUGGESTION_MAX).toBe(3);
    const sample = [
      ...work(5, "Fix a crash"), ...work(4, "Update the docs"), ...work(4, "Investigate the slow sync", { repositoryPath: "/repo/api" }),
      ...work(3, "Address review comments", { repositoryPath: "/repo/api" }),
    ];
    // 16 pieces of work: nine in /repo/app, five fixes, four each of docs and investigations, and three reviews (too few).
    const result = suggest(sample);
    expect(result.map((entry) => entry.id)).toEqual(["repository:/repo/app", "template:bugFixer", "template:researcher"]);
    expect(result.map((entry) => [entry.matched, entry.total])).toEqual([[9, 16], [5, 16], [4, 16]]);
    // The same input in another order gives the same suggestions.
    expect(suggest([...sample].reverse())).toEqual(result);
    expect(suggest(sample)).toEqual(result);
  });

  test("leave out what the user dismissed and bring up the next one", () => {
    const sample = [
      ...work(5, "Fix a crash"), ...work(4, "Update the docs"), ...work(4, "Investigate the slow sync", { repositoryPath: "/repo/api" }),
      ...work(3, "Address review comments", { repositoryPath: "/repo/api" }),
    ];
    expect(suggest(sample, { dismissed: ["repository:/repo/app", "template:bugFixer"] }).map((entry) => entry.id))
      .toEqual(["template:researcher", "template:docsKeeper"]);
    expect(suggest(sample, { dismissed: ["repository:/repo/app", "template:bugFixer", "template:researcher", "template:docsKeeper"] })).toEqual([]);
  });

  test("never suggest the General template for a kind of work", () => {
    expect(suggest(work(20, "Add a setting"))).toEqual([]);
  });
});
