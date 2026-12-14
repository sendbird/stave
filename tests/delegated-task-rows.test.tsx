import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DelegatedTaskRowActions } from "@/components/session/DelegatedTaskRows";
import { BridgeDelegationCards } from "@/components/layout/BridgeDelegationCards";
import {
  DELEGATED_TASK_DETACHED_REASON,
  type DelegatedTaskActionResponse,
  type DelegatedTaskSummary,
} from "@/lib/runs/delegated-task";
import { resolveDelegatedTaskActionError } from "@/lib/runs/delegated-task-view";

function buildChild(
  overrides: Partial<DelegatedTaskSummary> = {},
): DelegatedTaskSummary {
  return {
    runId: "child-task:task-parent:review",
    stepId: "child-task:task-parent:review:turn",
    parentTaskId: "task-parent",
    delegationKey: "review",
    delegatedTaskId: "task-child",
    delegatedWorkspaceId: "workspace-child",
    delegatedTurnId: null,
    providerId: "claude-code",
    lifecycle: "detached",
    phase: "waiting",
    reason: null,
    attempt: 0,
    createdAt: "2026-08-10T00:00:00.000Z",
    updatedAt: "2026-08-10T00:00:01.000Z",
    completedAt: null,
    ...overrides,
  };
}

function renderRows(
  rows: readonly DelegatedTaskSummary[],
  errorByDelegationKey?: Record<string, string>,
  blockedByDelegationKey?: Record<string, "user-input" | "approval">,
) {
  return renderToStaticMarkup(
    createElement(BridgeDelegationCards, {
      rows,
      errorByDelegationKey,
      blockedByDelegationKey,
      busyDelegationKey: null,
      onOpen: () => {},
      onFollowUp: () => {},
      onRetry: () => {},
      onStop: () => {},
      onDetach: () => {},
    }),
  );
}

describe("BridgeDelegationCards", () => {
  test("renders nothing at all when the task has no children", () => {
    expect(renderRows([])).toBe("");
  });

  test("a listing that failed says so with Retry, instead of drawing no section", () => {
    const failed = (rows: readonly DelegatedTaskSummary[]) =>
      renderToStaticMarkup(
        createElement(BridgeDelegationCards, {
          rows,
          busyDelegationKey: null,
          listError: "runs bridge unavailable",
          onRetryList: () => {},
          onOpen: () => {},
          onFollowUp: () => {},
          onRetry: () => {},
          onStop: () => {},
          onDetach: () => {},
        }),
      );
    const empty = failed([]);
    expect(empty).toContain('role="alert"');
    expect(empty).toContain("Delegated tasks could not be listed.");
    expect(empty).toContain("Retry");
    // The rows that loaded before stay, under the same notice.
    const stale = failed([buildChild()]);
    expect(stale).toContain("Delegated tasks could not be listed.");
    expect(stale).toContain("review");
  });

  test("shows identity, phase and controls for a live delegation", () => {
    const html = renderRows([buildChild()]);

    expect(html).toContain('data-agent-summary="card"');
    expect(html).toContain("View progress");
    expect(html).toContain("Waiting");
    expect(html).toContain("review");
    expect(html).toContain("Open");
    expect(html).toContain("Follow-up");
    expect(html).toContain("Stop");
    expect(html).toContain("Detach");
    expect(html).not.toContain("Retry");
  });

  test("labels recorded model and effort as requested details", () => {
    const html = renderRows([
      buildChild({
        requestedModel: "gpt-5.3-codex",
        requestedEffort: "high",
      }),
    ]);

    // Catalog names and title-case effort, never raw ids or tokens.
    expect(html).toContain('data-agent-identity="GPT-5.3-Codex · High"');
    expect(html).not.toContain("gpt-5.3-codex");
    expect(html).toContain('title="Requested GPT-5.3-Codex · High"');

    const modelOnly = renderRows([
      buildChild({ requestedModel: "claude-sonnet-5" }),
    ]);
    expect(modelOnly).toContain('data-agent-identity="Claude Sonnet 5"');
    expect(modelOnly).not.toContain("· High");
  });

  test("reads a detached delegation apart from the row's reason line", () => {
    const html = renderRows([
      buildChild({ phase: "cancelled", reason: DELEGATED_TASK_DETACHED_REASON }),
    ]);

    expect(html).toContain("Detached");
    expect(html).toContain(DELEGATED_TASK_DETACHED_REASON);
  });

  test("shows the attempt only once the delegation has been retried", () => {
    expect(renderRows([buildChild({ attempt: 0 })])).not.toContain("Attempt");
    expect(renderRows([buildChild({ attempt: 1 })])).toContain("Attempt 2");
  });

  test("says a child is blocked on a person instead of showing its phase", () => {
    const running = buildChild({ phase: "running" });

    expect(renderRows([running])).toContain("Working");

    const html = renderRows([running], undefined, { review: "approval" });
    expect(html).toContain("Needs approval");
    expect(html).not.toContain(">Running<");
    expect(html).toContain('data-delegated-task-blocked="true"');
    expect(html).toContain("waiting on a tool approval");
  });

  test("names an unanswered question apart from an unanswered approval", () => {
    const html = renderRows([buildChild({ phase: "running" })], undefined, {
      review: "user-input",
    });

    expect(html).toContain("Needs answer");
    expect(html).toContain("asked a question");
  });

  test("leaves an unblocked row unmarked", () => {
    const html = renderRows([buildChild({ phase: "running" })]);

    expect(html).not.toContain("data-delegated-task-blocked");
    expect(html).not.toContain("Needs approval");
  });

  test("surfaces a refused action's message on the row it was sent from", () => {
    const refusal: DelegatedTaskActionResponse = {
      accepted: false,
      duplicate: false,
      reason: "stale-identity",
      message:
        "The child was retried after this control was shown. Review the latest attempt.",
      child: null,
    };
    const rowError = resolveDelegatedTaskActionError(refusal);
    expect(rowError).toBe(refusal.message);

    const html = renderRows([buildChild()], { review: rowError ?? "" });

    expect(html).toContain('role="alert"');
    expect(html).toContain(
      "The child was retried after this control was shown.",
    );
  });
});


test("managed Team controls allow opening a child while restricting mutation", () => {
  for (const phase of ["waiting", "running", "failed"] as const) {
    const html = renderToStaticMarkup(createElement(DelegatedTaskRowActions, {
      child: buildChild({ phase }), busy: false, readOnly: true,
      onOpen: () => {}, onFollowUp: () => {}, onRetry: () => {}, onStop: () => {}, onDetach: () => {},
    }));
    expect(html).toContain("Open");
    for (const control of ["Follow-up", "Stop", "Retry", "Detach"]) expect(html).not.toContain(control);
  }
});
