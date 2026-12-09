import { useEffect } from "react";
import { retryLensRestore } from "@/components/panes/closed-tab-history";
import { clearLensRestore, lensRestoreKey, useLensRestoreStore } from "@/components/panes/lens-restore-state";
import { useAppStore } from "@/store/app.store";
import type { LensRunningServer } from "@/lib/workspace-scripts/listening-ports";
import type { LensSessionHandle } from "./useLensSession";
import { useLensWorkspacePorts } from "./useLensWorkspacePorts";

/**
 * The preview props for what a Lens session shows when it has no page: the
 * servers this panel's own workspace runs (a list read for another workspace
 * is never shown), and how a reopened tab's page restore failed, with a retry
 * only for a page that did not load in a live session.
 */
export function useLensBlankPreview(args: {
  workspaceId: string;
  lensSessionId: string;
  session: Pick<LensSessionHandle, "url" | "isLoading" | "lastLoadError" | "navigate" | "reload" | "urlInputRef">;
  /** Whether a usable Lens shows its preview tab; servers are read only then, while it shows nothing. */
  previewShown: boolean;
}) {
  const { workspaceId, lensSessionId, session } = args;
  const { url, isLoading, lastLoadError, navigate } = session;
  const isBlank = !url || url === "about:blank";
  const servers = useLensWorkspacePorts({ workspaceId, enabled: args.previewShown && isBlank && !isLoading && !lastLoadError });
  const restore = useLensRestoreStore((state) => workspaceId ? state.byKey[lensRestoreKey(workspaceId, lensSessionId)] : undefined);
  useEffect(() => {
    // Any page that loaded since (the retry, or an address the user opened) settles the restore.
    if (restore?.status === "failed" && !isBlank && !isLoading && !lastLoadError) clearLensRestore(restore.workspaceId, restore.lensSessionId);
  }, [restore, isBlank, isLoading, lastLoadError]);
  const runningServers = servers ? {
    ports: servers,
    onOpen: (server: LensRunningServer) => {
      // Only while this panel still belongs to the active workspace and still shows nothing.
      if (useAppStore.getState().activeWorkspaceId !== workspaceId || !isBlank) return;
      void navigate(server.url);
    },
  } : null;
  const restoreFailure = restore?.status === "failed" && restore.failure ? {
    failure: restore.failure,
    url: restore.url,
    onRetry: restore.failure === "navigation" ? () => { void retryLensRestore(restore.workspaceId, restore.lensSessionId); } : undefined,
  } : null;
  return {
    isBlank,
    runningServers,
    restoreFailure,
    onEnterAddress: () => session.urlInputRef.current?.focus(),
    onRetry: session.reload,
  };
}
