/**
 * What assigned work, agent runs and requests for the user say about one
 * workspace, for cleanup. Pure: `workspace-cleanup-runtime.ts` reads the rows.
 *
 * Each code names the state that holds the workspace, so a refused archive
 * says what to do about it:
 *
 * - `responsibilityRunning`, `runningRun`: something is executing or queued to.
 * - `responsibilityWaiting`, `runWaiting`: a result, a blocker or a sign-off
 *   waits for the user.
 * - `responsibilityPaused`, `responsibilityTakenOver`, `runPaused`: the user
 *   paused it or took it over; it resumes only on the user's word.
 * - `publicationPending`: a publish is between steps, failed and can be
 *   retried, or waits for the user's confirmation.
 * - `attention`: a request in a task still waits for the user's answer.
 *
 * `shipped` is the host's own reading that the workspace's pull request merged
 * the commit the branch is on now. Nothing is then left to decide, retry or
 * resume for that commit, so only work that is executing (or a publish that
 * is running right now) still holds the workspace. The saved records may still
 * say "result ready" or "publish failed": they are written when Stave acts and
 * were never told about a merge made elsewhere.
 */
import { isNotificationPendingAttention, isTarsNotificationKind, type AppNotification } from "../../src/lib/notifications/notification.types";
import { isTarsPublicationUnfinished } from "../../src/lib/tars/publication";

export interface CleanupResponsibility {
  id?: string;
  executionWorkspaceId: string | null;
  state: string;
  publication?: { state: string } | undefined;
}

export interface CleanupAgentRun {
  state: string;
  /** The status of the stage the run is on; null when it could not be read. */
  stageStatus: string | null;
}

export type CleanupNotification = Pick<AppNotification, "kind" | "workspaceId" | "payload"> & { resolvedAt?: string | null };

const EXECUTING = new Set(["queued", "preparing", "running", "waiting"]);
const ENDED = new Set(["completed", "cancelled"]);
/** Work whose verified result the host can still publish (`admitTarsPublish`). */
const PUBLISHABLE = new Set(["completed", "resultReady"]);
const WAITING_STAGE = new Set(["blocked", "stuck", "awaiting-sign-off"]);

/** Why the assigned work in a workspace holds it; empty when none does. */
export function responsibilityCleanupBlockers(
  responsibilities: readonly CleanupResponsibility[],
  workspaceId: string,
  options: { shipped?: boolean; pendingPublish?: ReadonlySet<string> } = {},
): string[] {
  const reasons = new Set<string>();
  for (const work of responsibilities) {
    if (work.executionWorkspaceId !== workspaceId) continue;
    if (EXECUTING.has(work.state)) reasons.add("responsibilityRunning");
    else if (!ENDED.has(work.state) && !options.shipped)
      reasons.add(work.state === "paused" ? "responsibilityPaused" : work.state === "takenOver" ? "responsibilityTakenOver" : "responsibilityWaiting");
    // A publish that is running now is never interrupted. A failed one or one awaiting
    // confirmation matters only while the work can still be published and has not merged.
    if (isTarsPublicationUnfinished(work.publication as Parameters<typeof isTarsPublicationUnfinished>[0])) reasons.add("publicationPending");
    else if (!options.shipped && PUBLISHABLE.has(work.state)
      && ((work.publication !== undefined && work.publication.state !== "opened") || (work.id !== undefined && options.pendingPublish?.has(work.id))))
      reasons.add("publicationPending");
  }
  return [...reasons];
}

/** Why the agent runs of a workspace hold it; empty when none does. */
export function agentRunCleanupBlockers(runs: readonly CleanupAgentRun[], options: { shipped?: boolean } = {}): string[] {
  const reasons = new Set<string>();
  for (const run of runs) {
    if (run.state === "paused") { if (!options.shipped) reasons.add("runPaused"); }
    // An unreadable stage counts as executing: unknown never frees a workspace.
    else if (run.stageStatus !== null && WAITING_STAGE.has(run.stageStatus)) { if (!options.shipped) reasons.add("runWaiting"); }
    else reasons.add("runningRun");
  }
  return [...reasons];
}

/**
 * Whether a request still waits for the user in this workspace. An approval
 * or a question in a task always does. Tars's own rows are raised from its
 * work and withdrawn by a sync in the window, so a saved row can outlive its
 * reason: one whose work ended or is gone waits for nothing, and a result or
 * a blocker of work that merged has nothing left to answer. A decision Tars
 * asked for stays until the work ends.
 */
export function attentionCleanupBlocker(
  notifications: readonly CleanupNotification[],
  responsibilities: readonly CleanupResponsibility[],
  workspaceId: string,
  options: { shipped?: boolean } = {},
): boolean {
  return notifications.some((notification) => {
    if (notification.workspaceId !== workspaceId || !isNotificationPendingAttention(notification)) return false;
    if (!isTarsNotificationKind(notification.kind)) return true;
    const id = notification.payload?.responsibilityId;
    // A row that names no work cannot be checked against it.
    if (typeof id !== "string") return true;
    const work = responsibilities.find((row) => row.id === id);
    if (!work || ENDED.has(work.state)) return false;
    return !(options.shipped && notification.kind !== "tars.decision_requested" && !EXECUTING.has(work.state));
  });
}

/** Every work reason for one workspace, in the order the cleanup list shows them. */
export function workCleanupBlockers(input: {
  workspaceId: string;
  responsibilities: readonly CleanupResponsibility[];
  pendingPublish: ReadonlySet<string>;
  runs: readonly CleanupAgentRun[];
  notifications: readonly CleanupNotification[];
}, shipped: boolean): string[] {
  return [
    ...agentRunCleanupBlockers(input.runs, { shipped }),
    ...(attentionCleanupBlocker(input.notifications, input.responsibilities, input.workspaceId, { shipped }) ? ["attention"] : []),
    ...responsibilityCleanupBlockers(input.responsibilities, input.workspaceId, { shipped, pendingPublish: input.pendingPublish }),
  ];
}
