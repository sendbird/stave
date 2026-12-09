import type { WorkspaceListeningPortsResult } from "@/lib/workspace-scripts/listening-ports";

/**
 * Whether a kept Lens record's page can be opened again to check the current
 * screen. Opening the earlier record never needs this; checking the screen
 * again does, and only an address Stave confirmed this workspace's own
 * process serves qualifies. A stopped server, a port another project or an
 * unknown process holds, an address that is not on this computer and a port
 * read that failed (for example, denied) all leave only the earlier record.
 */
export type LensRecheckGate =
  | { status: "ready"; url: string }
  | { status: "blocked"; reason: LensRecheckBlock };

export type LensRecheckBlock =
  /** Lens is not available in this window. */
  | "lensUnavailable"
  /** The record belongs to a workspace other than the one now shown. */
  | "otherWorkspace"
  /** No port read for this workspace has arrived yet. */
  | "checking"
  /** Stave could not read which ports this workspace serves. */
  | "portsUnavailable"
  /** The address is not a local server, so its owner cannot be confirmed. */
  | "notLocal"
  /** Nothing this workspace runs listens on the address's port. */
  | "notRunning"
  /** A process listens there, but Stave only guesses it belongs to this workspace. */
  | "notOwned";

/**
 * The listener addresses that serve each loopback page address. A literal
 * address is served only by its own family's loopback or wildcard: a server
 * that owns IPv6 5173 says nothing about who answers on IPv4 5173. `localhost`
 * may resolve to either family, so either serves it.
 */
const LISTENERS_BY_PAGE_HOST: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["127.0.0.1", new Set(["127.0.0.1", "0.0.0.0"])],
  ["[::1]", new Set(["::1", "::"])],
  ["localhost", new Set(["127.0.0.1", "::1", "0.0.0.0", "::", "localhost"])],
]);

function localAddress(pageUrl: string): { port: number; listeners: ReadonlySet<string> } | null {
  if (!URL.canParse(pageUrl)) return null;
  const url = new URL(pageUrl);
  const listeners = LISTENERS_BY_PAGE_HOST.get(url.hostname);
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !listeners) return null;
  return { port: url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80, listeners };
}

export function lensRecheckGate(args: {
  record: { workspaceId: string; pageUrl: string };
  currentWorkspaceId: string | null | undefined;
  read: { workspaceId: string; result: WorkspaceListeningPortsResult } | null;
  lensAvailable: boolean;
}): LensRecheckGate {
  const blocked = (reason: LensRecheckBlock): LensRecheckGate => ({ status: "blocked", reason });
  if (!args.lensAvailable) return blocked("lensUnavailable");
  if (!args.currentWorkspaceId || args.record.workspaceId !== args.currentWorkspaceId) return blocked("otherWorkspace");
  const address = localAddress(args.record.pageUrl);
  if (!address) return blocked("notLocal");
  if (!args.read || args.read.workspaceId !== args.currentWorkspaceId) return blocked("checking");
  if (args.read.result.status !== "available") return blocked("portsUnavailable");
  const listeners = args.read.result.ports.filter((entry) => entry.port === address.port && address.listeners.has(entry.host));
  if (listeners.length === 0) return blocked("notRunning");
  if (!listeners.some((entry) => entry.attribution === "owned")) return blocked("notOwned");
  return { status: "ready", url: args.record.pageUrl };
}
