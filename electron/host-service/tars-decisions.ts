import { tarsOwnedQuestion } from "../../src/lib/tars/managed-recovery";
import { admitTarsOpen } from "./tars-open";
import { tarsAutoControlLedger } from "./tars-auto-control";
import { tarsDefaultCommitSubject, tarsPublishProposalRequestId, type TarsPublishInput, type TarsPublishResult } from "../../src/lib/tars/publication";
import { applyTarsWorkspace, type TarsWorkspacePorts } from "./tars-workspace";
import { tarsSelectedWorkRefusal } from "../../src/lib/tars/selected-work";
import { resolveTarsWorkspace } from "../main/tars-scope";
import type { PersistenceRepositoryRegistryEntry } from "../persistence/types";
import { ApplyTarsDecisionInputSchema, ConfirmTarsProposalInputSchema } from "../../src/lib/tars/conversation";
import type { TarsActionReason, TarsActionReceipt, TarsDecisionAction, TarsMessage } from "../../src/lib/tars/conversation";
import {
  matchTarsNeverRules, tarsActionDisposition, tarsActionKey, tarsEffectiveAutonomy, tarsRepositoryName,
  type TarsActionOrigin, type TarsNeverRuleMatch,
} from "../../src/lib/tars/autonomy";
import { isTarsWorkProposal, parseTarsDecisionId, type TarsWorkProposalAction } from "../../src/lib/tars/decisions";
import { isTarsStorageBusy, TarsStorageBusyError, type TarsConversationStore } from "../persistence/tars-conversation-store";
import type { TarsStore } from "../persistence/tars-store";
import { admitTarsControl, tarsControlRejection, TarsControlRejection, type TarsControlLedger, type TarsControlRequest } from "./tars-control";
import { admitTarsReprioritize } from "./tars-queue";
import type { AgentConfig } from "../../src/lib/agents/schema";
import {
  admitTarsAgent, assertTarsAgentCatalog, isTarsAgentCatalogPending, tarsDelegationCeiling, TarsDelegateRejection,
} from "../../src/lib/tars/agents";
import { tarsExecutionTarget } from "../../src/lib/tars/execution-resources";
import { buildTarsBranchName } from "../../src/lib/tars/branch-name";
import { tarsWorkRequestOf } from "../../src/lib/tars/brief";
import { tarsWorkAttachmentsOf } from "../../src/lib/tars/work-attachments";
import { TARS_ASSIGNMENT_MAX_CHARS, type TarsWorkingChanges } from "../../src/lib/tars/types";
import { tarsFollowUpRefusal } from "./tars-follow-up-admission";
import { tarsPublishProposalRefusal } from "./tars-publish";
import { TarsMergeRejection, type TarsMerger } from "./tars-merge";
import type { TarsMergeAction } from "../../src/lib/tars/merge";
import { tarsProfileIdOf } from "../../src/lib/tars/profile-id";
import { describeTarsScopeRefusal, tarsProfileCoversRepository, tarsProfileSettings, tarsProfilesCovering } from "../../src/lib/tars/profiles";
import type { TarsProfileStore } from "../persistence/tars-profile-store";

/** What admission asks the host to snapshot for a message that included the user's working changes. */
export interface TarsWorkingChangesRequest {
  workspaceId: string;
  repositoryPath: string;
  messageId: string;
  /** The commit time; the message's answer time, so a retry asks for the same snapshot. */
  date: string;
}

export interface TarsDecisionPorts {
  /** Both stores must share one SQLite connection; applyReceipt owns the transaction. */
  conversations: TarsConversationStore;
  responsibilities: TarsStore;
  /** Must read the current persisted registry on every call, including inside the receipt transaction. */
  readRegistry: () => PersistenceRepositoryRegistryEntry[];
  /** Optional asynchronous refresh; no captured registry from it grants mutation authority. */
  refreshContext?: () => Promise<void>;
  requestTick: () => void;
  /**
   * The host's active agents (built-ins and synced saved agents). Absent, no
   * delegate action may name an agent.
   */
  agents?: () => readonly AgentConfig[];
  /**
   * False until the renderer synced the saved agents. Until then an agent that
   * is not a built-in keeps its action pending and retryable, never rejected.
   */
  agentCatalogReady?: () => boolean;
  /** Resolve fresh account usage before the transaction admits a new work unit. */
  routeExecution?: (message: TarsMessage, agentId?: string) => Promise<ReturnType<typeof tarsExecutionTarget> & { runtimeHints?: TarsMessage["runtimeHints"] }>;
  /** The runtime's admitted control path, shared with direct clicks. */
  control: (request: TarsControlRequest, ledger: TarsControlLedger<TarsActionReceipt>) => Promise<TarsActionReceipt>;
  /**
   * Snapshots the target workspace's working tree for a message that asked to
   * include the user's working changes. It must leave the user's index and
   * files untouched and return the same snapshot when asked again for the same
   * message and workspace. Absent, such a message's work is refused rather
   * than silently started from the branch.
   */
  snapshotWorkingChanges?: (request: TarsWorkingChangesRequest) => Promise<TarsWorkingChanges>;
  /** Current run budget, read from the host ledger rather than the planner's observation. */
  /** The same guarded draft publication path as a confirmed card. */
  publish?: (input: TarsPublishInput, requiresConfirmation: () => boolean) => Promise<TarsPublishResult>;
  /** The guarded pull request merge path (`tars-merge.ts`). Absent, a merge action is refused. */
  merge?: Pick<TarsMerger, "refusal" | "merge">;
  workspace?: TarsWorkspacePorts;
  /**
   * The saved profiles, on the same connection. A message acts for its own
   * profile only: its settings, its scope and its work. Absent (a host opened
   * without profiles), every message is the default profile's and nothing is scoped.
   */
  profiles?: Pick<TarsProfileStore, "resolve" | "list">;
  now?: () => string;
}

/** The work an action names, for the rule that a message acts on its own profile's work only. */
function tarsActionWorkIds(action: TarsDecisionAction): string[] {
  if (action.kind === "ask") return action.options.flatMap((option) => option.effect.kind === "control" ? [option.effect.responsibilityId] : []);
  if (action.kind === "bulkControl" || action.kind === "cleanup") return action.scope.kind === "ids" ? [...action.scope.ids] : [];
  return "responsibilityId" in action ? [action.responsibilityId] : [];
}

/**
 * Refuses an action on work that belongs to another profile than the
 * message's. The planner never sees that work, so an id of it came from the
 * user's words or was invented; either way this conversation does not act on it.
 */
function tarsProfileWorkRefusal(ports: TarsDecisionPorts, message: TarsMessage, action: TarsDecisionAction): { error: string; reason?: "notOwned" } | null {
  if (!ports.profiles) return null;
  const own = tarsProfileIdOf(message);
  const foreign = tarsActionWorkIds(action).map((id) => ports.responsibilities.get(id)).find((row) => row && tarsProfileIdOf(row) !== own);
  if (!foreign) return null;
  // Only the kinds whose receipts take a control reason carry the code; the others keep the diagnostic.
  const coded = action.kind === "control" || action.kind === "ask" || action.kind === "show" || action.kind === "reprioritize";
  return { error: `This work belongs to the profile "${ports.profiles.resolve(foreign.profileId).name}". Ask about it there.`, ...(coded ? { reason: "notOwned" as const } : {}) };
}

/**
 * Whether a delegation's repository is inside the message's profile scope.
 * - `inside`: yes, or no profile limits it.
 * - `confirm`: outside, and the user's own message asked for it here
 *   (`outsideProfileScope`): it may start only after their confirmation.
 * - a refusal: outside without that request, or asked by anything but the
 *   user's own words (an automatic follow-up, a chosen option).
 */
function tarsProfileScopeVerdict(ports: TarsDecisionPorts, message: TarsMessage, action: { outsideProfileScope?: true },
  readTarget: () => { repositoryPath: string }): "inside" | "confirm" | TarsDelegateRejection {
  if (!ports.profiles) return "inside";
  const profile = ports.profiles.resolve(message.profileId);
  // A profile that covers every repository needs no target, so the registry is not read for it.
  if (!profile.repositoryScope.length) return "inside";
  const target = readTarget();
  if (tarsProfileCoversRepository(profile, target.repositoryPath)) return "inside";
  if (action.outsideProfileScope && !message.origin) return "confirm";
  return new TarsDelegateRejection("outOfProfileScope", describeTarsScopeRefusal(profile, tarsRepositoryName(target.repositoryPath) ?? target.repositoryPath,
    tarsProfilesCovering(ports.profiles.list(), target.repositoryPath, profile.id)));
}

/** Thrown when the working changes a message asked for cannot be snapshotted; refused with its code. */
class TarsWorkingChangesRejection extends Error {
  readonly reason = "workingChangesUnavailable" as const;
  constructor(cause: unknown) {
    const detail = cause instanceof Error ? cause.message.trim() : "";
    super(`Your working changes could not be snapshotted, so this work was not started.${detail ? ` ${detail}` : ""}`.slice(0, 2_000));
    this.name = "TarsWorkingChangesRejection";
  }
}

/** Controls that start a continuation Run when the work's execution has ended (`canContinueTarsControl`). */
const CONTINUING: ReadonlySet<string> = new Set(["message", "requestChanges", "retryStage"]);

function requireDecision(ports: TarsDecisionPorts, messageId: string, expectedRevision: number): TarsMessage {
  const message = ports.conversations.get(messageId);
  if (!message) throw new Error("The message was not found.");
  if (message.revision !== expectedRevision) throw new Error("The message changed. Refresh before applying its decision.");
  if (message.state !== "answered" || !message.decision) throw new Error("The message has no saved decision to apply.");
  return message;
}

/**
 * The run assignment for one work unit. The user's whole message and the unit
 * share the assignment when they fit; a longer message travels as `mandate`,
 * which the run replays as context on every lead turn, so nothing is cut.
 */
export function tarsWorkInstruction(text: string, unit: string): { instruction: string; mandate?: string } {
  // i18n-ignore: model-facing execution context preserving the complete user mandate
  const combined = `Original user mandate:\n${text}\n\nProposed work unit within that mandate:\n${unit}`;
  if (combined.length <= TARS_ASSIGNMENT_MAX_CHARS) return { instruction: combined };
  // i18n-ignore: model-facing execution context
  const pointer = `Original user mandate: attached in full as the "Original user mandate" context.\n\nProposed work unit within that mandate:\n${unit}`;
  if (pointer.length <= TARS_ASSIGNMENT_MAX_CHARS) return { instruction: pointer, mandate: text };
  // A unit near the assignment limit travels in the context too, so a valid proposal is never refused for length.
  // i18n-ignore: model-facing execution context
  return { instruction: "The original user mandate and this work unit's complete instruction are attached as the \"Original user mandate\" context. Follow that work unit.",
    mandate: combined };
}

function boundedError(error: unknown): string {
  return (error instanceof Error ? error.message : "The decision action could not be applied.").slice(0, 2_000).trim() ||
    "The decision action could not be applied.";
}

/**
 * How the host admits one message's actions: the autonomy level and the
 * user's "never do" rules, read from the saved settings on every admission
 * (so a change applies to the next decision without a restart) and combined
 * with the copy the message carries by taking the more careful of the two.
 * Nothing a caller sends chooses the level.
 */
function tarsAdmissionGuard(ports: TarsDecisionPorts, message: TarsMessage) {
  // The message's profile sets its own autonomy and standing permissions where it has them.
  const global = ports.conversations.getSettings();
  const saved = global && ports.profiles ? tarsProfileSettings(global, ports.profiles.resolve(message.profileId)) : global;
  const level = tarsEffectiveAutonomy(saved?.autonomy, message.autonomy);
  const rules = [...new Set([...(saved?.neverDo ?? []), ...(message.neverDo ?? [])])];
  // Origins share bounded run controls; follow-up scope is admitted separately.
  const origin: TarsActionOrigin = message.origin?.kind === "followUp" || message.origin?.kind === "reask" ? "automatic" : "user";
  const subject = (action: TarsDecisionAction, registry?: PersistenceRepositoryRegistryEntry[]) => {
    if (action.kind === "delegate" || action.kind === "workspace") {
      const repository = (registry ?? ports.readRegistry()).find((entry) => entry.workspaces.some((workspace) => workspace.id === action.workspaceId));
      return { repositoryPath: repository?.repositoryPath, repository: repository?.repositoryName || tarsRepositoryName(repository?.repositoryPath),
        branches: [action.kind === "delegate" ? action.branchName : null, repository?.workspaceBranchById?.[action.workspaceId]] };
    }
    const row = "responsibilityId" in action ? ports.responsibilities.get(action.responsibilityId) : null;
    return { repositoryPath: row?.repositoryPath, repository: tarsRepositoryName(row?.repositoryPath), branches: [row?.branchName] };
  };
  return (action: TarsDecisionAction, registry?: PersistenceRepositoryRegistryEntry[]): { confirm: boolean; matches: TarsNeverRuleMatch[] } => {
    const key = tarsActionKey(action);
    if (!key) return { confirm: true, matches: [] };
    const row = "responsibilityId" in action ? ports.responsibilities.get(action.responsibilityId) : null;
    // Allow rules use an owned responsibility's path. Delegation and workspace edits
    // already default to auto; only never-do rules need their registry subject.
    const target = rules.length ? subject(action, registry) : { repositoryPath: row?.repositoryPath };
    const matches = rules.length ? matchTarsNeverRules(rules, { key, ...target }) : [];
    const context = { ownedQuestion: action.kind === "control" && action.operation === "answer" && tarsOwnedQuestion(row, action.input?.requestRef), allowRules: saved?.allowRules, repositoryPath: target.repositoryPath, responsibility: row };
    return { confirm: (action.kind === "delegate" && action.useConversationTools === true) ||
      tarsActionDisposition({ key, level, origin, matches, context }) === "confirm", matches };
  };
}

/** One snapshot per target workspace, so every unit a message admits there starts from the same tree. */
function tarsWorkingChangesReader(ports: TarsDecisionPorts, message: TarsMessage) {
  const snapshots = new Map<string, Promise<TarsWorkingChanges>>();
  /**
   * Taken before the synchronous transaction that admits the unit: Git I/O
   * cannot run inside it. The snapshot's ref makes a retried admission reuse
   * the same commit, so the unit's request hash stays the same.
   */
  return (workspaceId: string, beforeSnapshot?: (registry: PersistenceRepositoryRegistryEntry[]) => void): Promise<TarsWorkingChanges> => {
    let pending = snapshots.get(workspaceId);
    if (!pending) {
      const registry = ports.readRegistry();
      const target = resolveTarsWorkspace(workspaceId, registry);
      // Policy and snapshot scope share this read, but it never grants authority
      // after asynchronous Git I/O: admission reads again inside its transaction.
      beforeSnapshot?.(registry);
      if (!ports.snapshotWorkingChanges) throw new Error("This host cannot snapshot working changes.");
      pending = (async () => {
        return ports.snapshotWorkingChanges!({ workspaceId: target.workspaceId, repositoryPath: target.repositoryPath,
          messageId: message.id, date: message.updatedAt });
      })();
      snapshots.set(workspaceId, pending);
    }
    return pending;
  };
}

/** How one work action's outcome is written: an unheld action settles its pending receipt, a confirmed one its held proposal. */
interface TarsWorkLedger {
  apply(effect: () => { responsibilityId: string }): TarsActionReceipt;
  reject(outcome: { error: string; reason?: TarsActionReason }): TarsActionReceipt;
  propose?(matches: TarsNeverRuleMatch[]): TarsActionReceipt;
}

/** Rolls back admission without an effect when policy requires the user's confirmation. */
class TarsWorkProposalHeld extends Error {
  constructor(readonly matches: TarsNeverRuleMatch[]) { super("The work requires confirmation."); }
}

/**
 * Admits one delegation or priority change, the same way whether it applies
 * at once or after the user confirmed its held proposal: the mandate, the
 * registered target, the agent allowlist and the working-changes snapshot are
 * all checked here, at the moment it takes effect.
 */
async function admitTarsWork(ports: TarsDecisionPorts, message: TarsMessage, index: number, action: Exclude<TarsWorkProposalAction, { kind: "workspace" }>,
  workingChangesFor: ReturnType<typeof tarsWorkingChangesReader>, ledger: TarsWorkLedger, now: () => string,
  guard?: ReturnType<typeof tarsAdmissionGuard>): Promise<TarsActionReceipt> {
  try {
    // Attachment contents are context, never a substitute for the user's written mandate.
    if (action.kind === "delegate" && !message.text.trim()) {
      // i18n-ignore: diagnostic only; the interface translates the typed refusal reason
      throw new TarsDelegateRejection("missingMandate", "Attachments alone do not authorize delegated work.");
    }
    const hold = (registry: PersistenceRepositoryRegistryEntry[]) => {
      const verdict = guard?.(action, registry);
      if (verdict?.confirm) throw new TarsWorkProposalHeld(verdict.matches);
    };
    // Judged before any routing or Git work, and again inside the transaction that admits the unit.
    if (action.kind === "delegate") {
      const early = tarsProfileScopeVerdict(ports, message, action, () => resolveTarsWorkspace(action.workspaceId, ports.readRegistry()));
      if (early instanceof TarsDelegateRejection) throw early;
      // Without a guard this is the user's confirmation of that held proposal.
      if (early === "confirm" && guard) throw new TarsWorkProposalHeld([]);
    }
    const executionRoute = action.kind === "delegate" && ports.routeExecution
      ? await ports.routeExecution(message, action.agentId) : null;
    let workingChanges: TarsWorkingChanges | undefined;
    if (action.kind === "delegate" && message.includeWorkingChanges) {
      try { workingChanges = await workingChangesFor(action.workspaceId, hold); }
      catch (error) { if (error instanceof TarsWorkProposalHeld) throw error; throw new TarsWorkingChangesRejection(error); }
    }
    return ledger.apply(() => {
      // Recheck admission inside the transaction that writes both effect and receipt.
      const admitted = requireDecision(ports, message.id, message.revision);
      const registry = ports.readRegistry();
      if (action.kind === "delegate") {
        const target = resolveTarsWorkspace(action.workspaceId, registry);
        const scope = tarsProfileScopeVerdict(ports, admitted, action, () => target);
        if (scope instanceof TarsDelegateRejection) throw scope;
        if (scope === "confirm" && guard) throw new TarsWorkProposalHeld([]);
        hold(registry);
        // Resolve every edge in the same transaction as the child. One missing
        // receipt must never turn a dependent delegation into independent work.
        const invalid = () => new TarsDelegateRejection("prerequisiteUnavailable", "The prerequisite is unavailable or incompatible with this workspace.");
        if ([action.afterAction, action.afterWorkId, action.prerequisites].filter(v => v !== undefined).length > 1) throw invalid();
        const edges: NonNullable<typeof action.prerequisites> = action.prerequisites ?? (action.afterAction !== undefined ? [{ action: action.afterAction }]
          : action.afterWorkId ? [{ workId: action.afterWorkId }] : []);
        const seen = new Set<string>();
        const prerequisites = edges.map(edge => {
          const prior = "action" in edge && edge.action < index ? ports.conversations.getReceipt(message.id, edge.action) : null;
          const id = "workId" in edge ? edge.workId : prior?.status === "applied" && prior.action.kind === "delegate" ? prior.responsibilityId : null;
          const work = id ? ports.responsibilities.get(id) : null;
          if (!work || seen.has(work.id) || tarsProfileIdOf(work) !== tarsProfileIdOf(admitted) || work.state === "cancelled") throw invalid();
          seen.add(work.id);
          if (edge.needsFiles && (work.repositoryPath !== target.repositoryPath || workingChanges?.kind === "snapshot")) throw invalid();
          return { workId: work.id, ...(edge.needsFiles ? { needsFiles: true as const } : {}) };
        });
        const execution = executionRoute ?? tarsExecutionTarget(admitted);
        let agentId: string | undefined;
        if (action.agentId) {
          // Revoking an agent in settings wins over the copy saved with the message.
          const current = new Set(ports.conversations.getSettings()?.allowedAgentIds ?? []);
          const agents = ports.agents?.() ?? [];
          assertTarsAgentCatalog({ agentId: action.agentId, agents, ready: ports.agentCatalogReady?.() ?? true });
          agentId = admitTarsAgent({ agentId: action.agentId, agents, executionProviderId: execution.providerId, executionModel: execution.model,
            allowedAgentIds: (admitted.allowedAgentIds ?? []).filter((id) => current.has(id)),
            ceiling: tarsDelegationCeiling(agents) }).id;
        }
        const requestId = `tars-message:${message.id}:${index}`;
        // A reference to the message's attachments this unit carries; their content stays in the message's row.
        const attachments = tarsWorkAttachmentsOf(admitted, action.attachments);
        const { instruction, mandate } = tarsWorkInstruction(admitted.text, action.instruction);
        const row = ports.responsibilities.create({
          requestId,
          ...(action.prerequisites ? { prerequisites } : prerequisites.length ? { afterWorkId: prerequisites[0]!.workId } : {}),
          title: action.title, instruction, acceptanceCriteria: action.acceptanceCriteria, priority: action.priority,
          ...(action.useConversationTools ? { useConversationTools: true as const } : {}),
          ...(!action.useConversationTools && action.completionGoal ? { completionGoal: action.completionGoal } : {}),
          workspaceId: target.workspaceId, repositoryPath: target.repositoryPath,
          // Every work unit gets the whole saved turn limit; the message's unit count is bounded by the decision schema.
          providerId: execution.providerId, model: execution.model, maxTurns: message.maxTurns,
          branchName: buildTarsBranchName({ proposed: action.branchName, title: action.title, requestId }),
          ...(mandate ? { mandate } : {}),
          // Kept apart from the combined assignment, so the request view shows each as it was.
          request: tarsWorkRequestOf(admitted), delegatedInstruction: action.instruction,
          ...(executionRoute?.runtimeHints || admitted.runtimeHints ? { runtimeHints: executionRoute?.runtimeHints ?? admitted.runtimeHints } : {}),
          ...(agentId ? { agentId } : {}),
          ...(workingChanges ? { workingChanges } : {}),
          ...(attachments ? { attachments } : {}),
          // The work joins the profile whose conversation admitted it, for good.
          ...(admitted.profileId ? { profileId: admitted.profileId } : {}),
        }, now());
        return { responsibilityId: row.id };
      }
      // Merges are applied by their own path before this transaction; one reaching here was not admitted.
      if (action.kind !== "reprioritize") throw new Error("Only a queue change is applied here.");
      // The same admission as a click or drag in the tray (`tars-queue.ts`); words set the priority itself.
      const row = admitTarsReprioritize(ports.responsibilities.get(action.responsibilityId), action, registry);
      hold(registry);
      return { responsibilityId: ports.responsibilities.patch(row.id, action.expectedRevision,
        { priority: action.priority }, now()).id };
    });
  } catch (error) {
    if (error instanceof TarsWorkProposalHeld && ledger.propose) return ledger.propose(error.matches);
    // A lock wait that outlasted busy_timeout changed nothing and is not a
    // verdict on the action: keep the intent pending for the next attempt.
    if (isTarsStorageBusy(error)) throw error;
    // An unsynced catalog is not a verdict either: the intent waits for the saved agents.
    if (isTarsAgentCatalogPending(error)) throw error;
    // The ledger rolls back the local effect with the receipt. A rejection
    // therefore records a known unapplied action, never an uncertain external write.
    return ledger.reject({ error: boundedError(error),
      ...(error instanceof TarsDelegateRejection || error instanceof TarsWorkingChangesRejection || error instanceof TarsControlRejection
        ? { reason: error.reason } : {}) });
  }
}

/**
 * What a merge was asked about. Normally the pull request that was open when
 * the message was created. A merge asked for together with the publication
 * ("open the pull request and turn on auto-merge") is about the pull request
 * that same message's own publish opened, so it counts from that publish.
 */
function tarsMergeRequestedAt(ports: TarsDecisionPorts, message: TarsMessage, index: number, action: TarsMergeAction): string {
  const published = (message.decision?.actions ?? []).slice(0, index).flatMap((earlier, position) =>
    earlier.kind === "publish" && earlier.responsibilityId === action.responsibilityId ? [ports.conversations.getReceipt(message.id, position)] : [])
    .find((receipt) => receipt?.status === "applied");
  return published?.updatedAt ?? message.createdAt;
}

/**
 * Runs one admitted merge and says how its receipt settles. A refusal or a
 * failed merge changed nothing about the work and carries its reason; a lock
 * wait is not a verdict and leaves the intent as it was.
 */
async function runTarsMerge(ports: TarsDecisionPorts, message: TarsMessage, index: number, action: TarsMergeAction):
  Promise<{ status: "applied"; responsibilityId: string } | { status: "rejected"; error: string; reason: TarsActionReason }> {
  if (!ports.merge) return { status: "rejected", reason: "unknown", error: "This host cannot merge pull requests." };
  try {
    const { responsibilityId } = await ports.merge.merge({ responsibilityId: action.responsibilityId, expectedRevision: action.expectedRevision,
      mode: action.mode, requestedAt: tarsMergeRequestedAt(ports, message, index, action) });
    return { status: "applied", responsibilityId };
  } catch (error) {
    if (isTarsStorageBusy(error)) throw error;
    return { status: "rejected", error: boundedError(error), reason: error instanceof TarsMergeRejection ? error.reason : "unknown" };
  }
}

/**
 * The user's confirmation of a held work proposal. It names the saved receipt
 * only: the action applied is the one saved with the message, admitted again
 * now exactly as an unheld one is. A proposal that already settled is returned
 * as it is, so a repeated confirmation never starts the work twice.
 */
export async function confirmTarsProposal(rawInput: unknown, ports: TarsDecisionPorts): Promise<TarsActionReceipt> {
  const ref = ConfirmTarsProposalInputSchema.parse(rawInput);
  const now = ports.now ?? (() => new Date().toISOString());
  const receipt = ports.conversations.getReceipt(ref.messageId, ref.actionIndex);
  if (!receipt || !isTarsWorkProposal(receipt)) throw new Error("This confirmation does not name a held work proposal.");
  if (receipt.status === "pending") throw new Error("This proposal is not awaiting confirmation.");
  if (receipt.status !== "proposed") return receipt;
  const message = ports.conversations.get(ref.messageId);
  if (message?.state !== "answered" || !message.decision) throw new Error("The message has no saved decision to apply.");
  // A merge a follow-up proposed waits on its card exactly so that the user decides it: their click is the authority.
  if (receipt.action.kind === "merge") {
    try {
      const outcome = await runTarsMerge(ports, message, ref.actionIndex, receipt.action);
      return outcome.status === "applied"
        ? ports.conversations.applyProposal(ref, () => ({ responsibilityId: outcome.responsibilityId }), now())
        : ports.conversations.rejectProposal(ref, outcome, now());
    } catch (error) {
      throw isTarsStorageBusy(error) ? new TarsStorageBusyError() : error;
    }
  }
  // Only the user's own message can hold work; an automatic follow-up's was refused when it was made.
  if (message.origin?.kind === "followUp" || message.origin?.kind === "reask") throw new Error("An automatic follow-up cannot start or reorder work.");
  await ports.refreshContext?.();
  let settled: TarsActionReceipt | null = null;
  try {
    if (receipt.action.kind === "workspace") return await applyTarsWorkspace(ports, message, ref.actionIndex, receipt.action, { confirm: false, matches: [] }, true);
    settled = await admitTarsWork(ports, message, ref.actionIndex, receipt.action, tarsWorkingChangesReader(ports, message), {
      apply: (effect) => ports.conversations.applyProposal(ref, effect, now()),
      reject: (outcome) => ports.conversations.rejectProposal(ref, outcome, now()),
    }, now);
    return settled;
  } catch (error) {
    throw isTarsStorageBusy(error) ? new TarsStorageBusyError() : error;
  } finally {
    if (settled?.status === "applied") ports.requestTick();
  }
}

/** Admits stored proposals into the local queue; it never dispatches work or accepts caller-supplied actions. */
export async function applyTarsDecision(rawInput: unknown, ports: TarsDecisionPorts): Promise<TarsActionReceipt[]> {
  const input = ApplyTarsDecisionInputSchema.parse(rawInput);
  requireDecision(ports, input.messageId, input.expectedRevision);
  await ports.refreshContext?.();
  const message = requireDecision(ports, input.messageId, input.expectedRevision);
  const actions = message.decision!.actions;
  const now = ports.now ?? (() => new Date().toISOString());
  const receipts: TarsActionReceipt[] = [];
  const workingChangesFor = tarsWorkingChangesReader(ports, message);
  // The level and rules in force for this admission; read from saved settings, never from the caller.
  const guard = tarsAdmissionGuard(ports, message);
  const proposed = (matches: readonly TarsNeverRuleMatch[]) => ({ status: "proposed" as const, ...(matches.length ? { matchedRules: [...matches] } : {}) });
  try {
    for (const [index, action] of actions.entries()) {
      // Inspections are planner observations only; never enter work admission.
      // A retired position only keeps the index of the actions after it.
      if (action.kind === "inspect" || action.kind === "retired") continue;
      const intent = ports.conversations.recordReceipt(message.id, message.revision, index, action, now());
      if (intent.status !== "pending" && !(intent.status === "proposed" && action.kind === "publish")) { receipts.push(intent); continue; }
      // A selected message stays on its one existing work; judged once, when its receipt first settles.
      const withdrawn = action.kind === "withdraw" ? parseTarsDecisionId(action.decisionId) : null;
      const targetRefusal = intent.status === "pending" && message.target ? tarsSelectedWorkRefusal(message.target, action,
        ports.responsibilities.get(message.target.responsibilityId),
        withdrawn?.kind === "confirm" || withdrawn?.kind === "ask" ? ports.conversations.getReceipt(withdrawn.messageId, withdrawn.actionIndex)?.action ?? null : null) : null;
      if (targetRefusal) {
        receipts.push(ports.conversations.settleReceipt(message.id, index, intent.revision,
          { status: "rejected", ...targetRefusal }, now()));
        continue;
      }
      // A message acts on its own profile's work only; judged once, when its receipt first settles.
      const foreign = intent.status === "pending" ? tarsProfileWorkRefusal(ports, message, action) : null;
      if (foreign) {
        receipts.push(ports.conversations.settleReceipt(message.id, index, intent.revision, { status: "rejected", ...foreign }, now()));
        continue;
      }
      // A follow-up Tars started by itself carries no user mandate: it may only ask.
      if (message.origin?.kind === "reask" && action.kind !== "ask") {
        receipts.push(ports.conversations.settleReceipt(message.id, index, intent.revision,
          { status: "rejected", error: "An automatic follow-up can only ask the user; it cannot act.", reason: "notByFollowUp" }, now()));
        continue;
      }
      // Checked at admission, so work taken over, paused or ended while the planner ran is refused too.
      const refusal = message.origin?.kind === "followUp" ? tarsFollowUpRefusal(action, message.origin, ports.responsibilities) : null;
      if (refusal) {
        receipts.push(ports.conversations.settleReceipt(message.id, index, intent.revision,
          { status: "rejected", error: refusal, reason: "notByFollowUp" }, now()));
        continue;
      }
      if (action.kind === "ask") {
        // A question grants nothing: it waits for the user's answer, which takes the click path.
        // An option that could never apply is refused now, with its reason, instead of a dead button.
        let rejection: ReturnType<typeof tarsControlRejection> | null = null;
        for (const option of action.options) {
          if (option.effect.kind === "prReview") {
            rejection = { reason: "runRefused", error: "PR review choices are offered by the host after checks pass." };
            break;
          }
          if (option.effect.kind !== "control") continue;
          try { admitTarsControl(ports.responsibilities.get(option.effect.responsibilityId), option.effect); }
          catch (error) { rejection = tarsControlRejection(error); break; }
        }
        receipts.push(ports.conversations.settleReceipt(message.id, index, intent.revision,
          rejection ? { status: "rejected", ...rejection } : { status: "proposed" }, now()));
        continue;
      }
      if (action.kind === "withdraw") {
        // Closes one of Tars's own waiting decisions, with its receipt, in one transaction. It applies nothing and grants nothing.
        receipts.push(ports.conversations.withdrawDecision(message.id, index, intent.revision, now()));
        continue;
      }
      if (action.kind === "open") {
        const refusal = admitTarsOpen(action, ports.readRegistry(), ports.responsibilities.snapshot().responsibilities);
        receipts.push(ports.conversations.settleReceipt(message.id, index, intent.revision, refusal
          ? { status: "rejected", reason: "notOwned", error: refusal }
          : { status: "applied", responsibilityId: null }, now()));
        continue;
      }
      if (action.kind === "show") {
        // View-only: it opens the side view and changes no work, so it needs only a
        // responsibility Tars holds for the user. Anything else is refused with that reason.
        const owned = ports.responsibilities.get(action.responsibilityId);
        receipts.push(ports.conversations.settleReceipt(message.id, index, intent.revision, owned
          ? { status: "applied", responsibilityId: owned.id }
          : { status: "rejected", error: "The responsibility is not owned by the personal representative.", reason: "notOwned" }, now()));
        continue;
      }
      if (action.kind === "publish") {
        const requiresConfirmation = () => tarsAdmissionGuard(ports, message)(action).confirm;
        const requestId = tarsPublishProposalRequestId(message.id, index);
        const pending = ports.conversations.getPublish(requestId);
        // An admitted automatic publish may have advanced its own revision before a lost acknowledgement.
        // Resume that same request; the publisher rechecks ownership, branches and its saved progress.
        if (pending?.source === "automatic" && pending.status === "pending" && ports.publish) {
          const verdict = guard(action);
          if (intent.status === "pending") ports.conversations.settleReceipt(message.id, index, intent.revision, proposed(verdict.matches), now());
          await ports.publish({ requestId, responsibilityId: pending.responsibilityId, expectedRevision: pending.expectedRevision,
            commitMessage: pending.commitMessage, title: pending.title, source: "automatic" }, requiresConfirmation);
          receipts.push(ports.conversations.getReceipt(message.id, index)!);
          continue;
        }
        if (pending?.status === "awaitingConfirmation") { receipts.push(intent); continue; }
        const refusal = tarsPublishProposalRefusal(ports.responsibilities.get(action.responsibilityId), action);
        if (intent.status === "pending") ports.conversations.settleReceipt(message.id, index, intent.revision,
          refusal ? { status: "rejected", ...refusal } : proposed(guard(action).matches), now());
        if (!refusal && !guard(action).confirm && ports.publish) await ports.publish({
          requestId, responsibilityId: action.responsibilityId,
          expectedRevision: action.expectedRevision, source: "automatic",
          commitMessage: tarsDefaultCommitSubject(ports.responsibilities.get(action.responsibilityId)!.title),
          title: tarsDefaultCommitSubject(ports.responsibilities.get(action.responsibilityId)!.title),
        }, requiresConfirmation);
        receipts.push(ports.conversations.getReceipt(message.id, index)!);
        continue;
      }
      if (action.kind === "merge") {
        // Refused now, with its reason, when the saved work cannot be merged: never a card with a dead button.
        const refusal = ports.merge ? ports.merge.refusal({ ...action, requestedAt: tarsMergeRequestedAt(ports, message, index, action) })
          : { reason: "unknown" as const, error: "This host cannot merge pull requests." };
        const verdict = guard(action);
        // Held by the level, by one of the user's rules, or because a follow-up never merges by itself: it waits on its card.
        const outcome = refusal ? { status: "rejected" as const, ...refusal } : verdict.confirm ? proposed(verdict.matches) : await runTarsMerge(ports, message, index, action);
        // A repeated admission that joined the same running merge finds the receipt already settled by the first.
        const settledMerge = ports.conversations.getReceipt(message.id, index);
        receipts.push(settledMerge && settledMerge.status !== "pending" ? settledMerge
          : ports.conversations.settleReceipt(message.id, index, intent.revision, outcome, now()));
        continue;
      }
      if (action.kind === "bulkControl" || action.kind === "cleanup") {
        receipts.push(ports.conversations.settleReceipt(message.id, index, intent.revision, { status: "proposed" }, now()));
        continue;
      }
      if (action.kind === "clear") {
        // Clearing is never applied from words: the proposal waits for the user's confirmation
        // on its card, which takes the same clear path as the tray and header buttons.
        receipts.push(ports.conversations.settleReceipt(message.id, index, intent.revision, { status: "proposed" }, now()));
        continue;
      }
      if (action.kind === "delegate" || action.kind === "reprioritize") {
        receipts.push(await admitTarsWork(ports, message, index, action, workingChangesFor, {
          apply: (effect) => ports.conversations.applyReceipt(message.id, index, intent.revision, effect, now()),
          reject: (outcome) => ports.conversations.settleReceipt(message.id, index, intent.revision, { status: "rejected", ...outcome }, now()),
          propose: (matches) => ports.conversations.settleReceipt(message.id, index, intent.revision, proposed(matches), now()),
        }, now, guard));
        continue;
      }
      const held = guard(action);
      if (action.kind === "workspace") {
        receipts.push(await applyTarsWorkspace(ports, message, index, action, held));
        continue;
      }
      if (action.kind === "control" && held.confirm) {
        // Model text is untrusted: returning authority or ending work waits for the
        // user's confirming click, which takes the click path. An inadmissible
        // proposal is refused now, with its reason, instead of offering a dead button.
        // Which controls wait is the autonomy level's table (`tarsActionMode`); no level applies an irreversible one.
        let rejection: ReturnType<typeof tarsControlRejection> | null = null;
        try { admitTarsControl(ports.responsibilities.get(action.responsibilityId), action); }
        catch (error) { rejection = tarsControlRejection(error); }
        receipts.push(ports.conversations.settleReceipt(message.id, index, intent.revision,
          rejection ? { status: "rejected", ...rejection } : proposed(held.matches), now()));
        continue;
      }
      if (action.kind === "control") {
        // An automatic answer continues each work at most once, however many messages it holds; CI and
        // review answers continue only one work. The Run start itself is braked per work (`tarsEndedResultBrake`).
        const ci = message.origin?.kind === "followUp" && ["ciFailed", "prChangesRequested"].includes(message.origin.reason);
        if (message.origin?.kind === "followUp" && CONTINUING.has(action.operation) && receipts.some((entry) => entry.action.kind === "control" &&
            CONTINUING.has(entry.action.operation) && (ci || entry.action.responsibilityId === action.responsibilityId))) {
          receipts.push(ports.conversations.settleReceipt(message.id, index, intent.revision,
            { status: "rejected", reason: "notByFollowUp", error: "An automatic follow-up continues a work at most once." }, now()));
          continue;
        }
        // Words take the same admission, run control and atomic outcome as a click.
        receipts.push(await ports.control(action, tarsAutoControlLedger(ports, message.id, index, intent.revision,
          action, now, () => !tarsAdmissionGuard(ports, message)(action).confirm)));
        continue;
      }
    }
    return receipts;
  } catch (error) {
    // The fixed message lets main tell a retryable lock failure from a failed admission.
    throw isTarsStorageBusy(error) ? new TarsStorageBusyError() : error;
  } finally {
    // Retried applied receipts also wake the queue after a lost acknowledgement.
    // An opened view changes no work, so it never wakes the queue.
    if (receipts.some((receipt) => receipt.status === "applied" && receipt.action.kind !== "show" && receipt.action.kind !== "open" && receipt.action.kind !== "workspace")) ports.requestTick();
  }
}
