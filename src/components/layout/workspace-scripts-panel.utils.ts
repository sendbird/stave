import { i18n } from "@/i18n";
import type { LensSessionScope } from "@/lib/lens/lens.types";
import {
  scriptEntryKey,
  type ScriptUiState,
} from "@/lib/workspace-scripts/runtime-state";
import type { ResolvedWorkspaceScript } from "@/lib/workspace-scripts/types";

// Script run-state reducers/helpers moved to
// `@/lib/workspace-scripts/runtime-state`. This module keeps only the
// Lens/Orbit URL helpers used by the scripts panel.

type OrbitLensApi = {
  openSession?: (args: {
    workspaceId: string;
    lensSessionId: string;
    sessionScope?: LensSessionScope;
    repositoryKey?: string | null;
  }) => Promise<{ ok: boolean; message?: string }>;
  navigate?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    url: string;
  }) => Promise<{ ok: boolean; message?: string }>;
};

export type OpenOrbitUrlWithLensPriorityResult =
  | { ok: true; target: "lens"; lensSessionId: string }
  | {
      ok: true;
      target: "external";
      reason: "missing-workspace" | "lens-unavailable";
    }
  | { ok: false; target: "lens"; message: string };

export interface AutomationRuntimeEntry {
  entry: ResolvedWorkspaceScript;
  state: ScriptUiState;
}

export function matchesRunnerEntry(entry: ResolvedWorkspaceScript, query: string) {
  const term = query.trim().toLowerCase();
  return !term || [entry.id, entry.label, entry.description, entry.target.label, entry.targetId]
    .some((value) => value.toLowerCase().includes(term));
}

export function partitionAutomationRuntimeEntries(
  entries: ResolvedWorkspaceScript[],
  stateByKey: Record<string, ScriptUiState>,
) {
  const running: AutomationRuntimeEntry[] = [];
  const activity: AutomationRuntimeEntry[] = [];

  for (const entry of entries) {
    const state = stateByKey[scriptEntryKey(entry.kind, entry.id)];
    if (!state) {
      continue;
    }
    if (state.running) {
      running.push({ entry, state });
      continue;
    }
    if (
      state.endedAt !== undefined ||
      state.exitCode !== undefined ||
      Boolean(state.error) ||
      Boolean(state.log.trim())
    ) {
      activity.push({ entry, state });
    }
  }

  activity.sort((left, right) => (right.state.endedAt ?? 0) - (left.state.endedAt ?? 0));

  return { running, activity };
}

/**
 * Open an Orbit URL inside a lens tab when the Lens bridge is available,
 * falling back to the external browser otherwise.
 *
 * The caller supplies the pane-world integration points so this stays
 * unit-testable:
 * - `resolveLensSessionId` returns the lens tab to reuse (or creates one via
 *   the store) — `null` means no workspace/tab could be resolved.
 * - `focusLensSurface` opens/focuses that lens tab in the pane host.
 */
export async function openOrbitUrlWithLensPriority(args: {
  url: string;
  workspaceId?: string | null;
  repositoryPath?: string | null;
  lensSessionScope: LensSessionScope;
  lensApi?: OrbitLensApi | null;
  resolveLensSessionId: () => string | null;
  focusLensSurface: (lensSessionId: string) => void;
  openExternalUrl: (url: string) => void;
}): Promise<OpenOrbitUrlWithLensPriorityResult> {
  const url = args.url.trim();
  if (!url) {
    return { ok: false, target: "lens", message: i18n.t("scripts:workspaceScriptsPanel.orbitUrlIsEmpty") };
  }

  if (!args.workspaceId) {
    args.openExternalUrl(url);
    return { ok: true, target: "external", reason: "missing-workspace" };
  }

  const lensApi = args.lensApi;
  const openLensSession = lensApi?.openSession;
  if (!openLensSession || !lensApi?.navigate) {
    args.openExternalUrl(url);
    return { ok: true, target: "external", reason: "lens-unavailable" };
  }

  const lensSessionId = args.resolveLensSessionId();
  if (!lensSessionId) {
    args.openExternalUrl(url);
    return { ok: true, target: "external", reason: "missing-workspace" };
  }

  args.focusLensSurface(lensSessionId);

  try {
    // Opening is idempotent: the mounted lens panel opens the same session,
    // so this only guarantees the session exists before navigating.
    const openResult = await openLensSession({
      workspaceId: args.workspaceId,
      lensSessionId,
      sessionScope: args.lensSessionScope,
      repositoryKey: args.repositoryPath,
    });
    if (!openResult.ok) {
      return {
        ok: false,
        target: "lens",
        message: openResult.message ?? i18n.t("scripts:workspaceScriptsPanel.lensCouldNotCreateABrowserView"),
      };
    }

    const navigateResult = await lensApi.navigate({
      workspaceId: args.workspaceId,
      lensSessionId,
      url,
    });
    if (!navigateResult.ok) {
      return {
        ok: false,
        target: "lens",
        message:
          navigateResult.message ?? i18n.t("scripts:workspaceScriptsPanel.lensCouldNotLoadThatUrl"),
      };
    }
  } catch (error) {
    return {
      ok: false,
      target: "lens",
      message: error instanceof Error ? error.message : String(error),
    };
  }

  return { ok: true, target: "lens", lensSessionId };
}
