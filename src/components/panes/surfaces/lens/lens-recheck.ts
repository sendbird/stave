import { paneHost } from "@/components/panes/pane-host-controller";
import { lensRecheckGate, type LensRecheckBlock } from "@/lib/lens/lens-recheck";
import type { LensReviewRecord } from "@/lib/lens/lens-review-record";
import { useAppStore } from "@/store/app.store";

export type LensRecheckOutcome =
  | { status: "opened"; lensSessionId: string }
  | { status: "blocked"; reason: LensRecheckBlock }
  | { status: "failed"; step: "session" | "navigation" };

/**
 * "Check the current screen again" from a kept record: reads the workspace's
 * ports once more (the shown state may be seconds old), and only when the
 * record's address is still one this workspace's own process serves, opens it
 * in Lens. It is a plain move to the address: it saves nothing and does not
 * carry the earlier verdict to the new page, which the user compares and
 * judges again. The record's own Lens tab is reused while it is open.
 */
export async function recheckLensRecordPage(record: Pick<LensReviewRecord, "workspaceId" | "lensSessionId" | "pageUrl">): Promise<LensRecheckOutcome> {
  const openSession = window.api?.lens?.openSession;
  const navigate = window.api?.lens?.navigate;
  const list = window.api?.scripts?.listListeningPorts;
  const currentWorkspaceId = () => useAppStore.getState().activeWorkspaceId;
  let result: Awaited<ReturnType<NonNullable<typeof list>>> = { status: "unavailable" };
  if (list && record.workspaceId === currentWorkspaceId()) {
    try { result = await list({ workspaceId: record.workspaceId }); } catch { result = { status: "unavailable" }; }
  }
  const gate = lensRecheckGate({
    record,
    currentWorkspaceId: currentWorkspaceId(),
    read: { workspaceId: record.workspaceId, result },
    lensAvailable: Boolean(openSession && navigate),
  });
  if (gate.status === "blocked") return gate;
  if (!openSession || !navigate) return { status: "blocked", reason: "lensUnavailable" };

  const state = useAppStore.getState();
  const lensSessionId = state.lensTabs.some((tab) => tab.id === record.lensSessionId)
    ? record.lensSessionId
    : state.lensTabs.at(-1)?.id ?? state.createLensTab();
  if (!lensSessionId) return { status: "failed", step: "session" };
  paneHost.openSurface({ kind: "lens", lensSessionId });
  try {
    const opened = await openSession({
      workspaceId: record.workspaceId,
      lensSessionId,
      sessionScope: state.settings.lensSessionScope,
      repositoryKey: state.repositoryPath,
    });
    if (!opened.ok) return { status: "failed", step: "session" };
  } catch {
    return { status: "failed", step: "session" };
  }
  // The user moved to another workspace while the session opened: nothing navigates.
  if (currentWorkspaceId() !== record.workspaceId) return { status: "blocked", reason: "otherWorkspace" };
  try {
    const moved = await navigate({ workspaceId: record.workspaceId, lensSessionId, url: gate.url });
    return moved.ok ? { status: "opened", lensSessionId } : { status: "failed", step: "navigation" };
  } catch {
    return { status: "failed", step: "navigation" };
  }
}
