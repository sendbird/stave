import { randomUUID } from "node:crypto";
import type { SharedMcpRuntimeEntry } from "../main/browser/shared-mcp-vault";

export type SharedMcpHostRequest = { type: "shared-mcp-request"; id: string };
export type SharedMcpHostResponse = { type: "shared-mcp-response"; id: string; servers: SharedMcpRuntimeEntry[] };

export function createSharedMcpHostBroker(send: (request: SharedMcpHostRequest) => Promise<void>) {
  const pending = new Map<string, (servers: SharedMcpRuntimeEntry[]) => void>();
  return {
    receive(response: SharedMcpHostResponse) {
      pending.get(response.id)?.(response.servers);
    },
    close() {
      for (const settle of pending.values()) settle([]);
    },
    request(): Promise<SharedMcpRuntimeEntry[]> {
      return new Promise((resolve) => {
        const id = randomUUID();
        const finish = (servers: SharedMcpRuntimeEntry[]) => {
          if (!pending.delete(id)) return;
          clearTimeout(timer);
          resolve(servers);
        };
        const timer = setTimeout(() => finish([]), 5_000);
        pending.set(id, finish);
        void send({ type: "shared-mcp-request", id }).catch(() => finish([]));
      });
    },
  };
}
