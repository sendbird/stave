import { assessPrerequisites, mergedInputs, prerequisitesOf } from "./tars-prerequisites";
import { tarsProfileIdOf } from "../../src/lib/tars/profile-id";
import type { TarsSavedMarkdown } from "../../src/lib/tars/saved-markdown";
import { tarsWorkResetPlan } from "../../src/lib/tars/clearing";
import { isTarsPublicationUnfinished } from "../../src/lib/tars/publication";
import { WorkspacePreparationError } from "./workspace-preparation";
import { createTarsWithdrawal, tarsContinuationDelivery, tarsContinuationRunPatch } from "./tars-withdrawal";
import { canContinueTarsControl, hasEndedTarsExecution, isTarsContinuationControl, tarsExecutionScope } from "../../src/lib/tars/continuation";
import { randomUUID } from "node:crypto";
import {
  CreateTarsResponsibilityInputSchema, isTarsRunCommandOperation, isTarsTaskOperation, stampTarsPendingRequests,
  UpdateTarsIdentityInputSchema, tarsSnapshotForWindow, TARS_ENDS_QUEUED_MESSAGES,
  type TarsDetailCode, type TarsDetailParams, type TarsPendingRequest, type TarsQueueWait, type TarsResponsibility, type TarsResponsibilityPatch, type TarsRunControlOperation,
  type TarsStageWait, type TarsWorkRequest, type TarsContinuation,
} from "../../src/lib/tars/types";
import { buildTarsBrief, resolveTarsWorkRequest, TarsBriefInputSchema } from "../../src/lib/tars/brief";
import { isTarsUserRunCompletionPending } from "../../src/lib/tars/completion";
import { isTarsFollowedRun } from "../../src/lib/tars/ownership";
import { tarsDetailFromError, TarsDetailError, TarsOwnershipLostError, TarsRunEndedError, TarsRunHeldError, TarsRunRefusedError, TarsTaskBusyError } from "./tars-ownership";
import type { TarsStore } from "../persistence/tars-store";
import { isTarsStorageBusy, type TarsConversationStore } from "../persistence/tars-conversation-store";
import { TARS_WAIT_FOLLOW_UP_MS, tarsEndedResultBrake } from "../../src/lib/tars/events";
import type { TarsEventInbox } from "../persistence/tars-event-inbox";
import { parseTarsConfirmationRequestId, type TarsActionRecord, type TarsDeliveryTarget, type TarsControlReason, type TarsMessageDelivery } from "../../src/lib/tars/conversation";
import {
  admitTarsControl, tarsActionLedger, tarsControlRejection, TarsControlRejection, TARS_CONTROL_STALE, TARS_GRANTING_OPERATIONS, TARS_STOPPING_OPERATIONS,
  type TarsControlLedger, type TarsControlRequest,
} from "./tars-control";

export interface TarsExecutionObservation {
  state: "running" | "waiting" | "resultReady" | "completed" | "blocked" | "cancelled" | "takenOver";
  detail: string | null;
  resultVerifiedRunId?: string | null;
  /** The run when it reported a pull request or merge goal's work complete without Stave's verification; null otherwise. */
  resultUnverifiedRunId?: string | null;
  /** The run when it ended without changing a file; null for any other ended run. */
  unchangedRunId?: string | null;
  /** Set when `detail` is a sentence Tars wrote; absent, `detail` is the run's own words. */
  detailCode?: TarsDetailCode | null;
  detailParams?: TarsDetailParams | null;
  /** Waiting because the run's own stage stopped, judged at once; absent for a plain wait. */
  stageAsksUser?: boolean;
  /** With `stageAsksUser`: whether that stage asks the user or one of Stave's own checks stopped it. */
  stageWait?: TarsStageWait;
  /** The run's turn count, reported with a wait; a new turn restarts the quiet wait. */
  runTurns?: number;
  /** The run's current stage attempt (`stageId#attempt`), reported with a wait. */
  runStage?: string;
  /** What an ended run ended with (`tarsRunResult`), without its run id; absent while it is going. */
  runResult?: string;
  /** The helper's task when a helper of the run, not the run's own task, waits on the user. */
  waitingTaskId?: string;
  /** The run's own current stage attempt (`stageId#attempt`) while it is running or waiting. */
  activeStage?: string;
  /** Approvals and questions waiting in the work's task or a helper's task, bounded. */
  pendingRequests?: TarsPendingRequest[];
}

export interface TarsRuntimePorts {
  dailyUsageLimit?: (providerId: TarsResponsibility["providerId"]) => string | null;
  store: Pick<TarsStore, "snapshot" | "create" | "patch" | "get" | "updateIdentity" | "recordEvent">;
  validateScope: (row: Pick<TarsResponsibility, "workspaceId" | "repositoryPath">) => Promise<void>;
  resolveMergedBase?: (row: TarsResponsibility, files: readonly TarsResponsibility[], signal: AbortSignal) => Promise<string>;
  prepareWorkspace: (row: TarsResponsibility, signal?: AbortSignal) => Promise<string>;
  preparationTimeoutMs?: number;
  prepareTask: (row: TarsResponsibility) => Promise<void>;
  /** Reconciles ALL prior runs for this task, including terminal ones. */
  findRun: (row: TarsResponsibility) => Promise<string | null>;
  startRun: (row: TarsResponsibility, assertAdmitted: () => void) => Promise<string>;
  /**
   * The newer run the user started in the work's own task, which the work then
   * follows and Tars only observes (`tarsTaskRunToFollow`); null when there is none.
   */
  followTaskRun?: (row: TarsResponsibility) => string | null;
  /**
   * Whether the turn running in the work's task is the user's own. While it
   * is, nothing of Tars's goes into the task: a run command is refused as
   * busy, and words wait as they do behind any running turn.
   */
  userTurnActive?: (row: TarsResponsibility) => Promise<boolean>;
  /**
   * Whether a turn of the user's own ended in the work's task after `since`
   * and the task is free now. It lifts the hold a Stop in the task left
   * (`stoppedInTask`): Tars resumes the run and carries on.
   */
  userTurnEndedSince?: (row: TarsResponsibility, since: string) => Promise<boolean>;
  observe: (row: TarsResponsibility) => Promise<TarsExecutionObservation>;
  controlRun: (row: TarsResponsibility, operation: TarsRunControlOperation, commandId?: string) => Promise<void>;
  hasControlEffect?: (row: TarsResponsibility, commandId: string) => boolean;
  controls?: TarsConversationStore;
  /** Live persisted setting: 0 or absent admits all independent responsibilities. */
  concurrencyLimit?: () => number;
  /**
   * How many of one profile's works may run at once; 0 or absent sets no
   * limit of its own. Each profile's limit counts its own work only, and the
   * global limit (`concurrencyLimit`) still counts every profile's together.
   */
  profileLimit?: (profileId: string) => number;
  onQueueChanged?: () => void;
  /**
   * Answers a request in the work's task, or sends the user's words to its run
   * (`TarsTaskOperation`), after rechecking ownership. With `canQueue`, a
   * `message` to a task with a running turn sends nothing and returns
   * "queued": the words wait in the request's record (`deliverMessage`).
   * `queueBehind` says words are already kept for the work: the new ones then
   * wait behind them even when the task is free ("queued", or refused as busy
   * without `canQueue`), so they are never said before older words.
   */
  respondTask: (row: TarsResponsibility, request: TarsControlRequest, options?: { canQueue?: boolean; queueBehind?: boolean; commandId?: string }) => Promise<void | "queued">;
  /** The delivery queue: messages kept for a busy task, on their records. Absent, a busy task refuses a message. */
  messages?: Pick<TarsConversationStore, "getAction" | "listDeliveryHeads" | "listOpenDeliveryResponsibilityIds" | "hasOpenDelivery" | "transitionDelivery" | "cancelOpenDeliveries" | "withdrawDelivery" | "requestDeliveryWithdrawal">;
  /**
   * Says one queued message in the work's task as the user's reply, started as
   * the user turn `turnId`, after rechecking ownership, once no turn runs and
   * nothing waits there: "busy" when it must wait (it says nothing then).
   */
  deliverMessage?: (row: TarsResponsibility, text: string, turnId: string, admission: { refs?: readonly TarsSavedMarkdown[]; assertAdmitted(): void }) => Promise<"sent" | "busy">;
  /** Reconcile or start one confirmed follow-up after completion, in the existing task only. */
  continueWork?: (row: TarsResponsibility, continuation: TarsContinuation, assertAdmitted?: () => void, savedMarkdown?: readonly TarsSavedMarkdown[]) => Promise<string | "busy">;
  /**
   * The brake on automatic continuations of ended work, read where such a Run
   * would start: the results earlier automatic starts began from since the
   * user's last action, and the notice that tells the user once it engaged.
   */
  continuations?: Pick<TarsEventInbox, "automaticContinuationResults" | "stopAutomaticContinuations">;
  /** Read-only exact continuation lookup. Null proves no matching new run was committed. */
  reconcileContinuation?: (row: TarsResponsibility, continuation: TarsContinuation) => Promise<string | null>;
  /**
   * Whether the run recorded the user turn `turnId`. A message under way
   * reached its task only if its own turn is there; the run's other user turns
   * (the user typing in the task) say nothing about it.
   */
  hasUserTurn?: (agentRunId: string, turnId: string, target?: TarsDeliveryTarget) => boolean;
  /**
   * Reads one conversation message as a work request, without its
   * attachments; the brief of work admitted before Stave saved its request
   * recovers it this way (`resolveTarsWorkRequest`).
   */
  readRequest?: (messageId: string) => TarsWorkRequest | null;
  now?: () => string;
  onError?: (error: unknown) => void;
}

const OWNED = new Set(["preparing", "running", "waiting", "blocked"]);
/**
 * Work whose task Tars still watches for a run the user starts there: work it
 * holds, and ended work the user may continue in its task. Work the user took
 * over, cancelled or paused through Tars is never followed.
 */
const FOLLOWS = new Set([...OWNED, "resultReady", "completed"]);
/**
 * Run commands that start or move the run in the work's task. While the user's
 * own turn runs there they are refused as busy, whoever asks: Tars never acts
 * against a turn the user is in. Answers to a waiting request and words (which
 * queue behind the turn) are not among them.
 */
const ENTERS_TASK: ReadonlySet<string> = new Set(["resume", "retryStage", "skipStage", "signOff", "requestChanges"]);
/** A Stop in the task view: Tars holds the run for that turn only and goes on after the user's next turn there. */
// i18n-ignore: persisted diagnostic; the interface translates the code
const STOPPED_IN_TASK = { detail: "You stopped a turn in this work's task. Tars continues after your next turn there, or when you resume.", detailCode: "stoppedInTask", detailParams: null } as const;
// i18n-ignore: model-facing instruction for a run that continues work after the user's own run in its task
const RESUME_AFTER_USER_RUN = "The user worked in this task themselves and their run ended without a result Stave could read. Inspect the current state of the work, including what changed since the previous report, then finish and verify the original request. Preserve the user's changes, the branch, artifacts and previous reports.";
// i18n-ignore: persisted diagnostic; the interface translates the reason code
const QUEUED_MESSAGE_CANCELLED = "The work was taken over, cancelled or completed before its task's turn ended, so the message was not sent.";
/** Works' next messages read per page, and pages per pass: each pass is bounded, and passes take turns through every work's. */
const DELIVERY_PAGE = 32;
const DELIVERY_PAGES_MAX = 32;

/** Owns responsibilities, not provider turns. All execution crosses existing Run admission. */
export function createTarsRuntime(ports: TarsRuntimePorts) {
  const now = ports.now ?? (() => new Date().toISOString());
  const operations = new Map<string, Promise<unknown>>();
  const queueWaits = new Map<string, TarsQueueWait>();
  let scheduled: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;
  // Invalidate pending dispatch synchronously, even while preparation awaits I/O.
  const held = new Set<string>();
  const preparations = new Map<string, AbortController>();
  // One control per responsibility at a time; a duplicate request joins its attempt.
  const inflight = new Map<string, { key: string; promise: Promise<unknown> }>();
  // Retain already-sent task effects until their ledger outcome is saved, so retries never send twice.
  const sentEffects = new Set<string>();
  // Queued words said in this process whose record does not say so yet (a lock wait), so they are never said twice.
  const saidDeliveries = new Set<string>();
  // Works with a delivery attempt waiting in or running on their queue: one at a time, in the work's order.
  const deliveringWorks = new Set<string>();
  // Where the next pass goes on reading works' next messages: the last head read, or the start once the end was read.
  let deliveryCursor: string | undefined;
  // Only mutations of the same responsibility wait for its Git/run I/O.
  function enqueue<T>(key: string, work: () => Promise<T> | T): Promise<T> {
    const next = (operations.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
    operations.set(key, next);
    void next.finally(() => { if (operations.get(key) === next) operations.delete(key); }).catch(() => {});
    return next;
  }
  const withdrawal = createTarsWithdrawal({ ports, enqueue, patch, reachedTask, now, requestTick });
  /**
   * The limit work that wants to start waits behind, if any: its own
   * profile's first, then the global one. Work counts once it runs, is being
   * prepared or was admitted in this pass, so each call sees the starts before it.
   */
  function capacityFor(rows: readonly TarsResponsibility[]) {
    let active = 0;
    const counts = new Map<string, number>();
    const limits = new Map<string, number>();
    let globalLimit: number | undefined;
    function reserve(row: TarsResponsibility) {
      active++;
      const id = tarsProfileIdOf(row);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    for (const row of rows) if (occupiesSlot(row) || row.state === "queued" && operations.has(row.id)) reserve(row);
    function wait(row: TarsResponsibility): Extract<TarsQueueWait, { code: "capacity" }> | null {
      const id = tarsProfileIdOf(row);
      const own = limits.get(id) ?? ports.profileLimit?.(id) ?? 0;
      limits.set(id, own);
      const used = counts.get(id) ?? 0;
      if (own > 0 && used >= own) return { code: "capacity", scope: "profile", active: used, limit: own };
      globalLimit ??= ports.concurrencyLimit?.() ?? 0;
      return globalLimit > 0 && active >= globalLimit ? { code: "capacity", scope: "global", active, limit: globalLimit } : null;
    }
    return { wait, reserve };
  }
  type InputView = {
    byId: ReadonlyMap<string, TarsResponsibility>;
    open: ReadonlySet<string>;
    pending?: ReadonlyMap<string, string>;
  };
  function inputsOf(row: TarsResponsibility, view?: InputView) {
    // A saved click fences the parent even before recovery puts it in flight.
    // Read once per snapshot/tick, but re-read at each live admission boundary.
    const pending = view ? view.pending : (row.afterWorkId || row.prerequisites) ? ports.controls?.pendingControlHeads() : undefined;
    return assessPrerequisites(row, id => view ? view.byId.get(id) : ports.store.get(id), parent =>
      !!pending?.has(parent.id) || inflight.has(parent.id) || !!taskRunToFollow(parent) ||
      !!(view ? view.open.has(parent.id) : ports.messages?.hasOpenDelivery(parent.id)));
  }
  function prerequisite(row: TarsResponsibility, view?: InputView) {
    return row.state === "queued" && (row.afterWorkId || row.prerequisites) ? inputsOf(row, view).wait : null;
  }
  class PrerequisitePending extends Error {}
  function assertInputs(row: TarsResponsibility) {
    if (!row.prerequisites && !row.afterWorkId) return;
    const { wait, files } = inputsOf(row);
    // Pending controls and deliveries suspend admission. A changed merge proof still needs review.
    if (wait && (!row.mergedBase || (wait.state === "completed" && !wait.merge))) throw new PrerequisitePending();
    if (wait || (files.length && mergedInputs(files) !== row.mergedBase?.inputs))
      throw new TarsDetailError("mergedBaseUnavailable", "A prerequisite changed during preparation.");
  }
  function snapshot() {
    const value = tarsSnapshotForWindow(ports.store.snapshot());
    const open = new Set(ports.messages?.listOpenDeliveryResponsibilityIds() ?? []);
    const capacity = capacityFor(value.responsibilities);
    const byId = new Map(value.responsibilities.map(row => [row.id, row]));
    const pending = value.responsibilities.some(row => row.state === "queued" && (row.afterWorkId || row.prerequisites))
      ? ports.controls?.pendingControlHeads() : undefined;
    const view = { byId, open, pending };
    return { ...value, responsibilities: value.responsibilities.map((row) => row.state === "queued" || hasEndedTarsExecution(row) && open.has(row.id)
      ? { ...row, queueWait: prerequisite(row, view) ?? (!occupiesSlot(row) && !operations.has(row.id) ? capacity.wait(row) : null)
        ?? (queueWaits.get(row.id)?.code === "storageBusy" ? { code: "storageBusy" as const } : { code: "unknown" as const }) } : row) };
  }
  function patch(row: TarsResponsibility, raw: TarsResponsibilityPatch, options: { recovered?: boolean } = {}) {
    // A detail written without a code is free text: it clears any earlier code.
    const value: TarsResponsibilityPatch = "detail" in raw ? { ...raw, detailCode: raw.detailCode ?? null, detailParams: raw.detailParams ?? null } : raw;
    const changed = Object.entries(value).some(([key, val]) =>
      JSON.stringify(row[key as keyof TarsResponsibility] ?? null) !== JSON.stringify(val ?? null));
    return changed ? ports.store.patch(row.id, row.revision, value, now(), options) : row;
  }
  /** The newer run the user started in the work's task, if Tars should follow it now; null otherwise. */
  function taskRunToFollow(row: TarsResponsibility) {
    if (!ports.followTaskRun || !row.agentRunId || !FOLLOWS.has(row.state) || row.executionPending || isTarsPublicationUnfinished(row.publication)) return null;
    return ports.followTaskRun(row);
  }
  /**
   * A user's message in the work's task does not end Tars's responsibility:
   * the work follows the run that message started from now on, and the earlier
   * run stays in the work's history. Observation then reads that run's state.
   * Tars only observes it (`followedRunId`): nothing granted for its own run
   * applies there. A follow-up saved for Tars's run that never started is no
   * longer its scope; its words are refused unsaid (`deliveryEnded`).
   */
  function followTaskRun(row: TarsResponsibility) {
    const agentRunId = taskRunToFollow(row);
    if (!agentRunId) return row;
    const unstarted = row.continuation?.previousRunId === row.agentRunId;
    return patch(row, { agentRunId, followedRunId: agentRunId, previousRunIds: [...new Set([...(row.previousRunIds ?? []), row.agentRunId!])],
      ...(unstarted ? { continuation: undefined } : {}),
      state: "running", executionPending: false, detail: null, reverifyAfter: null, activeStage: undefined, pendingRequests: undefined,
      stageAsksUser: undefined, stageWait: undefined, observedTurns: undefined, observedStage: undefined, waitingTaskId: undefined });
  }
  /**
   * Work that waited a full interval without any saved change gets one
   * `waitExpired` event for that wait. Its key is the waiting revision, so
   * later ticks find it already recorded and nothing new happens.
   */
  function noteExpiredWait(row: TarsResponsibility) {
    // An asking stage is recorded too; the inbox settles it at once when its ask was already followed up.
    if (row.state !== "waiting" || Date.parse(now()) - Date.parse(row.updatedAt) < TARS_WAIT_FOLLOW_UP_MS) return;
    ports.store.recordEvent({ responsibilityId: row.id, kind: "waitExpired", episode: String(row.revision),
      observedRevision: row.revision, observedState: row.state, attempt: row.agentRunId }, now());
  }
  const blocked = (row: TarsResponsibility, error: unknown) => patch(row, { state: "blocked", ...tarsDetailFromError(error) });
  const stoppedInTask = (row: TarsResponsibility) => row.state === "paused" && row.detailCode === "stoppedInTask" && Boolean(row.agentRunId);
  /**
   * Lifts the hold a Stop in the task left, once a turn of the user's own
   * ended there after it: the same guarded resume a Resume click makes, then
   * the work is Tars's running work again. A Stop no user turn followed keeps
   * the hold (Tars never restarts the turn the user stopped by itself), and
   * so does a pause from anywhere else. A resume the run refuses leaves a
   * plain pause with its reason, which only the user resumes.
   */
  async function liftTaskStop(initial: TarsResponsibility) {
    if (stopped || inflight.has(initial.id) || !ports.userTurnEndedSince) return;
    const row = ports.store.get(initial.id);
    if (!row || row.revision !== initial.revision || !stoppedInTask(row)) return;
    try {
      if (!await ports.userTurnEndedSince(row, row.updatedAt)) return;
      if (stopped || inflight.has(row.id) || ports.store.get(row.id)?.revision !== row.revision) return;
      await ports.controlRun(row, "resume");
    } catch (error) {
      if (!isTarsStorageBusy(error)) patch(row, { ...tarsDetailFromError(error) });
      return;
    }
    patch(row, { state: "running", detail: null });
    held.delete(row.id);
    requestTick();
  }
  /**
   * After a task operation: the answered request leaves the list, and the run
   * goes on once nothing else waits; the next observation says exactly where.
   */
  function taskAnswered(row: TarsResponsibility, request: TarsControlRequest): TarsResponsibilityPatch {
    const rest = (row.pendingRequests ?? []).filter((entry) => entry.ref !== request.input?.requestRef);
    if (rest.length && (request.operation === "approve" || request.operation === "deny" || request.operation === "answer"))
      return { pendingRequests: rest };
    return { state: "running", detail: null, stageAsksUser: undefined, stageWait: undefined, pendingRequests: undefined };
  }
  async function prepare(initial: TarsResponsibility) {
    let row = initial;
    const controller = new AbortController();
    preparations.set(row.id, controller);
    const deadline = setTimeout(() => controller.abort(new WorkspacePreparationError("Workspace preparation timed out. Check the post-create command, then resume this work to retry.")), ports.preparationTimeoutMs ?? 5 * 60_000);
    deadline.unref?.();
    try {
      if (row.state === "preparing" && row.taskId && row.executionWorkspaceId) {
        const existing = await ports.findRun(row);
        if (existing) {
          row = patch(row, { agentRunId: existing, state: "running", detail: null, executionPending: false }, { recovered: true });
          await reconcile(row);
          return;
        }
      }
      await ports.validateScope({ ...row, workspaceId: row.executionWorkspaceId ?? row.workspaceId });
      if (stopped || held.has(row.id)) return;
      const { wait, files } = inputsOf(row);
      if (wait) throw new PrerequisitePending();
      let mergedBase = row.mergedBase;
      if (files.length) {
        const inputs = mergedInputs(files);
        const failed = new TarsDetailError("mergedBaseUnavailable", "The merged prerequisite could not be verified on the base branch.");
        const branch = files[0]?.publication?.base;
        if (!branch || !ports.resolveMergedBase || row.workingChanges?.kind === "snapshot" ||
            (mergedBase && (mergedBase.inputs !== inputs || mergedBase.branch !== branch))) throw failed;
        let commit: string;
        try { commit = await abortable(ports.resolveMergedBase(row, files, controller.signal), controller.signal); }
        catch { throw failed; }
        if (stopped || held.has(row.id)) return;
        if (mergedBase && mergedBase.commit !== commit) throw failed;
        mergedBase = { branch, commit, inputs };
        assertInputs({ ...row, mergedBase });
      }
      const limitReason = ports.dailyUsageLimit?.(row.providerId);
      if (limitReason) throw new TarsDetailError("dailyUsageLimit", limitReason);
      row = patch(row, { state: "preparing", taskId: row.taskId ?? `tars-${row.id}`, detail: null, mergedBase });
      if (!row.executionWorkspaceId) {
        const executionWorkspaceId = await abortable(ports.prepareWorkspace(row, controller.signal), controller.signal);
        row = patch(row, { executionWorkspaceId });
      }
      if (stopped || held.has(row.id)) return;
      assertInputs(row);
      await ports.prepareTask(row);
      if (stopped || held.has(row.id)) return;
      // Task identity was persisted before task/run creation. A lost response must not mint another run.
      const existing = await ports.findRun(row);
      if (stopped || held.has(row.id)) return;
      if (!existing) {
        assertInputs(row);
        row = patch(row, { executionPending: true });
      }
      const agentRunId = existing ?? await ports.startRun(row, () => {
        assertInputs(row);
        if (stopped || held.has(row.id)) throw new TarsDetailError("admissionWithdrawn", "Responsibility execution was paused or cancelled before admission.");
      });
      // A run found here was created before a lost acknowledgement: adopt it and record the recovery.
      row = patch(row, { agentRunId, state: "running", detail: null, executionPending: false }, { recovered: existing !== null });
      // A pause/cancel that raced startRun is applied by the queued control next.
    } catch (error) {
      // A lock wait is not a verdict on the work: leave the row for the next tick,
      // whose reconciliation finds any run created before the wait.
      if (held.has(row.id) || stopped) return;
      if (error instanceof PrerequisitePending) {
        if (row.state === "preparing") patch(row, { state: "queued", executionPending: false });
        return;
      }
      if (isTarsStorageBusy(error)) { queueWaits.set(row.id, { code: "storageBusy" }); return; }
      blocked(row, error);
    } finally {
      clearTimeout(deadline);
      if (preparations.get(row.id) === controller) preparations.delete(row.id);
    }
  }
  async function reconcile(initial: TarsResponsibility) {
    // The delivery ledger reconciles an uncertain continuation before observing its old Run.
    if (initial.executionPending && initial.continuation?.previousRunId === initial.agentRunId) return;
    try {
      if ((initial.state === "blocked" || initial.state === "preparing") && !initial.agentRunId && initial.taskId && initial.executionWorkspaceId) {
        // A lost start acknowledgement is reconciled only for its own task.
        const agentRunId = await ports.findRun(initial);
        if (stopped || held.has(initial.id)) return;
        if (agentRunId) initial = patch(initial, { agentRunId, state: "running", detail: null, executionPending: false }, { recovered: true });
        else initial = patch(initial, { executionPending: false });
      }
      if (held.has(initial.id)) return;
      initial = followTaskRun(initial);
      if (!initial.agentRunId || !OWNED.has(initial.state)) return;
      const observed = await ports.observe(initial);
      if (stopped || held.has(initial.id)) return;
      // An observation can span a task turn, helper reads or a remote PR lookup.
      // Never journal an outcome or ask from a run superseded during those reads.
      if (observed.state !== "running" || initial.state !== "running" || initial.executionPending ||
          observed.pendingRequests?.length || observed.activeStage !== initial.activeStage) {
        // A successful read clears the uncertainty left by a failed observation.
        // Pending continuation starts are reconciled separately above.
        const settled = initial.executionPending ? { ...initial, executionPending: false } : initial;
        if (followTaskRun(settled).agentRunId !== initial.agentRunId) return;
      }
      // Absent means a plain wait, so a stage that stopped asking clears the mark.
      const { runTurns, runStage, runResult, waitingTaskId, activeStage, pendingRequests, stageWait, ...change } = observed;
      const waiting = observed.state === "waiting";
      const going = waiting || observed.state === "running";
      const asks = waiting && observed.stageAsksUser === true;
      // An unchanged observation must not reset an existing wait just to add scheduler metadata.
      noteExpiredWait(patch(initial, { ...change, ...(going ? { resultVerifiedRunId: null, resultUnverifiedRunId: null, unchangedRunId: null } : {}), executionPending: initial.executionPending === true || initial.state === "blocked" ? false : initial.executionPending,
        continuationFromRevision: hasEndedTarsExecution(observed) && (initial.state === "running" || initial.state === "waiting") ? initial.revision : initial.continuationFromRevision,
        stageAsksUser: asks || undefined, stageWait: asks ? stageWait : undefined,
        activeStage: going ? activeStage : undefined,
        // Kept while the work waits, and while the user's own turn in its task asks them something.
        pendingRequests: (waiting || observed.detailCode === "userTurnInTask") && pendingRequests?.length
          ? stampTarsPendingRequests(pendingRequests, initial.pendingRequests, now()) : undefined,
        observedTurns: waiting ? runTurns : undefined, observedStage: waiting ? runStage : undefined,
        observedResult: going ? undefined : runResult,
        waitingTaskId: waiting ? waitingTaskId : undefined }));
    } catch (error) {
      if (stopped || held.has(initial.id) || isTarsStorageBusy(error)) return;
      // The failed read may belong to the previous run too.
      if (followTaskRun(initial).agentRunId !== initial.agentRunId) return;
      // Only confirmed loss of the task releases a slot. A previous observation's
      // questions and stage no longer describe this run until it is read again.
      patch(initial, { state: "blocked", executionPending: !(error instanceof TarsOwnershipLostError),
        activeStage: undefined, pendingRequests: undefined, waitingTaskId: undefined,
        stageAsksUser: undefined, stageWait: undefined, observedTurns: undefined, observedStage: undefined,
        ...tarsDetailFromError(error) });
    }
  }
  // Unknown outcomes retain one reservation (also after restart), never the whole portfolio.
  const occupiesSlot = (row: TarsResponsibility) => row.state === "running" || row.state === "preparing" ||
    (hasEndedTarsExecution(row) && row.executionPending === true && Boolean(row.continuation)) ||
    (row.state === "blocked" && row.executionPending !== false && Boolean(row.agentRunId || row.taskId && row.executionWorkspaceId));
  const recovering = new Set<string>();
  function recoverControls(controls: TarsConversationStore) {
    const heads = controls.pendingControlHeads();
    const ready: string[] = [];
    for (const [id, key] of heads) {
      if (recovering.size + ready.length >= 32) break;
      if (!recovering.has(id) && !inflight.has(id)) ready.push(key);
    }
    for (const record of controls.getActions(ready)) {
      if (record.action.kind !== "control" || record.status !== "pending") continue;
      const action = record.action;
      const id = action.responsibilityId;
      recovering.add(id);
      // act queues on id itself. Track the outer promise separately for drain().
      void enqueue(`recover:${id}`, async () => {
        try {
          await runtime.act({ ...action, ...(record.source === "drag" ? {} : { source: record.source }) },
            tarsActionLedger(controls, record.requestId, now, parseTarsConfirmationRequestId(record.requestId) ?? undefined, ports.store));
          requestTick();
        } finally { recovering.delete(id); }
      }).catch(error => ports.onError?.(error));
    }
    return heads;
  }
  function tick() {
    if (stopped) return;
    // Saved clicks precede observation, delivery and new execution on their own work.
    const pending = ports.controls ? recoverControls(ports.controls) : new Map<string, string>();
    const rows = ports.store.snapshot().responsibilities;
    const previousWaits = JSON.stringify([...queueWaits]);
    const open = new Set(ports.messages?.listOpenDeliveryResponsibilityIds() ?? []);
    const queuedIds = new Set(rows.filter((row) => row.state === "queued" || hasEndedTarsExecution(row) && open.has(row.id)).map((row) => row.id));
    for (const id of queueWaits.keys()) if (!queuedIds.has(id)) queueWaits.delete(id);
    for (const row of rows) {
      if (pending.has(row.id)) continue;
      // A turn the user stopped in the task holds the run only until their next turn there ends.
      if (stoppedInTask(row) && ports.userTurnEndedSince && !operations.has(row.id)) {
        void enqueue(row.id, () => liftTaskStop(row)).catch((error) => ports.onError?.(error));
        continue;
      }
      if (operations.has(row.id) || held.has(row.id)) continue;
      if (!row.agentRunId && row.state !== "blocked") continue;
      if (!OWNED.has(row.state) && !taskRunToFollow(row)) continue;
      const before = JSON.stringify([row.state, row.agentRunId, row.executionPending]);
      void enqueue(row.id, () => reconcile(row)).catch((error) => ports.onError?.(error)).finally(() => {
        if (stopped) return;
        const current = ports.store.get(row.id);
        if (current && before !== JSON.stringify([current.state, current.agentRunId, current.executionPending])) requestTick();
      });
    }
    // Words kept for a busy task: each work's next one, said on that work's own queue after this tick's observation.
    deliverQueuedMessages(pending);
    const queued = rows.filter((row) => row.state === "queued" || row.state === "preparing" && !row.agentRunId)
      .sort((a, b) => b.priority - a.priority || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    const capacity = capacityFor(rows);
    const byId = new Map(rows.map(row => [row.id, row]));
    for (const row of queued) {
      if (pending.has(row.id) || operations.has(row.id) || held.has(row.id)) continue;
      if (row.state === "preparing" && pending.size && prerequisitesOf(row).some(edge => pending.has(edge.workId))) continue;
      if (prerequisite(row, { byId, open, pending })) continue;
      // Each profile fills its own limit; one profile at its limit never holds another's queue.
      const full = occupiesSlot(row) ? null : capacity.wait(row);
      if (full) {
        queueWaits.set(row.id, full);
        continue;
      }
      if (!occupiesSlot(row)) capacity.reserve(row);
      queueWaits.delete(row.id);
      void enqueue(row.id, () => prepare(ports.store.get(row.id)!)).catch((error) => ports.onError?.(error)).finally(() => {
        if (stopped) return;
        const current = ports.store.get(row.id);
        if (current && current.state !== "running" && current.state !== "preparing" && current.state !== "queued") requestTick();
        ports.onQueueChanged?.();
      });
    }
    if (previousWaits !== JSON.stringify([...queueWaits])) ports.onQueueChanged?.();
  }
  /**
   * Says each message kept for a busy task once that task's turn has ended.
   * Only each work's oldest open message is looked at, so the next waits for
   * the turn the last one started. A pass reads a bounded number of pages,
   * going on from where the last pass stopped and starting over after the end,
   * so every work's is read in turn however many others must wait (paused or
   * busy work), and each is said on its own work's queue, so one work's slow
   * observation or control never holds back another work's words.
   */
  function deliverQueuedMessages(pending: ReadonlyMap<string, string>) {
    const queue = ports.messages;
    if (!queue || !ports.deliverMessage || !ports.hasUserTurn) return;
    for (let page = 0; page < DELIVERY_PAGES_MAX; page++) {
      let heads: TarsActionRecord[];
      try { heads = queue.listDeliveryHeads(DELIVERY_PAGE, deliveryCursor); }
      catch (error) { if (!isTarsStorageBusy(error)) ports.onError?.(error); return; }
      for (const head of heads) {
        if (head.action.kind !== "control") continue;
        const id = head.action.responsibilityId;
        if (pending.has(id) || deliveringWorks.has(id)) continue;
        deliveringWorks.add(id);
        // Said inside the work's own queue, so it never overlaps that work's observation, preparation or control.
        void enqueue(id, () => deliverOne(queue, head.requestId)).catch((error) => ports.onError?.(error))
          .finally(() => deliveringWorks.delete(id));
      }
      // The end was read: the next pass starts over from the oldest head.
      if (heads.length < DELIVERY_PAGE) { deliveryCursor = undefined; return; }
      deliveryCursor = heads.at(-1)!.requestId;
    }
  }
  /** Whether a message under way reached its task, by its own turn only; null when that cannot be read now. */
  function reachedTask(requestId: string, delivery: TarsMessageDelivery): boolean | null {
    if (saidDeliveries.has(requestId)) return true;
    if (!delivery.turnId) return false;
    try { return ports.hasUserTurn?.(delivery.agentRunId, delivery.turnId, delivery.target) ?? null; } catch { return null; }
  }
  /**
   * Why words for this run can never be said: the work ended or left Tars, or
   * its run is not the one they were for. Words kept for an earlier run are
   * never said to a run the user started in the task.
   */
  function deliveryEnded(row: TarsResponsibility | null, delivery: TarsMessageDelivery): TarsControlReason | null {
    if (row?.state === "takenOver") return "takenOver";
    if (!row || !row.agentRunId || (row.agentRunId !== delivery.agentRunId &&
      (isTarsFollowedRun(row) || !row.previousRunIds?.includes(delivery.agentRunId)))) return "ownershipLost";
    return row.state === "cancelled" || hasEndedTarsExecution(row) && !ports.continueWork ? "ended" : null;
  }
  /** Cancels every open message of a work at once; one under way is recorded as said only if its own turn is there. */
  function cancelOpenDeliveries(responsibilityId: string, reason: TarsControlReason) {
    ports.messages?.cancelOpenDeliveries(responsibilityId, reason, QUEUED_MESSAGE_CANCELLED, now(),
      (record) => record.delivery ? reachedTask(record.requestId, record.delivery) === true : false);
  }
  /**
   * Says one work's next message. One under way when it was read (Stave
   * stopped, or a lock wait after it was said) counts as said only if the run
   * recorded its own turn; otherwise it is queued again, but only for work
   * that still owns that run, so it is said exactly once and never after the
   * work was taken over, cancelled or completed. Paused work keeps it.
   */
  async function deliverOne(queue: NonNullable<TarsRuntimePorts["messages"]>, requestId: string) {
    if (stopped) return;
    try {
      const record = queue.getAction(requestId);
      const action = record?.action;
      const delivery = record?.delivery;
      if (action?.kind !== "control" || !delivery ||
          !["queued", "delivering"].includes(delivery.status) || withdrawal.requested(requestId)) return;
      // i18n-ignore: model-facing repair instruction for an explicit retry of failed verification
      const text = action.input?.text ?? (action.operation === "retryStage" ? "Repair and verify the existing result in this task. Preserve the branch, artifacts and previous reports."
        : action.operation === "resume" ? RESUME_AFTER_USER_RUN : "");
      if (!text) return;
      if (delivery.withdrawRequestedAt) {
        await withdrawal.withdraw({ requestId, expectedRevision: record!.revision }, true); return;
      }
      const id = action.responsibilityId;
      let row = ports.store.get(id);
      const move = (from: Parameters<typeof queue.transitionDelivery>[1], next: Parameters<typeof queue.transitionDelivery>[2], effect?: () => void) =>
        queue.transitionDelivery(requestId, from, next, now(), effect);
      // Settle a reply already recorded by its old run before considering a completed-work continuation.
      if (delivery.status === "delivering") {
        const reached = reachedTask(requestId, delivery);
        if (reached === null) return;
        if (reached) { move(["delivering"], { status: "delivered" }); saidDeliveries.delete(requestId); return; }
      }
      // Words for work the user continued in its task go to the run the user started there.
      if (row && !held.has(id) && !inflight.has(id)) row = followTaskRun(row);
      const refs = action.input?.savedMarkdown;
      const sameContinuation = row?.continuation?.requestId === requestId && row?.continuation?.previousRunId === delivery.agentRunId;
      const continuedInTask = row && !isTarsFollowedRun(row) && row.previousRunIds?.includes(delivery.agentRunId);
      const pinnedTargetChanged = refs && (!delivery.target || row?.taskId !== delivery.target.taskId ||
        row?.executionWorkspaceId !== delivery.target.workspaceId ||
        (row?.agentRunId !== delivery.agentRunId && !sameContinuation && !continuedInTask));
      if (pinnedTargetChanged) {
        // i18n-ignore: the delivery record shows the localized reason
        move(["queued", "delivering"], { status: "cancelled", reason: "ownershipLost", error: "The pinned delivery's target changed." });
        return;
      }
      const ended = deliveryEnded(row, delivery);
      const cancelEnded = (reason: TarsControlReason) => {
        // Ownership is specific to this delivery's run. Later entries may
        // already target the replacement run in the same work.
        if (reason === "ownershipLost" && row?.agentRunId && row.agentRunId !== delivery.agentRunId) {
          move(["queued", "delivering"], { status: "cancelled", reason, error: QUEUED_MESSAGE_CANCELLED });
          requestTick();
        } else cancelOpenDeliveries(id, reason);
      };
      const continuationStarted = row?.continuation?.requestId === requestId &&
        row.agentRunId && row.agentRunId !== row.continuation.previousRunId && !isTarsFollowedRun(row);
      if (continuationStarted) {
        if (refs && (ended || hasEndedTarsExecution(row!))) {
          const receipt = tarsContinuationDelivery(record!, row!.agentRunId!);
          const reached = reachedTask(requestId, { ...delivery, ...receipt });
          if (reached !== null) move(["queued", "delivering"], { ...receipt, ...(reached
            ? { status: "delivered" }
            : { status: "cancelled", reason: ended ?? "ended", error: QUEUED_MESSAGE_CANCELLED }) });
          return;
        }
        if (ended) { cancelEnded(ended); return; }
        if (!refs || delivery.status === "queued" || delivery.agentRunId !== row!.agentRunId)
          move(["queued", "delivering"], { ...tarsContinuationDelivery(record!, row!.agentRunId!), continuedFrom: "?" });
        return;
      }
      const assertAdmitted = () => {
        withdrawal.assertAdmitted(requestId);
        if (stopped || held.has(id)) throw new TarsRunHeldError("stop pending");
      };
      // Starting the same scope is recoverable by its saved identity, including a lost run-start acknowledgement.
      if (!ended && ports.continueWork && row && (hasEndedTarsExecution(row) ||
          row.continuation?.requestId === requestId && row.agentRunId === row.continuation.previousRunId)) {
        if (isTarsPublicationUnfinished(row.publication) || held.has(id) || inflight.has(id) || row.state === "paused" || row.state === "takenOver") return;
        const full = occupiesSlot(row) ? null : capacityFor(ports.store.snapshot().responsibilities).wait(row);
        if (full) {
          queueWaits.set(id, full);
          ports.onQueueChanged?.(); return;
        }
        queueWaits.delete(id);
        if (!row.taskId || !row.executionWorkspaceId || !row.agentRunId) throw new TarsOwnershipLostError("The execution location is unavailable.");
        // Every automatic start takes from one count per work, whatever proposed it and however many controls its
        // answer held (`tarsEndedResultBrake`); past it the start is refused and only the user starts the next one.
        const continuedFrom = row.observedResult ?? "?";
        if (record!.source === "automatic" && row.continuation?.requestId !== requestId && ports.continuations &&
            tarsEndedResultBrake(ports.continuations.automaticContinuationResults(id), continuedFrom)) {
          // i18n-ignore: persisted diagnostic; the interface translates the reason code
          move(["queued", "delivering"], { status: "failed", reason: "notByFollowUp", error: "Tars stopped continuing this work automatically; only you can start the next continuation." });
          ports.continuations.stopAutomaticContinuations(row, now());
          return;
        }
        const continuation = row.continuation?.requestId === requestId ? row.continuation
          : { requestId, previousRunId: row.agentRunId, previousInstruction: tarsExecutionScope(row).instruction, previousCriteria: tarsExecutionScope(row).acceptanceCriteria, text, requestedAt: now() };
        let uncertainStart = row.executionPending === true;
        // Reserve synchronously before host I/O. An uncertain start keeps this slot after restart.
        row = patch(row, { continuation, executionPending: true });
        let runId: string;
        try {
          const result = await ports.continueWork(row, continuation, assertAdmitted, refs);
          if (result === "busy") { patch(row, { executionPending: false }); return; }
          runId = result;
        } catch (error) {
          if (withdrawal.requested(requestId) || isTarsStorageBusy(error) || error instanceof TarsRunHeldError) return;
          const rejection = tarsControlRejection(error);
          // A prior failed receipt may have rolled back with its reservation release. Reconcile before retaining that slot.
          if (uncertainStart && rejection.reason === "runRefused" && ports.reconcileContinuation) {
            let existing: string | null;
            try { existing = await ports.reconcileContinuation(row, continuation); }
            catch { ports.onError?.(error); return; }
            if (withdrawal.requested(requestId)) return;
            if (existing) {
              row = patch(row, tarsContinuationRunPatch(row, continuation, existing));
              move(["queued", "delivering"], { ...tarsContinuationDelivery(record!, existing), continuedFrom }); return;
            }
            uncertainStart = false;
          }
          // An unknown acknowledgement failure may follow a committed run start. Keep the saved scope retryable.
          if (rejection.reason === "unknown" && !(error instanceof TarsDetailError) || uncertainStart && rejection.reason === "runRefused") {
            // The request's uncertain outcome cannot rewrite the completed result's verification or detail.
            ports.onError?.(error); return;
          }
          move(["queued", "delivering"], { status: "failed", ...rejection }, () => patch(row!, { executionPending: false }));
          return;
        }
        // A persisted scope and the run's own identity reconcile a crash before this acknowledgement.
        row = patch(row, tarsContinuationRunPatch(row, continuation, runId));
        move(["queued", "delivering"], { ...tarsContinuationDelivery(record!, runId), continuedFrom });
        return;
      }
      if (delivery.status === "delivering") {
        const reached = reachedTask(requestId, delivery);
        // An unreadable turn leaves it under way: never said twice, never dropped on a guess.
        if (reached === null) return;
        if (reached) { move(["delivering"], { status: "delivered" }); saidDeliveries.delete(requestId); }
        else if (ended) cancelEnded(ended);
        else move(["delivering"], { status: "queued" });
        return;
      }
      if (delivery.status !== "queued") return;
      if (ended) { cancelEnded(ended); return; }
      // A control in flight, or work the user paused through Tars, waits.
      if (row!.state === "paused" || held.has(id) || inflight.has(id)) return;
      // The turn is named before it starts, so after a restart its own record says whether these words reached the task.
      const turnId = randomUUID();
      const started = move(["queued"], { status: "delivering", turnId, agentRunId: row!.agentRunId! });
      if (!started?.delivery) return;
      let result: "sent" | "busy";
      try { result = await ports.deliverMessage!(row!, text, turnId, { refs, assertAdmitted }); }
      catch (error) {
        // A lock wait after the effect leaves it under way; the next pass settles it from its own turn.
        if (isTarsStorageBusy(error)) return;
        if (withdrawal.requested(requestId)) return;
        if (error instanceof TarsRunHeldError) { move(["delivering"], { status: "queued" }); return; }
        if (error instanceof TarsRunEndedError && ports.continueWork) {
          // Re-read the actual outcome: an ended run may be blocked rather than eligible for continuation.
          await reconcile(row!);
          const observed = ports.store.get(id);
          if (observed?.executionPending) return;
          if (observed && hasEndedTarsExecution(observed)) { move(["delivering"], { status: "queued" }); return; }
        }
        const reached = reachedTask(requestId, started.delivery);
        if (reached === null) return;
        if (reached) { move(["delivering"], { status: "delivered" }); return; }
        const { reason, error: text } = tarsControlRejection(error);
        // A run that ended or changed owner cannot take it any more; anything else the run refused.
        const gone = reason === "ownershipLost" || error instanceof TarsRunEndedError;
        move(["delivering"], { status: gone ? "cancelled" : "failed", reason, error: text });
        return;
      }
      if (result === "sent") {
        // A stage can report a start failure without rejecting its command.
        // Never acknowledge the command itself as a receipt for the prompt.
        const reached = reachedTask(requestId, started.delivery);
        if (reached === null) return;
        if (!reached) {
          move(["delivering"], { status: "failed", reason: "runRefused", error: "The task did not receive this message." });
          return;
        }
        saidDeliveries.add(requestId);
      }
      move(["delivering"], result === "sent" ? { status: "delivered" } : { status: "queued" });
      saidDeliveries.delete(requestId);
    } catch (error) {
      if (!isTarsStorageBusy(error)) ports.onError?.(error);
    }
  }
  /**
   * A control applies only to the run and revision it was approved for. When
   * the work's saved state changed, or the user started a newer run in its task
   * (which the work then follows), it is refused as stale with no effect: the
   * user decides again on what is there now.
   */
  function assertApprovedRun(row: TarsResponsibility) {
    const latest = ports.store.get(row.id);
    if (!latest || latest.revision !== row.revision || latest.agentRunId !== row.agentRunId) throw new TarsControlRejection("stale", TARS_CONTROL_STALE);
    if (!taskRunToFollow(latest)) return;
    followTaskRun(latest);
    throw new TarsControlRejection("stale", TARS_CONTROL_STALE);
  }
  function requestTick() {
    if (scheduled || stopped) return;
    scheduled = Promise.resolve().then(() => { scheduled = null; tick(); }).catch((error) => ports.onError?.(error));
  }
  const runtime = {
    start() { if (timer) return; stopped = false; requestTick(); timer = setInterval(requestTick, 5_000); timer.unref?.(); },
    stop() { stopped = true; for (const controller of preparations.values()) controller.abort(); if (timer) clearInterval(timer); timer = null; },
    requestTick,
    withdrawDelivery: withdrawal.withdraw,
    /** Tests and orderly shutdown await all work admitted before they become idle. */
    drain: async () => {
      while (scheduled || operations.size) {
        await scheduled;
        await Promise.allSettled([...operations.values()]);
      }
    },
    /** A local reversal waits for all preparation/controls already admitted for this work. */
    serializeUndo<T>(id: string, restore: () => T): Promise<T> {
      return enqueue(id, () => {
        const result = restore();
        // Refusals leave a paused/taken-over hold intact. A successful local restore is queued again.
        if (ports.store.get(id)?.state === "queued") held.delete(id);
        requestTick();
        return result;
      });
    },
    get: () => Promise.resolve(snapshot()),
    create: async (raw: unknown) => {
      const input = CreateTarsResponsibilityInputSchema.parse(raw);
      return enqueue(`create:${input.requestId}`, async () => {
        await ports.validateScope(input);
        ports.store.create(input, now());
        requestTick();
        return snapshot();
      });
    },
    updateIdentity: (raw: unknown) => enqueue("identity", () => {
      ports.store.updateIdentity(UpdateTarsIdentityInputSchema.parse(raw), now());
      return snapshot();
    }),
    /** One responsibility's saved message and instruction, read from its row; like `get`, it need not queue. */
    brief: async (raw: unknown) => {
      const { responsibilityId } = TarsBriefInputSchema.parse(raw);
      const row = ports.store.get(responsibilityId);
      if (!row) throw new Error("The responsibility was not found.");
      return buildTarsBrief(row, resolveTarsWorkRequest(row, ports.readRequest)?.request ?? null);
    },
    /**
     * The one admitted control path for words and clicks. Admission is
     * deterministic and rechecked at dispatch; the run is controlled before the
     * effect and the request's outcome commit together, so a replay applies once.
     */
    act: function act<R>(request: TarsControlRequest, ledger: TarsControlLedger<R>): Promise<R> {
      const id = request.responsibilityId;
      const target = ports.store.get(id);
      // Only the observer's single completion transition can refresh a correction's revision.
      if (target && canContinueTarsControl(target, request.expectedRevision, request.operation))
        request = { ...request, expectedRevision: target.revision };
      const running = inflight.get(id);
      if (running?.key === ledger.key) return running.promise as Promise<R>;
      if (running && request.operation === "message")
        return running.promise.catch(() => {}).then(() => act(request, ledger));
      const settle = (error: unknown): R => {
        const settled = ledger.settled();
        if (settled) return settled;
        // A lock wait changed nothing; the pending request stays retryable.
        if (isTarsStorageBusy(error)) throw error;
        return ledger.reject(tarsControlRejection(error));
      };
      // The effect already ran for this very request: only its outcome is left to save.
      const assertResetOwnership = () => {
        if (request.operation !== "cancel" || !ledger.key.startsWith("click:clear-work:")) return;
        const row = ports.store.get(id);
        if (!row || tarsWorkResetPlan([row]).kept.length)
          throw new TarsControlRejection(row?.state === "takenOver" ? "takenOver" : "runRefused", "Work reset must preserve work the user holds or paused.");
      };
      const sent = sentEffects.has(ledger.key) || Boolean(target && ports.hasControlEffect?.(target, ledger.key));
      try {
        const settled = ledger.settled();
        if (settled) return Promise.resolve(settled);
        if (running) throw new TarsControlRejection("stale", TARS_CONTROL_STALE);
        // A stale or inadmissible stop must not freeze newer work.
        if (!sent) { assertResetOwnership(); admitTarsControl(ports.store.get(id), request); ledger.admit?.(); }
      } catch (error) {
        try { return Promise.resolve(settle(error)); } catch (busy) { return Promise.reject(busy); }
      }
      if (TARS_STOPPING_OPERATIONS.has(request.operation)) { held.add(id); preparations.get(id)?.abort(); }
      const promise = enqueue(id, async () => {
        const replay = ledger.settled();
        if (replay) return replay;
        assertResetOwnership();
        const current = ports.store.get(id);
        if (sent && !current) throw new TarsControlRejection("notOwned", "The responsibility is not owned by the personal representative.");
        let row = sent ? current! : admitTarsControl(current, request, "dispatch");
        if (request.operation === "startNow" && prerequisite(row))
          throw new TarsControlRejection("prerequisitePending", "This work must wait for its prerequisite.");
        // Rechecked before the run is controlled: a proposal superseded while this waited is refused.
        if (!sent) ledger.admit?.();
        // Taken before the run continues, so its fresh verification always starts after it.
        const handedBackAt = now();
        let ownershipLoss: TarsOwnershipLostError | null = null;
        let queued = false;
        const repair = isTarsContinuationControl(row, request.operation);
        try {
          // A stop must find a run committed before a lost start acknowledgement, never leave it running invisibly.
          if (row.executionPending && row.continuation?.previousRunId === row.agentRunId && request.operation === "cancel") {
            if (!ports.reconcileContinuation) throw new TarsRunRefusedError("The continuation outcome cannot be verified yet.");
            const runId = await ports.reconcileContinuation(row, row.continuation);
            if (runId) row = patch(row, tarsContinuationRunPatch(row, row.continuation, runId));
          }
          // Track the reconciled run before cancellation checks whether its prompt already landed.
          if (request.operation === "cancel" && row.agentRunId && row.continuation && row.agentRunId !== row.continuation.previousRunId) {
            const continuationRecord = ports.messages?.getAction(row.continuation.requestId);
            if (continuationRecord) ports.messages?.transitionDelivery(continuationRecord.requestId, ["queued", "delivering"],
              tarsContinuationDelivery(continuationRecord, row.agentRunId), now());
          }
          // Preparation may have recorded an execution identity while this control waited.
          if (!row.agentRunId && row.taskId && row.executionWorkspaceId) {
            const agentRunId = await ports.findRun(row);
            if (agentRunId) row = patch(row, { agentRunId });
          }
          if (TARS_GRANTING_OPERATIONS.has(request.operation) && !sent) {
            try { await ports.validateScope({ ...row, workspaceId: row.executionWorkspaceId ?? row.workspaceId }); }
            catch (error) {
              throw new TarsControlRejection("outOfScope", error instanceof Error ? error.message : "The registered scope could not be verified.");
            }
          }
          // Immediately before the effect: the control applies only to the run and revision it was approved for.
          if (!sent) assertApprovedRun(row);
          // Accepting completion settles the responsibility; the run has already ended.
          // Starting queued work has no run to control yet; a run found above is adopted below.
          // A task operation answers in the task once; a retry of the same request only records it.
          // Words for a task whose turn is running are kept with the request and said once the turn ends.
          // New words wait behind words already kept for the work, so they are never said before them.
          const pinned = request.input?.savedMarkdown;
          if (pinned && (!row.agentRunId || !row.taskId || !row.executionWorkspaceId || !ledger.queue || !ports.messages))
            throw new TarsControlRejection("savedMarkdownUnavailable", "This task cannot receive the pinned Markdown revision.");
          // The user's own turn runs in the task: nothing of Tars's starts or moves its run until that turn ends.
          if (!sent && !repair && row.agentRunId && ENTERS_TASK.has(request.operation) && await ports.userTurnActive?.(row)) throw new TarsTaskBusyError();
          if (repair) {
            if (!ledger.queue || !ports.messages || !ports.continueWork) throw new TarsRunRefusedError("Repair continuation is unavailable. Open the existing task to continue verification.");
            // Resume and Retry carry no new instructions. A second click must
            // not start another run, even after restart. Keep distinct corrections in order.
            if (!sent && (request.operation === "resume" || request.operation === "retryStage") && ports.messages.hasOpenDelivery(id)) throw new TarsRunRefusedError("This work is already set to continue in its task.");
            queued = true;
          } else if (row.agentRunId && isTarsTaskOperation(request.operation)) {
            if (!sent) {
              const message = request.operation === "message";
              // Lead messages use the delivery queue; helper recovery stays on its guarded delegated stage.
              const helperRecovery = message && !pinned && row.state === "waiting" && row.stageAsksUser && row.waitingTaskId && row.waitingTaskId !== row.taskId && row.stageWait?.kind !== "signOff" && !row.pendingRequests?.length;
              queued = message && !helperRecovery && Boolean(ledger.queue && ports.messages);
              if (!queued) queued = await ports.respondTask(row, request, { canQueue: false, commandId: ledger.key,
                queueBehind: message && ports.messages?.hasOpenDelivery(id) === true }) === "queued";
              if (!queued) sentEffects.add(ledger.key);
            }
          }
          else if (row.agentRunId && request.operation !== "acceptCompletion" && request.operation !== "startNow" &&
              (!sent || TARS_STOPPING_OPERATIONS.has(request.operation)))
          {
            assertResetOwnership();
            await ports.controlRun(row, request.operation as TarsRunControlOperation, ledger.key);
          }
        } catch (error) {
          // The run changed under the command because the user started one in the task: refused, never a transfer.
          if (error instanceof TarsOwnershipLostError && !sent) assertApprovedRun(row);
          if (!(error instanceof TarsOwnershipLostError) || TARS_GRANTING_OPERATIONS.has(request.operation)) throw error;
          // Confirmed transfer relinquishes only this responsibility. Never send
          // a control to the new owner, and never treat a read failure as transfer.
          ownershipLoss = error;
        }
        const detail = ownershipLoss ? tarsDetailFromError(ownershipLoss) : { detail: null };
        // A Stop in the task view ends that turn only: the run is held without being cancelled, and Tars goes on
        // by itself after the user's next turn there (`liftTaskStop`). A pause from anywhere else stands until resumed.
        const value: TarsResponsibilityPatch = request.operation === "pause" ? { state: "paused", ...(request.source === "task" && !ownershipLoss && row.agentRunId ? STOPPED_IN_TASK : detail) }
          : request.operation === "acceptCompletion"
            ? row.state === "resultReady" && row.resultVerifiedRunId === row.agentRunId
              ? { state: "completed", detail: null, completionConfirmedAt: now() }
              // The user says what their own run did in the task finished the work: recorded as finished by them, with any publication kept.
              : isTarsUserRunCompletionPending(row) ? { state: "completed", detail: "You finished this work in its task. Tars did not verify it.", detailCode: "finishedByUser" }
              : { state: "completed", detail: "You accepted this work as done without a Stave-verified check.", detailCode: "acceptedWithoutVerification" }
          : request.operation === "cancel" ? { state: "cancelled", ...detail }
            : request.operation === "takeover" ? { state: "takenOver", ...detail }
              // Preparation interrupted by a restart or lock wait resumes like any other preparation.
              : request.operation === "startNow" && !row.agentRunId ? { state: "preparing", taskId: row.taskId ?? `tars-${row.id}`, detail: null }
                // A retry only records an answer already given: a pause, takeover or end decided since stays as it is.
                : isTarsTaskOperation(request.operation) ? (sent && row.state !== "waiting" && row.state !== "running" ? {} : taskAnswered(row, request))
                // The run continues after its command (paused work refuses one); the next observation says exactly where,
                // including a run the command completed.
                : isTarsRunCommandOperation(request.operation)
                  ? { state: "running", detail: null, stageAsksUser: undefined, stageWait: undefined }
                  : { state: row.agentRunId ? "running" : "queued", detail: null,
                    ...(request.operation === "handBack" ? { reverifyAfter: handedBackAt } : {}) };
        const effect = () => {
          // Recheck inside the transaction that writes both the effect and its outcome.
          const latest = ports.store.get(id);
          if (!latest || latest.revision !== row.revision) throw new TarsControlRejection("stale", TARS_CONTROL_STALE);
          // An answer already given in the task is recorded as given, whatever was observed since.
          assertResetOwnership();
          if (!sent && !sentEffects.has(ledger.key)) admitTarsControl(latest, request, "dispatch");
          // A queued message changes nothing about the work until it is said, so other decisions on it stay current.
          if (!queued && !(sent && row.revision !== request.expectedRevision)) ports.store.patch(id, row.revision, value, now());
          const ends = TARS_ENDS_QUEUED_MESSAGES.get(request.operation);
          if (ends) cancelOpenDeliveries(id, ends);
        };
        const deliveryTarget = request.input?.savedMarkdown && row.taskId && row.executionWorkspaceId
          ? { taskId: row.taskId, workspaceId: row.executionWorkspaceId } : undefined;
        const outcome = queued ? ledger.queue!(effect, row.agentRunId!, deliveryTarget) : ledger.apply(effect);
        if (TARS_GRANTING_OPERATIONS.has(request.operation)) held.delete(id);
        // Start now prepares and starts the run next on its responsibility queue, bypassing
        // the configured admission limit. It runs after this control settles, so a pause or cancel clicked
        // during preparation is admitted (it holds the work) instead of refused as in flight.
        if (request.operation === "startNow") void enqueue(id, async () => {
          const started = ports.store.get(id);
          if (started?.state === "preparing" && !started.agentRunId && !stopped && !held.has(id)) await prepare(started);
        }).catch((error) => ports.onError?.(error));
        requestTick();
        return outcome;
      }).catch(settle).finally(() => {
        inflight.delete(id);
        // Kept only while the outcome is unsaved (a lock wait), so that request's retry saves it without a second effect.
        try { if (ledger.settled()) sentEffects.delete(ledger.key); } catch { /* An unreadable outcome keeps the mark: a retry must not send twice. */ }
        const state = ports.store.get(id)?.state;
        if (state !== "paused" && state !== "takenOver") held.delete(id);
      });
      inflight.set(id, { key: ledger.key, promise });
      return promise;
    },
  };
  return runtime;
}

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new Error("Workspace preparation was interrupted. Resume this work to retry."));
    if (signal.aborted) { void work.catch(() => {}); abort(); return; }
    signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort)).catch(() => {});
  });
}
