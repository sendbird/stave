export interface WorkspaceListeningPort {
  pid: number;
  processName: string;
  host: string;
  port: number;
  attribution: "owned" | "inferred";
}

export type WorkspaceListeningPortsResult =
  | { status: "available"; ports: WorkspaceListeningPort[] }
  | { status: "unavailable" };

export function formatListeningAddress(host: string, port: number): string {
  return host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
}

export function listeningPortUrl({ host, port }: WorkspaceListeningPort): string | null {
  const address = host === "0.0.0.0" ? "127.0.0.1" : host === "::" ? "::1" : host;
  const url = `http://${formatListeningAddress(address, port)}`;
  // Chromium URLs cannot represent an IPv6 zone identifier.
  return URL.canParse(url) ? url : null;
}

/** A server an empty Lens offers to open: one this workspace's own process listens on. */
export interface LensRunningServer { key: string; port: number; address: string; url: string }

/**
 * The servers an empty Lens lists for a workspace: only ports Stave confirmed
 * this workspace's own processes listen on (`owned`), never inferred ones,
 * one per port and address. Null when the read was for another workspace than
 * the one now shown, so a late answer never fills the list.
 */
export function lensRunningServers(read: { workspaceId: string; result: WorkspaceListeningPortsResult }, currentWorkspaceId: string | null | undefined): LensRunningServer[] | null {
  if (read.workspaceId !== currentWorkspaceId || read.result.status !== "available") return null;
  const servers = new Map<string, LensRunningServer>();
  for (const entry of read.result.ports) {
    const url = entry.attribution === "owned" ? listeningPortUrl(entry) : null;
    if (!url || servers.has(url)) continue;
    servers.set(url, { key: url, port: entry.port, address: formatListeningAddress(entry.host, entry.port), url });
  }
  return [...servers.values()].sort((left, right) => left.port - right.port);
}
