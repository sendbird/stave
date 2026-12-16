import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyAppLocale, i18n } from "@/i18n";
import { TarsTrayCard, type TarsTrayActions } from "../src/components/tars/TarsTray";
import { buildTarsSideViewFixtures } from "../src/dev/tars-preview/tars-side-fixtures";
import { buildTarsTrayFixtures } from "../src/dev/tars-preview/tars-fixtures";
import { buildTarsTray, type TarsTrayCard as TarsTrayCardModel } from "../src/lib/tars/tray-model";
import type { TarsResponsibility } from "../src/lib/tars/types";

// Ten minutes ago: the running fixture's run was last observed a minute ago, so its progress is current, not stale.
const start = new Date(Date.now() - 10 * 60_000);
const actions: TarsTrayActions = { busy: false, onAct() {}, onConfirm() {}, onOpenTask() {}, onShowInBridge() {}, onOpenSide() {}, onFollowUp() {}, onOpenWorkspace() {} };

/** The cases the card must read in three lines: my decision, running, queued, blocked, taken over, finished with a pull request. */
function cases(): Record<"waiting" | "running" | "queued" | "blocked" | "held" | "finished", TarsTrayCardModel> {
  const tray = buildTarsTrayFixtures(start);
  const side = buildTarsSideViewFixtures(start);
  const queued: TarsResponsibility = { ...tray.responsibilities[1]!, id: "queued", requestId: "request-queued", title: "Speed up the search index rebuild", state: "queued",
    queueWait: { code: "capacity", scope: "global", active: 1, limit: 1 }, branchName: undefined, taskId: null, agentRunId: null, executionWorkspaceId: null };
  const checkout = side.responsibilities.find((row) => row.id === "checkout")!;
  const published: TarsResponsibility = { ...checkout, publication: { state: "opened", failedStep: null, commit: "f00ba12", branch: "tars/checkout", base: "main",
    commitMessage: "fix: show the saved card first", title: checkout.title, url: "https://example.com/acme/shop/pull/42", number: 42, error: null, reason: null, updatedAt: start.toISOString() } };
  const model = buildTarsTray({ responsibilities: [...tray.responsibilities, queued, published, side.responsibilities.find((row) => row.id === "search")!],
    attentionItems: tray.attentionItems, runs: { ...tray.runs, ...side.runs }, pendingDecisions: tray.pendingDecisions });
  const card = (id: string) => Object.values(model.lanes).flat().find((value) => value.row.id === id)!;
  return { waiting: card("release"), running: card("billing"), queued: card("queued"), blocked: card("search"), held: card("migration"), finished: card("checkout") };
}

/** What the card shows before its detail is opened: everything ahead of the detail, which stays folded. */
function folded(html: string) {
  const at = html.indexOf("data-tars-card-detail=");
  return at < 0 ? html : html.slice(0, html.lastIndexOf("<", at));
}
const detailOf = (html: string) => html.slice(html.indexOf("data-tars-card-detail="));
/** The words a reader sees, without markup. */
const text = (html: string) => html.replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
const controls = (html: string) => [...html.matchAll(/<(button|a)\b[^>]*>/g)].map(([tag]) => tag);
const render = (card: TarsTrayCardModel, handlers: TarsTrayActions = actions) => renderToStaticMarkup(createElement(TarsTrayCard, { card, actions: handlers }));

describe("a Tars work card reads in three lines", () => {
  test("folded, a card holds its title link, the detail's chevron, one line that says who does what, and at most one button", async () => {
    await applyAppLocale("en");
    const expected = {
      waiting: { lane: "needsYou", actor: "you", line: "You: confirm Tars's proposal to resume this work", action: "Confirm resume", shortcuts: ["workspace"] },
      running: { lane: "running", actor: "tars", line: "Tars: on stage Cause, attempt 2", action: null, shortcuts: ["workspace"] },
      queued: { lane: "running", actor: "waiting", line: "Waiting: global limit · 1/1 slots used", action: "Start now", shortcuts: [] },
      blocked: { lane: "needsYou", actor: "you", line: "You: see which criteria are unmet", action: "Open report", shortcuts: ["changes", "workspace"] },
      held: { lane: "running", actor: "waiting", line: "Waiting: you took this over", action: "Hand back", shortcuts: ["workspace"] },
      finished: { lane: "done", actor: "done", line: "Done: PR #42 open", action: "Open PR #42", shortcuts: ["pullRequest", "changes", "workspace"] },
    } as const;
    for (const [name, card] of Object.entries(cases())) {
      const want = expected[name as keyof typeof expected];
      const html = render(card);
      const top = folded(html);
      expect(html, name).toContain(`data-tars-lane="${want.lane}"`);
      expect(html, name).toContain(`data-tars-next-actor="${want.actor}"`);
      // The whole line is on the card once, with only the actor's word weighted.
      expect(top, name).toContain(`title="${want.line.replaceAll("'", "&#x27;")}"`);
      expect(text(top), name).toContain(want.line);
      expect(top, name).toMatch(new RegExp(`<b[^>]*data-tars-next-who=""[^>]*>${want.line.slice(0, want.line.indexOf(":"))}</b>`));
      const shown = controls(top);
      const shortcuts = shown.filter((tag) => tag.includes("data-tars-shortcut")).map((tag) => /data-tars-shortcut="(\w+)"/.exec(tag)![1]);
      expect(shortcuts, name).toEqual([...want.shortcuts]);
      const primary = shown.filter((tag) => tag.includes("data-tars-card-primary"));
      expect(primary.length, name).toBe(want.action ? 1 : 0);
      if (want.action) expect(top, name).toContain(`>${want.action}<`);
      // Nothing else is a control here: the title (a link once the task exists), Manage, the chevron, the shortcuts, the button.
      const title = shown.filter((tag) => tag.includes("data-tars-card-title"));
      expect(shown.length, name).toBe(title.length + 2 + shortcuts.length + primary.length);
      expect(shown.filter((tag) => tag.includes("data-tars-card-details")), name).toHaveLength(1);
      expect(top, name).toContain("data-tars-more-actions");
      expect(top, name).toContain('aria-expanded="false"');
      // Owner, helpers, branch, model, goal, stages and the other controls are the detail's.
      for (const moved of ["Owner:", "helpers working", "data-tars-branch", "data-tars-model-selection", "Goal:", "data-run-segments", "data-tars-monitor-brief"])
        expect(top, `${name}: ${moved}`).not.toContain(moved);
      // The old state words are gone from the card: the line says the state as the next step.
      for (const word of ["Needs you", "Working", "Blocked", "Paused", "Queued", "Running", "Result ready", "Taken over"]) expect(top, `${name}: ${word}`).not.toContain(`>${word}<`);
    }
  });

  test("the title opens the work's task and is the card's name; the chevron beside it is the detail's disclosure", async () => {
    await applyAppLocale("en");
    const { running, queued } = cases();
    const html = render(running);
    const title = /<button[^>]*data-tars-card-title="link"[^>]*>/.exec(html)![0];
    expect(title).toContain(`data-tars-open-task="${running.row.taskId}"`);
    // The title names the card's region, and is not the disclosure any more.
    expect(title).not.toContain("aria-expanded");
    const titleId = /id="([^"]+)"/.exec(title)![1];
    expect(html).toContain(`aria-labelledby="${titleId}"`);
    const chevron = /<button[^>]*data-tars-card-details=""[^>]*>/.exec(html)![0];
    expect(chevron).toContain(`aria-label="Details of ${running.row.title}"`);
    expect(chevron).toContain('aria-expanded="false"');
    const detailId = /aria-controls="([^"]+)"/.exec(chevron)![1];
    expect(html).toContain(`id="${detailId}"`);
    // No "Open task" button anywhere on the card: the title is that link.
    expect(html).not.toContain(">Open task<");
    // Queued work has no task yet: the same title as text, with a hint, and nothing to press.
    const plain = render(queued);
    expect(plain).not.toContain('data-tars-card-title="link"');
    expect(plain).toMatch(/<span[^>]*title="The task opens once the work starts\."[^>]*data-tars-card-title="plain"/);
    expect(plain).not.toContain("data-tars-open-task");
  });

  test("the shortcut line is its own labelled group of links, each there only while its target exists and the view can open it", async () => {
    await applyAppLocale("en");
    const { finished, blocked } = cases();
    const html = folded(render(finished));
    expect(html).toContain(`<nav`);
    expect(html).toContain(`aria-label="Shortcuts for ${finished.row.title}"`);
    // Each is a real link or button with its words on it: the pull request opens in the browser, the rest inside Stave.
    const shortcut = (kind: string) => new RegExp(`<(a|button)[^>]*data-tars-shortcut="${kind}"[^>]*>(.*?)</\\1>`, "s").exec(html)!;
    expect(shortcut("pullRequest")[1]).toBe("a");
    expect(shortcut("pullRequest")[0]).toContain('href="https://example.com/acme/shop/pull/42"');
    expect(text(shortcut("pullRequest")[2]!)).toBe("PR #42");
    expect(text(shortcut("changes")[2]!)).toMatch(/^\d+ changed files?$/);
    expect(text(shortcut("workspace")[2]!)).toBe("Workspace");
    for (const tag of controls(html).filter((value) => value.includes("data-tars-shortcut"))) expect(tag).not.toContain("tabindex=\"-1\"");
    // A view that cannot open the side view or a workspace offers neither; the pull request still opens.
    const bare = folded(render(finished, { ...actions, onOpenSide: undefined, onOpenWorkspace: undefined }));
    expect([...bare.matchAll(/data-tars-shortcut="(\w+)"/g)].map((match) => match[1])).toEqual(["pullRequest"]);
    // Without a pull request the line starts at the changes; with nothing to open there is no line at all.
    expect([...folded(render(blocked)).matchAll(/data-tars-shortcut="(\w+)"/g)].map((match) => match[1])).toEqual(["changes", "workspace"]);
    expect(folded(render(cases().queued))).not.toContain("data-tars-card-shortcuts");
  });

  test("everything that left the three lines is still in the card's detail", async () => {
    await applyAppLocale("en");
    const { running, waiting, queued, held } = cases();
    const html = render({ ...running, row: { ...running.row, completionGoal: "implementation" } });
    const detail = detailOf(html);
    expect(detailOf(render(running))).not.toContain("data-tars-goal");
    expect(detailOf(render(queued))).not.toContain("data-tars-facts");
    for (const kept of ["2 helpers working", `data-tars-branch="${running.branch}"`, "data-tars-model-selection", "Goal:", 'data-run-segments="done,now,pending"',
      'data-tars-monitor-count="2/3"', "Follow up", "data-tars-monitor-brief", "data-tars-monitor-timeline"]) {
      expect(detail, kept).toContain(kept);
    }
    // The card's button is not offered a second time in the detail.
    const release = render(waiting);
    expect(release.split("Confirm resume").length - 1).toBe(1);
    expect(render(queued).split(">Start now<").length - 1).toBe(1);
    expect(render(held).split(">Hand back<").length - 1).toBe(1);
  });

  test("work still being prepared has a plain title with Manage and details", async () => {
    await applyAppLocale("en");
    const tray = buildTarsTrayFixtures(start);
    const preparing: TarsResponsibility = { ...tray.responsibilities.find((row) => row.id === "billing")!, state: "preparing", taskId: "tars-billing", executionWorkspaceId: null, agentRunId: null };
    const card = Object.values(buildTarsTray({ responsibilities: [preparing], attentionItems: [], runs: {} }).lanes).flat()[0]!;
    const html = render(card);
    // Manage and the chevron: its task is named before it exists, so the title is text.
    expect(controls(folded(html)).length).toBe(2);
    expect(html).toContain('data-tars-next="preparing"');
    expect(text(folded(html))).toContain("Tars: preparing the workspace");
    expect(html).not.toContain(">Open task<");
    expect(folded(html)).toContain("data-tars-more-actions");
  });

  test("work the user continued in its task says once whose turn it is, and keeps its stages in the detail", async () => {
    await applyAppLocale("en");
    const tray = buildTarsTrayFixtures(start);
    const billing = tray.responsibilities.find((row) => row.id === "billing")!;
    const followed: TarsResponsibility = { ...billing, followedRunId: billing.agentRunId!, detailCode: "followingUserRun", detail: "The host's own English words." };
    const card = Object.values(buildTarsTray({ responsibilities: [followed], attentionItems: [], runs: tray.runs }).lanes).flat()[0]!;
    const html = render(card);
    const top = folded(html);
    expect(html).toContain('data-tars-next="yourTurn"');
    expect(html).toContain('data-tars-lane="running"');
    expect(text(top)).toContain("Waiting: you are working in the task — Tars continues when you finish");
    expect(top).not.toContain("data-tars-card-primary");
    expect(detailOf(html)).toContain('data-run-segments="done,now,pending"');
  });

  test("the three lines read in Korean too", async () => {
    applyAppLocale("ko"); await i18n.changeLanguage("ko");
    try {
      const { waiting, finished, held } = cases();
      const release = folded(render(waiting));
      expect(text(release)).toContain("나: Tars의 재개 제안 확인");
      expect(release).toMatch(/<b[^>]*>나<\/b>/);
      expect(release).toContain(i18n.t("shell:tars.tray.confirm.resume"));
      expect(release).toContain(`aria-label="${waiting.row.title} 자세히"`);
      const checkout = folded(render(finished));
      expect(text(checkout)).toContain("끝남: PR #42 열림");
      expect(checkout).toContain("PR #42 열기");
      expect(text(checkout)).toContain("워크스페이스");
      expect(text(folded(render(held)))).toContain("대기: 직접 맡은 작업");
    } finally { applyAppLocale("en"); await i18n.changeLanguage("en"); }
  });
});

test("running work whose run this window has not read says that no progress was reported, never a step it did not see", async () => {
  await applyAppLocale("en");
  const { running } = cases();
  const card = { ...running, row: { ...running.row, state: "waiting" as const, detail: null }, run: null, progress: null };
  const html = folded(render(card));
  expect(text(html)).toContain("Tars: working — no progress reported yet");
});
