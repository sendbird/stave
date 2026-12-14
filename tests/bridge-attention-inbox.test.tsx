import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BridgeAttentionInbox, AgentRunSignOffControl } from "@/components/layout/BridgeAttentionInbox";
import type { BridgeAttentionItem } from "@/lib/bridge/attention-projection";
import { applyAppLocale } from "@/i18n";
import { nextFocusAfterLeaving } from "@/lib/bridge/inbox-focus";

function buildAttentionItem(overrides: Partial<BridgeAttentionItem> = {}): BridgeAttentionItem {
  return {
    id: "interaction:user-input:workspace-1:task-1:request-1",
    kind: "user-input",
    priority: 0,
    repositoryPath: "/workspace/project",
    repositoryName: "Project",
    workspaceId: "workspace-1",
    workspaceName: "checkout",
    taskId: "task-1",
    taskTitle: "Review checkout",
    requestId: "request-1",
    notificationId: "notification-1",
    createdAt: "2026-07-26T00:00:00.000Z",
    source: "notification",
    ...overrides,
  };
}

function renderInbox(
  items: BridgeAttentionItem[],
  overrides: { snoozedCount?: number; selectedAttentionId?: string } = {},
) {
  return renderToStaticMarkup(
    createElement(BridgeAttentionInbox, {
      items,
      selectedAttentionId: null,
      busyAttentionId: null,
      onOpen: () => {},
      onOpenTask: () => {},
      onMarkRead: () => {},
      onDismiss: () => {},
      onSnooze: () => {},
      onOpenPr: () => {},
      onClearReview: () => {},
      onRestoreSnoozed: () => {},
      onClearSelection: () => {},
      ...overrides,
    }),
  );
}

const REVIEW_ITEM = buildAttentionItem({
  id: "turn:result-ready:workspace-1:task-1:turn-1",
  kind: "result-ready",
  priority: 4,
  requestId: undefined,
  turnId: "turn-1",
});

describe("BridgeAttentionInbox", () => {
  test("offers a dismiss action for notification-backed questions", () => {
    expect(renderInbox([buildAttentionItem()])).toContain("Dismiss");
  });

  test("offers a dismiss action for notification-backed approvals", () => {
    expect(
      renderInbox([
        buildAttentionItem({
          id: "interaction:approval:workspace-1:task-1:request-1",
          kind: "approval",
        }),
      ]),
    ).toContain("Dismiss");
  });

  test("omits the dismiss action when the need has no notification", () => {
    expect(
      renderInbox([buildAttentionItem({ notificationId: undefined, source: "live" })]),
    ).not.toContain("Dismiss");
  });

  test("omits the dismiss action when the question still has a live request", () => {
    // A live need merged with its notification keeps the live source and the
    // notification id. Resolving the notification does not retract the live
    // request, so the item would come straight back with the count unchanged.
    expect(
      renderInbox([buildAttentionItem({ source: "live" })]),
    ).not.toContain("Dismiss");
  });

  test("offers snooze on a blocking row as well as a review row", () => {
    expect(renderInbox([buildAttentionItem()])).toContain("Snooze");
    // Review rows stay folded until selected, so unfold this one to see it.
    expect(
      renderInbox([REVIEW_ITEM], { selectedAttentionId: REVIEW_ITEM.id }),
    ).toContain("Snooze");
  });

  test("offers a bulk clear only once something is in review", () => {
    expect(renderInbox([REVIEW_ITEM])).toContain("Clear all");
    expect(renderInbox([REVIEW_ITEM])).toContain("Clear the 1 item in review");
    // Nothing in the blocking rail may be cleared in bulk: an agent is waiting.
    expect(renderInbox([buildAttentionItem()])).not.toContain("Clear all");
  });

  test("offers bulk management with the full attention count, including folded outcomes", () => {
    const markup = renderInbox([buildAttentionItem(), REVIEW_ITEM]);
    expect(markup).toContain("Manage 2 items");
    expect(renderInbox([buildAttentionItem()])).toContain("Manage 1 item");
    expect(renderInbox([])).not.toContain("Manage");
    applyAppLocale("ko");
    try {
      expect(renderInbox([buildAttentionItem(), REVIEW_ITEM])).toContain("항목 2개 관리");
    } finally {
      applyAppLocale("en");
    }
  });

  test("names the tiers with Bridge's shared vocabulary", () => {
    const markup = renderInbox([buildAttentionItem(), REVIEW_ITEM]);
    expect(markup).toContain(">Action required</h2>");
    expect(markup).toContain(">In review</span>");
    expect(markup).not.toContain("Worth a look");
    expect(renderInbox([REVIEW_ITEM])).toContain("No action required");
  });

  test("translates the row's accessible names", () => {
    const markup = renderInbox([buildAttentionItem()]);
    expect(markup).toContain('aria-label="Open question for Review checkout in checkout"');
    expect(markup).toContain('aria-label="Dismiss question for Review checkout in checkout"');
    applyAppLocale("ko");
    try {
      const korean = renderInbox([buildAttentionItem()]);
      expect(korean).toContain('aria-label="checkout의 Review checkout 작업: 질문 열기"');
      expect(korean).toContain(">조치 필요</h2>");
      expect(korean).not.toContain("Open question");
    } finally {
      applyAppLocale("en");
    }
  });

  test("the live region says what the count counts, in a sentence", () => {
    const second = buildAttentionItem({ id: "interaction:user-input:workspace-1:task-2:request-2", taskId: "task-2", requestId: "request-2" });
    const liveRegion = (markup: string) => markup.match(/data-testid="bridge-attention-count"[^>]*>(.*?)<\/span>/)?.[1] ?? "";
    const markup = renderInbox([buildAttentionItem(), second]);
    expect(markup).toMatch(/aria-live="polite"[^>]*data-testid="bridge-attention-count"/);
    expect(liveRegion(markup)).toBe("2 waiting on you");
    expect(liveRegion(renderInbox([buildAttentionItem()]))).toBe("1 waiting on you");
    // With nothing waiting the empty state says so; the region only announces it.
    expect(renderInbox([])).toContain("Nothing is waiting on you");
    applyAppLocale("ko");
    try {
      expect(liveRegion(renderInbox([buildAttentionItem(), second]))).toBe("2개가 기다리는 중");
    } finally {
      applyAppLocale("en");
    }
  });

  test("accounts for snoozed rows and offers to restore them", () => {
    const markup = renderInbox([buildAttentionItem()], { snoozedCount: 3 });
    expect(markup).toContain("3 snoozed");
    expect(markup).toContain("Restore");
  });

  test("says nothing about snoozed rows when none are hidden", () => {
    expect(renderInbox([buildAttentionItem()])).not.toContain("snoozed");
  });

  test("a sign-off that failed from Bridge says why on its row, not only in a tooltip", () => {
    const render = (failure: string | null) =>
      renderToStaticMarkup(
        createElement(AgentRunSignOffControl, { label: "Start Build", disabled: false, failure, onSignOff: () => {} }),
      );
    const failed = render("gh is signed out.");
    expect(failed).toContain("Start Build");
    expect(failed).toMatch(/role="alert"[^>]*>gh is signed out\.</);
    expect(failed).not.toContain('title="gh is signed out."');
    expect(render(null)).not.toContain('role="alert"');
  });
});

describe("focus after a row leaves the inbox", () => {
  test("goes to the row that followed it", () => {
    expect(nextFocusAfterLeaving(["a", "b", "c"], "b", ["a", "c"])).toBe("c");
  });

  test("goes back to the row before it when it was last", () => {
    expect(nextFocusAfterLeaving(["a", "b", "c"], "c", ["a", "b"])).toBe("b");
  });

  test("skips rows that left with it", () => {
    expect(nextFocusAfterLeaving(["a", "b", "c", "d"], "b", ["a", "d"])).toBe("d");
    expect(nextFocusAfterLeaving(["a", "b", "c"], "c", ["a"])).toBe("a");
  });

  test("has nowhere to go when no row is left or the row was never shown", () => {
    expect(nextFocusAfterLeaving(["a"], "a", [])).toBeNull();
    expect(nextFocusAfterLeaving(["a", "b"], "x", ["a", "b"])).toBeNull();
  });
});
