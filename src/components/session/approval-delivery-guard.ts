import { useSyncExternalStore } from "react";

/**
 * How long a sent decision keeps the controls blocked while the request is
 * still pending: just past the provider's 30 s acknowledgement. After that the
 * delivery is unconfirmed, not failed: the surface says so and lets the person
 * choose again only while the same request is still pending.
 */
export const APPROVAL_DELIVERY_GUARD_MS = 32_000;

/**
 * `sending`: a decision went out and the request has not left pending yet.
 * `unconfirmed`: the guard passed with the request still pending.
 */
export type ApprovalDeliveryPhase = "sending" | "unconfirmed";

/**
 * The composer's approval decisions, per task and request. The row's buttons
 * and the composer's window shortcut send through here, so either one blocks
 * the other while a decision for the same request is on its way.
 */
const phases = new Map<string, ApprovalDeliveryPhase>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
let version = 0;

function keyOf(taskId: string, requestId: string) {
  return `${taskId}\u0000${requestId}`;
}

function emit() {
  version += 1;
  for (const listener of listeners) listener();
}

function clearTimer(key: string) {
  const timer = timers.get(key);
  if (timer !== undefined) {
    clearTimeout(timer);
    timers.delete(key);
  }
}

/**
 * Records a decision about to be sent for this request. `false` while an
 * earlier one is still within the guard: the caller sends nothing, so one
 * request gets one delivery from the composer.
 */
export function beginApprovalDelivery(taskId: string, requestId: string): boolean {
  const key = keyOf(taskId, requestId);
  if (phases.get(key) === "sending") {
    return false;
  }
  clearTimer(key);
  phases.set(key, "sending");
  timers.set(
    key,
    setTimeout(() => {
      timers.delete(key);
      if (phases.get(key) === "sending") {
        phases.set(key, "unconfirmed");
        emit();
      }
    }, APPROVAL_DELIVERY_GUARD_MS),
  );
  emit();
  return true;
}

/** Forgets the request: its answer was recorded, or it is no longer pending. */
export function settleApprovalDelivery(taskId: string, requestId: string) {
  const key = keyOf(taskId, requestId);
  clearTimer(key);
  if (phases.delete(key)) {
    emit();
  }
}

/**
 * Forgets every request of the task except those still pending, so a later
 * request that reuses an id never inherits an old delivery state.
 */
export function settleApprovalDeliveriesExcept(
  taskId: string,
  pendingRequestIds: ReadonlySet<string>,
) {
  const prefix = `${taskId}\u0000`;
  let changed = false;
  for (const key of [...phases.keys()]) {
    if (key.startsWith(prefix) && !pendingRequestIds.has(key.slice(prefix.length))) {
      clearTimer(key);
      phases.delete(key);
      changed = true;
    }
  }
  if (changed) emit();
}

export function readApprovalDeliveryPhase(
  taskId: string,
  requestId: string,
): ApprovalDeliveryPhase | null {
  return phases.get(keyOf(taskId, requestId)) ?? null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function readVersion() {
  return version;
}

/**
 * Re-renders on any delivery change; read phases with
 * `readApprovalDeliveryPhase` during render.
 */
export function useApprovalDeliveryVersion() {
  return useSyncExternalStore(subscribe, readVersion, readVersion);
}

/** Test-only: drops every recorded delivery and its timer. */
export function resetApprovalDeliveriesForTest() {
  for (const key of [...timers.keys()]) clearTimer(key);
  phases.clear();
  emit();
}
