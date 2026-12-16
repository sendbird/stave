import { TarsAllowRulesProvider, TarsAlwaysAllowButton } from "../src/components/tars/TarsAllowRules";
import { SETTINGS } from "./tars-test-context";
import type { TarsConversationSettings } from "../src/lib/tars/conversation";
import { afterEach, describe, expect, test } from "bun:test";
import { tarsRecordText } from "./tars-record-text";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyAppLocale, i18n } from "@/i18n";
import { TarsPublishCard, tarsPublishCardKey, type TarsPublishCardProps, type TarsPublishWords } from "../src/components/tars/TarsPublishCard";
import { TarsPublishRecordLine } from "../src/components/tars/TarsPublishRecordLine";
import { TarsPublishEntry } from "../src/components/tars/TarsPublishEntry";
import type { TarsPublishPreview, TarsPublishRecord, TarsPublishSource } from "../src/lib/tars/publication";
import type { TarsResponsibility } from "../src/lib/tars/types";

const NOW = "2026-11-05T00:00:00.000Z";
afterEach(async () => { applyAppLocale("en"); await i18n.changeLanguage("en"); });

const row = (patch: Partial<TarsResponsibility> = {}): TarsResponsibility => ({
  id: "checkout", requestId: "request-checkout", title: "Show the saved card first at checkout", instruction: "Do it.", acceptanceCriteria: ["Checkout shows the saved card first."],
  workspaceId: "source", repositoryPath: "/tmp/web", providerId: "codex", model: null, agentId: null, priority: 50, maxTurns: 30, revision: 4, state: "completed",
  detail: null, taskId: "task-checkout", executionWorkspaceId: "exec-checkout", agentRunId: "run-checkout", reverifyAfter: null, branchName: "feat/checkout-saved-card-3fa9c1",
  createdAt: NOW, updatedAt: NOW, ...patch,
});
const preview = (patch: Partial<TarsPublishPreview> = {}): TarsPublishPreview => ({ responsibilityId: "checkout", revision: 4, reason: null, repository: "example/web",
  repositoryUrl: "https://github.com/example/web", base: "main", head: "feat/checkout-saved-card-3fa9c1", changedFiles: 2,
  body: "## Summary\n\nShow the saved card first at checkout\n\n## Acceptance criteria\n\n- [x] Checkout shows the saved card first. (met)", publication: null, ...patch });

/** Renders the card and returns its markup and root props, so a test presses the real key handler without a DOM. */
function rendered(props: Partial<TarsPublishCardProps> = {}) {
  const calls: { publish: Array<[TarsPublishWords, TarsPublishSource]>; decline: number } = { publish: [], decline: 0 };
  const sink: { tree: ReactNode } = { tree: null };
  function Capture() {
    sink.tree = TarsPublishCard({ id: "publish:message:0", row: row(), preview: preview(), previewState: "ready",
      onPublish: (words, source) => { calls.publish.push([words, source]); }, onDecline: () => { calls.decline++; }, ...props });
    return sink.tree;
  }
  const html = renderToStaticMarkup(createElement(Capture));
  const root = isValidElement(sink.tree) ? sink.tree.props as { onKeyDown: (event: unknown) => void } : null;
  return { html, root: root!, calls, tree: sink.tree as ReactElement };
}
const press = (key: string, patch: Record<string, unknown> = {}) => {
  let prevented = false;
  return { event: { key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false, target: null, nativeEvent: { isComposing: false },
    preventDefault: () => { prevented = true; }, stopPropagation: () => {}, ...patch }, prevented: () => prevented };
};
const inside = (selector: string) => ({ closest: (query: string) => query.split(",").some((part) => part.trim() === selector) ? {} : null });

/** Every element in a rendered tree, depth first. */
function elements(node: ReactNode): ReactElement[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement(node)) return [];
  const props = node.props as { children?: ReactNode };
  return [node, ...elements(props.children)];
}

describe("publish card", () => {
  test("shows where the work goes, the editable words, the body and its tags", () => {
    const { html } = rendered();
    for (const text of ["Open a pull request?", "Show the saved card first at checkout", "example/web", "main", "feat/checkout-saved-card-3fa9c1", "2 files",
      "Draft PR", "Can&#x27;t be undone", "Acceptance criteria", "Open PR", "Decline"]) expect(html).toContain(text);
    // The body reads as rendered markdown first, with the switch to the raw text that is sent; no waiting badge.
    expect(html).toMatch(/data-tars-publish-body="" data-tars-publish-body-view="preview"/);
    expect(html).toMatch(/<h2[^>]*>Acceptance criteria<\/h2>/);
    expect(html).not.toContain("## Acceptance criteria");
    expect(html).toContain("data-tars-publish-body-toggle");
    for (const text of ["Preview", "Raw text"]) expect(html).toContain(text);
    expect(html).not.toContain("Awaiting your confirmation");
    // Open PR is the card's primary action, in the danger tone because it can't be undone; Enter stays its key.
    const confirm = html.match(/<button[^>]*data-tars-publish-confirm=""[^>]*>/)?.[0] ?? "";
    for (const attribute of ['data-variant="primary"', 'data-tone="danger"', 'aria-keyshortcuts="Enter"']) expect(confirm).toContain(attribute);
    // Prefilled from the title as a Conventional Commit subject, in editable fields.
    expect(html.match(/value="feat: show the saved card first at checkout"/g)).toHaveLength(2);
    expect(html).not.toContain("readonly");
    expect(html).toContain('data-tars-publish-rows="repository,base,head,changedFiles"');
    // Without conversation settings, this isolated card offers no standing permission.
    expect(html.toLowerCase()).not.toContain("always");
  });

  test("shows the missing source base and the replacement before confirmation", () => {
    const { html } = rendered({ preview: preview({ sourceBase: "int970" }) });
    expect(html).toContain('data-tars-publish-base-fallback=""');
    expect(html).toContain("Tars selected main, the remote default, because int970 was unavailable on origin.");
  });

  test("a preview from a different work or revision cannot be confirmed with Enter", () => {
    for (const stale of [preview({ revision: 3 }), preview({ responsibilityId: "other" })]) {
      const { html, root, calls } = rendered({ preview: stale });
      expect(html).toContain('role="alert"');
      root.onKeyDown(press("Enter").event);
      expect(calls.publish).toHaveLength(0);
    }
  });

  test("shows ready for review only when the current execution was verified", () => {
    const verified = rendered({ row: row({ resultVerifiedRunId: "run-checkout" }) }).html;
    const older = rendered({ row: row({ resultVerifiedRunId: "older-run" }) }).html;
    expect(verified).toContain("Ready for review");
    expect(verified).not.toContain("data-tars-publish-draft-tag");
    expect(older).toContain("data-tars-publish-draft-tag");
  });

  test.each(["opened", "failed"] as const)("an existing PR in state %s uses an update card without promising a new review status", (state) => {
    const publication = { state, failedStep: state === "failed" ? "pr" as const : null, commit: "a".repeat(40), branch: "feat/checkout-saved-card-3fa9c1",
      base: "main", commitMessage: "fix: checkout", title: "fix: checkout", url: "https://github.com/example/web/pull/12", number: 12, error: null, reason: null, updatedAt: NOW };
    const { html } = rendered({ row: row({ resultVerifiedRunId: "run-checkout", publication }), preview: preview({ publication }) });
    expect(html).toContain("Update the pull request?");
    expect(html).not.toContain("Ready for review");
    expect(html).not.toContain("data-tars-publish-draft-tag");
  });

  test("Enter publishes the words on the card, Esc declines, and both stay inside the card", () => {
    const { root, calls } = rendered({ initial: { commitMessage: "fix(checkout): keep the saved card first", title: "fix: keep the saved card first" } });
    const enter = press("Enter");
    root.onKeyDown(enter.event);
    expect(enter.prevented()).toBe(true);
    expect(calls.publish).toEqual([[{ commitMessage: "fix(checkout): keep the saved card first", title: "fix: keep the saved card first" }, "key"]]);
    const escape = press("Escape");
    root.onKeyDown(escape.event);
    expect(escape.prevented()).toBe(true);
    expect(calls.decline).toBe(1);
  });

  test("the confirm button is a click; Enter on a focused button, select or the body keeps its own meaning", () => {
    expect(tarsPublishCardKey(press("Enter").event)).toBe("publish");
    expect(tarsPublishCardKey(press("Enter", { target: inside("input") }).event)).toBe("publish");
    for (const selector of ["button", "select", "a", "[data-tars-publish-body]"])
      expect(tarsPublishCardKey(press("Enter", { target: inside(selector) }).event)).toBeNull();
    expect(tarsPublishCardKey(press("Enter", { repeat: true }).event)).toBeNull();
    expect(tarsPublishCardKey(press("Enter", { shiftKey: true }).event)).toBeNull();
    expect(tarsPublishCardKey(press("Enter", { nativeEvent: { isComposing: true } }).event)).toBeNull();
    expect(tarsPublishCardKey(press("Escape").event)).toBe("decline");
    const { tree, calls } = rendered();
    const confirm = elements(tree).find((element) => (element.props as Record<string, unknown>)["data-tars-publish-confirm"] !== undefined)!;
    (confirm.props as { onClick: () => void }).onClick();
    expect(calls.publish[0]?.[1]).toBe("click");
  });

  test("the message and title are editable fields with their own change handlers", () => {
    const { tree } = rendered();
    const fields = elements(tree).filter((element) => { const props = element.props as Record<string, unknown>; return "data-tars-publish-message" in props || "data-tars-publish-title" in props; });
    expect(fields).toHaveLength(2);
    for (const field of fields) expect(typeof (field.props as { onChange?: unknown }).onChange).toBe("function");
    const type = elements(tree).find((element) => "data-tars-publish-type" in (element.props as Record<string, unknown>))!;
    expect((type.props as { value: string }).value).toBe("feat");
  });

  test("work the host would refuse shows why and offers only Decline; nothing publishes while it loads", () => {
    const refused = rendered({ preview: preview({ reason: "noChanges", changedFiles: 0 }) });
    expect(refused.html).toContain("There is nothing to publish");
    expect(refused.html).not.toContain("data-tars-publish-confirm");
    expect(refused.html).not.toContain("data-tars-publish-message");
    refused.root.onKeyDown(press("Enter").event);
    expect(refused.calls.publish).toEqual([]);
    const loading = rendered({ preview: null, previewState: "loading" });
    expect(loading.html).toContain("Reading the workspace");
    loading.root.onKeyDown(press("Enter").event);
    expect(loading.calls.publish).toEqual([]);
  });

  test("a retry shows the step it continues from", () => {
    const failed = row({ publication: { state: "failed", failedStep: "push", commit: "f00ba12", branch: "feat/checkout-saved-card-3fa9c1", base: "main",
      commitMessage: "feat: x", title: "feat: x", url: null, number: null, error: "fatal: unable to access remote", reason: "publishFailed", updatedAt: NOW } });
    const { html } = rendered({ row: failed });
    expect(html).toContain('data-tars-publish-rows="repository,base,head,changedFiles,resume"');
    expect(html).toContain("Continues from");
    expect(html.match(/value="feat: x"/g)).toHaveLength(2);
    expect(html.match(/<input[^>]*data-tars-publish-message[^>]*>/)?.[0]).toContain("readOnly");
    expect(html.match(/<input[^>]*data-tars-publish-title[^>]*>/)?.[0]).not.toContain("readOnly");
  });

  test("Korean copy", async () => {
    applyAppLocale("ko"); await i18n.changeLanguage("ko");
    const { html } = rendered();
    for (const text of ["PR을 만들까요?", "기준 브랜치", "작업 브랜치", "파일 2개", "커밋 메시지", "PR 제목", "PR 열기", "거절", "되돌릴 수 없음"]) expect(html).toContain(text);
  });
});

describe("publish record and entry", () => {
  const record = (patch: Partial<TarsPublishRecord>): TarsPublishRecord => ({ requestId: "publish-click:1", source: "click", requestHash: "a".repeat(64), responsibilityId: "checkout",
    expectedRevision: 4, commitMessage: "feat: x", title: "feat: x", proposal: null, status: "applied", reason: null, error: null,
    url: "https://github.com/example/web/pull/12", number: 12, revision: 2, createdAt: NOW, updatedAt: NOW, ...patch });

  test("folds to one line: the pull request it opened, or why it was not published with Retry", () => {
    const opened = renderToStaticMarkup(createElement(TarsPublishRecordLine, { record: record({}), title: "Checkout" }));
    expect(tarsRecordText(opened)).toContain("PR #12 opened Checkout PR #12");
    expect(opened).toContain('aria-label="You did this in Tars"');
    expect(opened).toContain('href="https://github.com/example/web/pull/12"');
    const failed = renderToStaticMarkup(createElement(TarsPublishRecordLine, { record: record({ status: "rejected", reason: "publishFailed", error: "fatal: unable to access remote", url: null, number: null }),
      row: row({ publication: { state: "failed", failedStep: "push", commit: "f00ba12", branch: "b", base: "main", commitMessage: "feat: x", title: "feat: x", url: null, number: null,
        error: "fatal: unable to access remote", reason: "publishFailed", updatedAt: NOW } }), onRetry: () => {} }));
    expect(tarsRecordText(failed)).toContain("Not published");
    expect(failed).toContain("A publish step failed.");
    expect(failed).toContain("Stopped at: Push");
    expect(failed).toContain("fatal: unable to access remote");
    expect(failed).toContain("Retry");
  });

  test("a pull request opened against the remote default says which base was missing", () => {
    const changed = renderToStaticMarkup(createElement(TarsPublishRecordLine, { record: record({ base: "main", sourceBase: "int970" }), title: "Checkout" }));
    expect(changed).toContain('data-tars-publish-base-changed=""');
    expect(changed).toContain("Opened against main, the remote default, because int970 is not on the remote.");
    const unchanged = renderToStaticMarkup(createElement(TarsPublishRecordLine, { record: record({ base: "main" }), title: "Checkout" }));
    expect(unchanged).not.toContain("data-tars-publish-base-changed");
  });

  test("a failed PR creation shows the verified result separately and offers only publication recovery", () => {
    const publication = { state: "failed" as const, failedStep: "pr" as const, commit: "f00ba12", branch: "b", base: "main",
      agentRunId: "run-checkout", commitMessage: "fix: checkout", title: "fix: checkout", url: null, number: null,
      error: "creation failed", reason: "publishFailed" as const, updatedAt: NOW };
    const verified = row({ resultVerifiedRunId: "run-checkout", publication });
    const html = renderToStaticMarkup(createElement(TarsPublishEntry, { row: verified, onPublish: () => {} }));
    expect(html).toContain("Changes verified · PR creation failed");
    expect(html).toContain("Retry publishing");
    expect(html).not.toContain("Create PR");
    const readOnly = renderToStaticMarkup(createElement(TarsPublishEntry, { row: verified }));
    expect(readOnly).toContain("Changes verified · PR creation failed");
    expect(readOnly).not.toContain("Retry publishing");
    for (const other of [row({ publication }), row({ publication: { ...publication, agentRunId: "old" }, resultVerifiedRunId: "run-checkout" })]) {
      expect(renderToStaticMarkup(createElement(TarsPublishEntry, { row: other }))).not.toContain("Changes verified");
    }
  });

  test("completed work offers Create PR until its pull request is open, then links it", () => {
    const offer = renderToStaticMarkup(createElement(TarsPublishEntry, { row: row(), onPublish: () => {} }));
    expect(offer).toContain("Create PR");
    const open = renderToStaticMarkup(createElement(TarsPublishEntry, { row: row({ publication: { state: "opened", failedStep: null, commit: "f00ba12", branch: "b", base: "main",
      commitMessage: "feat: x", title: "feat: x", url: "https://github.com/example/web/pull/12", number: 12, error: null, reason: null, updatedAt: NOW } }), onPublish: () => {} }));
    expect(open).toContain("PR #12 open");
    expect(open).not.toContain("Create PR");
    expect(renderToStaticMarkup(createElement(TarsPublishEntry, { row: row({ state: "running" }), onPublish: () => {} }))).toBe("");
    expect(renderToStaticMarkup(createElement(TarsPublishEntry, { row: row({ detailCode: "acceptedWithoutVerification" }), onPublish: () => {} }))).toBe("");
  });
});

test("Always allow on the draft PR card saves its repository and publishes the words already reviewed", async () => {
  const { tree, calls } = rendered({ initial: { commitMessage: "fix: reviewed commit", title: "fix: reviewed title" } });
  const allow = elements(tree).find((element) => element.type === TarsAlwaysAllowButton)!;
  const saved: TarsConversationSettings[] = [];
  let button: ReactNode = null;
  function Capture() { button = TarsAlwaysAllowButton(allow.props as Parameters<typeof TarsAlwaysAllowButton>[0]); return button; }
  const html = renderToStaticMarkup(createElement(TarsAllowRulesProvider, { settings: SETTINGS, busy: false,
    configure: async (settings) => { saved.push(settings); return settings; }, children: createElement(Capture) }));
  expect(html).toContain("Always allow");
  await ((button as ReactElement<{ onClick: () => Promise<void> }>).props.onClick)();
  // The saved rule records when, so its "Always allowed" line sits there in the transcript.
  expect(saved[0]?.allowRules).toEqual([{ key: "publish", repositoryPath: "/tmp/web", savedAt: expect.any(String) }]);
  expect(calls.publish).toEqual([[{ commitMessage: "fix: reviewed commit", title: "fix: reviewed title" }, "click"]]);
});

for (const locale of ["en", "ko"] as const) test(`PR entry translates check states and uses pending for a different head (${locale})`, async () => {
  await applyAppLocale(locale);
  const publication = { state: "opened" as const, failedStep: null, commit: "a".repeat(40), branch: "work", base: "main",
    commitMessage: "fix: checks", title: "fix: checks", url: "https://github.com/example/web/pull/12", number: 12,
    error: null, reason: null, updatedAt: NOW };
  const copy = locale === "en" ? { pending: "PR checks pending", passed: "PR checks passed", failed: "PR checks: 2 failures", none: "No PR checks reported", unavailable: "PR checks unavailable" }
    : { pending: "PR 검사 대기 중", passed: "PR 검사 통과", failed: "PR 검사 2개 실패", none: "보고된 PR 검사 없음", unavailable: "PR 검사 확인 불가" };
  for (const state of ["pending", "passed", "failed", "none", "unavailable"] as const) {
    const html = renderToStaticMarkup(createElement(TarsPublishEntry, { row: row({ publication: { ...publication,
      checks: { state, failing: state === "failed" ? ["lint", "unit"] : [], checkedAt: NOW, headSha: publication.commit } } }) }));
    expect(html).toContain(`data-tars-pr-checks="${state}"`);
    expect(html).toContain(copy[state]);
    expect(html).toContain(publication.url);
  }
  const html = renderToStaticMarkup(createElement(TarsPublishEntry, { row: row({ publication: { ...publication,
    checks: { state: "passed", failing: [], checkedAt: NOW, headSha: "b".repeat(40) } } }) }));
  expect(html).toContain('data-tars-pr-checks="pending"');
  expect(html).not.toContain(copy.passed);
});


test("a stopped PR watch renders its actual state in English and Korean", async () => {
  const sha = "a".repeat(40);
  for (const locale of ["en", "ko"]) {
    applyAppLocale(locale); await i18n.changeLanguage(locale);
    for (const stopped of ["expired", "unavailable", "closed", "merged"] as const) {
      const work = row({ publication: { state: "opened", failedStep: null, commit: sha, branch: "work", base: "main", commitMessage: "fix: work", title: "fix: work",
        url: "https://github.com/example/web/pull/7", number: 7, error: null, reason: null, updatedAt: NOW,
        checks: { state: "pending", failing: [], checkedAt: NOW, headSha: sha },
        watch: { startedAt: NOW, nextAt: NOW, polls: 1, stopped, fixRounds: 0 } } });
      const html = renderToStaticMarkup(createElement(TarsPublishEntry, { row: work }));
      expect(html).toContain(`data-tars-pr-checks="${stopped}"`);
      expect(html).not.toContain('data-tars-pr-checks="pending"');
      expect(html).toContain(i18n.t(`shell:tars.prChecks.${stopped === "unavailable" ? "stoppedUnavailable" : stopped}`));
    }
  }
});
