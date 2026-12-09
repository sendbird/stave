import { AsyncLocalStorage } from "node:async_hooks";
import type { LensDialogEffect, LensDialogOptions } from "./browser-action-effects";
import type { LensAutomationState, LensReviewTarget } from "../../../src/lib/lens/lens-review.types";
import type { LensDownloadEntry } from "../../../src/lib/lens/lens.types";

type State = LensAutomationState & {
  generation: number;
  /** Agent tool calls currently holding this session. */
  leases: Set<Lease>;
  /** When a page-acting tool last finished (performance clock); late downloads count as the agent's. */
  lastActionAt?: number;
  /** When a page-driving agent tool last held this session; direct input soon after it takes control back. */
  lastAgentAt?: number;
  /** Page-driving agent tools in flight. */
  driving: number;
};
type Lease = {
  state?: State;
  generation?: number;
  acquired: boolean;
  tool: string;
  actsOnPage: boolean;
  downloads: Array<Promise<LensDownloadEntry | undefined>>;
  fallbackDialog?: LensDialogEffect;
  dialogOptions?: LensDialogOptions;
  /** Called when a pause or takeover would deny this call. */
  stopListeners: Set<() => void>;
};
type Preview = { dataUrl: string; redactions: number };
/** What the tool wrapper adds to a finished call's result. */
export type LensAutomationReporting<T> = {
  /** Page-acting tools extend the download attribution window. */
  actsOnPage?: boolean;
  reportDenied?: (result: T, downloads: LensDownloadEntry[]) => T;
  reportDialog?: (result: T, dialog: LensDialogEffect) => T;
};

const DOWNLOAD_ATTRIBUTION_MS = 5_000;
const states = new Map<string, State>();
const MAX_PREVIEWS = 8;
const context = new AsyncLocalStorage<Lease>();
/**
 * Tools that drive the document the user is now using. Only these arm the
 * takeover pause and only these stop while it holds; reads, captures and
 * presentation changes keep working so the agent can still see the page.
 */
const DRIVING_TOOLS = new Set([
  "stave_lens_click", "stave_lens_type", "stave_lens_fill_saved_account", "stave_lens_navigate", "stave_lens_reload", "stave_lens_evaluate", "stave_lens_set_style",
  "stave_lens_call_site_tool",
]);
/**
 * Direct input this soon after an agent drove the page pauses its page actions.
 * It matches the window in which page events still count as the agent's own
 * (DOWNLOAD_ATTRIBUTION_MS): long enough for back-to-back actions, short enough
 * that a user checking the page after the agent stopped is not taken for a
 * takeover and does not have to resume access by hand.
 */
export const LENS_AUTO_PAUSE_WINDOW_MS = DOWNLOAD_ATTRIBUTION_MS;
function stateKey(target: LensReviewTarget): string {
  return JSON.stringify([target.workspaceId, target.lensSessionId ?? "default"]);
}
function stateFor(target: LensReviewTarget): State {
  const key = stateKey(target);
  let state = states.get(key);
  if (!state) {
    state = {
      workspaceId: target.workspaceId, lensSessionId: target.lensSessionId,
      paused: false, running: 0, generation: 0, leases: new Set(), driving: 0,
    };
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
  const {
    generation: _generation, leases: _leases, lastActionAt: _lastActionAt,
    lastAgentAt: _lastAgentAt, driving: _driving, ...state
  } = stateFor(target);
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
  for (const lease of state.leases) {
    if (lease.dialogOptions) options = lease.dialogOptions;
  }
  return options;
}

export function recordLensInFlightDialog(target: LensReviewTarget, dialog: LensDialogEffect): void {
  const state = states.get(stateKey(target));
  if (!state?.leases.size) return;
  // Keep credential fills metadata-only even if page code echoes input in a dialog.
  if ([...state.leases].some((lease) => lease.tool === "stave_lens_fill_saved_account")) return;
  for (const lease of state.leases) lease.fallbackDialog ??= dialog;
}

export function pauseLensAutomation(target: LensReviewTarget, paused: boolean, by: "user" | "page-input" = "user") {
  const state = stateFor(target);
  if (state.paused !== paused) state.generation++;
  state.paused = paused;
  state.pausedBy = paused ? by : undefined;
  state.preview = undefined;
  state.redactions = undefined;
  state.capturedAt = undefined;
  for (const lease of state.leases) {
    for (const listener of [...lease.stopListeners]) listener();
  }
  return getLensAutomation(target);
}
function stopError(current: Lease): Error | undefined {
  const { state } = current;
  if (!state) return undefined;
  if (state.paused && state.pausedBy === "page-input") {
    if (!DRIVING_TOOLS.has(current.tool)) return undefined;
    return new Error(
      "The user took over this Lens page, so page actions are paused until they resume agent access in Lens. Read and capture tools still work.",
    );
  }
  if (state.paused || current.generation !== state.generation) {
    return new Error("Lens automation is paused for direct interaction. Wait for the user to resume it in Lens.");
  }
  return undefined;
}
export function assertLensAutomationAllowed() {
  const current = context.getStore();
  const error = current && stopError(current);
  if (error) throw error;
}
/**
 * Call `onStop` once, as soon as a pause or takeover denies the current tool
 * call (immediately if it already does). Returns the unsubscribe.
 */
export function watchLensAutomationStop(onStop: (error: Error) => void): () => void {
  const current = context.getStore();
  if (!current?.state) return () => {};
  const listener = () => {
    const error = stopError(current);
    if (!error) return;
    current.stopListeners.delete(listener);
    onStop(error);
  };
  current.stopListeners.add(listener);
  listener();
  return () => current.stopListeners.delete(listener);
}
/**
 * The user clicked or typed in the page itself. While an agent is driving the
 * page, or drove it within LENS_AUTO_PAUSE_WINDOW_MS, this stops further page
 * actions until the user resumes. Reads and captures keep working. Returns
 * whether it paused.
 */
export function noteLensDirectInput(target: LensReviewTarget, now = Date.now()): boolean {
  const state = states.get(stateKey(target));
  if (!state || state.paused) return false;
  const active = state.driving > 0 || (state.lastAgentAt !== undefined && now - state.lastAgentAt <= LENS_AUTO_PAUSE_WINDOW_MS);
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
    if (DRIVING_TOOLS.has(current.tool)) {
      current.state.driving++;
      current.state.lastAgentAt = Date.now();
    }
    current.state.leases.add(current);
    current.state.tool = current.tool;
    current.acquired = true;
  }
  assertLensAutomationAllowed();
}
export function isLensAgentToolActive(): boolean {
  return context.getStore()?.acquired === true;
}

/** Attribute only within this session; passive reads do not extend the window. */
export function attributeLensDownload(target: LensReviewTarget, now = performance.now()) {
  const state = states.get(stateKey(target));
  if (!state) return undefined;
  const active = [...state.leases].reverse();
  const lease = active.find((entry) => entry.actsOnPage) ?? active[0];
  if (!lease && (state.lastActionAt === undefined || now - state.lastActionAt >= DOWNLOAD_ATTRIBUTION_MS)) return undefined;
  return {
    // A download that starts after a tool returns is reported by its session log.
    track: (outcome: Promise<LensDownloadEntry | undefined>) => lease?.downloads.push(outcome),
  };
}

export async function runLensAutomation<T>(
  tool: string,
  run: () => Promise<T>,
  capture?: () => Promise<Preview | undefined>,
  reporting: LensAutomationReporting<T> = {},
): Promise<T> {
  return context.run({
    tool, acquired: false, actsOnPage: reporting.actsOnPage ?? false, downloads: [], stopListeners: new Set(),
  }, async () => {
    try {
      const result = await run().finally(() => {
        const current = context.getStore()!;
        // Downloads the action set off can land after a takeover or pause;
        // they stay the agent's, so the pause must not end attribution.
        if (current.acquired && current.actsOnPage && current.state) {
          current.state.lastActionAt = performance.now();
        }
      });
      assertLensAutomationAllowed();
      const current = context.getStore()!;
      if (current.state && capture) {
        const preview = await capture().catch(() => undefined);
        if (!current.state.paused && current.generation === current.state.generation && preview) {
          current.state.preview = preview.dataUrl;
          current.state.redactions = preview.redactions;
          current.state.capturedAt = new Date().toISOString();
          const previews = [...states.values()].filter((state) => state.preview).sort((left, right) => (right.capturedAt ?? "").localeCompare(left.capturedAt ?? ""));
          for (const older of previews.slice(MAX_PREVIEWS)) { older.preview = undefined; older.redactions = undefined; older.capturedAt = undefined; }
        }
      }
      const denied: LensDownloadEntry[] = [];
      // Wait only for approvals already requested when the action finished.
      for (const entry of await Promise.all(current.downloads)) {
        if (entry?.state === "denied") denied.push(entry);
      }
      assertLensAutomationAllowed();
      let reported: T = result as T;
      // Dialog first: it rewrites the original JSON text block, which a denial note would no longer match.
      if (current.fallbackDialog && reporting.reportDialog) reported = reporting.reportDialog(reported, current.fallbackDialog);
      if (denied.length && reporting.reportDenied) reported = reporting.reportDenied(reported, denied);
      return reported;
    } finally {
      const current = context.getStore()!;
      if (current.acquired && current.state) {
        current.state.running--;
        if (DRIVING_TOOLS.has(current.tool)) {
          current.state.driving--;
          current.state.lastAgentAt = Date.now();
        }
        current.state.leases.delete(current);
      }
    }
  });
}
