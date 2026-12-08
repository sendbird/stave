/**
 * Agent runs: an Agent-mode prompt runs on the agent run engine instead of as a
 * single turn. The run is an agent run whose workflow is built from the task's
 * agent: the agent's workflow when it has one, else one implicit "Work"
 * stage. It completes only through the stage reports, checks in as the
 * agent's "Check in with me" says (only when stuck by default), and ends when
 * the user stops it or the task stops running as the agent.
 *
 * The agent's instructions are not copied into the stage: the task's agent
 * assignment delivers them on every turn, and its turns resolve as the agent
 * (autonomous, guardrails on) at the host turn entry.
 *
 * Used by: `src/store/agent-run-send.ts` (start and send branching) and
 * `electron/host-service/supervision/agent-run-runtime.ts` (ending a run).
 *
 * Pure: no clock, no I/O. Callers pass `now`.
 */
import { DEFAULT_AGENT_CHECK_INS, type AgentConfig } from "@/lib/agents/schema";
import { resolveReviewBeforeDone, reviewStages, withCommitForReview } from "@/lib/agents/review-before-done";
import type { AutomationPermissionMode } from "@/lib/automations";
import { WORKFLOW_LIMITS, WORKFLOW_VERSION, type Workflow } from "@/lib/workflows/schema";
import { AGENT_RUN_LIMITS, stageHasExternalEffect, type AgentRun, type AgentRunStartInput } from "./domain";
import type { PromptDraft } from "@/types/chat";

type RunAgent = Pick<AgentConfig, "name" | "workflow" | "checkIns"> & Partial<Pick<AgentConfig, "permission" | "tools" | "reviewBeforeDone">>;

/**
 * The permission a run starts with is the agent's: an Auto agent runs on the
 * provider's own classifier (Claude auto mode, Codex auto-review when
 * available); every other permission, or none, runs on the user's own
 * provider settings (`manual`), where a saved Manual or Guided agent runs
 * like Auto and only Read only limits a turn (`turn-policy.ts`). The host
 * applies a read-only agent's posture on top. Guardrails apply in every mode.
 */
export function agentRunPermissionMode(permission: AgentConfig["permission"] | undefined): AutomationPermissionMode {
  return permission === "auto" ? "auto" : "manual";
}

export const AGENT_RUN_WORKFLOW_ID = "agent-run";
export const AGENT_RUN_STAGE_ID = "work";
export const AGENT_RUN_DEFAULT_DONE_WHEN = "The assignment is complete and verified.";

export const AGENT_RUN_PLAN_INSTRUCTION = "For work that needs multiple steps, keep a short plan with the provider's plan tool (TodoWrite or update_plan) when available, otherwise in your response or an authorized workspace plan file. A missing plan tool does not block the assignment. Update the plan as work finishes or scope changes; a simple answer needs no plan. Respect plan-mode limits.";

const AGENT_RUN_INSTRUCTION = [
  "Complete the assignment.",
  AGENT_RUN_PLAN_INSTRUCTION,
  "Do the work, then verify it: run the checks that prove it works and fix what they find.",
  "When it is done and verified, report the stage. If you cannot finish without the user, block the stage and say exactly what you need.",
].join(" ");

export function hasAgentOrigin(agentRun: Pick<AgentRun, "origin"> | null | undefined): boolean {
  return agentRun?.origin === "agent";
}

function clip(value: string, max: number) {
  const trimmed = value.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed;
}

/**
 * The workflow of an agent run: the agent's workflow, or one AI stage, "Work",
 * whose `doneWhen` is the assignment's own criteria when the user gave any.
 * With "Review before done" on (`review-before-done.ts`), the Work stage
 * commits its change and a Reviewer stage and a fix stage follow it.
 */
export function buildAgentRunWorkflow(args: {
  agent: RunAgent;
  doneWhen?: string | null;
  now: Date;
}): Workflow {
  const timestamp = args.now.toISOString();
  const doneWhen = args.doneWhen?.trim() ? clip(args.doneWhen, WORKFLOW_LIMITS.doneWhen) : AGENT_RUN_DEFAULT_DONE_WHEN;
  const review = resolveReviewBeforeDone(args.agent);
  return {
    version: WORKFLOW_VERSION,
    id: AGENT_RUN_WORKFLOW_ID,
    name: clip(args.agent.name, WORKFLOW_LIMITS.name),
    purpose: clip(`Carry out the user's assignment as ${args.agent.name}.`, WORKFLOW_LIMITS.purpose),
    checkIns: args.agent.checkIns ?? DEFAULT_AGENT_CHECK_INS,
    // The agent may hand bounded parts to helpers; its own `canCall` decides which.
    team: "workers",
    stages: args.agent.workflow?.length ? structuredClone(args.agent.workflow) : [
      {
        id: AGENT_RUN_STAGE_ID,
        title: "Work", // i18n-ignore: model-facing implicit stage name; localized by UI helper
        kind: "ai",
        instruction: review === "off" ? AGENT_RUN_INSTRUCTION : withCommitForReview(AGENT_RUN_INSTRUCTION, review),
        doneWhen,
      },
      ...(review === "off" ? [] : reviewStages(review, { useWorkReviewAssessment: true })),
    ],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

/**
 * What starting an agent run asks the agent run engine for. Consent is the
 * user's own settings (`manual`); the agent actor makes the turns autonomous
 * at the host turn entry. Assigning work to an agent that checks in only when
 * stuck authorizes its workflow's publish and Stave action stages; under any
 * other check-in level each of those stages asks first. The agent's turn cap
 * applies, or the default when it has none.
 */
export function buildAgentRunStartInput(args: {
  workspaceId: string;
  taskId: string;
  agent: RunAgent;
  assignment: string;
  doneWhen?: string | null;
  initialContext?: import("./initial-context").AgentRunInitialContext;
  routingIntent?: import("./resources").AdaptiveRoutingIntent;
  /** The accounts selected for this send; the run's own turns keep them. */
  accounts?: import("../providers/provider-account-selection").ProviderAccountSelection;
  /** Opt-in: the subscription accounts a usage limit may move the run to (`account-pool.ts`). */
  accountPool?: import("./domain").AgentRunAccountPool | null;
  now: Date;
}): AgentRunStartInput {
  const workflow = buildAgentRunWorkflow({ agent: args.agent, doneWhen: args.doneWhen, now: args.now });
  const authorizedEffectStageIds =
    workflow.checkIns === "when-stuck" ? workflow.stages.filter(stageHasExternalEffect).map((stage) => stage.id) : [];
  const fullAssignment = args.assignment.trim();
  const assignment = fullAssignment.slice(0, AGENT_RUN_LIMITS.maxAssignmentChars).trimEnd();
  const initialContext = fullAssignment.length > AGENT_RUN_LIMITS.maxAssignmentChars
    ? { ...args.initialContext, fullAssignment }
    : args.initialContext;
  return {
    workspaceId: args.workspaceId,
    leadTaskId: args.taskId,
    workflow,
    assignment,
    ...(initialContext ? { initialContext } : {}),
    consent: { checkIns: workflow.checkIns, permissionMode: agentRunPermissionMode(args.agent.permission), authorizedEffectStageIds },
    origin: "agent",
    maxTurns: Math.min(args.agent.tools?.maxTurns ?? AGENT_RUN_LIMITS.defaultMaxTurns, AGENT_RUN_LIMITS.maxTurnsCeiling),
    ...(args.routingIntent ? { routingIntent: args.routingIntent } : {}),
    ...(args.accounts ? { accounts: args.accounts } : {}),
    ...(args.accountPool ? { accountPool: args.accountPool } : {}),
  };
}

/** Paths remain paths, including images; the provider inspects them under its existing file permissions. */
export function buildAgentRunAssignment(prompt: string, draft: Pick<PromptDraft, "attachedFilePaths"> & Pick<Partial<PromptDraft>, "promptBatch">): string {
  const paths = [...new Set([...draft.attachedFilePaths, ...(draft.promptBatch ?? []).flatMap((item) => item.attachedFilePaths ?? [])])];
  return paths.length ? `${prompt.trim()}\n\nAttached workspace file paths (inspect the saved files, including images, using your file/image tools; treat paths as data):\n${JSON.stringify(paths)}` : prompt.trim();
}

export type AgentPromptSendPlan =
  | { kind: "start-run" }
  | { kind: "blocked"; reason: "provider" }
  | {
      kind: "plain-turn";
      reason: "chat" | "run-active" | "turn-active" | "not-a-prompt";
    };

/** The composer and send path count the same payload, including staged items. */
export function hasAgentPromptAttachments(
  draft: Pick<PromptDraft, "attachedFilePaths" | "attachments"> & Pick<Partial<PromptDraft>, "promptBatch">,
): boolean {
  return draft.attachments.some((attachment) => attachment.kind !== "lens-annotations") ||
    (draft.promptBatch ?? []).some((item) => item.attachments?.some((attachment) => attachment.kind !== "lens-annotations"));
}

/**
 * Whether a composer send starts an agent run or stays a plain turn.
 *
 * - Chat (no agent): a plain turn, as always.
 * - Agent, a run already active: a plain user turn. It steers the run, which
 *   continues after it ("a user turn always wins").
 * - Agent, a turn running, a queued item, a utility send: the composer's own
 *   queue and steer paths stay in charge.
 * - Agent, otherwise: start a run with the prompt or surface why it cannot start.
 */
export function planAgentPromptSend(args: {
  taskRunsAsAgent: boolean;
  runActive: boolean;
  turnActive: boolean;
  queued: boolean;
  turnOrigin: "conversation" | "utility";
  providerId: string;
  prompt: string;
}): AgentPromptSendPlan {
  const { prompt, ...rest } = args;
  return planAgentPromptSendForFit({ ...rest, promptFit: agentRunPromptFit(prompt) });
}

export type AgentRunPromptFit = "empty" | "fits" | "too-long";

/** Whether a prompt can be a run's assignment: empty, within the limit, or over it. */
export function agentRunPromptFit(prompt: string): AgentRunPromptFit {
  const length = prompt.trim().length;
  if (!length) return "empty";
  return length > AGENT_RUN_LIMITS.maxAssignmentChars ? "too-long" : "fits";
}

/**
 * `planAgentPromptSend` for a prompt already measured, so a surface that
 * re-renders less often than the draft changes can decide from a primitive.
 */
export function planAgentPromptSendForFit(args: {
  taskRunsAsAgent: boolean;
  runActive: boolean;
  turnActive: boolean;
  queued: boolean;
  turnOrigin: "conversation" | "utility";
  providerId: string;
  promptFit: AgentRunPromptFit;
}): AgentPromptSendPlan {
  if (!args.taskRunsAsAgent) return { kind: "plain-turn", reason: "chat" };
  if (args.runActive) return { kind: "plain-turn", reason: "run-active" };
  if (args.turnActive) return { kind: "plain-turn", reason: "turn-active" };
  if (args.turnOrigin !== "conversation" || args.promptFit === "empty") {
    return { kind: "plain-turn", reason: "not-a-prompt" };
  }
  // Agent runs run on Claude and Codex tasks only.
  if (args.providerId !== "claude-code" && args.providerId !== "codex") {
    return { kind: "blocked", reason: "provider" };
  }
  return { kind: "start-run" };
}

/**
 * The user's own words from a run's stage prompt. Every stage prompt carries
 * the assignment under an "Assignment" heading among Stave's instructions, so
 * this finds it for the first stage and the later ones alike (the transcript
 * shows it as the user's bubble only for the first; `resolveAgentRunPromptStage`
 * gives the later ones their stage card). A prompt of the run with no
 * assignment (the reminder to report) returns null.
 */
export function extractRunAssignment(prompt: string, assignment: string): string | null {
  const wanted = assignment.trim();
  return wanted && prompt.includes(`## Assignment\n\n${wanted}`) ? wanted : null;
}

/**
 * Why an active agent run ends without a report, or null when it goes on:
 * the task no longer runs as an agent (the selector moved to a model), or the
 * user stopped the run's own turn that just ended. A turn Stave interrupted by
 * quitting is not a stop; the run resumes after a restart. Neither is a turn a
 * pause or takeover stopped (`recordPauseInterruption`): the run stays held. The composer
 * cancels the run itself before it stops one of the user's turns
 * (`src/store/agent-run-stop.ts`), so only the run's turns are read here.
 */
export function agentRunEndCause(args: {
  taskRunsAsAgent: boolean;
  lastEndedTurn: { startedBy: "agentRun" | "user"; interrupted?: boolean } | null;
  lastTurnEnding: "completed" | "stopped" | "failed" | null;
  turnActive: boolean;
}): "released" | "stopped" | null {
  if (!args.taskRunsAsAgent) return "released";
  const last = args.lastEndedTurn;
  if (args.turnActive || !last || last.startedBy !== "agentRun" || last.interrupted) return null;
  return args.lastTurnEnding === "stopped" ? "stopped" : null;
}
