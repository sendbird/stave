import type { TarsActInput } from "@/lib/tars/conversation";
import type { TarsPendingRequest, TarsResponsibility, TarsSnapshot } from "@/lib/tars/types";

/**
 * `requests=approval | options | text | task | queue`: what the agents of
 * Tars-owned work ask the user, in the dock above the composer.
 * - `approval`: a helper task asks to run a command.
 * - `options`: the work's own agent asks a question with options and "Other answer".
 * - `text`: the work's own agent asks a question answered in words.
 * - `task`: a question only its task can answer (several picks).
 * - `queue`: four waiting at once (the three above and an approval cut to fit), oldest first.
 * `requestFailure=once` loses the first answer's reply; `requestFailure=refused` has the host refuse every answer.
 */
export type TarsAgentRequestPreview = "approval" | "options" | "text" | "task" | "queue";

export function isTarsAgentRequestPreview(value: string | null): value is TarsAgentRequestPreview {
  return value === "approval" || value === "options" || value === "text" || value === "task" || value === "queue";
}

export function addTarsAgentRequestFixtures(snapshot: TarsSnapshot, mode: TarsAgentRequestPreview, options: { start: Date; korean: boolean }): TarsSnapshot {
  const { korean } = options;
  const at = (minutes: number) => new Date(options.start.getTime() + minutes * 60_000).toISOString();
  const row = (patch: Partial<TarsResponsibility> & Pick<TarsResponsibility, "id" | "title">): TarsResponsibility => ({
    requestId: `request-${patch.id}`, instruction: "Do the requested work.", acceptanceCriteria: ["The checks pass on the reviewed revision."],
    workspaceId: "preview-workspace", executionWorkspaceId: `exec-${patch.id}`, repositoryPath: "/tmp/preview", providerId: "codex", model: null,
    agentId: null, priority: 50, maxTurns: 30, revision: 2, state: "waiting", detail: "The execution task is waiting for your input or approval.",
    detailCode: "waitingForUser", detailParams: null, taskId: `task-${patch.id}`, agentRunId: `run-${patch.id}`, reverifyAfter: null, createdAt: at(0), updatedAt: at(0), ...patch,
  });
  const request = (id: string, minute: number, patch: Partial<TarsPendingRequest> & Pick<TarsPendingRequest, "kind" | "taskId" | "workspaceId" | "summary">): TarsPendingRequest => ({
    ref: `preview-request-${id}`, requestId: `provider-${id}`, messageId: `message-${id}`, toolName: patch.kind === "approval" ? "Bash" : "AskUserQuestion", since: at(minute), ...patch,
  });
  // A helper of the migration's run asks: its task is not the work's own.
  const approval = request("approval", 1, { kind: "approval", taskId: "task-requests-migration-helper", workspaceId: "exec-requests-migration",
    summary: "Run the invoices migration — bun run db:migrate --target invoices" });
  const branchQuestion = korean ? "수정을 어느 기준 브랜치에 맞출까요?" : "Which base branch should the fix target?";
  const choice = request("options", 2, { kind: "question", taskId: "task-requests-billing", workspaceId: "exec-requests-billing", summary: branchQuestion,
    questions: [{ key: "base-branch", question: branchQuestion, options: ["main", "release/2.4"], allowCustom: true,
      descriptions: korean ? ["다음 정기 릴리스에 포함됩니다.", "지금 고객이 쓰는 버전에 핫픽스로 넣습니다."] : ["Ships with the next regular release.", "Hotfix for the version customers run now."] }] });
  const exportQuestion = korean ? "청구서가 없는 내보내기에는 무엇이 들어가야 하나요?" : "What should an export with no invoices contain?";
  const words = request("text", 3, { kind: "question", taskId: "task-requests-billing", workspaceId: "exec-requests-billing", summary: exportQuestion,
    questions: [{ key: "empty-export", question: exportQuestion, options: [], allowCustom: true }] });
  const cut = request("cut", 4, { kind: "approval", taskId: "task-requests-billing", workspaceId: "exec-requests-billing", truncated: true,
    summary: `${`Run the export checks — set -euo pipefail\n${Array.from({ length: 12 }, (_, index) => `bun test tests/export-${index}.test.ts --bail`).join(" && ")}`.slice(0, 499)}…` });
  const regionsQuestion = korean ? "어느 리전에 먼저 배포할까요? (여러 개 선택)" : "Which regions should ship first? (pick several)";
  const taskOnly = request("task", 2, { kind: "question", taskId: "task-requests-billing", workspaceId: "exec-requests-billing", summary: regionsQuestion,
    questions: [{ key: "regions", question: regionsQuestion, options: ["ap-northeast-2", "us-east-1", "eu-west-1"], taskOnly: true }] });
  const migration = row({ id: "requests-migration", title: "Migrate the invoices table", waitingTaskId: "task-requests-migration-helper",
    pendingRequests: mode === "approval" || mode === "queue" ? [approval] : undefined });
  const billingRequests = mode === "options" ? [choice] : mode === "text" ? [words] : mode === "task" ? [taskOnly] : mode === "queue" ? [choice, words, cut] : [];
  const billing = row({ id: "requests-billing", title: "Fix the billing export on empty invoice lists", agentId: "debugger", pendingRequests: billingRequests.length ? billingRequests : undefined,
    ...(billingRequests.some((entry) => entry.kind === "question") ? { stageAsksUser: true, stageWait: { kind: "question", blockKind: "input" } } : {}) });
  const added = [migration, billing].filter((entry) => entry.pendingRequests?.length);
  return { ...snapshot, responsibilities: [...snapshot.responsibilities.filter((entry) => !added.some((next) => next.id === entry.id)), ...added] };
}

/**
 * The host's answer to a request, against the preview snapshot: null when the
 * control is not an answer to a request, else the reason it is refused (or
 * null) and the row once the request left it. The task is never touched.
 */
export function previewTarsRequestAnswer(input: TarsActInput, row: TarsResponsibility | undefined):
  { reason: "requestUnavailable" | null; next: TarsResponsibility | null } | null {
  const ref = input.input?.requestRef;
  if (!ref || (input.operation !== "approve" && input.operation !== "deny" && input.operation !== "answer")) return null;
  const kind = input.operation === "answer" ? "question" : "approval";
  if (!row?.pendingRequests?.some((entry) => entry.ref === ref && entry.kind === kind)) return { reason: "requestUnavailable", next: null };
  const rest = row.pendingRequests.filter((entry) => entry.ref !== ref);
  return { reason: null, next: rest.length ? { ...row, revision: row.revision + 1, pendingRequests: rest }
    : { ...row, revision: row.revision + 1, state: "running", detail: null, detailCode: undefined, detailParams: undefined,
      stageAsksUser: undefined, stageWait: undefined, waitingTaskId: undefined, pendingRequests: undefined } };
}
