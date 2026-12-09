import { AsyncLocalStorage } from "node:async_hooks";
import type { LensDialogEffect, LensDialogOptions } from "./browser-action-effects";
import type { LensAutomationState, LensReviewTarget } from "../../../src/lib/lens/lens-review.types";

type State = LensAutomationState & {
  generation: number;
  /** When an agent tool last held this session; direct input soon after it takes control back. */
  lastAgentAt?: number;
  /** Agent tools in flight that send input to the page, whose own events must not count as the user's. */
  inputTools: number;
};
type Lease = {
  state?: State;
  generation?: number;
  tool: string;
  fallbackDialog?: LensDialogEffect;
  dialogOptions?: LensDialogOptions;
};
const activeLeases = new WeakMap<State, Set<Lease>>();
const states = new Map<string, State>();
const MAX_PREVIEWS = 8;
const context = new AsyncLocalStorage<Lease>();
/** Tools whose work is page input; the page cannot tell their events from the user's. */
const INPUT_TOOLS = new Set(["stave_lens_click", "stave_lens_type", "stave_lens_fill_saved_account"]);
/**
 * Direct input this soon after an agent action pauses agent access. Long enough
 * to cover the model's pause between two tool calls, short enough that browsing
 * a page the agent left alone does not stop the next request.
 */
export const LENS_AUTO_PAUSE_WINDOW_MS = 30_000;
function stateKey(target: LensReviewTarget): string {
  return JSON.stringify([target.workspaceId, target.lensSessionId ?? "default"]);
}
function stateFor(target: LensReviewTarget): State {
  const key = stateKey(target);
  let state = states.get(key);
  if (!state) {
    state = { workspaceId: target.workspaceId, lensSessionId: target.lensSessionId, paused: false, running: 0, generation: 0, inputTools: 0 };
    states.set(key, state);
  }
  return state;
}
/**
 * Drop a deliberately closed session's automation state. Session ids are reused
 * (every workspace's first tab is `default`), so a kept entry would both leak and
 * open the next fresh tab paused. In-flight leases keep their own reference.
 */
export function forgetLensAutomation(target: LensReviewTarget): void {
  states.delete(stateKey(target));
}
export function getLensAutomation(target: LensReviewTarget): LensAutomationState {
  const { generation: _generation, lastAgentAt: _lastAgentAt, inputTools: _inputTools, ...state } = stateFor(target);
  return state;
}
export function isLensAutomationRunning(target: LensReviewTarget): boolean {
  return (states.get(stateKey(target))?.running ?? 0) > 0;
}
export function setLensAutomationDialogOptions(options: LensDialogOptions): void {
  const lease = context.getStore();
  if (lease) lease.dialogOptions = options;
}

export function getLensAutomationDialogOptions(target: LensReviewTarget): LensDialogOptions | undefined {
  const state = states.get(stateKey(target));
  if (!state) return undefined;
  let options: LensDialogOptions | undefined;
  for (const lease of activeLeases.get(state) ?? []) {
    if (lease.dialogOptions) options = lease.dialogOptions;
  }
  return options;
}

export function recordLensInFlightDialog(target: LensReviewTarget, dialog: LensDialogEffect): void {
  const state = states.get(stateKey(target));
  const leases = state && activeLeases.get(state);
  if (!leases) return;
  // Keep credential fills metadata-only even if page code echoes input in a dialog.
  if ([...leases].some((lease) => lease.tool === "stave_lens_fill_saved_account")) return;
  for (const lease of leases) lease.fallbackDialog ??= dialog;
}

export function pauseLensAutomation(target: LensReviewTarget, paused: boolean, by: "user" | "page-input" = "user") {
  const state = stateFor(target);
  if (state.paused !== paused) state.generation++;
  state.paused = paused;
  state.pausedBy = paused ? by : undefined;
  state.preview = undefined;
  state.capturedAt = undefined;
  return getLensAutomation(target);
}
export function assertLensAutomationAllowed() {
  const current = context.getStore();
  if (current?.state && (current.state.paused || current.generation !== current.state.generation)) {
    throw new Error("Lens automation is paused for direct interaction. Wait for the user to resume it in Lens.");
  }
}
/**
 * The user clicked or typed in the page itself. While an agent is using the
 * session, or acted on it within LENS_AUTO_PAUSE_WINDOW_MS, this takes control
 * back the same way the Pause button does. Returns whether it paused.
 */
export function noteLensDirectInput(target: LensReviewTarget, now = Date.now()): boolean {
  const state = states.get(stateKey(target));
  if (!state || state.paused || state.inputTools > 0) return false;
  const active = state.running > 0 || (state.lastAgentAt !== undefined && now - state.lastAgentAt <= LENS_AUTO_PAUSE_WINDOW_MS);
  if (!active) return false;
  pauseLensAutomation(target, true, "page-input");
  return true;
}
/** Pin the resolved session once, including when the caller omitted its id. */
export function bindLensAutomation(target: LensReviewTarget) {
  const current = context.getStore();
  if (!current) return;
  if (!current.state) {
    current.state = stateFor(target);
    current.generation = current.state.generation;
    assertLensAutomationAllowed();
    current.state.running++;
    if (INPUT_TOOLS.has(current.tool)) current.state.inputTools++;
    current.state.tool = current.tool;
    current.state.lastAgentAt = Date.now();
    let leases = activeLeases.get(current.state);
    if (!leases) activeLeases.set(current.state, leases = new Set());
    leases.add(current);
  }
  assertLensAutomationAllowed();
}
export async function runLensAutomation<T>(
  tool: string,
  run: () => Promise<T>,
  capture?: () => Promise<string | undefined>,
  reportDialog?: (result: T, dialog: LensDialogEffect) => T,
): Promise<T> {
  return context.run({ tool }, async () => {
    try {
      const result = await run();
      assertLensAutomationAllowed();
      const current = context.getStore()!;
      if (current.state && capture) {
        const preview = await capture().catch(() => undefined);
        if (!current.state.paused && current.generation === current.state.generation && preview) {
          current.state.preview = preview;
          current.state.capturedAt = new Date().toISOString();
          const previews = [...states.values()].filter((state) => state.preview).sort((left, right) => (right.capturedAt ?? "").localeCompare(left.capturedAt ?? ""));
          for (const older of previews.slice(MAX_PREVIEWS)) { older.preview = undefined; older.capturedAt = undefined; }
        }
      }
      return current.fallbackDialog && reportDialog
        ? reportDialog(result, current.fallbackDialog)
        : result;
    } finally {
      const current = context.getStore()!;
      if (current.state && activeLeases.get(current.state)?.delete(current)) {
        current.state.running--;
        if (INPUT_TOOLS.has(current.tool)) current.state.inputTools--;
        current.state.lastAgentAt = Date.now();
      }
    }
  });
}
