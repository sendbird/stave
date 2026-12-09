import { afterEach, describe, expect, jest, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatInputApprovalQueue } from "@/components/session/chat-input-approval-queue";
import {
  APPROVAL_DELIVERY_GUARD_MS,
  beginApprovalDelivery,
  readApprovalDeliveryPhase,
  resetApprovalDeliveriesForTest,
  settleApprovalDeliveriesExcept,
  settleApprovalDelivery,
} from "@/components/session/approval-delivery-guard";

const BASH = {
  messageId: "message-2",
  part: {
    type: "approval" as const,
    toolName: "Bash",
    description: "Run npm test",
    input: JSON.stringify({ command: "npm test -- --watch=false" }),
    requestId: "req-2",
    state: "approval-requested" as const,
  },
};
const READ = {
  messageId: "message-1",
  part: {
    type: "approval" as const,
    toolName: "Read",
    description: "Open .env",
    requestId: "req-1",
    state: "approval-requested" as const,
  },
};

describe("ChatInputApprovalQueue", () => {
  test("shows the shown request once, as one row with its position in the queue", () => {
    const html = renderToStaticMarkup(createElement(ChatInputApprovalQueue, {
      approvals: [BASH, READ],
      onResolveApproval: () => {},
      onDraftGuidance: () => {},
    }));

    // One request on screen, named by its tool and the command it would run.
    expect(html.match(/data-approval-request-id=/g)).toHaveLength(1);
    expect(html).toContain('data-approval-request-id="req-2"');
    expect(html).toContain(">Bash<");
    expect(html).toContain("npm test -- --watch=false");
    expect(html).toContain('aria-label="Bash needs your approval: npm test -- --watch=false"');
    // The queue reads as a position with steps, not a second card.
    expect(html).toContain("1 of 2");
    expect(html).toContain('aria-label="Previous request"');
    expect(html).toContain('aria-label="Next request"');
    expect(html).not.toContain("Open .env");
    // Decisions in the approval words; Cmd/Ctrl+Enter, the key every approval
    // card answers, is the shortcut for Allow once. A plain Enter is not.
    expect(html).toContain("Allow once");
    expect(html).toMatch(/aria-keyshortcuts="(Meta|Control)\+Enter"/);
    expect(html).not.toContain('aria-keyshortcuts="Enter"');
    expect(html).toContain("data-approval-shortcut");
    expect(html).toContain("Deny");
    // Details are folded: the description and full input wait behind the disclosure.
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-label="Show details"');
    expect(html).not.toContain("Run npm test<");
    expect(html).not.toContain("guide instead");
  });

  test("a controlled step shows the stepped-to request", () => {
    const html = renderToStaticMarkup(createElement(ChatInputApprovalQueue, {
      approvals: [BASH, READ],
      shownRequestId: "req-1",
      onResolveApproval: () => {},
    }));
    expect(html).toContain('data-approval-request-id="req-1"');
    expect(html).toContain("2 of 2");
    // Read names its file, and the description stands in when there is no input.
    expect(html).toContain("Open .env");
  });

  test("offers Always allow on the row whenever the runtime honors it, as the card does", () => {
    const always = { ...BASH, part: { ...BASH.part, supportsAllowAlways: true, trustedToolEntry: "bash:npm test" } };
    const withSupport = renderToStaticMarkup(createElement(ChatInputApprovalQueue, {
      approvals: [always],
      onResolveApproval: () => {},
      onDraftGuidance: () => {},
    }));
    const withoutSupport = renderToStaticMarkup(createElement(ChatInputApprovalQueue, {
      approvals: [BASH],
      onResolveApproval: () => {},
    }));
    // Answered through the host, which keeps no grant: not offered.
    const throughHost = renderToStaticMarkup(createElement(ChatInputApprovalQueue, {
      approvals: [always],
      allowAlways: false,
      onResolveApproval: () => {},
    }));

    // A button beside Allow once, with the details still folded: never a
    // link hidden behind the disclosure.
    expect(withSupport).toContain(">Always allow<");
    expect(withSupport).toContain('aria-expanded="false"');
    expect(withSupport).not.toMatch(/always allow Bash/i);
    expect(withoutSupport).not.toContain(">Always allow<");
    expect(throughHost).not.toContain(">Always allow<");
    // A single request has no position to step through.
    expect(withSupport).not.toContain("1 of 1");
  });

  test("names the risk the request reported on the row, and keeps who asked for the details", () => {
    const html = renderToStaticMarkup(createElement(ChatInputApprovalQueue, {
      approvals: [{
        ...BASH,
        requestedBy: "Explore",
        part: { ...BASH.part, risk: "network-access" as const, ownerAgentId: "agent-1" },
      }],
      onResolveApproval: () => {},
    }));
    expect(html).toMatch(/data-approval-risk="" title="Network access">Network access</);
    // The row keeps its width for the command; the asking subagent is named
    // in the folded details.
    expect(html).not.toContain("requested by");
    // A request without a risk shows none.
    const plain = renderToStaticMarkup(createElement(ChatInputApprovalQueue, {
      approvals: [BASH],
      onResolveApproval: () => {},
    }));
    expect(plain).not.toContain("data-approval-risk");
  });

  test("omits the keyboard hint when disabled and says why", () => {
    const html = renderToStaticMarkup(createElement(ChatInputApprovalQueue, {
      approvals: [{ ...READ, part: { ...READ.part, toolName: "Write", description: "Edit src/App.tsx" } }],
      disabled: true,
      disabledReason: "Managed elsewhere.",
      onResolveApproval: () => {},
    }));

    expect(html).toContain(">Write<");
    expect(html).toContain("Managed elsewhere.");
    expect(html).not.toMatch(/aria-keyshortcuts="[^"]*Enter"/);
    expect(html).not.toContain("data-approval-shortcut");
  });

  describe("delivery", () => {
    afterEach(() => {
      jest.useRealTimers();
      resetApprovalDeliveriesForTest();
    });
    const render = (approvals = [BASH, READ]) =>
      renderToStaticMarkup(createElement(ChatInputApprovalQueue, {
        taskId: "task-1",
        approvals,
        onResolveApproval: () => {},
      }));

    test("a sent decision blocks the row; after the guard it says delivery was not confirmed and reopens", () => {
      jest.useFakeTimers();
      expect(beginApprovalDelivery("task-1", "req-2")).toBe(true);
      const sending = render();
      expect(sending).toContain("Waiting for the provider to accept the decision");
      expect(sending).not.toContain("data-approval-delivery-unconfirmed");
      expect(sending).toMatch(/<button[^>]*disabled=""[^>]*>[\s\S]*?Allow once/);
      // A second decision for the same request is refused while the first is on its way.
      expect(beginApprovalDelivery("task-1", "req-2")).toBe(false);

      jest.advanceTimersByTime(APPROVAL_DELIVERY_GUARD_MS);
      expect(readApprovalDeliveryPhase("task-1", "req-2")).toBe("unconfirmed");
      const unconfirmed = render();
      expect(unconfirmed).toContain("data-approval-delivery-unconfirmed");
      expect(unconfirmed).toContain("Couldn&#x27;t confirm delivery. The request is still waiting, so you can choose again.");
      expect(unconfirmed).toMatch(/role="status"/);
      expect(unconfirmed).not.toContain("Waiting for the provider");
      expect(unconfirmed).not.toMatch(/<button[^>]*disabled=""[^>]*>[\s\S]*?Allow once/);
      // Choosing again is one more delivery for the same request.
      expect(beginApprovalDelivery("task-1", "req-2")).toBe(true);
    });

    test("a confirmed answer never reopens: the request leaves pending and its state goes with it", () => {
      jest.useFakeTimers();
      beginApprovalDelivery("task-1", "req-2");
      jest.advanceTimersByTime(APPROVAL_DELIVERY_GUARD_MS);
      // The request was answered meanwhile: only READ is still pending.
      settleApprovalDeliveriesExcept("task-1", new Set(["req-1"]));
      expect(readApprovalDeliveryPhase("task-1", "req-2")).toBeNull();
      const html = render([READ]);
      expect(html).toContain('data-approval-request-id="req-1"');
      expect(html).not.toContain("data-approval-delivery-unconfirmed");
      // A request answered while sending never turns unconfirmed later.
      beginApprovalDelivery("task-1", "req-1");
      settleApprovalDelivery("task-1", "req-1");
      jest.advanceTimersByTime(APPROVAL_DELIVERY_GUARD_MS);
      expect(readApprovalDeliveryPhase("task-1", "req-1")).toBeNull();
    });

    test("another task's delivery never blocks this row", () => {
      beginApprovalDelivery("task-2", "req-2");
      const html = render();
      expect(html).not.toContain("Waiting for the provider");
      expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>[\s\S]*?Allow once/);
    });
  });

  test("renders nothing without a pending request", () => {
    expect(renderToStaticMarkup(createElement(ChatInputApprovalQueue, {
      approvals: [],
      onResolveApproval: () => {},
    }))).toBe("");
  });
});
