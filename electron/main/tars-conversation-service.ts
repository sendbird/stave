import { tarsCiPullRequest } from "../../src/lib/tars/pr-ci";
import type { readTarsCi } from "./tars-pr-ci";
import { TARS_INSPECTION_ROUNDS, type TarsInspectionReader } from "./tars-inspections";
import {
  TarsActInputSchema, CancelTarsMessageInputSchema, GetTarsConversationInputSchema, TarsMessageInputSchema, TarsAnswerInputSchema,
  TarsConversationSchema, TarsConversationSettingsSchema, TarsControlReasonSchema, isTarsHoldableAction, tarsConfirmationRequestId, isTarsAnswerRetryable,
  TarsDismissInputSchema, TARS_MESSAGE_FAILURE_TEXT, isTarsDecisionClosure, type TarsQueueWaitReason,
  type TarsMessage, type ApplyTarsDecisionInput, type ConfirmTarsProposalInput, type TarsActInput, type TarsActResult, type TarsActionReceipt,
  type TarsAnswerResult, type TarsDecisionAnswer,
} from "../../src/lib/tars/conversation";
import {
  isTarsReservedMessageRequestId, isTarsWorkProposal, parseTarsDecisionId, projectTarsDecisions, tarsAnswerActRequestId,
  tarsAnswerMessageRequestId, tarsAskDecisionId, tarsUnverifiedDecisionId, type TarsDecisionView,
} from "../../src/lib/tars/decisions";
import { admitTarsFollowUps, claimTarsMessage, releaseTarsFollowUpStart, supersedeStaleTarsFollowUp, tarsAutomaticStartDeferral } from "./tars-follow-up";
import type { TarsStore } from "../persistence/tars-store";
import { SaveTarsComposerDraftInputSchema } from "../../src/lib/tars/composer-draft";
import { TarsAttachmentInputSchema } from "../../src/lib/tars/attachment-image";
import { isTarsStorageBusy, type TarsConversationStore } from "../persistence/tars-conversation-store";
import type { createSecondaryRunCoordinator } from "./runs/secondary-run-coordinator";
import { processTarsMessage, tarsMessageRunIdentity, type TarsPlannerContext } from "./tars-planner";
import { isTarsAgentCatalogPending, TarsAgentCatalogPendingError } from "../../src/lib/tars/agents";
import {
  TarsClearInputSchema, TarsUndoClearInputSchema, TarsViewSettingsSchema, normalizeTarsClearScopes, parseTarsClearProposalRequestId, tarsClearWorkRequestId,
  tarsWorkResetPlan, TARS_CLEAR_MAX_ITEMS, type TarsClearInput, type TarsClearSource, type TarsClearWork,
} from "../../src/lib/tars/clearing";
import { isTarsResponsibilityTerminal } from "../../src/lib/tars/attention";
import { isTarsPublicationUnfinished } from "../../src/lib/tars/publication";
import { filterTarsConversationView, tarsClearKeeps } from "../../src/lib/tars/clear-view";
import { TarsAwayStateSchema } from "../../src/lib/tars/away-state";
import { TARS_DEFAULT_PROFILE_ID, tarsProfileIdOf } from "../../src/lib/tars/profile-id";
import type { TarsProfileStore } from "../persistence/tars-profile-store";

type Coordinator = ReturnType<typeof createSecondaryRunCoordinator>;
interface ConversationPorts {
  conversations: TarsConversationStore;
  coordinator: Coordinator;
  responsibilities: Pick<TarsStore, "listActivity" | "snapshot" | "get" | "patch" | "events" | "view">;
  /** The saved profiles. Absent (a service opened without them), everything is the default profile's. */
  profiles?: Pick<TarsProfileStore, "list">;
  context: (message: TarsMessage) => Promise<TarsPlannerContext>;
  inspect?: TarsInspectionReader;
  readCi?: (url: string) => ReturnType<typeof readTarsCi>;
  applyDecision: (input: ApplyTarsDecisionInput) => Promise<unknown>;
  /**
   * The host's admitted control path (`tars.act`). A decision answer that
   * controls work goes through it, exactly like a click. Absent, answers that
   * control work are refused as not waiting.
   */
  act?: (input: TarsActInput) => Promise<TarsActResult>;
  /** Explicit saved choice only; no planner action or automatic disposition exists. */
  confirmPrReview?: (decisionId: string) => Promise<void>;
  /**
   * The host's admission of a held work proposal the user confirmed
   * (`tars.confirm-proposal`). Absent, such a confirmation is refused.
   */
  confirmProposal?: (input: ConfirmTarsProposalInput) => Promise<TarsActionReceipt>;
  /**
   * False until the renderer synced the saved agents. A message that allows
   * saved agents waits for them instead of reasoning with an incomplete list.
   */
  agentCatalogReady?: () => boolean;
  /**
   * Hands main's synced catalog to the host again. Called before each retry of
   * a decision the host could not judge, so a failed forward converges without
   * a restart. Never called while main itself lacks the catalog.
   */
  resyncAgentCatalog?: () => Promise<void>;
  now?: () => string;
  onError?: (error: unknown) => void;
  /** Delays before each consecutive retry of a failed drain; tests shorten them. */
  retryDelaysMs?: readonly number[];
  /** How long one blocked item may hold the messages after it (`QUEUE_WAIT_MS`); tests shorten it. */
  queueWaitMs?: number;
}

const RETRY_DELAYS_MS = [1_000, 5_000, 30_000];
/**
 * The longest one blocked item holds the queue: an earlier message's action
 * whose outcome is not known yet, or a message waiting for the saved agents it
 * allows. Long enough for a host restart or a window's catalog sync to finish,
 * short enough that later messages never sit queued without an answer.
 */
const QUEUE_WAIT_MS = 60_000;
/** How long an earlier action may run before the queued messages say they wait for it. */
const QUEUE_NOTICE_MS = 2_000;
/** How far back answers, invalidation and re-asks look; older decisions are no longer shown. */
const DECISION_WINDOW = 200;

/** A control delivery failed with an unknown outcome; its receipt stays pending for a retry. */
class TarsControlOutcomeUnknownError extends Error {
  constructor() { super("A saved control's outcome is not known yet. It stays pending and will be retried."); this.name = "TarsControlOutcomeUnknownError"; }
}

/** A resident, single-consumer queue. Reads never create work; only stored user messages do. */
export function createTarsConversationService(ports: ConversationPorts) {
  const now = ports.now ?? (() => new Date().toISOString());
  let started = false;
  let stopped = false;
  let requested = false;
  let draining: Promise<void> | null = null;
  let activeMessageId: string | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let windowTimer: ReturnType<typeof setTimeout> | null = null;
  let failedDrains = 0;
  /** When each action, answer or catalog item first blocked the queue. Kept across drains, so the wait stays bounded. */
  const blockedSince = new Map<string, number>();
  const queueWaitMs = ports.queueWaitMs ?? QUEUE_WAIT_MS;

  /** Whether a blocked item may still hold the queue; the first call starts its wait. */
  function stillWaiting(key: string) {
    const at = Date.parse(now());
    if (!blockedSince.has(key)) blockedSince.set(key, at);
    return at - blockedSince.get(key)! < queueWaitMs;
  }

  /** Says on each queued message why it has not started, or with null that it no longer waits for that. */
  function noteQueueWait(reason: TarsQueueWaitReason | null) {
    const queued = ports.conversations.listQueued(32).filter((message) => reason !== null || message.waiting);
    ports.conversations.noteQueueWait(queued.map((message) => message.id), reason, now());
  }

  /**
   * Each saved decision's application under way, settling to its error or
   * null. A request the host has not answered keeps running and is never sent
   * again: later drains wait on the same one, and only the queue stops waiting
   * for it (`QUEUE_WAIT_MS`). One the queue stopped waiting for wakes it when it settles.
   */
  const applying = new Map<string, Promise<unknown>>();
  const detached = new Set<string>();
  /** Public answer calls and recovery join the same delivery; a queue deadline never resends it. */
  const answering = new Map<string, Promise<TarsDecisionAnswer>>();
  const detachedAnswers = new Set<string>();
  function startAnswer(answer: TarsDecisionAnswer): Promise<TarsDecisionAnswer> {
    let run = answering.get(answer.decisionId);
    if (!run) {
      run = settleAnswer(answer).finally(() => {
        answering.delete(answer.decisionId);
        if (detachedAnswers.delete(answer.decisionId) && !stopped) requestWork();
      });
      answering.set(answer.decisionId, run);
    }
    return run;
  }
  function startApply(message: TarsMessage): Promise<unknown> {
    let run = applying.get(message.id);
    if (!run) {
      run = apply(message).then(() => null, (error: unknown) => error).finally(() => {
        applying.delete(message.id);
        if (detached.delete(message.id) && !stopped) requestWork();
      });
      applying.set(message.id, run);
    }
    return run;
  }

  const DEADLINE = Symbol("deadline");
  /** The result, or `DEADLINE` once `ms` pass; the timer never keeps the process alive. */
  function within<T>(promise: Promise<T>, ms: number): Promise<T | typeof DEADLINE> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<typeof DEADLINE>((resolve) => {
      timer = setTimeout(() => resolve(DEADLINE), Math.max(0, ms));
      (timer as { unref?: () => void }).unref?.();
    });
    return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
  }

  async function abort(messageId: string) {
    // Each round runs on the selected model and, after a fallback, as its own run on the default model.
    for (let round = 0; round <= TARS_INSPECTION_ROUNDS; round++) for (const defaultModel of [false, true]) {
      const identity = tarsMessageRunIdentity(messageId, round, defaultModel);
      const aggregate = await ports.coordinator.get(identity);
      if (aggregate?.step.executionId && aggregate.step.status !== "completed") await ports.coordinator.cancel({ ...identity,
        expectedExecutionId: aggregate.step.executionId, idempotencyKey: `${identity.runId}:cancel` });
    }
  }

  async function apply(message: TarsMessage) {
    try {
      await ports.applyDecision({ messageId: message.id, expectedRevision: message.revision });
      if (stopped) return;
      const settled = ports.conversations.listReceipts(message.id).filter((receipt) => receipt.status !== "pending");
      if (settled.length !== message.decision!.actions.filter((action) => action.kind !== "retired").length) throw new Error("The saved decision did not settle.");
    } catch (error) {
      if (stopped) return;
      // A lock failure left every unsettled intent pending and changed nothing.
      // Leave the proposal queued for a retry instead of rejecting it. The same
      // holds while the host has not received the saved agents yet.
      if (isTarsStorageBusy(error)) throw error;
      if (isTarsAgentCatalogPending(error)) {
        // Main knows the catalog but the host does not: hand it over again before the retry.
        // An unsynced main never sends its empty copy, so the host stays fail-closed.
        if (ports.agentCatalogReady?.() === true && !stopped) await ports.resyncAgentCatalog?.().catch(() => undefined);
        throw error;
      }
      // An applied receipt always wins, including a lost host acknowledgement.
      // Settling remaining local intents also fences a delayed host application.
      const controlsPending = ports.conversations.rejectUnsettledActions(message.id, message.revision,
        "This saved action could not be admitted. Check the registered target workspace and host status, then send a new explicit message.", now());
      // A control's outcome is unknown here: the host may already have controlled
      // the run. Leave it pending; a later idempotent host retry settles both together.
      if (controlsPending) throw new TarsControlOutcomeUnknownError();
    }
  }

  /** One profile's responsibilities: its portfolio. */
  function profileRows(profileId: string) {
    return ports.responsibilities.snapshot().responsibilities.filter((row) => tarsProfileIdOf(row) === profileId);
  }

  /** Every profile whose conversation may hold a decision, archived ones included: their history still answers. */
  function profileIds(): string[] {
    const ids = ports.profiles?.list({ includeArchived: true }).map((profile) => profile.id) ?? [];
    return ids.includes(TARS_DEFAULT_PROFILE_ID) ? ids : [TARS_DEFAULT_PROFILE_ID, ...ids];
  }

  /** The profile a decision belongs to: its message's, or its work's for Stave's own unverified-completion choice. */
  function decisionProfile(decisionId: string): string {
    const parsed = parseTarsDecisionId(decisionId);
    if (parsed?.kind === "unverifiedCompletion") return tarsProfileIdOf(ports.responsibilities.get(parsed.responsibilityId));
    return (parsed ? ports.conversations.profileIdOf(parsed.messageId) : null) ?? TARS_DEFAULT_PROFILE_ID;
  }

  /**
   * The saved state one profile's decisions are projected from, read by exact
   * identity where the window could miss it. A profile's decisions are about
   * its own messages and its own work only.
   */
  function decisions(profileId: string = TARS_DEFAULT_PROFILE_ID, sources = readDecisionMessages(profileId)) {
    const { messages, receipts } = sources;
    const snapshot = { responsibilities: profileRows(profileId) };
    const owned = new Set(snapshot.responsibilities.map((row) => row.id));
    const activity = ports.responsibilities.listActivity(DECISION_WINDOW).filter((event) => owned.has(event.responsibilityId));
    const ids = [
      ...receipts.flatMap((receipt) => receipt.action.kind === "ask" ? [tarsAskDecisionId(receipt.messageId, receipt.actionIndex)]
        : receipt.action.kind === "control" || isTarsWorkProposal(receipt) ? [tarsConfirmationRequestId(receipt.messageId, receipt.actionIndex)] : []),
      ...activity.map((event) => tarsUnverifiedDecisionId(event.responsibilityId, event.revision)),
      ...snapshot.responsibilities.map((row) => tarsUnverifiedDecisionId(row.id, row.revision)),
    ];
    const answers = ports.conversations.getAnswers(ids);
    const records = ports.conversations.getActions(receipts.flatMap((receipt) =>
      receipt.action.kind === "control" && isTarsHoldableAction(receipt.action)
        ? [tarsConfirmationRequestId(receipt.messageId, receipt.actionIndex)] : []));
    return projectTarsDecisions({ messages, receipts, records, answers, activity, responsibilities: snapshot.responsibilities });
  }

  /** Decisions read words, receipts and origins: never attachment content. */
  function readDecisionMessages(profileId: string) {
    const messages = ports.conversations.listViews(DECISION_WINDOW, profileId);
    return { messages, receipts: messages.flatMap((message) => ports.conversations.listReceipts(message.id)) };
  }

  /** Every profile's decisions together: what the automatic follow-ups read, whichever profile is on screen. */
  function allDecisions() {
    return profileIds().flatMap((profileId) => decisions(profileId));
  }

  /** What a conversation clear keeps in view, from every saved decision of its profile rather than the cleared view. */
  function clearKeeps(profileId: string) {
    const sources = readDecisionMessages(profileId);
    return { keeps: tarsClearKeeps({ decisions: decisions(profileId, sources), receipts: sources.receipts, answers: ports.conversations.listAnswers(DECISION_WINDOW) }), messages: sources.messages };
  }

  /** When the profile's active conversation clear happened; its view and Tars's recent history there start after it. */
  function clearedAt(profileId: string) {
    return ports.responsibilities.view.activeConversationClear(profileId)?.createdAt ?? null;
  }

  /**
   * Resets the Work panel for one clear: Tars's unfinished work stops through
   * the host's normal cancel control (its run stops as with a Cancel click),
   * one control per responsibility under the clear's own request id, so a
   * retry joins the controls already sent. Work the user took over or paused,
   * and work still publishing, stays as it is. Questions close only after
   * their targets have actually stopped, never when cancellation is refused. A control whose outcome is not known yet fails the clear
   * before its record is written, and the user's retry finishes it.
   */
  async function resetWork(clearRequestId: string, source: TarsClearSource, targets: readonly string[], profileId: string): Promise<TarsClearWork> {
    if (!ports.act) throw new Error("The host control path is unavailable.");
    const plan = tarsWorkResetPlan(profileRows(profileId));
    const questions = decisions(profileId).filter((view) => view.state === "waiting" || (view.state === "invalid" && view.why === "targetEnded"));
    const cancelled: string[] = [];
    const kept = [...plan.kept, ...plan.stop.filter((id) => !targets.includes(id)).map((responsibilityId) => ({ responsibilityId, reason: "refused" as const }))];
    const requestIds = (id: string) => [tarsClearWorkRequestId(clearRequestId, id), `${tarsClearWorkRequestId(clearRequestId, id)}:retry`];
    for (const id of targets) {
      let outcome: "applied" | "rejected" = "rejected";
      // Running work saves a new revision on each observation: one refusal as stale is tried once more at the current revision.
      for (const requestId of requestIds(id)) {
        const row = ports.responsibilities.get(id);
        if (!row || isTarsResponsibilityTerminal(row)) break;
        const currentPlan = tarsWorkResetPlan([row]);
        if (currentPlan.kept.length) { kept.push(...currentPlan.kept); break; }
        const saved = ports.conversations.getAction(requestId);
        const request = TarsActInputSchema.parse(saved?.action.kind === "control" ? { requestId, source: saved.source, responsibilityId: saved.action.responsibilityId,
          expectedRevision: saved.action.expectedRevision, operation: saved.action.operation, ...(saved.action.input ? { input: saved.action.input } : {}) }
          : { requestId, responsibilityId: id, expectedRevision: row.revision, operation: "cancel" as const, source });
        const { record } = await ports.act(request);
        if (record.status === "pending") throw new Error("Some work is still stopping. Try the reset again to finish it.");
        outcome = record.status === "applied" ? "applied" : "rejected";
        if (outcome === "applied" || record.reason !== "stale") break;
      }
      const latest = ports.responsibilities.get(id);
      if (outcome === "applied") cancelled.push(id);
      else if ((!latest || !isTarsResponsibilityTerminal(latest) || isTarsPublicationUnfinished(latest.publication)) && !kept.some((entry) => entry.responsibilityId === id))
        kept.push({ responsibilityId: id, reason: "refused" });
    }
    // A retry after an interrupted reset: work it already cancelled has ended and is no longer in the plan, but its cancellation is this reset's.
    for (const row of profileRows(profileId)) {
      if (!cancelled.includes(row.id) && isTarsResponsibilityTerminal(row) && requestIds(row.id).some((requestId) => ports.conversations.getAction(requestId)?.status === "applied"))
        cancelled.push(row.id);
    }
    const stopped = new Set(cancelled);
    // Natural completion also makes a question obsolete, including completion
    // while another cancellation awaited the host. It is not this reset's cancel.
    const finalRows = profileRows(profileId);
    const ended = new Set(finalRows
      .filter(row => isTarsResponsibilityTerminal(row) && !isTarsPublicationUnfinished(row.publication)).map(row => row.id));
    const noUnfinishedWork = finalRows.every(row => ended.has(row.id));
    for (const view of questions) {
      if (view.targets.length ? view.targets.every((target) => ended.has(target.responsibilityId)) : view.kind === "ask" && noUnfinishedWork)
        ports.conversations.closeDecision(view.id, { kind: "dismiss", source }, now());
    }
    return { cancelled, kept: [...new Map(kept.filter((entry) => !stopped.has(entry.responsibilityId)).map((entry) => [entry.responsibilityId, entry])).values()] };
  }

  let clearing: Promise<void> = Promise.resolve();
  const clearingProposals = new Set<string>();
  async function applyClear(rawInput: unknown, requestedProfileId: string) {
    if (!started || stopped) throw new Error("The representative conversation service is unavailable.");
    let input = TarsClearInputSchema.parse(rawInput);
    const proposal = parseTarsClearProposalRequestId(input.requestId);
    // A saved clear answers its retry as it is (or refuses other scopes); its reset never runs twice.
    if (proposal && !ports.responsibilities.view.getClear(input.requestId)) ports.conversations.checkClearProposal(proposal, input.scopes);
    // A clear Tars proposed clears the conversation that proposed it, whichever profile is on screen when it is confirmed.
    const profileId = (proposal ? ports.conversations.profileIdOf(proposal.messageId) : null) ?? requestedProfileId;
    const rows = profileRows(profileId);
    const workScope = normalizeTarsClearScopes(input.scopes).includes("work");
    // Refuse before effects: scope/counts and the persisted outcome must describe every item.
    if (workScope && !ports.responsibilities.view.getClear(input.requestId) && rows.length > TARS_CLEAR_MAX_ITEMS) throw new Error("Too many work items to reset at once.");
    const intent = ports.responsibilities.view.reserveClear(input, workScope ? tarsWorkResetPlan(rows).stop : [], profileId);
    input = intent.input;
    const work = workScope && !ports.responsibilities.view.getClear(input.requestId)
      ? await resetWork(input.requestId, input.source, intent.targets, profileId) : undefined;
    const at = now();
    const previous = clearedAt(profileId);
    return ports.responsibilities.view.clear(input, { responsibilities: profileRows(profileId), now: at, profileId,
      hiddenMessages: () => {
        const { keeps, messages } = clearKeeps(profileId);
        const kept = messages.filter((message) => keeps.messageIds.has(message.id) && message.createdAt <= at && (!previous || message.createdAt > previous)
          && message.state !== "queued" && message.state !== "reasoning").length;
        return ports.conversations.countSettledBetween(previous, at, profileId) - kept;
      },
      inProgress: () => ports.conversations.listInProgressIds(profileId),
      ...(work ? { work } : {}),
      ...(proposal ? { proposal: { ...proposal, settle: () => { ports.conversations.settleClearProposal(proposal, input.scopes, at); } } } : {}) });
  }

  /** Tars's history boundary in one profile: its active clear's time and the messages it kept because they were under way. */
  function historyAfter(profileId: string) {
    const active = ports.responsibilities.view.activeConversationClear(profileId);
    return active ? { at: active.createdAt, keep: active.inProgress ?? [] } : null;
  }

  /**
   * Applies an answer's effect once. A control takes the host's click path
   * under the answer's own request id and first source, so a retry joins the
   * first attempt; a reply becomes the user's answer to Tars. A delivery whose
   * outcome is unknown leaves the answer pending for the next retry.
   */
  async function settleAnswer(answer: TarsDecisionAnswer): Promise<TarsDecisionAnswer> {
    // A withdrawal (Tars's own) is settled when it is recorded; only the user's pending answers apply here.
    if (answer.status !== "pending" || answer.source === "tars") return answer;
    const { effect } = answer;
    if (effect.kind === "control") {
      if (!ports.act || !answer.actRequestId) throw new Error("The host control path is unavailable.");
      const { record } = await ports.act({ requestId: answer.actRequestId, responsibilityId: effect.responsibilityId,
        expectedRevision: effect.expectedRevision, operation: effect.operation, ...(effect.input ? { input: effect.input } : {}), source: answer.source });
      if (record.status === "pending") return answer;
      return ports.conversations.settleAnswer(answer.decisionId, record.status === "applied" ? { status: "applied" }
        : { status: "rejected", reason: record.reason, error: record.error ?? "The control was not applied." }, now());
    }
    if (effect.kind === "prReview") {
      if (!ports.confirmPrReview) throw new Error("The host PR review path is unavailable.");
      try {
        await ports.confirmPrReview(answer.decisionId);
        return ports.conversations.settleAnswer(answer.decisionId, { status: "applied" }, now());
      } catch (error) {
        return ports.conversations.settleAnswer(answer.decisionId, { status: "rejected", reason: "unknown",
          error: (error instanceof Error ? error.message : "PR review failed.").slice(0, 2_000) }, now());
      }
    }
    const parsed = parseTarsDecisionId(answer.decisionId);
    if (effect.kind === "proposal") {
      // The host applies the saved action of the receipt this decision names, admitted again now.
      if (!ports.confirmProposal || parsed?.kind !== "confirm") throw new Error("The host proposal path is unavailable.");
      const settled = await ports.confirmProposal({ messageId: parsed.messageId, actionIndex: parsed.actionIndex });
      if (settled.status === "pending" || settled.status === "proposed") return answer;
      const reason = TarsControlReasonSchema.safeParse(settled.reason);
      return ports.conversations.settleAnswer(answer.decisionId, settled.status === "applied" ? { status: "applied" }
        : { status: "rejected", reason: reason.success ? reason.data : null, error: settled.error ?? "The proposal was not applied." }, now());
    }
    const receipt = parsed && parsed.kind === "ask" ? ports.conversations.getReceipt(parsed.messageId, parsed.actionIndex) : null;
    if (receipt?.action.kind !== "ask") throw new Error("The question for this answer was not found.");
    const option = receipt.action.options[answer.optionIndex];
    if (!option) throw new Error("The chosen option was not found.");
    const target = ports.conversations.get(receipt.messageId)?.target;
    const message = ports.conversations.create({ requestId: tarsAnswerMessageRequestId(answer.decisionId), text: option.label,
      ...(target ? { target } : {}) }, now(), 32,
      { kind: "answer", decisionId: answer.decisionId, optionIndex: answer.optionIndex, source: answer.source,
        question: receipt.action.question, rationale: option.rationale });
    requestWork();
    return ports.conversations.settleAnswer(answer.decisionId, { status: "applied", messageId: message.id }, now());
  }

  /** A decision Tars may still ask about again by itself: invalid, from the newest message, not asked again yet. */
  function reaskable(view: TarsDecisionView | undefined): view is TarsDecisionView {
    return Boolean(view?.reask && !view.reasked && (view.why === "targetMoved" || view.why === "targetEnded"));
  }

  /**
   * An invalidated Tars decision is an inbox event like any other change, so
   * its one re-ask draws from the same budget and window as other automatic
   * follow-ups. At most one per message: once one is asked the projection no
   * longer offers the others (`admitTarsFollowUps` reads it again for each).
   */
  function noteInvalidatedDecisions() {
    const rows = new Map(ports.responsibilities.snapshot().responsibilities.map((row) => [row.id, row]));
    for (const view of allDecisions().filter(reaskable)) {
      const row = view.targets.map((target) => rows.get(target.responsibilityId)).find(Boolean);
      if (row) ports.responsibilities.events.record({ responsibilityId: row.id, kind: "decisionInvalidated", episode: view.id,
        observedRevision: row.revision, observedState: row.state, attempt: null }, now());
    }
  }

  /** Starts the follow-ups pending events need; past the window cap, looks again when it opens. No event, no model call. */
  function admitFollowUps() {
    const { nextWindowAt } = admitTarsFollowUps({ events: ports.responsibilities.events, conversations: ports.conversations,
      responsibilities: ports.responsibilities, now,
      reaskable: () => new Map(allDecisions().filter(reaskable).map((view) => [view.id, view])) });
    wakeAt(nextWindowAt);
  }

  /** One timer for the follow-up window: drain again once it opens. */
  function wakeAt(at: string | null) {
    if (windowTimer) clearTimeout(windowTimer);
    windowTimer = null;
    if (!at || stopped) return;
    windowTimer = setTimeout(() => { windowTimer = null; requestWork(); }, Math.max(0, Date.parse(at) - Date.parse(now())) + 1_000);
    windowTimer.unref?.();
  }

  /**
   * The oldest queued message that may start now: the user's always, an
   * automatic one only while the window has room for another planner start.
   * Automatic ones that must wait stay queued and wake the queue when it opens.
   */
  function nextStartable(): TarsMessage | undefined {
    const queued = ports.conversations.listQueued(32);
    let deferredUntil: string | null = null;
    for (const message of queued) {
      const deferral = tarsAutomaticStartDeferral(ports.responsibilities.events, message, now());
      if (!deferral) return message;
      deferredUntil ??= deferral;
    }
    if (deferredUntil) wakeAt(deferredUntil);
    return undefined;
  }

  /**
   * Retries answers whose delivery was lost, each on its own: one that still
   * fails is reported and retried later, and never holds up queued messages.
   */
  async function retryPendingAnswers(): Promise<boolean> {
    let failed = false;
    for (const answer of ports.conversations.listPendingAnswers(8)) {
      const key = `answer:${answer.decisionId}`;
      stillWaiting(key);
      try {
        const run = startAnswer(answer);
        const remaining = Math.max(0, queueWaitMs - (Date.parse(now()) - blockedSince.get(key)!));
        let result = await within(run, Math.min(QUEUE_NOTICE_MS, remaining));
        if (result === DEADLINE) {
          noteQueueWait("earlierAnswer");
          result = await within(run, queueWaitMs - (Date.parse(now()) - blockedSince.get(key)!));
        }
        if (result === DEADLINE) { detachedAnswers.add(answer.decisionId); failed = true; }
        else if (result.status === "pending") failed = true;
        else blockedSince.delete(key);
      }
      catch (error) { failed = true; ports.onError?.(error); }
      if (stopped) break;
    }
    return failed;
  }

  async function drain() {
    const answersFailed = await retryPendingAnswers();
    // Earlier messages whose actions waited past `QUEUE_WAIT_MS`: still retried, but no longer holding later messages.
    const passed = new Set<string>();
    while (!stopped) {
      const proposal = ports.conversations.listPendingActions(32).find((entry) => !passed.has(entry.id));
      if (proposal) {
        const key = `action:${proposal.id}`;
        // The wait starts when the queue first waits on this action, including a request the host has not answered.
        stillWaiting(key);
        const run = startApply(proposal);
        let result = await within(run, Math.min(QUEUE_NOTICE_MS, queueWaitMs));
        if (result === DEADLINE) {
          noteQueueWait("earlierAction");
          result = await within(run, queueWaitMs - (Date.parse(now()) - blockedSince.get(key)!));
        }
        if (stopped) return;
        if (result === DEADLINE) {
          // Still unanswered: it keeps running, and later messages stop waiting for it.
          detached.add(proposal.id);
          passed.add(proposal.id);
          continue;
        }
        if (result === null) { blockedSince.delete(key); continue; }
        const error = result;
        if (!(error instanceof TarsControlOutcomeUnknownError || isTarsAgentCatalogPending(error))) throw error;
        // Later messages wait in order for a bounded time, and each says why.
        if (stillWaiting(key)) { noteQueueWait("earlierAction"); throw error; }
        passed.add(proposal.id);
        continue;
      }
      noteInvalidatedDecisions();
      let message = nextStartable();
      // The user's own messages go first; Tars then follows up on what still needs judgment.
      if (!message) { admitFollowUps(); message = nextStartable(); }
      if (!message) {
        // Nothing waits any more for what held it; deferred follow-ups wake on their own timer.
        noteQueueWait(null);
        // The rest of the queue went on; the unsettled answer or action is retried like an unknown control outcome.
        if ((answersFailed || passed.size) && !stopped) throw new TarsControlOutcomeUnknownError();
        return;
      }
      // Never claim (or bill) a message before its allowed saved agents are known: wait a bounded time, then say it failed.
      if (message.allowedAgentIds?.length && ports.agentCatalogReady?.() === false &&
          !(ports.readCi && !message.origin && tarsCiPullRequest(message.text))) {
        if (stillWaiting(`catalog:${message.id}`)) { noteQueueWait("agentCatalog"); throw new TarsAgentCatalogPendingError(); }
        blockedSince.delete(`catalog:${message.id}`);
        ports.conversations.fail(message.id, message.revision, TARS_MESSAGE_FAILURE_TEXT.agentsUnavailable, now(), "agentsUnavailable");
        continue;
      }
      blockedSince.delete(`catalog:${message.id}`);
      activeMessageId = message.id;
      try {
        const profileId = tarsProfileIdOf(message);
        await processTarsMessage(message.id, { ...ports, isStopped: () => stopped, historyAfter: () => historyAfter(profileId),
          supersedeStale: (id) => supersedeStaleTarsFollowUp({ events: ports.responsibilities.events, conversations: ports.conversations,
            responsibilities: ports.responsibilities, now }, id),
          claim: (id, revision, at) => claimTarsMessage({ events: ports.responsibilities.events, conversations: ports.conversations, responsibilities: ports.responsibilities }, id, revision, at),
          releaseStart: (id) => releaseTarsFollowUpStart({ events: ports.responsibilities.events, conversations: ports.conversations }, id) });
      } finally { activeMessageId = null; }
    }
  }

  // A failed drain (such as a lock wait that outlasted busy_timeout) leaves its
  // work saved. Recoverable contention keeps retrying at the last delay;
  // a later successful drain resets the count.
  function scheduleRetry(error: unknown) {
    const delays = ports.retryDelaysMs ?? RETRY_DELAYS_MS;
    // An unresolved control delivery holds the queue in order, so keep retrying it
    // at the capped delay until the host answers. It never starts a model call.
    const waits = error instanceof TarsControlOutcomeUnknownError || isTarsAgentCatalogPending(error) || isTarsStorageBusy(error);
    const delay = delays[failedDrains] ?? (waits ? delays.at(-1) : undefined);
    if (stopped || retryTimer || delay === undefined) return;
    if (isTarsStorageBusy(error)) {
      // The same lock may prevent the notice; it must never prevent the retry timer.
      try { noteQueueWait("storageBusy"); } catch (noticeError) { ports.onError?.(noticeError); }
    }
    failedDrains++;
    retryTimer = setTimeout(() => { retryTimer = null; requestWork(); }, delay);
  }

  function requestWork() {
    if (!started || stopped) return;
    requested = true;
    if (draining) return;
    draining = Promise.resolve().then(async () => {
      while (requested && !stopped) { requested = false; await drain(); }
      failedDrains = 0;
    }).catch((error) => { ports.onError?.(error); scheduleRetry(error); }).finally(() => {
      draining = null;
      if (requested && !stopped) requestWork();
    });
  }

  return {
    start() {
      if (started || stopped) return;
      // Exactly once per main-process instance, before admitting a fresh model call.
      ports.conversations.recover(now());
      // Retention: processed events older than the window go; pending ones stay. A busy lock only delays it.
      try { ports.responsibilities.events.prune(now()); } catch (error) { ports.onError?.(error); }
      started = true;
      requestWork();
    },
    /** `profileId`: the profile whose conversation the message joins; absent, the selected work's profile, else the default one. */
    sendMessage(rawInput: unknown, profileId?: string) {
      if (!started || stopped) throw new Error("The representative conversation service is unavailable.");
      const input = TarsMessageInputSchema.parse(rawInput);
      if (isTarsReservedMessageRequestId(input.requestId)) throw new Error("This request ID is reserved for answers and follow-ups.");
      const message = ports.conversations.create(input, now(), 32, undefined, profileId);
      requestWork();
      return message;
    },
    configureConversation(rawInput: unknown) {
      if (!started || stopped) throw new Error("The representative conversation service is unavailable.");
      return ports.conversations.configure(TarsConversationSettingsSchema.parse(rawInput));
    },
    /**
     * One profile's conversation (the default profile's when none is named):
     * its messages, and the activity, records, answers, notices and
     * publications of its own work. The settings are the global ones.
     */
    getConversation(rawInput: unknown = {}, profileId: string = TARS_DEFAULT_PROFILE_ID) {
      const { limit, activityLimit } = GetTarsConversationInputSchema.parse(rawInput);
      // A window reads this on every change: attachment summaries only, the content stays for the planner.
      const messages = ports.conversations.listViews(limit, profileId);
      const view = ports.responsibilities.view;
      const active = view.activeConversationClear(profileId);
      // Rows that belong to work are read wide, then cut to this profile's newest: another profile's work never crowds them out.
      const shared = profileIds().length > 1;
      const wide = (count: number) => shared ? 1_000 : count;
      const owned = new Set(profileRows(profileId).map((row) => row.id));
      const ownsMessage = (messageId: string | null | undefined) => Boolean(messageId) && (ports.conversations.profileIdOf(messageId!) ?? TARS_DEFAULT_PROFILE_ID) === profileId;
      // A record names its work, or (an applied workspace edit, a reply) the message it came from; one that names neither is the default profile's.
      const ownsRecord = (record: { requestId: string; action: { kind: string; responsibilityId?: string } }) => record.action.responsibilityId
        ? owned.has(record.action.responsibilityId)
        : ownsMessage(/^[A-Za-z-]+:([A-Za-z0-9._-]+):[0-7]$/.exec(record.requestId)?.[1]) || (profileId === TARS_DEFAULT_PROFILE_ID && !/^[A-Za-z-]+:([A-Za-z0-9._-]+):[0-7]$/.test(record.requestId));
      const conversation = { settings: ports.conversations.getSettings(),
        activity: ports.responsibilities.listActivity(wide(activityLimit)).filter((event) => owned.has(event.responsibilityId)).slice(-activityLimit), messages,
        receipts: messages.flatMap((message) => ports.conversations.listReceipts(message.id)),
        records: ports.conversations.listActions(wide(limit)).filter(ownsRecord).slice(-limit),
        answers: ports.conversations.listAnswers(wide(limit)).filter((answer) => decisionProfile(answer.decisionId) === profileId).slice(-limit),
        events: ports.responsibilities.events.listRecent(wide(activityLimit)).filter((event) => owned.has(event.responsibilityId)).slice(-activityLimit),
        publications: ports.conversations.listPublishes(wide(limit)).filter((record) => owned.has(record.responsibilityId)).slice(-limit),
        clears: view.listClears(active?.createdAt ?? null, limit, profileId), trayClears: view.listTrayClears(profileId),
        view: { retentionDays: view.getSettings().retentionDays, clearedAt: active?.createdAt ?? null, clearRequestId: active?.requestId ?? null } };
      // A cleared conversation hides what came before, never what still needs the user.
      return TarsConversationSchema.parse(active ? filterTarsConversationView(conversation, { clearedAt: active.createdAt, inProgress: active.inProgress ?? [], keeps: clearKeeps(profileId).keeps }) : conversation);
    },
    /**
     * Applies one clear from a button or a confirmed Tars proposal
     * (`clear:<message>:<index>`, settled with it). Hides, never deletes; the
     * same request id returns the saved record.
     */
    clear(rawInput: unknown, profileId: string = TARS_DEFAULT_PROFILE_ID) {
      const input = TarsClearInputSchema.parse(rawInput);
      const result = clearing.then(async () => {
        clearingProposals.add(input.requestId);
        try { return await applyClear(input, profileId); }
        finally { clearingProposals.delete(input.requestId); }
      });
      clearing = result.then(() => {}, () => {});
      return result;
    },
    /** `profileId`: when named, a clear of another profile is refused. */
    undoClear(rawInput: unknown, profileId?: string) {
      if (!started || stopped) throw new Error("The representative conversation service is unavailable.");
      const { requestId } = TarsUndoClearInputSchema.parse(rawInput);
      const owner = ports.responsibilities.view.profileIdOfClear(requestId);
      if (profileId && owner && owner !== profileId) throw new Error("This clear belongs to another profile.");
      return ports.responsibilities.view.undo(requestId, now());
    },
    configureView(rawInput: unknown) {
      if (!started || stopped) throw new Error("The representative conversation service is unavailable.");
      return ports.responsibilities.view.configure(TarsViewSettingsSchema.parse(rawInput));
    },
    /** When the user last saw the conversation and the summary on screen: view state, readable and writable while the service is stopped. */
    getAway(profileId: string = TARS_DEFAULT_PROFILE_ID) {
      return ports.responsibilities.view.getAway(profileId);
    },
    saveAway(rawInput: unknown, profileId: string = TARS_DEFAULT_PROFILE_ID) {
      return ports.responsibilities.view.saveAway(TarsAwayStateSchema.parse(rawInput), profileId);
    },
    /** The composer draft is the user's words, not reasoning work: it stays readable and writable while the service is stopped. */
    getDraft(profileId: string = TARS_DEFAULT_PROFILE_ID) {
      return ports.conversations.getDraft(profileId);
    },
    saveDraft(rawInput: unknown, profileId: string = TARS_DEFAULT_PROFILE_ID) {
      ports.conversations.saveDraft(SaveTarsComposerDraftInputSchema.parse(rawInput).draft, profileId);
    },
    /** One saved image for its preview in the conversation: the user's own attachment, readable while the service is stopped. */
    getAttachmentImage(rawInput: unknown, profileId: string = TARS_DEFAULT_PROFILE_ID) {
      const { messageId, index } = TarsAttachmentInputSchema.parse(rawInput);
      const owner = ports.conversations.profileIdOf(messageId);
      if (owner !== profileId) return null;
      return ports.conversations.attachmentImageOf(messageId, index);
    },
    getAttachmentFile(rawInput: unknown, profileId: string = TARS_DEFAULT_PROFILE_ID) {
      const { messageId, index } = TarsAttachmentInputSchema.parse(rawInput);
      if (ports.conversations.profileIdOf(messageId) !== profileId) return null;
      return ports.conversations.attachmentFileOf(messageId, index);
    },
    /**
     * Answers one option of a waiting decision. The option is read from saved
     * state, never from the caller. The first answer wins: the same option
     * again joins it, a different one is refused with `alreadyAnswered`.
     */
    async answerDecision(rawInput: unknown, profileId?: string): Promise<TarsAnswerResult> {
      if (!started || stopped) throw new Error("The representative conversation service is unavailable.");
      const input = TarsAnswerInputSchema.parse(rawInput);
      // A decision is answered in its own profile: one named from another profile is not waiting there.
      const owner = decisionProfile(input.decisionId);
      if (profileId && profileId !== owner) return { answer: null, refusal: "notWaiting" };
      const existing = ports.conversations.getAnswer(input.decisionId);
      // Dismissed or withdrawn: it chose no option, so no option can join it.
      if (existing && isTarsDecisionClosure(existing)) return { answer: null, refusal: "notWaiting" };
      // A refusal that leaves the decision open lets the user retry or choose another option.
      if (existing && !isTarsAnswerRetryable(existing)) return existing.optionIndex === input.optionIndex
        ? { answer: await startAnswer(existing), refusal: null } : { answer: existing, refusal: "alreadyAnswered" };
      const view = decisions(owner).find((candidate) => candidate.id === input.decisionId);
      if (view?.state === "answered") return { answer: view.answer, refusal: "alreadyAnswered" };
      if (!view || view.state !== "waiting" || !view.checked) return { answer: null, refusal: "notWaiting" };
      const option = view.options[input.optionIndex];
      if (input.source === "words" && option?.kind === "proposal" && option.action.kind === "delegate" && option.action.useConversationTools)
        return { answer: null, refusal: "invalidOption" };
      if (!option || option.kind === "verify" || (option.kind === "control" && !ports.act) || (option.kind === "proposal" && !ports.confirmProposal) || (option.kind === "prReview" && (!ports.confirmPrReview || input.source === "words")))
        return { answer: null, refusal: "invalidOption" };
      const recorded = ports.conversations.recordAnswer({ decisionId: view.id, optionIndex: input.optionIndex, source: input.source,
        effect: option.kind === "control" ? { kind: "control", ...option.control } : option.kind === "prReview" ? option.effect : { kind: option.kind },
        label: option.label, actRequestId: option.kind === "control" ? tarsAnswerActRequestId(view.id) : null }, now());
      if (recorded.refusal) return recorded;
      // Wake the queue even while the caller is waiting for an unbounded host delivery.
      requestWork();
      return { answer: await startAnswer(recorded.answer), refusal: null };
    },
    /**
     * The user's Dismiss on a waiting card: the decision stops waiting without
     * an option, so it leaves Fleet and the tray, and nothing applies. The
     * same dismissal again returns the saved one; an answered decision is
     * refused. Stave's unverified-completion choice leaves its work blocked.
     */
    dismissDecision(rawInput: unknown, profileId?: string): TarsAnswerResult {
      if (!started || stopped) throw new Error("The representative conversation service is unavailable.");
      const input = TarsDismissInputSchema.parse(rawInput);
      const owner = decisionProfile(input.decisionId);
      if (profileId && profileId !== owner) return { answer: null, refusal: "notWaiting" };
      // A reset in flight, or one admitted before it failed or the app restarted, may already have cancelled work: only its retry may settle it.
      const clearId = input.decisionId.replace(/^confirm:/, "clear:");
      if (clearingProposals.has(clearId) || (clearId !== input.decisionId && ports.responsibilities.view.hasClearIntent(clearId)))
        return { answer: null, refusal: "notWaiting" };
      const existing = ports.conversations.getAnswer(input.decisionId);
      if (existing?.effect.kind === "dismiss") return { answer: existing, refusal: null };
      // Clear cards share the saved dismissal path with other confirmations.
      const proposal = input.decisionId.startsWith("confirm:") ? parseTarsClearProposalRequestId(input.decisionId.replace(/^confirm:/, "clear:")) : null;
      const receipt = proposal ? ports.conversations.getReceipt(proposal.messageId, proposal.actionIndex) : null;
      if (receipt?.action.kind === "clear" && receipt.status === "proposed")
        return ports.conversations.closeDecision(input.decisionId, { kind: "dismiss", source: input.source }, now());
      const view = decisions(owner).find((candidate) => candidate.id === input.decisionId);
      if (view?.state === "answered") return { answer: view.answer, refusal: "alreadyAnswered" };
      if (view?.state !== "waiting") return { answer: null, refusal: "notWaiting" };
      return ports.conversations.closeDecision(view.id, { kind: "dismiss", source: input.source }, now());
    },
    async cancelMessage(rawInput: unknown, profileId?: string) {
      const input = CancelTarsMessageInputSchema.parse(rawInput);
      const owner = ports.conversations.profileIdOf(input.messageId);
      if (profileId && owner && owner !== profileId) throw new Error("This message belongs to another profile.");
      const message = ports.conversations.cancel(input.messageId, input.expectedRevision, now());
      // CAS is durable before provider cancellation can yield or fail.
      await abort(message.id);
      return message;
    },
    async stop() {
      stopped = true;
      requested = false;
      if (retryTimer) clearTimeout(retryTimer);
      if (windowTimer) clearTimeout(windowTimer);
      retryTimer = null; windowTimer = null;
      const id = activeMessageId;
      if (!id) return;
      const current = ports.conversations.get(id);
      if (current?.state === "queued" || current?.state === "reasoning")
        ports.conversations.cancel(id, current.revision, now());
      await abort(id);
    },
    /** Retry waiting work now, for example once the saved agent catalog arrives. */
    wake() { requestWork(); },
    /** Tests and orderly owners can await local scheduling without polling timers. */
    async whenIdle() { while (draining) await draining; },
  };
}
