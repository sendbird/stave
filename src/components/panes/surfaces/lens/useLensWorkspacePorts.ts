import { useEffect, useMemo, useState } from "react";
import { lensRunningServers, type LensRunningServer, type WorkspaceListeningPortsResult } from "@/lib/workspace-scripts/listening-ports";

const POLL_MS = 3_000;

/**
 * The servers this workspace's own processes listen on, read while an empty
 * Lens is shown (and the window is visible). Each answer is kept with the
 * workspace it was asked for, so an answer that arrives after the Lens moved
 * to another workspace is never shown or opened. Null until a read for the
 * current workspace arrives, or when port discovery is unavailable.
 */
export function useLensWorkspacePorts(args: { workspaceId: string | null | undefined; enabled: boolean }): LensRunningServer[] | null {
  const { workspaceId, enabled } = args;
  const [read, setRead] = useState<{ workspaceId: string; result: WorkspaceListeningPortsResult } | null>(null);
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
  return useMemo(() => enabled && read ? lensRunningServers(read, workspaceId) : null, [enabled, read, workspaceId]);
}
