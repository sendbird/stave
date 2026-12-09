import { useEffect, useMemo, useState } from "react";
import { lensRunningServers, type LensRunningServer, type WorkspaceListeningPortsResult } from "@/lib/workspace-scripts/listening-ports";

const POLL_MS = 3_000;

/** One port read, kept with the workspace it was asked for. */
export interface WorkspaceListeningPortsRead { workspaceId: string; result: WorkspaceListeningPortsResult }

/**
 * The latest port read for a workspace, repeated while enabled and the window
 * is visible. Each answer is kept with the workspace it was asked for, so a
 * caller can ignore an answer that arrives after it moved to another
 * workspace. A read that throws counts as unavailable.
 */
export function useWorkspaceListeningPortsRead(args: { workspaceId: string | null | undefined; enabled: boolean }): WorkspaceListeningPortsRead | null {
  const { workspaceId, enabled } = args;
  const [read, setRead] = useState<WorkspaceListeningPortsRead | null>(null);
  useEffect(() => {
    const list = window.api?.scripts?.listListeningPorts;
    if (!enabled || !workspaceId || !list) return;
    let disposed = false;
    let pending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const visible = () => !disposed && document.visibilityState === "visible";
    async function poll() {
      if (pending || !visible()) return;
      pending = true;
      try {
        const result = await list!({ workspaceId: workspaceId! });
        if (!disposed) setRead({ workspaceId: workspaceId!, result });
      } catch {
        if (!disposed) setRead({ workspaceId: workspaceId!, result: { status: "unavailable" } });
      } finally {
        pending = false;
        if (visible()) timer = setTimeout(() => void poll(), POLL_MS);
      }
    }
    const restart = () => { clearTimeout(timer); void poll(); };
    document.addEventListener("visibilitychange", restart);
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", restart);
    };
  }, [enabled, workspaceId]);
  return enabled ? read : null;
}

/**
 * The servers this workspace's own processes listen on, read while an empty
 * Lens is shown. Null until a read for the current workspace arrives, or when
 * port discovery is unavailable, so a late answer is never shown or opened.
 */
export function useLensWorkspacePorts(args: { workspaceId: string | null | undefined; enabled: boolean }): LensRunningServer[] | null {
  const read = useWorkspaceListeningPortsRead(args);
  return useMemo(() => read ? lensRunningServers(read, args.workspaceId) : null, [read, args.workspaceId]);
}
