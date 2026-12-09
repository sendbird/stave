import { describe, expect, test } from "bun:test";
import { projectTarsDecisions, selectAnswerableTarsDecisions, tarsAskRequestRef, tarsRecordedHoldReason, type TarsDecisionView } from "../src/lib/tars/decisions";
import type { TarsActionReceipt, TarsMessage } from "../src/lib/tars/conversation";
import type { TarsResponsibility } from "../src/lib/tars/types";

const NOW = "2026-12-09T00:00:00.000Z";
const HASH = "a".repeat(64);

const pending = (ref: string, workspaceId: string) => ({ kind: "question" as const, ref, requestId: "provider-1", messageId: "m1", taskId: `task-${ref}`,
  workspaceId, toolName: "AskUserQuestion", summary: "Which environment?", questions: [{ key: "env", question: "Which environment?", options: ["staging", "prod"] }] });
const work = (id: string, refs: string[]) => ({ id, title: "Payment flow", taskId: `task-${id}`, workspaceId: `ws-${id}`, state: "waiting", revision: 4,
  agentRunId: `run-${id}`, pendingRequests: refs.map((ref) => pending(ref, `ws-${id}`)), createdAt: NOW, updatedAt: NOW }) as unknown as TarsResponsibility;
const answerOption = (responsibilityId: string, ref: string) => ({ label: "Staging", rationale: "Safer.",
  effect: { kind: "control" as const, responsibilityId, expectedRevision: 4, operation: "answer" as const, input: { requestRef: ref, answers: { env: "staging" } } } });
const message = (id: string) => ({ id, role: "tars", text: "Which one?", createdAt: NOW, updatedAt: NOW }) as unknown as TarsMessage;
const askReceipt = (messageId: string, responsibilityId: string, ref: string): TarsActionReceipt => ({ messageId, actionIndex: 0, requestHash: HASH,
  action: { kind: "ask", question: "Which environment should I verify in?", options: [answerOption(responsibilityId, ref), { label: "Later", rationale: "Not sure.", effect: { kind: "reply" } }] },
  status: "proposed", responsibilityId: null, error: null, reason: null, revision: 1, createdAt: NOW, updatedAt: NOW }) as TarsActionReceipt;

function project(rows: TarsResponsibility[] | null) {
  return projectTarsDecisions({ messages: [message("m-a"), message("m-b")], receipts: [askReceipt("m-a", "work-a", "ref-a"), askReceipt("m-b", "work-b", "ref-b")],
    records: [], answers: [], activity: [], responsibilities: rows });
}

describe("a Tars question about a request waiting in a task", () => {
  test("two questions with the same title each keep their own request", () => {
    const views = project([work("work-a", ["ref-a"]), work("work-b", ["ref-b"])]);
    expect(views.map((view) => [view.id, view.state, tarsAskRequestRef(view.options)])).toEqual([
      ["ask:m-a:0", "waiting", { responsibilityId: "work-a", ref: "ref-a" }],
      ["ask:m-b:0", "waiting", { responsibilityId: "work-b", ref: "ref-b" }],
    ]);
  });

  test("a question whose request its task no longer lists is settled and cannot be answered", () => {
    // Work B's question was answered in its task: only A's stays answerable.
    const views = project([work("work-a", ["ref-a"]), work("work-b", [])]);
    expect(views.find((view) => view.id === "ask:m-b:0")).toMatchObject({ state: "retired", why: "settled" });
    expect(selectAnswerableTarsDecisions(views).map((view) => view.id)).toEqual(["ask:m-a:0"]);
    // Before a snapshot is read nothing is guessed: both wait, unchecked, so neither is answerable.
    const unknown = project(null);
    expect(unknown.map((view) => view.state)).toEqual(["waiting", "waiting"]);
    expect(selectAnswerableTarsDecisions(unknown)).toEqual([]);
  });

  test("options naming two different requests name none", () => {
    const options = [answerOption("work-a", "ref-a"), answerOption("work-a", "ref-other")].map((option) => ({ kind: "control" as const,
      control: { responsibilityId: option.effect.responsibilityId, expectedRevision: 4, operation: option.effect.operation, input: option.effect.input }, label: option.label, rationale: option.rationale }));
    expect(tarsAskRequestRef(options)).toBeNull();
    expect(tarsAskRequestRef([{ kind: "reply", label: "Later", rationale: "Not sure." }])).toBeNull();
  });

  test("a hold reason is the host's own record for the same request, never another request's", () => {
    const held = (ref: string): Pick<TarsDecisionView, "kind" | "options" | "matchedRules"> => ({ kind: "confirm",
      options: [{ kind: "control", control: { responsibilityId: "work-a", expectedRevision: 4, operation: "answer", input: { requestRef: ref, answers: { env: "staging" } } }, label: null, rationale: null }],
      matchedRules: [{ rule: "never answer for payments", why: "repository", value: "payments" }] });
    expect(tarsRecordedHoldReason([held("ref-a")], { responsibilityId: "work-a", ref: "ref-a" })).toEqual([{ rule: "never answer for payments", why: "repository", value: "payments" }]);
    expect(tarsRecordedHoldReason([held("ref-other")], { responsibilityId: "work-a", ref: "ref-a" })).toBeNull();
    expect(tarsRecordedHoldReason([held("ref-a")], { responsibilityId: "work-b", ref: "ref-a" })).toBeNull();
    // A hold without matched rules recorded no reason.
    expect(tarsRecordedHoldReason([{ ...held("ref-a"), matchedRules: undefined }], { responsibilityId: "work-a", ref: "ref-a" })).toBeNull();
  });
});
