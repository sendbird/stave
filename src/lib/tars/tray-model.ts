import { canAcceptTarsCompletion, isTarsUserRunCompletionPending } from "./completion";
import type { AgentRunUsage } from "@/lib/agent-runs/usage";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import { isActiveAgentRunState } from "@/lib/agent-runs/domain";
import type { BridgeFocusTarget } from "@/store/bridge-focus-store";
import { collectTarsAttention, isTarsResponsibilityTerminal, selectTarsAttentionRows, tarsStateSignalId, type TarsAttentionRowLike, type TarsLane } from "./attention";
import { tarsLaneOf } from "./next-step";
import { projectTarsRunProgress, tarsBridgeTarget, tarsRunOf, type TarsRunProgress } from "./flow-model";
import { tarsConfirmationRequestId } from "./conversation";
import { isTarsTaskOperation, type TarsControlOperation, type TarsFollowUpState, type TarsPendingDecision, type TarsResponsibility, type TarsSnapshot } from "./types";
import { tarsQueueOf } from "./queue-order";
import { isTarsWorkRunning } from "./live-progress";
import { tarsFollowUpNotice } from "./events";
import { isTarsObservingUserRun } from "./ownership";

/** The view width at which the tray stays open beside the conversation. */
export const TARS_TRAY_PINNED_MIN_WIDTH = 1088;
/** The pinned tray's column, in pixels (26rem); the side view takes the same column at the same width. */
export const TARS_TRAY_WIDTH = 416;
/** The conversation never gets narrower than this while the tray is pinned. */
export const TARS_CONVERSATION_MIN_WIDTH = 440;

/**
 * Whether the tray can speak about the work: `checking` before the first
 * successful read, `unavailable` when no read succeeded. Only `ready` may say
 * "no work"; an unknown list is never an empty one.
 */
export type TarsTrayStatus = "checking" | "unavailable" | "ready";

export function tarsTrayStatus(args: { bridge: boolean; snapshot: unknown; error: string | null }): TarsTrayStatus {
  if (args.snapshot) return "ready";
  return !args.bridge || args.error ? "unavailable" : "checking";
}

/**
 * The proposals the user may still confirm, as their confirmation request ids:
 * live decisions of the last snapshot only. Null while no snapshot was read,
 * so a proposal is never offered on a guess.
 */
export function tarsPendingProposalKeys(snapshot: Pick<TarsSnapshot, "responsibilities" | "pendingDecisions"> | null | undefined): ReadonlySet<string> | null {
  if (!snapshot) return null;
  return new Set(collectTarsAttention(snapshot).flatMap((signal) =>
    signal.decision ? [tarsConfirmationRequestId(signal.decision.messageId, signal.decision.actionIndex)] : []));
}

/** The fields of a Bridge attention row the tray reads. */
export interface TarsTrayAttentionInput extends TarsAttentionRowLike {
  id: string;
  kind: string;
  detail?: string;
  waitingSince?: string;
  requestId?: string;
  /** The workspace the row's task runs in; a helper's task may run in another than the work's. */
  workspaceId?: string;
}

/** A proposed control waiting for the user's Confirm, at the revision it was proposed for. */
export interface TarsTrayDecision {
  messageId: string;
  actionIndex: number;
  responsibilityId: string;
  operation: TarsControlOperation;
  expectedRevision: number;
}

export interface TarsTrayAttentionRow<T extends TarsTrayAttentionInput> {
  item: T;
  /** Set on a `tars-decision` row whose proposal is still live. */
  decision: TarsTrayDecision | null;
  /** Set on a `tars-decision` row that is a question Tars asks: the question, in Tars's own words. */
  question?: string;
}

/**
 * Tars's next automatic look at the work, as the host reports it
 * (`TarsSnapshot.followUps`): pending, deferred until the next window,
 * following, exhausted, or the next check of waiting work. A next check whose
 * time has passed shows nothing: no further check is scheduled for it.
 */
/** `exhaustedResult`: Tars stopped continuing ended work whose continuations kept ending the same way (`tarsFollowUpNotice`). */
export interface TarsTrayFollowUp { status: TarsFollowUpState["status"] | "exhaustedResult"; at: string | null }

export function tarsTrayFollowUp(row: TarsResponsibility, followUps: readonly TarsFollowUpState[], now = new Date().toISOString()): TarsTrayFollowUp | null {
  if (isTarsResponsibilityTerminal(row)) return null;
  const state = followUps.find((entry) => entry.responsibilityId === row.id);
  if (!state || (state.status === "nextCheck" && (!state.at || state.at <= now))) return null;
  // A window that already opened is not a wait: the follow-up is about to start.
  if (state.status === "deferred" && (!state.at || state.at <= now)) return { status: "pending", at: null };
  return { status: tarsFollowUpNotice(state), at: state.at };
}

/**
 * The next time a follow-up line changes by itself (a next check or a
 * deferral reaching its time), so a view can recompute then; null when none.
 */
export function tarsTrayNextFollowUpChange(followUps: readonly TarsFollowUpState[], now = new Date().toISOString()): string | null {
  return followUps.reduce<string | null>((next, state) => (state.status === "nextCheck" || state.status === "deferred")
    && state.at && state.at > now && (!next || state.at < next) ? state.at : next, null);
}

export interface TarsTrayCard<T extends TarsTrayAttentionInput = TarsTrayAttentionInput> {
  row: TarsResponsibility;
  lane: TarsLane;
  /** Visible result review for this work's own task, independent of clearing the tray. */
  reviewPending?: boolean;
  /** Who holds the work now: Tars, or the user after a take-over. */
  owner: "tars" | "you" | "observed";
  /** Null until this window has read the run. */
  progress: TarsRunProgress | null;
  /** The run as this window read it, for its recent progress; null until read. */
  run: AgentRunDetail | null;
  /** Helpers working now, from the run's resource ledger; null when the host did not report it. */
  helpers: number | null;
  attention: TarsTrayAttentionRow<T>[];
  /** Null when Tars has nothing scheduled to look at. */
  followUp: TarsTrayFollowUp | null;
  controls: TarsControlOperation[];
  bridgeTarget: BridgeFocusTarget | null;
  /** The work's own branch once its workspace exists (work admitted before branch naming keeps `tars/<id>`). */
  branch: string | null;
  /** Queued work's place in the queue (1 starts next) among all queued work; null once it started or ended. */
  queue: { position: number; total: number } | null;
  /** What the work's run has spent so far, when the host read usage. */
  usage: AgentRunUsage | null;
}

/** The branch a responsibility's execution workspace is on, once that workspace exists. */
export function tarsBranchOf(row: Pick<TarsResponsibility, "id" | "branchName" | "executionWorkspaceId">): string | null {
  return row.executionWorkspaceId ? row.branchName ?? `tars/${row.id}` : null;
}

/** Presentation counts preparation as running only once its run exists. */
const holdsActiveSlot = isTarsWorkRunning;

/**
 * What the header indicator and the lane headers count, one number per lane:
 * the cards the lane holds, so a header never says a number the user cannot
 * count under it. A card in `needsYou` may hold several of Bridge's rows; its
 * detail lists them. `inProgress` holds what goes on without the user: work
 * Tars runs, work that waits with a known end, and work the user took over or
 * paused themselves. `running` counts only work that is actually running,
 * in any lane, never queued, paused, waiting or taken-over work; it is the
 * navigation status's number, not a lane's.
 */
export interface TarsTrayCounts { needsYou: number; inProgress: number; done: number; running: number }

export interface TarsTrayModel<T extends TarsTrayAttentionInput = TarsTrayAttentionInput> {
  counts: TarsTrayCounts;
  lanes: Record<TarsLane, TarsTrayCard<T>[]>;
}

/**
 * The controls a responsibility offers, by state: none once it ended; hand
 * back while the user holds it; accept as done when Stave could not verify a
 * reported completion; queued work can start now ahead of the queue;
 * otherwise pause or resume plus take over.
 * Cancel is offered whenever the work has not ended.
 */
export function tarsControlsFor(row: Pick<TarsResponsibility, "state" | "detailCode" | "completionGoal" | "executionPending">): TarsControlOperation[] {
  if (isTarsResponsibilityTerminal(row)) return [];
  if (row.state === "resultReady") return canAcceptTarsCompletion(row) ? ["acceptCompletion", "cancel"] : ["cancel"];
  if (row.state === "takenOver") return ["handBack", "cancel"];
  // The user decides whether the result finished the work, or whether Tars should continue it.
  if (isTarsUserRunCompletionPending(row)) return canAcceptTarsCompletion(row) ? ["resume", "acceptCompletion", "cancel"] : ["resume", "cancel"];
  // The run ended reporting success Stave could not verify: only the user's decision is left.
  if (row.state === "blocked" && row.detailCode === "unverifiedCompletion") return canAcceptTarsCompletion(row) ? ["acceptCompletion", "cancel"] : ["cancel"];
  if (row.state === "queued") return ["startNow", "pause", "takeover", "cancel"];
  return [row.state === "paused" || row.state === "blocked" ? "resume" : "pause", "takeover", "cancel"];
}

/** The responsibility a Bridge row belongs to, by the same rule as the "needs you" count. */
function responsibilityOf<T extends TarsTrayAttentionInput>(item: T, responsibilities: readonly TarsResponsibility[]) {
  const [id] = selectTarsAttentionRows([item], responsibilities).responsibilityIds;
  return id;
}

/** Count a request seen both by the host and in attention only once. Never use task update time as wait time. */
export function trayRequestInfo(card: Pick<TarsTrayCard, "row" | "lane" | "attention">) {
  if (card.lane !== "needsYou") return null;
  const requests = new Set<string>();
  let since = Infinity;
  function add(id: string, start?: string) {
    requests.add(id);
    const time = Date.parse(start ?? "");
    if (time > 0 && time < since) since = time;
  }
  if (card.row.state === "waiting") {
    for (const pending of card.row.pendingRequests ?? []) add(JSON.stringify([pending.workspaceId, pending.taskId, pending.requestId]), pending.since);
  }
  for (const { item } of card.attention) {
    if (["approval", "user-input", "agent-run-sign-off", "tars-decision"].includes(item.kind)) {
      add(item.requestId ? JSON.stringify([item.workspaceId, item.taskId, item.requestId]) : item.id, item.waitingSince);
    }
  }
  return requests.size ? { count: requests.size, since: Number.isFinite(since) ? since : null } : null;
}

export function buildTarsTray<T extends TarsTrayAttentionInput>(args: {
  responsibilities: readonly TarsResponsibility[];
  /** Bridge's non-snoozed attention rows. */
  attentionItems: readonly T[];
  /** Agent runs this window has read, keyed by run id. */
  runs: Readonly<Record<string, AgentRunDetail>>;
  pendingDecisions?: readonly TarsPendingDecision[];
  followUps?: readonly TarsFollowUpState[];
  /** The time follow-up lines are judged at; times already past show nothing. */
  now?: string;
  /** Ended work whose Done card was cleared or passed retention (`TarsSnapshot.cleared.done`); it leaves the Done lane. */
  clearedDone?: readonly string[];
}): TarsTrayModel<T> {
  const { responsibilities, attentionItems, runs } = args;
  const reviews = new Set(attentionItems.filter((item) => item.kind === "result-ready")
    .map((item) => item.tarsResponsibilityId ? item.tarsResponsibilityId : JSON.stringify([item.workspaceId, item.taskId])));
  const { rows } = selectTarsAttentionRows(attentionItems, responsibilities);
  // A Bridge decision row carries the proposal's identity in its id; the snapshot holds the rest.
  const decisionSignals = collectTarsAttention({ responsibilities: [...responsibilities], pendingDecisions: args.pendingDecisions ?? [] });
  const liveDecisions = decisionSignals.filter((signal) => signal.decision);
  const stateRows = new Set(responsibilities.map(tarsStateSignalId));
  const claimed = new Set<string>();
  const attentionByResponsibility = new Map<string, TarsTrayAttentionRow<T>[]>();
  for (const item of rows) {
    const responsibilityId = responsibilityOf(item, responsibilities);
    if (!responsibilityId) continue;
    let decision: TarsTrayDecision | null = null;
    const asked = decisionSignals.find((candidate) => candidate.id === item.id)?.prompt;
    const question = asked?.kind === "ask" ? asked.question.trim() : "";
    // The row Stave adds for a ready result proposes nothing, so it never takes a proposal's Confirm.
    if (item.kind === "tars-decision" && !stateRows.has(item.id)) {
      const signal = liveDecisions.find((candidate) => candidate.id === item.id && !claimed.has(candidate.id))
        ?? liveDecisions.find((candidate) => candidate.responsibilityId === responsibilityId && !claimed.has(candidate.id));
      if (signal?.decision) {
        claimed.add(signal.id);
        decision = { ...signal.decision, responsibilityId };
      }
    }
    attentionByResponsibility.set(responsibilityId, [...(attentionByResponsibility.get(responsibilityId) ?? []), { item, decision, ...(question ? { question } : {}) }]);
  }
  const lanes: Record<TarsLane, TarsTrayCard<T>[]> = { needsYou: [], running: [], done: [] };
  const queued = tarsQueueOf(responsibilities).map((row) => row.id);
  const cleared = new Set(args.clearedDone ?? []);
  for (const row of responsibilities) {
    const attention = attentionByResponsibility.get(row.id) ?? [];
    // The group follows the work's next step: what the user must act on, what goes on without them, what ended.
    const lane = tarsLaneOf(row, attention.map((entry) => ({ id: entry.item.id, kind: entry.item.kind, confirms: entry.decision !== null })));
    if (lane === "done" && cleared.has(row.id)) continue;
    const run = tarsRunOf(row, runs);
    const live = run && !isTarsResponsibilityTerminal(row) && isActiveAgentRunState(run.agentRun.state) ? run : undefined;
    lanes[lane].push({
      row,
      lane,
      reviewPending: lane === "done" && (reviews.has(row.id)
        || Boolean(row.taskId && reviews.has(JSON.stringify([row.executionWorkspaceId ?? row.workspaceId, row.taskId])))),
      owner: row.state === "takenOver" ? "you" : isTarsObservingUserRun(row) ? "observed" : "tars",
      progress: run ? projectTarsRunProgress(run) : null,
      run: run ?? null,
      helpers: live?.resources ? live.resources.activeHelpers : null,
      attention,
      followUp: tarsTrayFollowUp(row, args.followUps ?? [], args.now),
      controls: tarsControlsFor(row),
      bridgeTarget: tarsBridgeTarget(row),
      branch: tarsBranchOf(row),
      usage: run?.usage ?? null,
      queue: row.state === "queued" ? { position: queued.indexOf(row.id) + 1, total: queued.length } : null,
    });
  }
  // Work that started leads its lane; queued work follows in the order it will start, so the cards a user reorders stay together.
  for (const lane of Object.values(lanes)) lane.sort((a, b) => (a.queue?.position ?? 0) - (b.queue?.position ?? 0));
  // Older observed requests lead. Never reorder queued work behind the host's back.
  const order = new Map(lanes.needsYou.map((card) => {
    const request = trayRequestInfo(card);
    return [card.row.id, request ? request.since ?? Number.MAX_SAFE_INTEGER - 1 : Number.MAX_SAFE_INTEGER];
  }));
  lanes.needsYou.sort((a, b) => (a.queue || b.queue) ? 0 : order.get(a.row.id)! - order.get(b.row.id)!);
  const counts: TarsTrayCounts = {
    needsYou: lanes.needsYou.length,
    inProgress: lanes.running.length,
    done: lanes.done.length,
    running: [...lanes.needsYou, ...lanes.running].filter((card) => holdsActiveSlot(card.row)).length,
  };
  return { counts, lanes };
}

/** One action a card offers: a control, the Confirm of a waiting proposal, its Bridge row, or a move in the queue. */
export type TarsCardAction =
  | { kind: "control"; operation: TarsControlOperation }
  | { kind: "confirm"; decision: TarsTrayDecision }
  | { kind: "bridge" }
  | { kind: "move"; direction: "earlier" | "later" };

/** The queue moves a queued card offers: ahead of the work before it, behind the work after it. */
export function tarsQueueMoves(queue: TarsTrayCard["queue"]): Array<"earlier" | "later"> {
  if (!queue) return [];
  return [...(queue.position > 1 ? ["earlier" as const] : []), ...(queue.position < queue.total ? ["later" as const] : [])];
}

/**
 * The controls in a card's detail: one main control beside Open task, the
 * rest folded into one menu. The main control is the state's own (pause,
 * resume or hand back); a waiting Tars proposal's Confirm takes its place, so
 * the same control never appears twice. Queued work's Do first and Do later
 * lead the menu, Cancel stays last. The one action beside the card's state is
 * decided in `card-view.ts`.
 */
export function tarsCardActions(card: Pick<TarsTrayCard, "controls" | "attention" | "bridgeTarget"> & Partial<Pick<TarsTrayCard, "queue">>): { primary: TarsCardAction | null; more: TarsCardAction[] } {
  // An answer in the task (approve, answer, words) is confirmed only on the conversation card that shows it.
  const decisions = card.attention.flatMap((entry) => entry.decision && !isTarsTaskOperation(entry.decision.operation) ? [entry.decision] : []);
  const [decision, ...otherDecisions] = decisions;
  const controls = decision ? card.controls.filter((operation) => operation !== decision.operation) : card.controls.slice(1);
  const primary: TarsCardAction | null = decision ? { kind: "confirm", decision }
    : card.controls[0] ? { kind: "control", operation: card.controls[0] } : null;
  const more: TarsCardAction[] = [
    ...tarsQueueMoves(card.queue ?? null).map((direction): TarsCardAction => ({ kind: "move", direction })),
    ...otherDecisions.map((value): TarsCardAction => ({ kind: "confirm", decision: value })),
    ...controls.filter((operation) => operation !== "cancel").map((operation): TarsCardAction => ({ kind: "control", operation })),
    ...(card.bridgeTarget ? [{ kind: "bridge" } as const] : []),
    ...(controls.includes("cancel") ? [{ kind: "control", operation: "cancel" } as const] : []),
  ];
  return { primary, more };
}

/** How one stage reads in a card's stage strip: done, the one running now, not reached, or stopped short. */
export type TarsStageSegment = "finished" | "current" | "pending" | "stopped";

const STOPPED_STAGE: ReadonlySet<string> = new Set(["blocked", "stuck", "cancelled"]);

/** One segment per workflow stage, in workflow order. */
export function tarsStageSegments(progress: Pick<TarsRunProgress, "stages">): TarsStageSegment[] {
  return progress.stages.map((stage) => stage.current ? "current"
    : stage.status === "completed" || stage.status === "skipped" ? "finished"
      : STOPPED_STAGE.has(stage.status) ? "stopped" : "pending");
}

/**
 * The step count a card's detail shows: the stage it is on while active
 * ("2/3"), otherwise the stages finished. Null when the workflow has no
 * stages, so an unknown count is never "0/0".
 */
export function tarsStepCount(progress: Pick<TarsRunProgress, "stages" | "current" | "finished" | "total">): { position: number; total: number } | null {
  if (progress.total <= 0) return null;
  const position = progress.current ? progress.stages.indexOf(progress.current) + 1 : progress.finished;
  return { position, total: progress.total };
}
